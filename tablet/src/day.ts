// Seite „Tag“: ganzer Tag als senkrechte Zeitachse (Blöcke in Kategoriefarbe, Jetzt-Linie),
// rechts „Jetzt“ mit Fortschrittsring und die Schulstunden des Tages. Umschalter Heute/Morgen.
import { D, Block, Lesson, ensureDay } from './data'
import { $, esc, setHTML, mins, nowMin, today, addDays, dateOf, fmtDate, dur, bcat, CATN, on, clamp } from './util'

let which = 0                   // 0 = heute, 1 = morgen

const dateFor = () => which ? addDays(today(), 1) : today()

function lanes(bl: Block[]) {
  // Überlappende Blöcke nebeneinander (selten)
  const out: { b: Block; lane: number; of: number }[] = []
  let group: { b: Block; lane: number; of: number }[] = [], groupEnd = -1
  const flush = () => { const n = group.reduce((m, g) => Math.max(m, g.lane + 1), 1); group.forEach(g => g.of = n); group = [] }
  bl.forEach(b => {
    const s = mins(b.start)
    if (s >= groupEnd) { flush(); groupEnd = -1 }
    const used = group.filter(g => mins(g.b.end) > s).map(g => g.lane)
    let lane = 0; while (used.indexOf(lane) >= 0) lane++
    const it = { b, lane, of: 1 }; group.push(it); out.push(it)
    groupEnd = Math.max(groupEnd, mins(b.end) || 1440)
  })
  flush()
  return out
}

// Ganzer Wachtag ohne Scrollen (am Fire kostete eine scrollbare Zeitachse beim Hereinwischen ~250 ms Raster):
// Bereich = erster bis letzter Nicht-Schlaf-Block (mind. 6–22 Uhr), Schlaf nur als schmale Kappe oben/unten.
function renderTimeline() {
  const date = dateFor(), day = D.days[date]
  const inner = $('#tlIn')
  if (!day) { setHTML(inner, '<div class="tl-load">Lädt …</div>'); return }
  const bl = day.blocks.slice().sort((a, b) => mins(a.start) - mins(b.start))
  const awake = bl.filter(b => b.category !== 'schlafen')
  const n = nowMin()
  let from = 6 * 60, to = 22 * 60
  awake.forEach(b => { from = Math.min(from, mins(b.start)); to = Math.max(to, mins(b.end) || 1440) })
  if (!which) { from = Math.min(from, n); to = Math.max(to, Math.min(1440, n + 30)) }
  from = Math.floor(from / 60) * 60; to = Math.min(1440, Math.ceil(to / 60) * 60)
  const H = inner.clientHeight || 600
  const ppm = H / (to - from)
  const y = (m: number) => (clamp(m, from, to) - from) * ppm
  let h = ''
  const step = (to - from) / 60 > 14 ? 2 : 1
  for (let i = from / 60; i <= to / 60; i += step) h += '<div class="tl-h" style="top:' + Math.round(y(i * 60)) + 'px"><span>' + (i < 10 ? '0' : '') + (i % 24) + ':00</span></div>'
  lanes(bl).forEach(({ b, lane, of }) => {
    const s = mins(b.start), e = mins(b.end) || 1440
    if (e <= from || s >= to) return
    const top = y(s), hgt = Math.max(20, y(e) - top - 3)
    const past = !which && e <= n, cur = !which && s <= n && n < e
    const small = hgt < 44, tiny = hgt < 26
    const w = 100 / of
    h += '<div class="blk' + (past ? ' past' : '') + (cur ? ' cur' : '') + (small ? ' sm' : '') + (tiny ? ' xs' : '') + (b.done ? ' done' : '') + '" data-cat="' + bcat(b.category) + '" style="top:' + Math.round(top) + 'px;height:' + Math.round(hgt) + 'px;left:' + (lane * w) + '%;width:calc(' + w + '% - 8px)">' +
      '<b>' + esc(b.title) + '</b><span>' + b.start + ' – ' + b.end + (small ? '' : ' · ' + dur(e - s)) + '</span>' +
      (b.note && hgt >= 70 ? '<em>' + esc(b.note) + '</em>' : '') + '</div>'
  })
  if (!which && n >= from && n <= to) h += '<div class="tl-now" style="top:' + Math.round(y(n)) + 'px"><i></i><span>' + pad2(n) + '</span></div>'
  setHTML(inner, h)
}
const pad2 = (m: number) => { const h = Math.floor(m / 60), mm = m % 60; return (h < 10 ? '0' : '') + h + ':' + (mm < 10 ? '0' : '') + mm }

function ring(p: number) {
  const C = 2 * Math.PI * 34
  return '<svg class="ring" viewBox="0 0 80 80"><circle class="trk" cx="40" cy="40" r="34"/><circle class="val" cx="40" cy="40" r="34" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + (C * (1 - p)).toFixed(1) + '"/></svg>'
}

