// Standby (ruhige Uhr), Weck-Ansicht (Überblick nach dem Aufwachen) und Nacht (Bildschirm wirklich aus).
// 3 min ohne Berührung → Standby (Helligkeit 0,15, Uhr wandert gegen Einbrennen).
// Antippen oder 'resume' von der Hülle → Weck-Ansicht. Im Schlafblock + 5 min Ruhe → wakeAt(Ende) + screenOff().
import { api, AuthError } from './api'
import { D, loadAll } from './data'
import { $, esc, setHTML, setText, pad, hm, fmtDate, fmtShort, dateOf, today, addDays, mins, nowMin, ICO, Panel, panelInfo, brightness, emit, on, bcat } from './util'
import { setNight, voiceBusy } from './voice'

type Mode = 'panel' | 'standby' | 'wake'
let mode: Mode = 'panel'
let lastTouch = Date.now()
let offDone = false
let night = false
let shift = 0
const STANDBY_MS = 3 * 60000, NIGHT_MS = 5 * 60000

const parseLocal = (s: string) => { const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0 }

// Läuft gerade die Nacht? → [von, bis] in ms oder null
function sleepWindow(): [number, number] | null {
  const n = Date.now()
  const s = D.summary && D.summary.schlaf
  if (s && s.nacht) {
    const a = parseLocal(s.nacht.von), b = parseLocal(s.nacht.bis)
    if (a && b && a <= n && n < b) return [a, b]
  }
  // Rückfall: Schlafblock im Tagesplan (heute; Ende 24:00 → Morgenblock von morgen)
  const day = D.days[today()]; if (!day) return null
  const m = nowMin()
  const cur = day.blocks.filter(b => b.category === 'schlafen' && mins(b.start) <= m && m < (mins(b.end) || 1440))[0]
  if (!cur) return null
  let endDate = today(), end = cur.end
  if (mins(cur.end) === 0 || mins(cur.end) >= 1440) {
    const tm = D.days[addDays(today(), 1)]
    const mo = tm && tm.blocks.filter(b => b.category === 'schlafen' && mins(b.start) === 0)[0]
    endDate = addDays(today(), 1); end = mo ? mo.end : '06:30'
  }
  return [0, parseLocal(endDate + 'T' + (end.length === 4 ? '0' + end : end))]
}

function setMode(m: Mode) {
  if (m === mode) return
  mode = m
  document.body.classList.toggle('m-standby', m === 'standby')
  document.body.classList.toggle('m-wake', m === 'wake')
  $('#standby').hidden = m !== 'standby'
  $('#wake').hidden = m !== 'wake'
  emit('standby', m !== 'panel')
  if (m === 'standby') { shift = 0; moveClock(); renderStandby() }
  if (m === 'wake') renderWake()
  if (m === 'panel') emit('page')
  applyBright()
}
function applyBright() { brightness(mode === 'standby' ? 0.15 : night ? 0.35 : -1) }

function moveClock() {
  // Burn-in: Uhr wandert alle 3 min auf einer kleinen Bahn
  shift++
  const x = Math.round(Math.sin(shift * 1.7) * 28), y = Math.round(Math.cos(shift * 1.3) * 18)
  $('#sbBox').style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)'
}

function wxHTML(big: boolean) {
  const w = D.weather
  if (!w) return ''
  const ic = (ICO as any)[w.icon] || ICO.cloud
  return '<span class="wx' + (big ? ' big' : '') + '"><span class="wi">' + ic + '</span><b>' + (w.temp != null ? Math.round(w.temp) + '°' : '') + '</b>' +
    '<span class="wt">' + esc(w.text) + (w.min != null && w.max != null ? ' · ' + Math.round(w.min) + '° / ' + Math.round(w.max) + '°' : '') + (w.rain != null && w.rain >= 30 ? ' · Regen ' + w.rain + ' %' : '') + '</span></span>'
}

function renderStandby() {
  const d = new Date()
  setText($('#sbTime'), pad(d.getHours()) + ':' + pad(d.getMinutes()))
  setText($('#sbDate'), fmtDate.format(d))
  setHTML($('#sbWx'), wxHTML(false))
  const b = battWarn()
  setHTML($('#sbBatt'), b ? '<span class="warn-pill">' + ICO.batt + b + '</span>' : '')
}

