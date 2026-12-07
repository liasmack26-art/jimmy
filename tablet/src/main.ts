// Jimmy Wand-/Bett-Panel (Fire HD 10, Chromium 84). Kein Framework, kein Dauer-Neuzeichnen:
// Uhr und Fortschritt einmal pro Minute, Daten alle 60 s, DOM nur bei geänderten Daten neu.
import './style.css'

type Block = { id: number; date: string; start: string; end: string; title: string; category: string; note: string | null; done: boolean }
type Day = { date: string; blocks: Block[] }
type Lesson = { period: number; start: string; end: string; subject: string; room?: string; teacher?: string; mark?: string | null; note?: string | null; original?: { subject?: string; teacher?: string; room?: string } | null }
type SchoolDay = { date: string; holiday: string | null; lessons: Lesson[]; changes?: Lesson[] }
type Exam = { id: number; date: string; subject: string; days_left: number; readiness: number }
type Todo = { id: number; text: string; category: string; priority: number; due: string | null; done: boolean }

const API = new URL('../api/', location.href).href
const TOKEN_KEY = 'jimmy-tablet-token'
const $ = (s: string) => document.querySelector(s) as HTMLElement

// Sicherheit: ein Token in der URL wird nie benutzt, nur aus der Adresse entfernt.
if (/[?&]token=/.test(location.search)) history.replaceState(null, '', location.pathname)

let token: string | null = null
try { token = localStorage.getItem(TOKEN_KEY) } catch (e) { /* privat */ }

class AuthError extends Error {}

async function api<T>(path: string, opt: { method?: string; body?: unknown; noAuth?: boolean } = {}): Promise<T> {
  const ctl = new AbortController()
  const tm = setTimeout(() => ctl.abort(), 15000)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (opt.body !== undefined) headers['Content-Type'] = 'application/json'
  if (token && !opt.noAuth) headers.Authorization = 'Bearer ' + token
  try {
    const r = await fetch(API + path, {
      method: opt.method || (opt.body !== undefined ? 'POST' : 'GET'), headers, cache: 'no-store', signal: ctl.signal,
      body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined,
    })
    if (r.status === 401 && !opt.noAuth) throw new AuthError('401')
    const data = await r.json().catch(() => ({}))
    if (!r.ok) { const e: any = new Error((data && data.detail) || 'HTTP ' + r.status); e.status = r.status; throw e }
    return data as T
  } finally { clearTimeout(tm) }
}

// ---------- Hilfen ----------
const esc = (s: unknown) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
const pad = (n: number) => (n < 10 ? '0' : '') + n
const ymd = (d: Date) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
const mins = (hhmm: string) => { const p = hhmm.split(':'); return +p[0] * 60 + +p[1] }
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() }
const addDays = (s: string, n: number) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d) }
const fmtDate = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
const fmtShort = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })
const BLOCK_CAT: Record<string, string> = { schule: 'schule', schlafen: 'schlafen', projekte: 'projekte', sport: 'gym', essen: 'essen', freizeit: 'privat', sonstiges: 'sonst' }
const TODO_CAT: Record<string, string> = { schule: 'schule', projekte: 'projekte', privat: 'privat' }
const dur = (m: number) => m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'
function setText(el: HTMLElement, t: string) { if (el.textContent !== t) el.textContent = t }
function setHTML(el: HTMLElement, h: string) { if ((el as any)._h !== h) { (el as any)._h = h; el.innerHTML = h } }

// ---------- Zustand ----------
let day: Day | null = null
let school: SchoolDay | null = null
let schoolNext: SchoolDay | null = null    // nächster Schultag, wenn heute nichts mehr kommt
let schoolNextAt = 0
let exams: Exam[] = []
let todos: Todo[] = []
const ticked = new Set<number>()            // gerade abgehakt (bleiben kurz sichtbar)
let lastOk = 0
let failing = false
let loadTimer = 0

// ---------- Uhr + Minutentakt ----------
function tick() {
  const d = new Date()
  setText($('#time'), pad(d.getHours()) + ':' + pad(d.getMinutes()))
  setText($('#date'), fmtDate.format(d))
  const m = d.getHours() * 60 + d.getMinutes()
  document.body.classList.toggle('night', m >= 22 * 60 + 30 || m < 6 * 60)
  if (day && day.date !== ymd(d)) load()      // Mitternacht
  renderDay(); renderSchool(); renderState()
  setTimeout(tick, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50)
}

