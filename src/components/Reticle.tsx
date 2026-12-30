import { useEffect, useRef } from 'react'
import { place as home } from '../data'
import styles from './Reticle.module.css'

// Map-style coordinate selector that stands in for the cursor. It follows the
// mouse, or can be driven with WASD / arrow keys (Shift to go faster, Enter or
// Space to click). Whatever clickable element it is over gets `data-aim`,
// which the stylesheets use in place of :hover so both inputs look the same.
// The brackets then spring out to frame that element.

const SPEED = 560                       // px per second
const DEG_PER_PX = 0.0001
// Mouse positions arrive in whole pixels, which makes slow diagonals look like
// stairs. The drawn position eases after the real one (time constant in ms) so
// it glides in between; higher is smoother but trails more. Clicks don't lag.
const SMOOTH_MS = 14
// Motion blur on the bars: how much of each frame's movement they smear over
const BLUR = 0.5
const BLUR_MAX_PX = 10
const CLICKABLE = 'a, button'
const HALF_W = 15, HALF_H = 13          // resting size of the brackets
const FRAME_PAD = 7                     // space between brackets and a framed element
const BAR_GAP = 9                       // space between brackets and the bars
const PRESS = 4                         // how far the brackets squeeze on click

const KEYS: Record<string, [number, number]> = {
    KeyW: [0, -1], ArrowUp: [0, -1],
    KeyS: [0, 1], ArrowDown: [0, 1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0],
    KeyD: [1, 0], ArrowRight: [1, 0],
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)

// Nearest vertically scrollable ancestor, falling back to the page
function scrollerOf(start: Element | null) {
    for (let el = start; el; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el
    }
    return document.scrollingElement
}

