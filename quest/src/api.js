// Netz: Basis = <Quest-Ordner>/../api/ (läuft unter /jimmy/quest/ → /jimmy/api/). Token aus der Kopplung.
import { erstelleSSEParser } from './sse.js';

export const API = new URL('../api/', location.href).href;
const K_QUEST = 'jimmy-quest-token', K_WEB = 'jimmy-token'; // K_WEB = Schlüssel der Web-App (app/src/main.js)

let token = null, herkunft = null;
try {
  token = localStorage.getItem(K_QUEST);
  if (token) herkunft = 'quest';
  else { token = localStorage.getItem(K_WEB); if (token) herkunft = 'web'; }
} catch (e) { /* kein Speicher */ }

export const hatToken = () => !!token;
export const tokenHerkunft = () => herkunft;
export const holeToken = () => token;
export function setzeToken(t) { token = t; herkunft = 'quest'; try { localStorage.setItem(K_QUEST, t); } catch (e) { /* egal */ } }
export function vergissToken() {
  // Nur den eigenen Schlüssel löschen; ein kaputtes Web-Token wird beim nächsten Start nicht mehr genommen
  try { localStorage.removeItem(K_QUEST); } catch (e) { /* egal */ }
  if (herkunft === 'web') try { sessionStorage.setItem('jimmy-quest-webtoken-kaputt', '1'); } catch (e) { /* egal */ }
  token = null; herkunft = null;
}
try { if (herkunft === 'web' && sessionStorage.getItem('jimmy-quest-webtoken-kaputt')) { token = null; herkunft = null; } } catch (e) { /* egal */ }

export class ApiFehler extends Error { constructor(status, msg) { super(msg); this.status = status; } }
let beiAuthVerlust = () => {};
export const onAuthVerlust = (f) => { beiAuthVerlust = f; };

const kopf = (h = {}) => { if (token) h.Authorization = 'Bearer ' + token; return h; };

export async function api(pfad, opt = {}) {
  const h = kopf({ Accept: 'application/json', ...(opt.headers || {}) });
  let body = opt.body;
  if (body !== undefined && typeof body !== 'string' && !(body instanceof Blob)) { body = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetch(API + pfad, { method: opt.method || (body !== undefined ? 'POST' : 'GET'), headers: h, body, cache: 'no-store', signal: opt.signal }); }
  catch (e) { throw new ApiFehler(0, e && e.name === 'AbortError' ? 'Abgebrochen' : 'Keine Verbindung zu Jimmy'); }
  if (r.status === 401 && token && !opt.ohneKick) { beiAuthVerlust(); throw new ApiFehler(401, 'Nicht angemeldet'); }
  if (opt.roh) { if (!r.ok) throw new ApiFehler(r.status, 'Fehler ' + r.status); return r; }
  let d = null; try { d = await r.json(); } catch (e) { /* leer */ }
  if (!r.ok) throw new ApiFehler(r.status, (d && d.detail && (typeof d.detail === 'string' ? d.detail : JSON.stringify(d.detail))) || 'Fehler ' + r.status);
  return d;
}

export const koppeln = (code) => api('pair', { body: { code, device_name: 'Quest 3', platform: 'quest' }, ohneKick: true });

// Sprache → Text
export async function stt(blob) {
  const typ = (blob.type || 'audio/webm').split(';')[0];
  return api('stt', { body: blob, headers: { 'Content-Type': typ } });
}

// Text → MP3 (ArrayBuffer) + Stimme
export async function tts(text, engine) {
  const r = await api('tts', { body: engine ? { text, engine } : { text }, headers: { Accept: 'audio/mpeg' }, roh: true });
  return { daten: await r.arrayBuffer(), stimme: r.headers.get('X-Jimmy-Voice') || '' };
}

// Chat als SSE (fetch-Stream). h = {start, delta, tool, modell, szene, done, error, …}
export async function chat(message, h, signal) {
  let r;
  try {
    r = await fetch(API + 'chat', {
      method: 'POST', signal,
      headers: kopf({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body: JSON.stringify({ message, conversation_id: null, mode: 'sprache', client: 'quest' }),
    });
  } catch (e) { h.error && h.error({ detail: e && e.name === 'AbortError' ? 'Abgebrochen' : 'Keine Verbindung zu Jimmy' }); return; }
  if (!r.ok || !r.body) {
    let d = null; try { d = await r.json(); } catch (e) { /* leer */ }
    if (r.status === 401) beiAuthVerlust();
    h.error && h.error({ detail: (d && d.detail) || 'Fehler ' + r.status, status: r.status });
    return;
  }
  let fertig = false;
  const p = erstelleSSEParser((ev, d) => {
    if (ev === 'done' || ev === 'error') fertig = true;
    try { h[ev] && h[ev](d); } catch (e) { console.error('SSE-Handler', ev, e); }
  });
  const rd = r.body.getReader(), dec = new TextDecoder();
  try {
    for (;;) { const x = await rd.read(); if (x.done) break; p.push(dec.decode(x.value, { stream: true })); }
    p.ende();
  } catch (e) {
    if (!fertig) { fertig = true; h.error && h.error({ detail: e && e.name === 'AbortError' ? 'Abgebrochen' : 'Verbindung abgebrochen' }); }
  }
  if (!fertig) h.error && h.error({ detail: 'Verbindung abgebrochen' });
}

export const regal = () => api('models');
export const holeModell = (id) => api('models/' + encodeURIComponent(id));