// ---------- Weck-Ansicht ----------
function nextHTML() {
  const s = D.summary || {}
  const t0 = today(), t1 = addDays(t0, 1)
  let h = ''
  const bl = s.block || {}
  const cur = bl.aktuell, nx = bl.naechster
  if (cur && cur.category !== 'schlafen') h += '<div class="nx" data-cat="' + bcat(cur.category) + '"><i></i><span class="at">jetzt</span><b>' + esc(cur.title) + '</b><span class="tm">bis ' + esc(cur.end) + '</span></div>'
  if (nx) h += '<div class="nx" data-cat="' + bcat(nx.category) + '"><i></i><span class="at">' + (nx.date === t1 ? 'morgen ' : nx.date && nx.date !== t0 ? fmtShort.format(dateOf(nx.date)) + ' ' : '') + esc(nx.start) + '</span><b>' + esc(nx.title) + '</b><span class="tm">bis ' + esc(nx.end) + '</span></div>'
  const st = s.schulstunde && (s.schulstunde.aktuell || s.schulstunde.naechste)
  if (st) {
    const when = st.date === t0 ? (s.schulstunde.aktuell ? 'jetzt' : 'heute') : st.date === t1 ? 'morgen' : fmtShort.format(dateOf(st.date))
    h += '<div class="nx" data-cat="schule"><i></i><span class="at">' + when + ' ' + esc(st.start) + '</span><b>' + st.period + '. Std ' + esc(st.subject) + '</b><span class="tm">' + esc(st.room || '') + (st.mark === 'vertretung' ? ' · Vertretung' : '') + '</span></div>'
  }
  const ka = s.klassenarbeit
  if (ka && ka.tage != null && ka.tage <= 7) h += '<div class="nx hot" data-cat="schule"><i></i><span class="at">' + (ka.tage === 0 ? 'heute' : ka.tage === 1 ? 'morgen' : 'in ' + ka.tage + ' T.') + '</span><b>KA ' + esc(ka.subject) + '</b><span class="tm">' + (ka.readiness || 0) + ' % bereit</span></div>'
  return h || '<div class="quiet">Nichts geplant.</div>'
}
function hwHTML() {
  const hw = D.summary && D.summary.hausaufgaben
  if (!hw) return '<div class="quiet">–</div>'
  const t0 = today()
  const l = (hw.faellig || []) as any[]
  return (l.length ? '<ul class="hw">' + l.slice(0, 5).map(x => '<li><b>' + esc(x.subject) + '</b><span>' + esc(x.text) + '</span><em' + (x.due <= t0 ? ' class="hot"' : '') + '>' + (x.due < t0 ? 'überfällig' : x.due === t0 ? 'heute' : 'morgen') + '</em></li>').join('') + '</ul>'
    : '<div class="quiet ok">Nichts fällig bis morgen.</div>') + (hw.ohne_datum ? '<div class="sub">+ ' + hw.ohne_datum + ' ohne Datum</div>' : '')
}
function msgHTML() {
  const n = D.summary && D.summary.nachrichten
  if (!n) return '<div class="quiet">Schulmanager nicht verbunden</div>'
  let h = ''
  const br = (n.briefe_ungelesen || []) as any[]
  if (br.length) h += '<ul class="hw">' + br.slice(0, 3).map(b => '<li><b>Brief</b><span>' + esc(b.titel) + '</span><em>' + (b.datum ? fmtShort.format(dateOf(b.datum)) : '') + '</em></li>').join('') + '</ul>'
  if (n.benachrichtigungen_neu) h += '<div class="sub">' + n.benachrichtigungen_neu + ' neue Benachrichtigung' + (n.benachrichtigungen_neu > 1 ? 'en' : '') + '</div>'
  const te = (n.termine || []) as any[]
  if (te.length) h += '<ul class="hw">' + te.slice(0, 3).map(t => '<li><b>' + (t.date === today() ? 'heute' : t.date === addDays(today(), 1) ? 'morgen' : fmtShort.format(dateOf(t.date))) + '</b><span>' + esc(t.title) + '</span><em>' + esc(t.time || '') + '</em></li>').join('') + '</ul>'
  return h || '<div class="quiet ok">Nichts Neues.</div>'
}
let openQ = '', sent: Record<string, string> = {}
function claudeHTML() {
  const c = D.summary && D.summary.claude
  const l = c ? (c.fragen || []) as any[] : []
  if (!l.length) return '<div class="quiet ok">Keine Fragen offen.</div>'
  return l.map(q => '<div class="cq' + (openQ === q.id ? ' op' : '') + '" data-q="' + esc(q.id) + '"><span class="cqt">' + esc(q.titel || 'Claude') + '</span><p>' + esc(q.frage) + '</p>' +
    (sent[q.id] ? '<div class="cq-s">' + esc(sent[q.id]) + '</div>' : openQ === q.id ? '<div class="cq-b"><button class="btn btn-ice" data-r="Ja, mach weiter">Ja, mach</button><button class="btn ig" data-r="Nein, lass das bitte">Nein</button><button class="btn ig" data-r="later">Später</button></div>' : '') + '</div>').join('')
}
function renderWake() {
  const d = new Date()
  setText($('#wkTime'), hm(d))
  setText($('#wkDate'), fmtDate.format(d))
  setHTML($('#wkWx'), wxHTML(true))
  setHTML($('#wkNext'), nextHTML())
  setHTML($('#wkHw'), hwHTML())
  setHTML($('#wkMsg'), msgHTML())
  setHTML($('#wkClaude'), claudeHTML())
  const b = battWarn()
  setHTML($('#wkBatt'), b ? '<span class="warn-pill">' + ICO.batt + b + '</span>' : '')
}
async function reply(id: string, text: string) {
  sent[id] = 'Sende …'; renderWake()
  try { await api('claude/sessions/' + encodeURIComponent(id) + '/reply', { body: { text } }); sent[id] = 'Gesendet: „' + text + '“' }
  catch (e) { if (e instanceof AuthError) return; delete sent[id]; openQ = id }
  renderWake()
}