export default function Reticle() {
    const rootRef = useRef<HTMLDivElement>(null)
    const plusRef = useRef<HTMLDivElement>(null)
    const latRef = useRef<HTMLSpanElement>(null)
    const lonRef = useRef<HTMLSpanElement>(null)

    useEffect(() => {
        const html = document.documentElement
        const root = rootRef.current!
        const plus = plusRef.current!
        const [barL, barT, barR, barB, left, right] =
            [...root.querySelectorAll<HTMLElement>('[data-part]')]
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches
        const lat = latRef.current!, lon = lonRef.current!

        let x = window.innerWidth / 2, y = window.innerHeight / 2
        let vx = 0, vy = 0
        let mouseX = NaN, mouseY = NaN
        let on = false
        let driving = false      // last moved by keyboard rather than mouse
        let aimed: Element | null = null
        let lagX = 0, lagY = 0      // drawn position minus real position
        let drawnX = x, drawnY = y
        let blurring = false
        let raf = 0, last = 0
        let sentX = NaN, sentY = NaN
        let latSize = 0, lonSize = 0
        const held = new Set<string>()
        let fast = false

        // Bracket frame as [left, top, right, bottom]. `offset` is how far it
        // still is from where it belongs, and decays to zero; that way it snaps
        // between shapes smoothly but never lags behind the mouse.
        let frameBox = [0, 0, 0, 0]
        const offset = [0, 0, 0, 0]
        let clip: Element | null = null     // scroll area the aimed element lives in
        let pressed = false

        // Resting on whole screen pixels keeps the thin lines crisp
        const toPixel = (v: number) => Math.round(v * window.devicePixelRatio) / window.devicePixelRatio

        function moveTo(nextX: number, nextY: number) {
            if (!still) {
                lagX += x - nextX
                lagY += y - nextY
            }
            x = nextX
            y = nextY
        }

        function restingBox() {
            const squeeze = pressed ? PRESS : 0
            if (!aimed) {
                const w = HALF_W - squeeze, h = HALF_H - squeeze
                const cx = x + lagX, cy = y + lagY
                return [cx - w, cy - h, cx + w, cy + h]
            }
            const r = aimed.getBoundingClientRect()
            const c = clip?.getBoundingClientRect()
            const pad = FRAME_PAD - squeeze
            return [
                Math.max(r.left - pad, 3),
                Math.max(r.top - pad, c?.top ?? 0, 3),
                Math.min(r.right + pad, window.innerWidth - 3),
                Math.min(r.bottom + pad, c?.bottom ?? Infinity, window.innerHeight - 3),
            ].map(toPixel)
        }

        // Only touches the DOM: everything is measured before this runs
        function draw() {
            const [l, t, r, b] = frameBox
            const px = x + lagX, py = y + lagY

            // Each bar only blurs sideways: along its length it wouldn't show.
            // It widens over the path it just covered and fades to match.
            const smear = (d: number) => still ? 0 : clamp(d * BLUR, -BLUR_MAX_PX, BLUR_MAX_PX)
            const sx = smear(px - drawnX), sy = smear(py - drawnY)
            const wx = 1 + Math.abs(sx), wy = 1 + Math.abs(sy)
            drawnX = px
            drawnY = py
            blurring = sx !== 0 || sy !== 0

            const barAcross = py - sy / 2, barDown = px - sx / 2
            barL.style.transform = `translate(${l - BAR_GAP}px, ${barAcross}px) translateX(-100%) scaleY(${wy})`
            barR.style.transform = `translate(${r + BAR_GAP}px, ${barAcross}px) scaleY(${wy})`
            barT.style.transform = `translate(${barDown}px, ${t - BAR_GAP}px) translateY(-100%) scaleX(${wx})`
            barB.style.transform = `translate(${barDown}px, ${b + BAR_GAP}px) scaleX(${wx})`
            barL.style.opacity = barR.style.opacity = `${1 / Math.sqrt(wy)}`
            barT.style.opacity = barB.style.opacity = `${1 / Math.sqrt(wx)}`

            left.style.transform = `translate(${l}px, ${t}px)`
            right.style.transform = `translate(${r}px, ${t}px) translateX(-100%)`
            left.style.height = right.style.height = `${Math.max(b - t, 0).toFixed(2)}px`
            plus.style.transform = `translate(${px}px, ${py}px)`

            // Labels sit beside their bar, switching sides near the screen edge
            lat.style.translate = `0 ${py > latSize + 8 ? py - latSize : py + 9}px`
            lon.style.translate = `${px < window.innerWidth - lonSize - 8 ? px + 9 : px - lonSize}px 0`
        }

        function writeLabels() {
            lat.textContent = `${(home.lat - (y - window.innerHeight / 2) * DEG_PER_PX).toFixed(4)}° N`
            lon.textContent = `${(home.lon - (x - window.innerWidth / 2) * DEG_PER_PX).toFixed(4)}° W`
        }

        // The labels are monospaced, so their size only changes with the font
        function measureLabels() {
            writeLabels()
            latSize = lat.offsetHeight + 8
            lonSize = lon.offsetWidth + 8
        }

        // Call after changing what the brackets surround: carry on from where they are
        function springFromHere() {
            const to = restingBox()
            for (let i = 0; i < 4; i++) offset[i] = still ? 0 : frameBox[i] - to[i]
            schedule()
        }

        function setPressed(value: boolean) {
            if (value === pressed) return
            pressed = value
            springFromHere()
        }

        function setAim(el: Element | null) {
            if (el === aimed) return
            aimed?.removeAttribute('data-aim')
            el?.setAttribute('data-aim', '')
            aimed = el
            const scroller = el && scrollerOf(el)
            clip = scroller === document.scrollingElement ? null : scroller
            root.toggleAttribute('data-target', el !== null)
            springFromHere()
        }

        function refreshAim() {
            if (on) setAim(document.elementFromPoint(x, y)?.closest(CLICKABLE) ?? null)
        }

        function show() {
            if (!on) {
                // Appear in place rather than flying in from the last position
                on = true
                lagX = lagY = 0
                drawnX = x
                drawnY = y
                frameBox = restingBox()
                offset.fill(0)
            }
            root.toggleAttribute('data-on', true)
            html.toggleAttribute('data-reticle', true)
        }

        function hide() {
            stop()
            on = false
            setAim(null)
            root.removeAttribute('data-on')
        }

        function stop() {
            vx = vy = 0
            held.clear()
        }

        function moveByKeys(dt: number) {
            let dx = 0, dy = 0
            for (const code of held) {
                dx += KEYS[code][0]
                dy += KEYS[code][1]
            }
            dx = Math.sign(dx)
            dy = Math.sign(dy)
            const speed = SPEED * (fast ? 2.2 : 1) / (Math.hypot(dx, dy) || 1)
            const ease = 1 - Math.exp(-dt * 14)
            vx += (dx * speed - vx) * ease
            vy += (dy * speed - vy) * ease

            const w = window.innerWidth, h = window.innerHeight
            const nextY = y + vy * dt
            x = clamp(x + vx * dt, 0, w - 1)
            y = clamp(nextY, 0, h - 1)
            // Pushing against the top or bottom edge scrolls instead
            if (dy !== 0 && nextY !== y) scrollerOf(document.elementFromPoint(x, h / 2))?.scrollBy(0, vy * dt)
            if (held.size === 0 && Math.hypot(vx, vy) < 8) {
                stop()
                moveTo(toPixel(x), toPixel(y))
            }
        }

        // Input handlers only record what happened; all measuring and drawing is
        // done here, once per frame. Mouse moves arrive just before the frame
        // callback, so this doesn't add any delay.
        function schedule() {
            if (raf) return
            last = performance.now()
            raf = requestAnimationFrame(tick)
        }

        function tick(now: number) {
            raf = 0
            if (!on) return
            const ms = clamp(now - last, 4, 50)

            if (held.size > 0 || vx !== 0 || vy !== 0) moveByKeys(ms / 1000)

            const trail = Math.exp(-ms / SMOOTH_MS)
            lagX = Math.abs(lagX) < 0.05 ? 0 : lagX * trail
            lagY = Math.abs(lagY) < 0.05 ? 0 : lagY * trail

            refreshAim()
            const keep = Math.exp(-ms / 65)
            for (let i = 0; i < 4; i++) offset[i] = Math.abs(offset[i]) < 0.3 ? 0 : offset[i] * keep
            frameBox = restingBox().map((v, i) => v + offset[i])
            draw()

            if (x !== sentX || y !== sentY) {
                sentX = x
                sentY = y
                writeLabels()
                // Lets the contour field raise its hill under the reticle
                window.dispatchEvent(new CustomEvent('reticlemove', { detail: { x, y } }))
            }

            // Keep going while anything is moving, or framed and so might move
            if (aimed || held.size > 0 || vx !== 0 || vy !== 0 || lagX !== 0 || lagY !== 0 || blurring
                || offset.some(v => v !== 0)) {
                schedule()
                last = now
            }
        }

        const onPointerMove = (e: PointerEvent) => {
            if (e.pointerType !== 'mouse') return
            // Browsers re-send the same position when the page shifts under a
            // resting mouse; that shouldn't take over from the keyboard
            if (e.clientX === mouseX && e.clientY === mouseY) return
            mouseX = e.clientX
            mouseY = e.clientY
            stop()
            driving = false
            moveTo(mouseX, mouseY)
            show()
            schedule()
        }

        const onPointerDown = (e: PointerEvent) => {
            if (e.pointerType !== 'mouse') {
                hide()
                driving = false
            } else if (driving) {
                // A click lands at the real pointer, so bring the reticle there
                stop()
                driving = false
                mouseX = e.clientX
                mouseY = e.clientY
                moveTo(mouseX, mouseY)
                schedule()
            }
            if (e.pointerType === 'mouse') setPressed(true)
        }
        const release = () => setPressed(false)

        const onPointerLeave = (e: PointerEvent) => {
            if (e.pointerType !== 'mouse') return
            mouseX = mouseY = NaN
            if (!driving) hide()
        }

        const onKeyDown = (e: KeyboardEvent) => {
            fast = e.shiftKey
            if (e.ctrlKey || e.metaKey || e.altKey) {
                held.clear()     // leave browser shortcuts alone
                return
            }
            if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return

            if (e.code in KEYS) {
                e.preventDefault()
                held.add(e.code)
                driving = true
                show()
                schedule()
            } else if (e.key === 'Tab') {
                driving = false  // back to normal focus navigation
            } else if (driving && (e.key === 'Enter' || e.key === ' ')) {
                refreshAim()
                // Enter also clicks plain areas, e.g. outside the panel to close it
                const el = aimed ?? (e.key === 'Enter' ? document.elementFromPoint(x, y) : null)
                if (!(el instanceof HTMLElement)) return
                e.preventDefault()
                if (e.repeat) return
                setPressed(true)
                el.click()
            }
        }

        const onKeyUp = (e: KeyboardEvent) => {
            fast = e.shiftKey
            held.delete(e.code)
            release()
        }

        measureLabels()
        document.fonts.ready.then(measureLabels)

        const controller = new AbortController()
        const { signal } = controller
        window.addEventListener('pointermove', onPointerMove, { signal })
        window.addEventListener('pointerdown', onPointerDown, { signal, capture: true })
        html.addEventListener('pointerleave', onPointerLeave, { signal })
        window.addEventListener('keydown', onKeyDown, { signal })
        window.addEventListener('keyup', onKeyUp, { signal })
        window.addEventListener('pointerup', release, { signal })
        window.addEventListener('pointercancel', release, { signal })
        window.addEventListener('blur', () => { held.clear(); release() }, { signal })
        window.addEventListener('resize', measureLabels, { signal })
        // Content can move under a resting reticle
        for (const type of ['scroll', 'transitionend', 'animationend']) {
            document.addEventListener(type, () => { if (on) schedule() }, { signal, capture: true, passive: true })
        }

        return () => {
            controller.abort()
            hide()
            cancelAnimationFrame(raf)
            raf = 0
            html.removeAttribute('data-reticle')
        }
    }, [])

    return (
        <div ref={rootRef} className={styles.reticle} aria-hidden="true">
            <div data-part className={styles.barX} />
            <div data-part className={styles.barY} />
            <div data-part className={styles.barX} />
            <div data-part className={styles.barY} />
            <div data-part className={styles.left} />
            <div data-part className={styles.right} />
            <div ref={plusRef} className={styles.plus} />
            <span ref={latRef} className={styles.lat} />
            <span ref={lonRef} className={styles.lon} />
        </div>
    )
}