// ---------- Tag ----------
function renderDay() {
  const nowEl = $('#now'), nextEl = $('#next')
  if (!day) { setHTML(nowEl, '<div class="k">Tag</div><div class="tt">Lädt …</div>'); return }
  const n = nowMin()
  const bl = day.blocks.slice().sort((a, b) => mins(a.start) - mins(b.start))
  const cur = bl.filter(b => mins(b.start) <= n && n < mins(b.end) && !b.done)[0]
  const upcoming = bl.filter(b => mins(b.start) > n).slice(0, 4)
  if (cur) {
    const s = mins(cur.start), e = mins(cur.end), p = Math.max(0, Math.min(1, (n - s) / Math.max(1, e - s)))
    nowEl.className = 'glass now'
    nowEl.setAttribute('data-cat', BLOCK_CAT[cur.category] || 'sonst')
    setHTML(nowEl, '<div class="k">Jetzt</div><div class="tt">' + esc(cur.title) + '</div>' +
      '<div class="meta"><span>' + cur.start + ' – ' + cur.end + '</span><span>noch <b>' + dur(e - n) + '</b></span></div>' +
      '<div class="bar"><i id="prog"></i></div>')
    const pr = document.getElementById('prog')
    if (pr) pr.style.transform = 'scaleX(' + p.toFixed(3) + ')'
  } else {
    const nx = upcoming[0]
    nowEl.className = 'glass now free'
    nowEl.setAttribute('data-cat', 'sonst')
    setHTML(nowEl, '<div class="k">Jetzt</div><div class="tt">Frei</div><div class="meta"><span>' +
      (nx ? 'bis ' + nx.start + '</span><span>noch <b>' + dur(mins(nx.start) - n) + '</b>' : 'heute nichts mehr geplant') + '</span></div>')
  }
  setHTML(nextEl, upcoming.length ? upcoming.map(b =>
    '<li data-cat="' + (BLOCK_CAT[b.category] || 'sonst') + '"><span class="at">' + b.start + '</span><i class="pip"></i>' +
    '<span class="nt">' + esc(b.title) + '<small>bis ' + b.end + '</small></span></li>').join('')
    : '<li><span class="none">Danach nichts mehr heute.</span></li>')
}

