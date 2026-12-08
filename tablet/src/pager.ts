// Seitenwechsel per Wischen: eigener Touch-Handler. Finger folgt 1:1 (translate3d), Gummiband am Rand,
// Einrasten als CSS-Übergang mit leichtem Überschwingen (läuft im Compositor, nicht in JS).
// Alle Seiten bleiben sichtbar (nur außerhalb des Bildschirms verschoben): am Fire gemessen ~30 ms statt ~200 ms
// Raster pro Wechsel, weil die Ebenen und ihre Kacheln erhalten bleiben.
import { emit, clamp } from './util'

const EASE = 'cubic-bezier(.18,.95,.3,1.06)'
let pages: HTMLElement[] = []
let ind: HTMLElement, tabs: HTMLElement[] = [], tabW = 0
let cur = 0, W = 1280, settling = 0
export const current = () => cur

function place(el: HTMLElement, x: number) { el.style.transform = 'translate3d(' + Math.round(x) + 'px,0,0)' }
function setInd(pos: number, ms: number) {
  ind.style.transition = ms ? 'transform ' + ms + 'ms ' + EASE : 'none'
  ind.style.transform = 'translate3d(' + (pos * tabW).toFixed(1) + 'px,0,0)'
}
function markTabs(i: number) { tabs.forEach((t, k) => t.classList.toggle('on', k === i)) }

// Seiten sind dauerhaft eigene Ebenen (will-change im CSS), auch außerhalb des Bildschirms sichtbar gelassen.
function prep(list: number[]) {
  list.forEach(i => { pages[i].style.transition = 'none' })
}
function rest() {
  clearTimeout(settling); settling = 0
  pages.forEach((p, i) => {
    if (p.style.transition !== 'none') p.style.transition = 'none'
    place(p, i === cur ? 0 : (i < cur ? -W : W))
  })
  ind.style.transition = 'none'
  emit('page', cur)
}

// Zur Seite i (aus beliebiger Lage). from = aktuelle Bruch-Position (beim Loslassen), ms = Dauer.
function animate(target: number, from: number, ms: number) {
  const old = cur
  cur = target
  markTabs(target)
  const vis: number[] = [], to: number[] = []
  if (Math.abs(target - from) <= 1.01) {
    for (let i = 0; i < pages.length; i++) if (Math.abs(i - from) < 1 || i === target) vis.push(i)
    prep(vis)
    vis.forEach(i => { place(pages[i], (i - from) * W); to.push((i - target) * W) })
  } else {
    // Weiter Sprung (Tab-Leiste): Ziel kommt wie ein direkter Nachbar herein
    const sign = target > from ? 1 : -1
    vis.push(old, target); prep(vis)
    place(pages[old], (old - from) * W); place(pages[target], sign * W)
    to.push(-sign * W, 0)
  }
  void pages[target].offsetWidth
  const tr = 'transform ' + ms + 'ms ' + EASE
  vis.forEach((i, k) => { pages[i].style.transition = tr; place(pages[i], to[k]) })
  setInd(target, ms)
  clearTimeout(settling)
  settling = window.setTimeout(rest, ms + 60)
  if (target !== old) emit('pageStart', target)
}

export function go(i: number) {
  i = clamp(i, 0, pages.length - 1)
  if (i === cur && !settling) return
  animate(i, cur, 360)
}

export function initPager(root: HTMLElement, bar: HTMLElement) {
  pages = Array.prototype.slice.call(root.children)
  ind = bar.querySelector('.tab-ind') as HTMLElement
  tabs = Array.prototype.slice.call(bar.querySelectorAll('button[data-i]'))
  W = window.innerWidth
  tabW = tabs[0] ? tabs[0].offsetWidth : 0
  bar.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('button[data-i]')
    if (b) go(+(b.getAttribute('data-i') || 0))
  })
  markTabs(0); rest(); setInd(0, 0)

  let x0 = 0, y0 = 0, axis = '', id = -1, lastX = 0, lastT = 0, vx = 0, posF = 0, raf = 0, active = false
  const frame = () => {
    raf = 0
    for (let i = 0; i < pages.length; i++) if (Math.abs(i - posF) < 1.001 || i === cur) place(pages[i], (i - posF) * W)
    setInd(posF, 0)
  }
  root.addEventListener('touchstart', ev => {
    if (ev.touches.length !== 1) { active = false; return }
    const t = ev.touches[0]
    const tg = ev.target as HTMLElement
    const edge = t.clientX < 36 || t.clientX > W - 36
    active = edge || !tg.closest('[data-noswipe]')
    if (!active) return
    id = t.identifier; x0 = lastX = t.clientX; y0 = t.clientY; lastT = ev.timeStamp; vx = 0; axis = ''
  }, { passive: true })
  root.addEventListener('touchmove', ev => {
    if (!active) return
    let t: Touch | null = null
    for (let k = 0; k < ev.changedTouches.length; k++) if (ev.changedTouches[k].identifier === id) t = ev.changedTouches[k]
    if (!t) return
    const dx = t.clientX - x0, dy = t.clientY - y0
    if (!axis) {
      if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return
      axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y'
      if (axis === 'x') {
        if (settling) { clearTimeout(settling); settling = 0 }
        x0 = t.clientX - (dx > 0 ? 1 : -1); lastX = t.clientX
        prep([cur - 1, cur, cur + 1].filter(i => i >= 0 && i < pages.length))
        document.body.classList.add('swiping')
      }
    }
    if (axis !== 'x') return
    ev.preventDefault()
    const dt = Math.max(1, ev.timeStamp - lastT)
    vx = vx * 0.4 + ((t.clientX - lastX) / dt) * 0.6
    lastX = t.clientX; lastT = ev.timeStamp
    let off = t.clientX - x0
    if ((cur === 0 && off > 0) || (cur === pages.length - 1 && off < 0)) off = off / (1 + Math.abs(off) / 220) * 0.55
    posF = cur - off / W
    if (!raf) raf = requestAnimationFrame(frame)
  }, { passive: false })
  const end = () => {
    if (!active) return
    active = false
    if (axis !== 'x') return
    document.body.classList.remove('swiping')
    if (raf) { cancelAnimationFrame(raf); raf = 0; frame() }
    const moved = posF - cur            // > 0: Richtung nächste Seite
    let target = cur
    if (vx < -0.35) target = cur + 1        // schneller Wisch nach links
    else if (vx > 0.35) target = cur - 1
    else if (moved > 0.22) target = cur + 1
    else if (moved < -0.22) target = cur - 1
    target = clamp(target, 0, pages.length - 1)
    const remain = Math.abs(target - posF)
    const ms = Math.round(clamp(Math.abs(vx) > 0.5 ? remain * W / Math.abs(vx) * 1.6 : 260 + remain * 180, 200, 420))
    animate(target, posF, ms)
  }
  root.addEventListener('touchend', end, { passive: true })
  root.addEventListener('touchcancel', end, { passive: true })
}
