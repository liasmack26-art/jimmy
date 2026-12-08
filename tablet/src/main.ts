// Jimmy Wand-/Bett-Panel (Fire HD 10, Chromium-WebView 84). Kein Framework, kein Dauer-Neuzeichnen:
// Uhr einmal pro Minute, Daten alle 60 s, DOM nur bei geänderten Daten neu.
// Seiten: Jimmy (Sprache) · Tag · Todo + Mindmaps · Zimmer (3D). Dazu Standby, Weck-Ansicht und Nacht.
import './style.css'
import { api, token, setToken, setAuthFail } from './api'
import { $, setText, setHTML, hm, fmtShort, ICO, emit, on, today } from './util'
import { paintRock } from './bg'
import { D, loadAll } from './data'
import { initPager, go } from './pager'
import { initVoice, syncMic } from './voice'
import { initDay } from './day'
import { initTodo } from './todo'
import { initRoom } from './room'
import { initStandby } from './standby'

// Sicherheit: ein Token in der URL wird nie benutzt, nur aus der Adresse entfernt.
if (/[?&]token=/.test(location.search)) history.replaceState(null, '', location.pathname)

paintRock()

// ---------- Minutentakt ----------
let lastDate = today()
function tick() {
  const d = new Date()
  setText($('#clock'), hm(d) + '  ·  ' + fmtShort.format(d))
  if (today() !== lastDate) { lastDate = today(); emit('midnight'); loadAll(true) }
  emit('minute', d.getHours() * 60 + d.getMinutes())
  renderNet()
  setTimeout(tick, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50)
}
function renderNet() {
  const ago = D.ok ? Math.round((Date.now() - D.ok) / 60000) : 0
  setHTML($('#netPill'), D.failing ? '<span class="warn-pill">' + (D.ok ? 'offline seit ' + Math.max(1, ago) + ' min' : 'keine Verbindung') + '</span>' : '')
}
on('data', renderNet)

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
  const goBtn = $('#keys').querySelector('.go') as HTMLButtonElement
  goBtn.disabled = true; goBtn.textContent = 'Kopple …'
  try {
    const c = code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12)
    const r = await api<{ token: string }>('pair', { body: { code: c, device_name: 'Fire-Tablet', platform: 'android' }, noAuth: true })
    setToken(r.token)
    code = ''
    toPanel()
  } catch (e: any) {
    setText($('#pairErr'), e.status === 403 ? 'Code falsch oder abgelaufen.' : e.status === 429 ? 'Zu viele Versuche, kurz warten.' : 'Keine Verbindung zum Pi.')
  }
  pairing = false
  goBtn.textContent = 'Koppeln'
  renderCode()
}
// Nur bei echtem 401 (Gerät in der App gelöscht) zurück zur Kopplung
function toPair(msg?: string) {
  setToken(null)
  $('#app').hidden = true; $('#standby').hidden = true; $('#wake').hidden = true; $('#pair').hidden = false
  code = ''; renderCode(); setText($('#pairErr'), msg || '')
  syncMic()
}
setAuthFail(() => { if (!$('#app').hidden) toPair('Gerät ist nicht mehr gekoppelt. Bitte neu koppeln.') })

let started = false
function toPanel() {
  $('#pair').hidden = true; $('#app').hidden = false
  if (!started) {
    started = true
    for (let i = 0; i < 4; i++) $('#ti' + i).innerHTML = [ICO.jimmy, ICO.day, ICO.todo, ICO.room][i]
    initPager($('#pager'), $('#tabbar'))
    initVoice(); initDay(); initTodo(); initRoom(); initStandby()
    on('goto', (i: number) => go(i))
  }
  loadAll(true)
}

// ---------- Start ----------
tick()
if (token) toPanel(); else toPair()
