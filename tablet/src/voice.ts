// Seite „Jimmy“: Kugel antippen = sprechen, „Hey Jimmy“ per leichter Sprach-Erkennung im Browser.
// Ein Weg für beides: Mikro → ScriptProcessor (PCM) → Energie-Schwelle (VAD) → WAV 16 kHz → POST /api/stt.
// Vorteil gegenüber MediaRecorder: 300 ms Vorlauf (der Wortanfang fehlt nicht) und Ende per Stille.
import { api, chat, AuthError } from './api'
import { $, esc, setText, store, emit, on, ICO } from './util'

type State = 'idle' | 'listen' | 'think' | 'speak'
let state: State = 'idle'
let heyOn = store('hey') !== '0'
let night = false, standby = false
let lastErr = ''

// ---------- Mikro ----------
let stream: MediaStream | null = null
let ctx: AudioContext | null = null
let proc: ScriptProcessorNode | null = null
let rate = 48000
let opening: Promise<boolean> | null = null
const pre: Float32Array[] = []            // Vorlauf (ca. 0,35 s)
let seg: Float32Array[] | null = null     // laufendes Segment
let segMode: 'wake' | 'cmd' = 'wake'
let segLen = 0, speechMs = 0, silentMs = 0, floor = 0.004, loud = 0, cmdStart = 0, heardAny = false
let lastWakeReq = 0
const wakeHits: number[] = []             // Zeitpunkte der STT-Anfragen fürs Stundenbudget
const WAKE_BUDGET = 40                    // höchstens 40 Prüf-Anfragen pro Stunde (Kosten Deepgram)

function micWanted() { return inited && !$('#app').hidden && (state === 'listen' || (heyOn && !night)) }
let inited = false

async function openMic(): Promise<boolean> {
  if (stream && ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return true }
  if (opening) return opening
  opening = (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } as any })
      const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext
      ctx = new AC() as AudioContext
      rate = ctx.sampleRate
      const src = ctx.createMediaStreamSource(stream)
      proc = ctx.createScriptProcessor(4096, 1, 1)
      const mute = ctx.createGain(); mute.gain.value = 0
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination)
      proc.onaudioprocess = onAudio
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      lastErr = ''
      return true
    } catch (e: any) {
      lastErr = e && e.name === 'NotAllowedError' ? 'Mikro nicht erlaubt' : 'Kein Mikro'
      closeMic()
      return false
    } finally { opening = null; renderMic() }
  })()
  return opening
}
function closeMic() {
  if (proc) { proc.onaudioprocess = null; try { proc.disconnect() } catch (e) { /* egal */ } }
  if (stream) stream.getTracks().forEach(t => t.stop())
  if (ctx) ctx.close().catch(() => {})
  proc = null; stream = null; ctx = null; seg = null; pre.length = 0
  renderMic()
}
export function syncMic() {
  if (micWanted()) openMic(); else if (stream) closeMic()
  if (inited) renderHey()
}

function onAudio(e: AudioProcessingEvent) {
  const inp = e.inputBuffer.getChannelData(0)
  const buf = new Float32Array(inp)
  const ms = buf.length / rate * 1000
  let s = 0
  for (let i = 0; i < buf.length; i += 4) s += buf[i] * buf[i]
  const rms = Math.sqrt(s / (buf.length / 4))
  const thr = Math.max(0.012, floor * 3.2)
  const speech = rms > thr
  if (!seg && !speech) floor = Math.min(0.05, Math.max(0.002, floor * 0.96 + rms * 0.04))

  if (segMode === 'cmd' && state === 'listen') {
    if (!seg) { seg = pre.slice(); segLen = seg.reduce((a, b) => a + b.length, 0); speechMs = 0; silentMs = 0 }
    seg.push(buf); segLen += buf.length
    if (speech) { speechMs += ms; silentMs = 0; if (speechMs > 160) heardAny = true } else silentMs += ms
    const total = Date.now() - cmdStart
    if (heardAny && silentMs > 1100) finishCmd()
    else if (!heardAny && total > 6000) cancelCmd('Nichts gehört')
    else if (total > 15000) finishCmd()
    return
  }
  if (state !== 'idle' || !heyOn || night) { pre.length = 0; return }

  // Hintergrund: „Hey Jimmy“ suchen
  if (speech) loud++; else loud = 0
  if (!seg) {
    pre.push(buf); while (pre.length > 4) pre.shift()
    if (loud >= 2) { seg = pre.slice(); segLen = seg.reduce((a, b) => a + b.length, 0); speechMs = ms * 2; silentMs = 0 }
    return
  }
  seg.push(buf); segLen += buf.length
  if (speech) { speechMs += ms; silentMs = 0 } else silentMs += ms
  const len = segLen / rate
  if (len > 3.4) { seg = null; pre.length = 0; return }          // langer Redefluss (TV, Gespräch): nicht prüfen
  if (silentMs > 450) {
    const parts = seg; seg = null; pre.length = 0
    const real = len - silentMs / 1000
    if (real >= 0.55 && real <= 3.0 && speechMs >= 300) checkWake(parts)
  }
}