// ---------- Akku ----------
let batt: { battery: number; charging: boolean; admin: boolean } | null = null
function battWarn() { return batt && !batt.charging && batt.battery <= 30 ? 'Akku ' + batt.battery + ' % · lädt nicht' : '' }
function readBatt() { batt = panelInfo(); const w = battWarn(); setHTML($('#battPill'), w ? '<span class="warn-pill">' + ICO.batt + w + '</span>' : '') }

// ---------- Takt ----------
function check() {
  const idle = Date.now() - lastTouch
  const sw = sleepWindow()
  const nt = !!sw
  if (nt !== night) { night = nt; document.body.classList.toggle('night', nt); setNight(nt); applyBright() }
  if (mode !== 'standby' && idle > STANDBY_MS && !voiceBusy()) setMode('standby')
  if (sw && idle > NIGHT_MS && !offDone && batt && batt.admin && Panel && Panel.screenOff && !voiceBusy()) {
    offDone = true
    try { if (sw[1] > Date.now()) Panel.wakeAt(sw[1]) } catch (e) { /* egal */ }
    setMode('wake')         // so ist morgens gleich die Weck-Ansicht da
    try { Panel.screenOff() } catch (e) { /* egal */ }
  }
}

export function initStandby() {
  document.addEventListener('touchstart', ev => {
    lastTouch = Date.now(); offDone = false
    if (mode === 'standby') { ev.preventDefault(); setMode('wake') }
  }, { capture: true, passive: false })
  document.addEventListener('mousedown', () => { lastTouch = Date.now(); if (mode === 'standby') setMode('wake') }, true)
  $('#wkGo').addEventListener('click', () => setMode('panel'))
  $('#wkGo').innerHTML = 'Zum Panel ' + ICO.next
  $('#wkClaude').addEventListener('click', ev => {
    const t = ev.target as HTMLElement
    const b = t.closest('button[data-r]'), q = t.closest('[data-q]')
    if (!q) return
    const id = q.getAttribute('data-q') || ''
    if (b) { const r = b.getAttribute('data-r') || ''; if (r === 'later') openQ = ''; else { openQ = ''; reply(id, r) } }
    else if (!sent[id]) openQ = openQ === id ? '' : id
    renderWake()
  })
  ;(window as any).onJimmyPanel = (what: string) => {
    if (what !== 'resume') return
    lastTouch = Date.now(); offDone = false
    readBatt()
    if (mode === 'standby' || mode === 'wake' || night) { mode = 'panel'; setMode('wake') }
    loadAll(true)
  }
  on('wake', () => { lastTouch = Date.now(); setMode('panel'); emit('goto', 0) })
  on('data', () => { if (mode === 'wake') renderWake(); if (mode === 'standby') renderStandby(); check() })
  on('minute', (n: number) => {
    if (mode === 'standby') { if (n % 3 === 0) moveClock(); renderStandby() }
    if (mode === 'wake') renderWake()
    if (n % 5 === 0) readBatt()
  })
  readBatt()
  setInterval(check, 15000)
}