// ---------- Schule ----------
type Span = { from: number; to: number; start: string; end: string; l: Lesson }
function spans(ls: Lesson[]): Span[] {
  const out: Span[] = []
  for (const l of ls.slice().sort((a, b) => a.period - b.period)) {
    const last = out[out.length - 1]
    if (last && last.l.subject === l.subject && last.to + 1 === l.period && (last.l.mark || null) === (l.mark || null)) { last.to = l.period; last.end = l.end }
    else out.push({ from: l.period, to: l.period, start: l.start, end: l.end, l })
  }
  return out
}
function lessonHTML(sp: Span, kind: string, cur: boolean) {
  const l = sp.l, mark = l.mark || ''
  const tag = mark === 'entfall' ? '<span class="tag x">Entfall</span>' : mark === 'vertretung' ? '<span class="tag v">Vertretung</span>'
    : (mark === 'ka' || mark === 'test') ? '<span class="tag ka">' + (mark === 'ka' ? 'KA' : 'Test') + '</span>' : ''
  const std = sp.from === sp.to ? sp.from + '. Std' : sp.from + '.–' + sp.to + '. Std'
  const orig = mark === 'vertretung' && l.original ? (l.original.subject && l.original.subject !== l.subject ? 'statt ' + l.original.subject : l.teacher || '') : ''
  return '<div class="les' + (cur ? ' cur' : '') + (mark === 'entfall' ? ' x' : '') + '"><div class="k">' + kind + ' · ' + std + (orig ? ' · ' + esc(orig) : '') + '</div>' +
    '<div class="ln"><span class="sj">' + esc(l.subject) + tag + '</span><span class="sm">' + sp.start + '–' + sp.end + (l.room ? ' · ' + esc(l.room) : '') + '</span></div></div>'
}
function renderSchool() {
  const el = $('#lessons')
  if (!school) { setHTML(el, '<h2 class="lbl">Schule</h2><div class="quiet">Lädt …</div>'); renderExam(); return }
  const n = nowMin()
  const sp = spans(school.lessons || [])
  const curI = sp.findIndex(s => mins(s.start) <= n && n < mins(s.end))
  const nextI = sp.findIndex(s => mins(s.start) > n)
  let h = '<h2 class="lbl">Schule</h2>'
  if (curI >= 0 || nextI >= 0) {
    const a = curI >= 0 ? sp[curI] : null, b = curI >= 0 ? sp[curI + 1] : sp[nextI]
    h += '<div class="row">' + (a ? lessonHTML(a, 'Jetzt', true) : '') + (b ? lessonHTML(b, a ? 'Danach' : 'Als Nächstes', false) : '') + '</div>'
    const shown = [a, b].filter(Boolean).map(s => (s as Span).from)
    const ch = (school.changes || []).filter(c => shown.indexOf(c.period) < 0 && mins(c.end) > n)
    if (ch.length) h += '<div class="chg">' + ch.slice(0, 3).map(c => (c.mark === 'entfall' ? 'Entfall ' : 'Vertretung ') + c.period + '. Std ' + esc(c.subject)).join('  ·  ') + '</div>'
  } else if (schoolNext && schoolNext.lessons && schoolNext.lessons.length) {
    const nsp = spans(schoolNext.lessons)
    const label = schoolNext.date === addDays(ymd(new Date()), 1) ? 'Morgen' : fmtShort.format(new Date(schoolNext.date + 'T12:00:00'))
    h += '<div class="row">' + lessonHTML(nsp[0], label, false) + (nsp[1] ? lessonHTML(nsp[1], 'Danach', false) : '') + '</div>'
    const ch = schoolNext.changes || []
    if (ch.length) h += '<div class="chg">' + label + ': ' + ch.slice(0, 3).map(c => (c.mark === 'entfall' ? 'Entfall ' : 'Vertretung ') + c.period + '. Std ' + esc(c.subject)).join('  ·  ') + '</div>'
  } else {
    h += '<div class="quiet">' + (school.holiday ? esc(school.holiday) : 'Heute keine Schule mehr') +
      '<small>' + (schoolNext && schoolNext.holiday ? 'auch danach: ' + esc(schoolNext.holiday) : 'Schönen Feierabend.') + '</small></div>'
  }
  setHTML(el, h)
  renderExam()
}
function renderExam() {
  const el = $('#exam')
  // Heutige KA ist vorbei, sobald die Schule heute aus ist (ohne Stundenplan: ab 17 Uhr)
  const ls = school ? school.lessons || [] : []
  const schoolOver = ls.length ? ls.every(l => mins(l.end) <= nowMin()) : nowMin() >= 17 * 60
  // Tage selbst rechnen (stimmt auch nach Mitternacht, bevor neu geladen ist)
  const t0 = new Date(ymd(new Date()) + 'T12:00:00').getTime()
  const left = (x: Exam) => Math.round((new Date(x.date + 'T12:00:00').getTime() - t0) / 864e5)
  const e = exams.filter(x => left(x) > 0 || (left(x) === 0 && !schoolOver)).sort((a, b) => left(a) - left(b))[0]
  if (!e) { setHTML(el, '<h2 class="lbl">Klassenarbeit</h2><div class="big word">keine</div><div class="unit">in den nächsten Wochen</div>'); return }
  const d = left(e)
  const big = d === 0 ? '<div class="big word hot">Heute</div>' : d === 1 ? '<div class="big word hot">Morgen</div>'
    : '<div class="big' + (d <= 3 ? ' hot' : '') + '">' + d + '</div><div class="unit">Tage</div>'
  setHTML(el, '<h2 class="lbl">Nächste KA</h2>' + big + '<div class="sj">' + esc(e.subject) + '</div>' +
    '<div class="dt">' + fmtShort.format(new Date(e.date + 'T12:00:00')) + ' · ' + (e.readiness || 0) + ' % bereit</div>' +
    '<div class="rd"><i style="transform:scaleX(' + Math.max(0, Math.min(1, (e.readiness || 0) / 100)).toFixed(2) + ')"></i></div>')
}

