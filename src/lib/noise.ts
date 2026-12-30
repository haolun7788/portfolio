// Smooth 3D value noise in [0, 1]. The third axis is used as time so the
// field drifts instead of jumping between frames.

const perm = new Uint8Array(512)
{
    const p = Array.from({ length: 256 }, (_, i) => i)
    for (let i = 255; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[p[i], p[j]] = [p[j], p[i]]
    }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255]
}

const hash = (x: number, y: number, z: number) =>
    perm[perm[perm[x & 255] + (y & 255)] + (z & 255)] / 255

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

// Adds amp * noise(x + offX, y + offY, z) to every point of a cols x rows grid
// whose points are `step` apart in noise space. Neighbouring points share the
// same few lattice values, so those are blended once per frame and once per row
// instead of from scratch at every point.
let lattice = new Float32Array(0)

export function addNoise(
    out: Float32Array, cols: number, rows: number, step: number,
    offX: number, offY: number, z: number, amp: number,
) {
    const zi = Math.floor(z), w = fade(z - zi)
    const x0 = Math.floor(offX)
    const latticeCols = Math.floor((cols - 1) * step + offX) - x0 + 2
    if (lattice.length < latticeCols * 2) lattice = new Float32Array(latticeCols * 2)
    const top = lattice.subarray(0, latticeCols), bottom = lattice.subarray(latticeCols, latticeCols * 2)
    let loaded = NaN

    for (let j = 0; j < rows; j++) {
        const y = j * step + offY
        const yi = Math.floor(y), v = fade(y - yi)
        if (yi !== loaded) {
            for (let i = 0; i < latticeCols; i++) {
                top[i] = lerp(hash(x0 + i, yi, zi), hash(x0 + i, yi, zi + 1), w)
                bottom[i] = lerp(hash(x0 + i, yi + 1, zi), hash(x0 + i, yi + 1, zi + 1), w)
            }
            loaded = yi
        }

        let cell = -1, left = 0, right = 0
        for (let i = 0, o = j * cols; i < cols; i++, o++) {
            const x = i * step + offX - x0
            const xi = Math.floor(x)
            if (xi !== cell) {
                left = lerp(top[xi], bottom[xi], v)
                right = lerp(top[xi + 1], bottom[xi + 1], v)
                cell = xi
            }
            out[o] += amp * lerp(left, right, fade(x - xi))
        }
    }
}