function renderSide() {
  const date = dateFor(), day = D.days[date]
  const nowEl = $('#nowCard')
  const bl = day ? day.blocks.slice().sort((a, b) => mins(a.start) - mins(b.start)) : []
  const n = which ? -1 : nowMin()
  const cur = bl.filter(b => mins(b.start) <= n && n < (mins(b.end) || 1440) && !b.done)[0]
  const up = bl.filter(b => mins(b.start) > n).slice(0, 3)
  let h = ''
  if (!day) h = '<div class="k">' + (which ? 'Morgen' : 'Jetzt') + '</div><div class="tt">Lädt …</div>'
  else if (cur) {
    const s = mins(cur.start), e = mins(cur.end) || 1440, p = clamp((n - s) / Math.max(1, e - s), 0, 1)
    nowEl.setAttribute('data-cat', bcat(cur.category))
    h = '<div class="now-top">' + ring(p) + '<div><div class="k">Jetzt · ' + CATN[bcat(cur.category)] + '</div><div class="tt">' + esc(cur.title) + '</div>' +
      '<div class="meta">' + cur.start + ' – ' + cur.end + ' · noch <b>' + dur(e - n) + '</b></div></div></div>'
  } else {
    nowEl.setAttribute('data-cat', 'ice')
    const first = up[0]
    h = '<div class="k">' + (which ? 'Morgen' : 'Jetzt') + '</div><div class="tt">' + (which ? (first ? 'Los um ' + first.start : 'Nichts geplant') : 'Frei') + '</div>' +
      '<div class="meta">' + (which ? bl.length + ' Blöcke' : first ? 'bis ' + first.start + ' · noch <b>' + dur(mins(first.start) - n) + '</b>' : 'heute nichts mehr geplant') + '</div>'
  }
  if (day) h += '<ol class="upn">' + (up.length ? up.map(b => '<li data-cat="' + bcat(b.category) + '"><i></i><span class="at">' + b.start + '</span><span class="nm">' + esc(b.title) + '</span><span class="tl2">' + dur((mins(b.end) || 1440) - mins(b.start)) + '</span></li>').join('')
    : '<li class="none">Danach nichts mehr.</li>') + '</ol>'
  setHTML(nowEl, h)

  // Schule
  const sd = D.school[date]
  let s = '<div class="k">Schule ' + (which ? 'morgen' : 'heute') + '</div>'
  if (!sd) s += '<div class="quiet">Lädt …</div>'
  else if (sd.holiday || !sd.lessons || !sd.lessons.length) s += '<div class="quiet">' + esc(sd.holiday || 'Keine Schule') + '</div>'
  else {
    const ls = spans(sd.lessons)
    s += '<ul class="les">' + ls.map(l => {
      const curL = !which && mins(l.start) <= n && n < mins(l.end), past = !which && mins(l.end) <= n
      const m = l.l.mark || ''
      const tag = m === 'entfall' ? '<em class="tg x">Entfall</em>' : m === 'vertretung' ? '<em class="tg v">Vertr.</em>' : m === 'ka' ? '<em class="tg ka">KA</em>' : m === 'test' ? '<em class="tg ka">Test</em>' : ''
      return '<li class="' + (curL ? 'cur' : '') + (past ? ' past' : '') + (m === 'entfall' ? ' x' : '') + '"><span class="p">' + (l.from === l.to ? l.from : l.from + '–' + l.to) + '</span><span class="sj">' + esc(l.l.subject) + tag + '</span><span class="tm">' + l.start + (l.l.room ? ' · ' + esc(l.l.room) : '') + '</span></li>'
    }).join('') + '</ul>'
  }
  setHTML($('#lessonCard'), s)
  const dd = dateOf(date)
  setHTML($('#dayDate'), fmtDate.format(dd))
}

type Span = { from: number; to: number; start: string; end: string; l: Lesson }
export function spans(ls: Lesson[]): Span[] {
  const out: Span[] = []
  ls.slice().sort((a, b) => a.period - b.period).forEach(l => {
    const last = out[out.length - 1]
    if (last && last.l.subject === l.subject && last.to + 1 === l.period && (last.l.mark || null) === (l.mark || null)) { last.to = l.period; last.end = l.end }
    else out.push({ from: l.period, to: l.period, start: l.start, end: l.end, l })
  })
  return out
}

export function renderDayPage() { renderTimeline(); renderSide() }

export function initDay() {
  const seg = $('#daySeg')
  seg.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('button[data-d]')
    if (!b) return
    which = +(b.getAttribute('data-d') || 0)
    seg.classList.toggle('r', which === 1)
    Array.prototype.forEach.call(seg.querySelectorAll('button'), (x: HTMLElement) => x.classList.toggle('on', x === b))
    if (which) ensureDay(dateFor())
    renderDayPage()
  })
  on('data', renderDayPage)
  on('minute', renderDayPage)
  
}