// ---------- Todos (antippen = abhaken) ----------
function renderTodos() {
  const list = todos.slice(0, 6)
  setText($('#todoN'), todos.length ? String(todos.length) : '')
  const today = ymd(new Date())
  setHTML($('#todoList'), list.length ? list.map(t => {
    const due = t.due ? (t.due < today ? 'überfällig' : t.due === today ? 'heute' : fmtShort.format(new Date(t.due + 'T12:00:00'))) : ''
    return '<li data-id="' + t.id + '" data-cat="' + (TODO_CAT[t.category] || 'sonst') + '"' + (ticked.has(t.id) ? ' class="done"' : '') + '>' +
      '<button class="tchk" aria-label="Abhaken"><i></i></button><span class="ttx">' + esc(t.text) + '</span>' +
      (due ? '<span class="tdue' + (t.due && t.due <= today ? ' hot' : '') + '">' + due + '</span>' : '') + '</li>'
  }).join('') : '<li class="empty">Nichts offen. Stark.</li>')
  fitTodos()
}
// Nur ganze Zeilen zeigen: was unten nicht mehr ganz reinpasst, ausblenden
function fitTodos() {
  const ul = $('#todoList'), max = ul.clientHeight
  const items = ul.children
  for (let i = 0; i < items.length; i++) items[i].classList.remove('cut')
  for (let i = 0; i < items.length; i++) {
    const li = items[i] as HTMLElement
    if (li.offsetTop - ul.offsetTop + li.offsetHeight > max + 1) li.classList.add('cut')
  }
}
$('#todoList').addEventListener('click', async ev => {
  const li = (ev.target as HTMLElement).closest('li[data-id]') as HTMLElement | null
  if (!li) return
  const id = +(li.getAttribute('data-id') || 0)
  const undo = ticked.has(id)
  if (undo) ticked.delete(id); else ticked.add(id)
  li.classList.toggle('done', !undo)
  try {
    await api('todos/' + id + (undo ? '/undone' : '/done'), { method: 'POST' })
    if (!undo) setTimeout(() => {
      if (!ticked.has(id)) return
      li.classList.add('gone')
      setTimeout(() => { if (ticked.has(id)) { ticked.delete(id); todos = todos.filter(t => t.id !== id); renderTodos() } }, 520)
    }, 2500)
  } catch (e) {
    if (e instanceof AuthError) return toPair('Gerät ist nicht mehr gekoppelt.')
    if (undo) ticked.add(id); else ticked.delete(id)
    li.classList.toggle('done', undo)
  }
})

// ---------- Status (Kugel) ----------
function renderState() {
  const orb = $('#orb'), t = $('#stateTxt')
  orb.classList.toggle('warn', failing)
  t.classList.toggle('warn', failing)
  if (!lastOk) setText(t, failing ? 'keine Verbindung' : '')
  else {
    const ago = Math.round((Date.now() - lastOk) / 60000)
    setText(t, failing ? 'offline seit ' + dur(Math.max(1, ago)) : '')
  }
}

// ---------- Laden ----------
async function load() {
  clearTimeout(loadTimer)
  loadTimer = window.setTimeout(load, 60000)
  if (document.hidden || !token) return
  const today = ymd(new Date())
  try {
    const r = await Promise.all([
      api<Day>('day/' + today),
      api<SchoolDay>('school/day?date=' + today),
      api<Exam[]>('school/exams?upcoming=true'),
      api<Todo[]>('todos?done=false'),
    ])
    day = r[0]; school = r[1]; exams = r[2] || []
    todos = (r[3] || []).filter(t => !t.done || ticked.has(t.id))
    // Heute keine Stunde mehr? Dann den nächsten Schultag holen (höchstens alle 30 min).
    const n = nowMin()
    const restToday = (school.lessons || []).some(l => mins(l.end) > n)
    if (!restToday && Date.now() - schoolNextAt > 30 * 60000) {
      schoolNextAt = Date.now(); schoolNext = null
      for (let i = 1; i <= 4; i++) {
        const sd = await api<SchoolDay>('school/day?date=' + addDays(today, i))
        schoolNext = sd
        if (sd.lessons && sd.lessons.length) break
      }
    }
    if (restToday) schoolNext = null
    const wasFailing = failing
    failing = false; lastOk = Date.now()
    renderDay(); renderSchool(); renderTodos(); renderState()
    if (wasFailing) { const o = $('#orb'); o.classList.remove('ping'); void o.offsetWidth; o.classList.add('ping') }
  } catch (e) {
    if (e instanceof AuthError) return toPair('Gerät ist nicht mehr gekoppelt. Bitte neu koppeln.')
    failing = true; renderState()
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) load() })

