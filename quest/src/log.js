// Log-Kanal: sammelt Einträge und schickt sie gebündelt an POST api/quest/log (geht auch ohne Token).
import { API, holeToken } from './api.js';

const SITZUNG = Math.random().toString(36).slice(2, 10);
const puffer = [], verlauf = [];
let timer = null, beiNeu = null;
const MAX_BYTES = 60000;

function senden(beacon) {
  timer = null;
  if (!puffer.length) return;
  const entries = [];
  let groesse = 200;
  while (puffer.length) {
    const s = JSON.stringify(puffer[0]).length + 1;
    if (entries.length && groesse + s > MAX_BYTES) break;
    entries.push(puffer.shift()); groesse += s;
  }
  const body = JSON.stringify({ entries, session: SITZUNG, ua: navigator.userAgent });
  if (beacon && navigator.sendBeacon) {
    try { navigator.sendBeacon(API + 'quest/log', new Blob([body], { type: 'application/json' })); } catch (e) { /* egal */ }
  } else {
    const h = { 'Content-Type': 'application/json' };
    const t = holeToken(); if (t) h.Authorization = 'Bearer ' + t;
    fetch(API + 'quest/log', { method: 'POST', headers: h, body, keepalive: body.length < 60000 }).catch(() => {});
  }
  if (puffer.length) plane(1000);
}
function plane(ms) { if (!timer) timer = setTimeout(() => senden(false), ms); }

// lvl: debug|info|warn|error
export function log(lvl, msg, data) {
  const e = { t: Date.now(), lvl, msg: String(msg).slice(0, 500) };
  if (data !== undefined) {
    try { const s = JSON.stringify(data); e.data = s.length > 4000 ? { gekuerzt: s.slice(0, 4000) } : data; } catch (x) { e.data = String(data); }
  }
  puffer.push(e); verlauf.push(e);
  if (verlauf.length > 300) verlauf.shift();
  if (puffer.length > 500) puffer.splice(0, puffer.length - 500);
  (lvl === 'error' ? console.error : lvl === 'warn' ? console.warn : console.log)('[jimmy]', msg, data === undefined ? '' : data);
  plane(lvl === 'error' ? 300 : 3000);
  if (beiNeu) try { beiNeu(e); } catch (x) { /* egal */ }
}
export const logVerlauf = () => verlauf;
export const onLog = (f) => { beiNeu = f; };
export const logJetzt = () => senden(false);
export const sitzung = SITZUNG;

export function installiereFehlerFang() {
  window.addEventListener('error', (ev) => log('error', 'window.onerror: ' + (ev.message || 'Fehler'), { datei: ev.filename, zeile: ev.lineno, spalte: ev.colno, stack: ev.error && ev.error.stack && String(ev.error.stack).slice(0, 1500) }));
  window.addEventListener('unhandledrejection', (ev) => { const r = ev.reason; log('error', 'unhandledrejection: ' + (r && r.message ? r.message : String(r)), { stack: r && r.stack && String(r.stack).slice(0, 1500) }); });
  addEventListener('pagehide', () => senden(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') senden(true); });
}