// ---------- WAV ----------
function toWav(parts: Float32Array[]): Blob {
  let n = 0; parts.forEach(p => n += p.length)
  const all = new Float32Array(n); let o = 0
  parts.forEach(p => { all.set(p, o); o += p.length })
  const out = 16000, ratio = rate / out, len = Math.floor(n / ratio)
  const pcm = new Int16Array(len)
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio))
    let s = 0; for (let k = a; k < b; k++) s += all[k]
    const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)))
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff
  }
  const hdr = new DataView(new ArrayBuffer(44))
  const w = (off: number, str: string) => { for (let i = 0; i < str.length; i++) hdr.setUint8(off + i, str.charCodeAt(i)) }
  w(0, 'RIFF'); hdr.setUint32(4, 36 + len * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
  hdr.setUint32(16, 16, true); hdr.setUint16(20, 1, true); hdr.setUint16(22, 1, true)
  hdr.setUint32(24, out, true); hdr.setUint32(28, out * 2, true); hdr.setUint16(32, 2, true); hdr.setUint16(34, 16, true)
  w(36, 'data'); hdr.setUint32(40, len * 2, true)
  return new Blob([hdr.buffer, pcm.buffer], { type: 'audio/wav' })
}
async function stt(parts: Float32Array[]): Promise<string> {
  const r = await api<{ text: string }>('stt', { raw: toWav(parts), type: 'audio/wav', timeout: 20000 })
  return (r && r.text || '').trim()
}

// ---------- Hey Jimmy ----------
const WAKE = /^\s*(?:(?:hey|hei|he|hi|hallo|ey|okay|ok)[\s,.!]+)?(?:jimmy|jimmie|jimmi|jimi|jimy|gimmy|jimmys?)\b[\s,.!?]*/i
async function checkWake(parts: Float32Array[]) {
  const now = Date.now()
  while (wakeHits.length && now - wakeHits[0] > 3600000) wakeHits.shift()
  if (now - lastWakeReq < 4000 || wakeHits.length >= WAKE_BUDGET) return
  lastWakeReq = now; wakeHits.push(now)
  let text = ''
  try { text = await stt(parts) } catch (e) { if (e instanceof AuthError) return; return }
  if (state !== 'idle') return
  const m = WAKE.exec(text)
  if (!m) return
  const rest = text.slice(m[0].length).trim()
  emit('wake')
  if (rest.split(/\s+/).filter(Boolean).length >= 2) ask(rest)
  else startCmd(true)
}

// ---------- Befehl aufnehmen ----------
export async function startCmd(chime = false) {
  if (state === 'think') return
  if (state === 'speak') { stopSpeak(); return }
  if (state === 'listen') { finishCmd(); return }
  setState('listen', 'Ich höre …')
  const ok = await openMic()
  if (!ok) { setState('idle', lastErr || 'Kein Mikro'); syncMic(); return }
  if (chime) ping()
  segMode = 'cmd'; seg = null; heardAny = false; cmdStart = Date.now()
}
function cancelCmd(msg: string) {
  segMode = 'wake'; seg = null; pre.length = 0
  setState('idle', msg); syncMic()
}
function finishCmd() {
  const parts = seg; segMode = 'wake'; seg = null; pre.length = 0
  if (!parts || !heardAny) { cancelCmd('Nichts gehört'); return }
  setState('think', 'Verstehe …')
  syncMic()
  stt(parts).then(t => { if (t) ask(t); else setState('idle', 'Nicht verstanden') })
    .catch(e => setState('idle', e instanceof AuthError ? '' : 'Spracherkennung geht gerade nicht'))
}

