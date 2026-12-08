// Fast schwarzer Fels als Hintergrund: einmal per Canvas berechnet (Wertrauschen + Licht von oben links),
// als JPEG im localStorage gemerkt. Danach nur noch ein statisches Bild, kein Shader, kein Neuzeichnen.
const KEY = 'jimmy-tablet-rock-v2'

function make(): string {
  const W = 480, H = 300
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d') as CanvasRenderingContext2D
  // Gitter-Zufall (fester Seed, damit es immer gleich aussieht)
  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  const N = 64, grid = new Float32Array(N * N)
  for (let i = 0; i < N * N; i++) grid[i] = rnd()
  const sm = (t: number) => t * t * (3 - 2 * t)
  const vn = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi)
    const a = grid[(yi & 63) * N + (xi & 63)], b = grid[(yi & 63) * N + ((xi + 1) & 63)]
    const cc = grid[((yi + 1) & 63) * N + (xi & 63)], d = grid[((yi + 1) & 63) * N + ((xi + 1) & 63)]
    return a + (b - a) * xf + (cc - a) * yf + (a - b - cc + d) * xf * yf
  }
  const h = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / 60, v = y / 60
    let s = 0, amp = 0.55, f = 1
    for (let o = 0; o < 5; o++) { const n = vn(u * f + o * 13.1, v * f * 1.15 + o * 7.7); s += amp * (o < 2 ? n : 1 - Math.abs(2 * n - 1)); amp *= 0.5; f *= 2.03 }
    h[y * W + x] = s
  }
  const img = g.createImageData(W, H), p = img.data
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x
    const dx = h[i] - h[y * W + (x > 0 ? x - 1 : x)], dy = h[i] - h[(y > 0 ? y - 1 : y) * W + x]
    const lit = Math.max(-1, Math.min(1, (dx * 0.8 + dy * 1.1) * 9))
    const vx = x / W - 0.38, vy = y / H - 0.12
    const vig = Math.max(0, 1 - Math.sqrt(vx * vx * 0.9 + vy * vy * 1.6) * 1.15)
    const base = 7 + h[i] * 7 + lit * 5.5 + vig * 9
    const k = Math.max(0, base)
    p[i * 4] = k * 0.93; p[i * 4 + 1] = k * 0.99; p[i * 4 + 2] = k * 1.1 + vig * 2; p[i * 4 + 3] = 255
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.86)
}

export function paintRock() {
  let url: string | null = null
  try { url = localStorage.getItem(KEY) } catch (e) { /* egal */ }
  if (!url) {
    try { url = make(); localStorage.setItem(KEY, url) } catch (e) { /* ohne Speicher halt jedes Mal */ }
  }
  if (url) document.documentElement.style.setProperty('--rock', 'url("' + url + '")')
}
