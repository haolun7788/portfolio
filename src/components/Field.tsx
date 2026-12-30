import { useEffect, useRef } from 'react'
import { addNoise } from '../lib/noise'
import styles from './Field.module.css'

// Animated topographic contour map, drawn with marching squares over a
// slowly drifting noise field. The reticle raises a soft hill in the terrain.

const CELL = 14          // grid spacing in CSS px
const SCALE = 0.0034     // noise frequency
const SPEED = 0.00004    // field drift per ms
const LEVELS = 20        // number of contour lines
const LEVEL_MIN = 0.3
const LEVEL_STEP = 0.45 / LEVELS
// The drift alone is slow enough for ~30fps, which saves battery. While the
// hill is moving, every display frame is drawn. Frame cap
const IDLE_FRAME_MS = 60
const HILL_RADIUS = 190

// Edges: 0 top, 1 right, 2 bottom, 3 left. Cases indexed by corner bits
// tl=8 tr=4 br=2 bl=1.
const SEGMENTS: number[][] = [
    [], [3, 2], [2, 1], [3, 1], [0, 1], [3, 0, 2, 1], [0, 2], [3, 0],
    [3, 0], [0, 2], [0, 1, 3, 2], [0, 1], [3, 1], [2, 1], [3, 2], [],
]