// ---------- Chat + Vorlesen ----------
type Msg = { who: 'du' | 'jimmy'; text: string; tool?: string; err?: boolean }
const log: Msg[] = []
async function ask(text: string) {
  setState('think', 'Denke nach …')
  log.push({ who: 'du', text })
  const a: Msg = { who: 'jimmy', text: '' }
  log.push(a)
  while (log.length > 8) log.shift()
  renderLog()
  let raf = 0
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderLog() }) }
  try {
    await chat(text, (ev, d) => {
      if (ev === 'delta' && d.text) { a.text += d.text; a.tool = ''; redraw() }
      else if (ev === 'tool') { a.tool = d.status === 'start' ? d.label || d.name : ''; redraw() }
      else if (ev === 'error') { a.text = a.text || (d.detail || 'Fehler'); a.err = true; redraw() }
    })
  } catch (e: any) {
    if (e instanceof AuthError) return
    a.err = true; a.text = a.text || 'Jimmy ist gerade nicht erreichbar.'
  }
  a.tool = ''
  renderLog()
  emit('chatDone')
  if (a.text && !a.err) speak(a.text); else setState('idle', '')
}

let audio: HTMLAudioElement | null = null
async function speak(text: string) {
  setState('speak', 'Spricht …')
  try {
    const blob = await api<Blob>('tts', { body: { text: text.slice(0, 1400), voice: null, engine: null }, blob: true, timeout: 30000 })
    if (state !== 'speak') return
    const url = URL.createObjectURL(blob)
    audio = new Audio(url)
    const done = () => { URL.revokeObjectURL(url); if (audio) audio = null; if (state === 'speak') setState('idle', '') }
    audio.onended = done; audio.onerror = done
    await audio.play()
  } catch (e) { if (state === 'speak') setState('idle', '') }
}
function stopSpeak() {
  if (audio) { try { audio.pause() } catch (e) { /* egal */ } audio = null }
  setState('idle', '')
}
// Kurzer Ton nach „Hey Jimmy“ (WebAudio, kein Asset)
function ping() {
  if (!ctx) return
  try {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime
    o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1320, t + 0.12)
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25)
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.26)
  } catch (e) { /* egal */ }
}

// ---------- Anzeige ----------
function setState(s: State, msg: string) {
  state = s
  const orb = $('#orb')
  orb.className = 'orb big' + (s !== 'idle' ? ' ' + s : '')
  setText($('#orbState'), msg || (s === 'idle' ? 'Tippen und sprechen' : ''))
  document.body.classList.toggle('talking', s !== 'idle')
  emit('voice', s)
  renderMic()
}
function renderLog() {
  const el = $('#convo')
  if (!log.length) {
    el.innerHTML = '<div class="cv-empty"><b>Frag Jimmy was.</b><span>„Was steht heute noch an?“ · „Was ist morgen in der ersten Stunde?“ · „Schreib Mathe-Hausaufgabe auf.“</span></div>'
    return
  }
  el.innerHTML = log.map(m => '<div class="cv ' + m.who + (m.err ? ' err' : '') + '">' +
    (m.who === 'du' ? '' : '<span class="cv-who">Jimmy</span>') +
    '<p>' + (m.text ? esc(m.text) : '<span class="dots"><i></i><i></i><i></i></span>') + '</p>' +
    (m.tool ? '<span class="cv-tool">' + esc(m.tool) + '</span>' : '') + '</div>').join('')
  el.scrollTop = el.scrollHeight
}
function renderMic() {
  const open = !!stream
  document.body.classList.toggle('mic-open', open)
  const d = $('#micDot'); if (d) d.title = open ? 'Mikro offen' : ''
}
function renderHey() {
  const b = $('#heyBtn')
  b.classList.toggle('on', heyOn)
  b.setAttribute('aria-checked', String(heyOn))
  const now = Date.now()
  const used = wakeHits.filter(t => now - t < 3600000).length
  setText($('#heySub'), !heyOn ? 'aus · nur Antippen' : night ? 'nachts aus' : lastErr ? lastErr : used >= WAKE_BUDGET ? 'Pause (zu viel Lärm)' : stream ? 'hört mit' : 'startet …')
}

export function setNight(v: boolean) { if (night !== v) { night = v; syncMic() } }
export function setStandby(v: boolean) { standby = v }
export const voiceBusy = () => state !== 'idle'

export function initVoice() {
  inited = true
  $('#orb').addEventListener('click', () => startCmd(false))
  $('#heyBtn').addEventListener('click', () => { heyOn = !heyOn; store('hey', heyOn ? '1' : '0'); syncMic() })
  $('#heyIcon').innerHTML = ICO.mic
  // AudioContext braucht evtl. eine Berührung zum Starten
  document.addEventListener('touchstart', () => { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}) }, { passive: true })
  on('wakeTap', () => startCmd(false))
  setState('idle', '')
  renderLog()
  syncMic()
  setInterval(renderHey, 60000)
}
void standby
