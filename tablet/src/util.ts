// Kleine Hilfen + gemeinsame Daten (kein Framework). Ziel Chrome 84: nichts Neueres als ES2019.
export const $ = (s: string, root: ParentNode = document) => root.querySelector(s) as HTMLElement
export const $$ = (s: string, root: ParentNode = document) => Array.prototype.slice.call(root.querySelectorAll(s)) as HTMLElement[]
export const esc = (s: unknown) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
export const pad = (n: number) => (n < 10 ? '0' : '') + n
export const ymd = (d: Date) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
export const mins = (hhmm: string) => { const p = String(hhmm || '0:0').split(':'); return +p[0] * 60 + +p[1] }
export const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
export const addDays = (s: string, n: number) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d) }
export const today = () => ymd(new Date())
export const hm = (d: Date) => pad(d.getHours()) + ':' + pad(d.getMinutes())
export const dur = (m: number) => m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : Math.max(0, m) + ' min'
export const fmtDate = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
export const fmtShort = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })
export const dateOf = (s: string) => new Date(s + 'T12:00:00')
export function setText(el: HTMLElement | null, t: string) { if (el && el.textContent !== t) el.textContent = t }
export function setHTML(el: HTMLElement | null, h: string) { if (el && (el as any)._h !== h) { (el as any)._h = h; el.innerHTML = h } }
export const clamp = (v: number, a: number, b: number) => v < a ? a : v > b ? b : v

// Kategorien wie in der Handy-App (v5): Block-Kategorie (API) → Farbschlüssel (CSS data-cat)
export const BLOCK_CAT: Record<string, string> = { schule: 'schule', schlafen: 'schlafen', projekte: 'projekte', sport: 'gym', essen: 'essen', freizeit: 'privat', sonstiges: 'sonst' }
export const TODO_CAT: Record<string, string> = { schule: 'schule', projekte: 'projekte', privat: 'privat' }
export const CATN: Record<string, string> = { schule: 'Schule', schlafen: 'Schlafen', essen: 'Essen', gym: 'Sport', projekte: 'Projekte', privat: 'Privat', sonst: 'Sonstiges' }
export const CATRGB: Record<string, string> = { ice: '156,220,255', schule: '128,142,255', schlafen: '104,118,168', essen: '236,178,112', gym: '126,214,170', projekte: '196,156,255', privat: '255,152,170', sonst: '178,172,162' }
export const bcat = (c: string) => BLOCK_CAT[c] || 'sonst'
export const tcat = (c: string) => TODO_CAT[c] || 'sonst'

// Dünne Linien-Icons (24er Raster, wie app/src)
const sv = (d: string, w = 1.6) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'
export const ICO = {
  jimmy: sv('<circle cx="12" cy="12" r="7.5"/><path d="M8.6 9.6a4.2 4.2 0 0 1 4.6-2.1" opacity=".7"/>'),
  day: sv('<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>'),
  todo: sv('<path d="M4.5 7.2l1.6 1.6 3-3.2M4.5 15.2l1.6 1.6 3-3.2M12.5 7.5h7M12.5 15.5h7"/>'),
  room: sv('<path d="M3.5 10.5 12 4l8.5 6.5V20h-17z"/><path d="M9.5 20v-5.5h5V20"/>'),
  ck: sv('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 2.4),
  mic: sv('<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>'),
  moon: sv('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>', 1.5),
  bolt: sv('<path d="M13 3 5.5 13.5H12L11 21l7.5-10.5H12z"/>', 1.5),
  batt: sv('<rect x="3" y="7.5" width="16" height="9" rx="2.5"/><path d="M21 10.5v3"/>', 1.5),
  cloud: sv('<path d="M7 18.5h10a4 4 0 0 0 .6-8 5.5 5.5 0 0 0-10.6 1.4A3.4 3.4 0 0 0 7 18.5Z"/>', 1.5),
  sun: sv('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>', 1.5),
  rain: sv('<path d="M7 15.5h10a4 4 0 0 0 .6-8 5.5 5.5 0 0 0-10.6 1.4A3.4 3.4 0 0 0 7 15.5Z"/><path d="M8.5 18.5l-1 2M12.5 18.5l-1 2M16.5 18.5l-1 2"/>', 1.5),
  snow: sv('<path d="M7 14.5h10a4 4 0 0 0 .6-8 5.5 5.5 0 0 0-10.6 1.4A3.4 3.4 0 0 0 7 14.5Z"/><path d="M8.5 18.5h.01M12 20h.01M15.5 18.5h.01"/>', 2.2),
  book: sv('<path d="M4.5 5.5c2.6-1 5.1-1 7.5.5 2.4-1.5 4.9-1.5 7.5-.5v13c-2.6-1-5.1-1-7.5.5-2.4-1.5-4.9-1.5-7.5-.5z"/><path d="M12 6v13"/>', 1.5),
  mail: sv('<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="m4.5 7.5 7.5 6 7.5-6"/>', 1.5),
  claude: sv('<path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.4-4.4A7.5 7.5 0 1 1 20 11.5Z"/>'),
  next: sv('<path d="M9 5l7 7-7 7"/>', 2),
  close: sv('<path d="M6 6l12 12M18 6 6 18"/>', 1.8),
  power: sv('<path d="M12 3.5v8"/><path d="M7 6.5a7.5 7.5 0 1 0 10 0"/>', 1.7),
  light: sv('<path d="M9 17.5h6M10 20.5h4"/><path d="M12 3.5a6 6 0 0 0-3.5 10.9V16h7v-1.6A6 6 0 0 0 12 3.5Z"/>', 1.5),
  reset: sv('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>', 1.6),
}

// Mini-Ereignisbus zwischen den Seiten
type Fn = (a?: any) => void
const bus: Record<string, Fn[]> = {}
export const on = (ev: string, f: Fn) => { (bus[ev] = bus[ev] || []).push(f) }
export const emit = (ev: string, a?: any) => { (bus[ev] || []).forEach(f => { try { f(a) } catch (e) { console.error(e) } }) }

// Die Hülle (nur wenn da)
export const Panel: any = (window as any).JimmyPanel || null
export function panelInfo(): { battery: number; charging: boolean; admin: boolean } | null {
  try { return Panel && Panel.info ? JSON.parse(Panel.info()) : null } catch (e) { return null }
}
let curBright = -2
export function brightness(v: number) {
  if (v === curBright) return
  curBright = v
  try { if (Panel && Panel.setBrightness) Panel.setBrightness(v) } catch (e) { /* egal */ }
}

export function store(k: string, v?: string | null): string | null {
  try {
    if (v === undefined) return localStorage.getItem('jimmy-tablet-' + k)
    if (v === null) localStorage.removeItem('jimmy-tablet-' + k); else localStorage.setItem('jimmy-tablet-' + k, v)
  } catch (e) { /* privat */ }
  return null
}