export default function Field() {
    const ref = useRef<HTMLCanvasElement>(null)

    useEffect(() => {
        const canvas = ref.current!
        const ctx = canvas.getContext('2d')!
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches

        let w = 0, h = 0, cols = 0, rows = 0
        let values = new Float32Array(0), hillX = new Float32Array(0)
        let line = '', strong = ''
        let t = Math.random() * 100
        let raf = 0, last = 0, acc = 0, redraw = 0
        const mouse = { x: 0, y: 0, tx: 0, ty: 0, s: 0, ts: 0 }

        function readColors() {
            const cs = getComputedStyle(document.documentElement)
            line = cs.getPropertyValue('--contour').trim()
            strong = cs.getPropertyValue('--contour-strong').trim()
        }

        function resize() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2)
            w = window.innerWidth
            h = window.innerHeight
            canvas.width = w * dpr
            canvas.height = h * dpr
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            cols = Math.ceil(w / CELL) + 1
            rows = Math.ceil(h / CELL) + 1
            values = new Float32Array(cols * rows)
            hillX = new Float32Array(cols)
        }

        function sample() {
            values.fill(0)
            addNoise(values, cols, rows, CELL * SCALE, 0, 0, t, 0.7)
            addNoise(values, cols, rows, CELL * SCALE * 2.4, 31, 17, t * 1.3, 0.3)
            if (mouse.s <= 0.002) return

            // A Gaussian is the product of its x and y parts
            const r2 = 2 * HILL_RADIUS * HILL_RADIUS
            for (let i = 0; i < cols; i++) {
                const dx = i * CELL - mouse.x
                hillX[i] = Math.exp(-dx * dx / r2)
            }
            for (let j = 0; j < rows; j++) {
                const dy = j * CELL - mouse.y
                const height = mouse.s * 0.16 * Math.exp(-dy * dy / r2)
                if (height < 1e-5) continue
                for (let i = 0, o = j * cols; i < cols; i++, o++) values[o] += height * hillX[i]
            }
        }

        function draw() {
            ctx.clearRect(0, 0, w, h)
            const px = [0, 0, 0, 0], py = [0, 0, 0, 0]
            const minorPath = new Path2D(), majorPath = new Path2D()

            for (let j = 0; j < rows - 1; j++) {
                const y0 = j * CELL
                for (let i = 0; i < cols - 1; i++) {
                    const o = j * cols + i
                    const a = values[o], b = values[o + 1]
                    const c = values[o + cols + 1], d = values[o + cols]

                    // Only visit the levels that actually pass through this cell
                    const from = Math.max(Math.floor((Math.min(a, b, c, d) - LEVEL_MIN) / LEVEL_STEP), 0)
                    const to = Math.min(Math.floor((Math.max(a, b, c, d) - LEVEL_MIN) / LEVEL_STEP), LEVELS - 1)
                    for (let k = from; k <= to; k++) {
                        const lvl = LEVEL_MIN + k * LEVEL_STEP
                        const idx = (a > lvl ? 8 : 0) | (b > lvl ? 4 : 0) | (c > lvl ? 2 : 0) | (d > lvl ? 1 : 0)
                        if (idx === 0 || idx === 15) continue

                        const x0 = i * CELL
                        px[0] = x0 + CELL * (lvl - a) / (b - a); py[0] = y0
                        px[1] = x0 + CELL; py[1] = y0 + CELL * (lvl - b) / (c - b)
                        px[2] = x0 + CELL * (lvl - d) / (c - d); py[2] = y0 + CELL
                        px[3] = x0; py[3] = y0 + CELL * (lvl - a) / (d - a)

                        const path = k % 5 === 0 ? majorPath : minorPath
                        const seg = SEGMENTS[idx]
                        for (let s = 0; s < seg.length; s += 2) {
                            path.moveTo(px[seg[s]], py[seg[s]])
                            path.lineTo(px[seg[s + 1]], py[seg[s + 1]])
                        }
                    }
                }
            }

            ctx.strokeStyle = line
            ctx.lineWidth = 0.6
            ctx.stroke(minorPath)
            ctx.strokeStyle = strong
            ctx.lineWidth = 1
            ctx.stroke(majorPath)
        }

        // Is the hill still sliding, rising or sinking?
        const hillMoving = () =>
            Math.abs(mouse.ts - mouse.s) > 0.005
            || (mouse.s > 0.002 && Math.abs(mouse.tx - mouse.x) + Math.abs(mouse.ty - mouse.y) > 0.3)

        function frame(now: number) {
            raf = requestAnimationFrame(frame)
            acc += Math.min(now - last, 100)
            last = now
            if (acc < IDLE_FRAME_MS && !hillMoving()) return

            t += SPEED * acc
            // Eased by elapsed time, so it moves the same at any frame rate
            const follow = 1 - Math.exp(-acc / 530), rise = 1 - Math.exp(-acc / 1080)
            acc = 0
            mouse.x += (mouse.tx - mouse.x) * follow
            mouse.y += (mouse.ty - mouse.y) * follow
            mouse.s += (mouse.ts - mouse.s) * rise
            // Redraw just after this frame is painted, so the map never holds up
            // the reticle; it appears one frame later, which is imperceptible
            clearTimeout(redraw)
            redraw = setTimeout(render)
        }

        function start() {
            cancelAnimationFrame(raf)
            last = performance.now()
            raf = requestAnimationFrame(frame)
        }

        function render() {
            sample()
            draw()
        }

        // Sent by Reticle, whether it is moved by mouse or keyboard
        const onMove = (e: Event) => {
            const { x, y } = (e as CustomEvent<{ x: number, y: number }>).detail
            if (mouse.ts === 0 && mouse.s < 0.01) {
                mouse.x = x
                mouse.y = y
            }
            mouse.tx = x
            mouse.ty = y
            mouse.ts = 1
        }
        const onLeave = () => { mouse.ts = 0 }
        const onResize = () => { resize(); render() }
        const onVisibility = () => {
            if (document.hidden) cancelAnimationFrame(raf)
            else if (!still) start()
        }

        const observer = new MutationObserver(() => { readColors(); render() })
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

        readColors()
        resize()
        render()

        window.addEventListener('resize', onResize)
        if (!still) {
            window.addEventListener('reticlemove', onMove)
            document.documentElement.addEventListener('pointerleave', onLeave)
            document.addEventListener('visibilitychange', onVisibility)
            start()
        }

        return () => {
            cancelAnimationFrame(raf)
            clearTimeout(redraw)
            observer.disconnect()
            window.removeEventListener('resize', onResize)
            window.removeEventListener('reticlemove', onMove)
            document.documentElement.removeEventListener('pointerleave', onLeave)
            document.removeEventListener('visibilitychange', onVisibility)
        }
    }, [])

    return <canvas ref={ref} className={styles.field} aria-hidden="true" />
}