// ---------- Seiten + Punkte ----------
const pager = $('#pager'), dots = $('#dots')
const pageCount = pager.children.length
dots.innerHTML = new Array(pageCount + 1).join('<i></i>')
let pageI = -1
function onScroll() {
  const i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth))
  if (i === pageI) return
  pageI = i
  for (let k = 0; k < dots.children.length; k++) dots.children[k].classList.toggle('on', k === i)
}
let scrollRaf = 0
pager.addEventListener('scroll', () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; onScroll() }) }, { passive: true })

// ---------- Kopplung ----------
let code = ''
const KEYS = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', 'D', '0', 'E', 'F']
$('#keys').innerHTML = KEYS.map(k => '<button class="key' + (/[A-F]/.test(k) ? ' hex' : '') + '" data-k="' + k + '">' + k + '</button>').join('') +
  '<button class="key wide" data-k="del">Löschen</button><button class="key wide go" data-k="go" disabled>Koppeln</button>'
function renderCode() {
  let h = ''
  for (let g = 0; g < 3; g++) {
    const part = code.slice(g * 4, g * 4 + 4)
    h += '<span' + (part ? '' : ' class="empty"') + '>' + (part + '····'.slice(part.length)) + '</span>'
  }
  $('#pairCode').innerHTML = h
  ;($('#keys').querySelector('.go') as HTMLButtonElement).disabled = code.length < 12
}
function press(k: string) {
  setText($('#pairErr'), '')
  if (k === 'del') code = code.slice(0, -1)
  else if (k === 'go') { pair(); return }
  else if (code.length < 12) code += k
  renderCode()
}
$('#keys').addEventListener('click', ev => {
  const b = (ev.target as HTMLElement).closest('button[data-k]')
  if (b) press(b.getAttribute('data-k') || '')
})
document.addEventListener('keydown', ev => {
  if ($('#pair').hidden) return
  const k = ev.key.toUpperCase()
  if (/^[0-9A-F]$/.test(k)) press(k)
  else if (ev.key === 'Backspace') press('del')
  else if (ev.key === 'Enter' && code.length === 12) press('go')
})
let pairing = false
async function pair() {
  if (pairing || code.length < 12) return
  pairing = true
  const go = $('#keys').querySelector('.go') as HTMLButtonElement
  go.disabled = true; go.textContent = 'Kopple …'
  try {
    const c = code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12)
    const r = await api<{ token: string }>('pair', { body: { code: c, device_name: 'Fire-Tablet', platform: 'android' }, noAuth: true })
    token = r.token
    try { localStorage.setItem(TOKEN_KEY, token) } catch (e) { /* ohne Speicher nur bis zum Neuladen */ }
    code = ''
    toPanel()
  } catch (e: any) {
    setText($('#pairErr'), e.status === 403 ? 'Code falsch oder abgelaufen.' : e.status === 429 ? 'Zu viele Versuche, kurz warten.' : 'Keine Verbindung zum Pi.')
  }
  pairing = false
  go.textContent = 'Koppeln'
  renderCode()
}
function toPair(msg?: string) {
  token = null
  try { localStorage.removeItem(TOKEN_KEY) } catch (e) { /* egal */ }
  day = school = schoolNext = null; exams = []; todos = []
  $('#pager').hidden = true; $('#dots').hidden = true; $('#pair').hidden = false
  code = ''; renderCode(); setText($('#pairErr'), msg || '')
}
function toPanel() {
  $('#pair').hidden = true; $('#pager').hidden = false; $('#dots').hidden = false
  pageI = -1; onScroll()
  load()
}

// ---------- Start ----------
tick()
if (token) toPanel(); else toPair()
