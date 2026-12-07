// Jimmy Quest: Startseite (Kopplung), dann Mixed Reality mit Kugel, Würfel, Modellen und Sprache.
import './style.css';
import { log, installiereFehlerFang, onLog, logVerlauf, logJetzt, sitzung as logSitzung } from './log.js';
import * as net from './api.js';
import { erstelleAudio } from './audio.js';
import { teileSaetze, fuerSprache } from './sse.js';

const Q = new URLSearchParams(location.search);
const DEBUG = Q.get('debug') === '1';
const EMU = Q.get('emu') === '1';
const $ = (s) => document.querySelector(s);

installiereFehlerFang();

// Emulator (IWER, nur mit ?emu=1 – im normalen Bundle wird das nie geladen)
if (EMU) {
  try {
    const { XRDevice, metaQuest3 } = await import('iwer');
    const dev = new XRDevice(metaQuest3);
    dev.installRuntime({ forceInstall: true }); // auch wenn der Browser selbst WebXR hat
    dev.stereoEnabled = false;
    window.__jimmyEmu = dev;
    log('info', 'IWER-Emulator aktiv (Meta Quest 3)');
  } catch (e) { log('error', 'IWER laden fehlgeschlagen: ' + e.message); }
}

log('info', 'Start', { url: location.pathname + location.search, xr: !!navigator.xr, sw: 'serviceWorker' in navigator, standalone: matchMedia('(display-mode: standalone)').matches, token: net.tokenHerkunft() });

// ---------- Debug-Panel (DOM) ----------
if (DEBUG) {
  const p = $('#debug'); p.hidden = false;
  const zeile = (e) => {
    const d = document.createElement('div'); d.className = 'dl ' + e.lvl;
    d.textContent = `${new Date(e.t).toLocaleTimeString('de-DE')} ${e.lvl.toUpperCase()} ${e.msg}${e.data ? ' ' + JSON.stringify(e.data).slice(0, 300) : ''}`;
    p.appendChild(d); while (p.childElementCount > 120) p.firstChild.remove(); p.scrollTop = p.scrollHeight;
  };
  logVerlauf().forEach(zeile);
  onLog((e) => { zeile(e); if (szene) szene.debugZeile(e); });
}

// ---------- Startseite ----------
const ui = {
  start: $('#start'), koppeln: $('#koppeln'), bereit: $('#bereit'), code: $('#code'), fehler: $('#fehler'),
  los: $('#los'), status: $('#status'), hinweis: $('#hinweis'), abmelden: $('#abmelden'), laeuft: $('#laeuft'),
};
function zeigeStart() {
  ui.start.hidden = false; ui.laeuft.hidden = true;
  const t = net.hatToken();
  ui.koppeln.hidden = t; ui.bereit.hidden = !t;
  if (t) ui.status.textContent = net.tokenHerkunft() === 'web' ? 'Gekoppelt über die Jimmy-Web-App' : 'Gekoppelt als „Quest 3“';
  else setTimeout(() => ui.code.focus(), 200);
}
net.onAuthVerlust(() => {
  log('warn', 'Token ungültig → neu koppeln');
  net.vergissToken();
  if (szene && szene.sitzung) szene.sitzung.end().catch(() => {});
  zeigeStart(); ui.fehler.textContent = 'Bitte neu koppeln';
});
ui.code.addEventListener('input', () => {
  const v = ui.code.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 12);
  ui.code.value = v.replace(/(.{4})(?=.)/g, '$1-'); ui.fehler.textContent = '';
});
$('#koppelForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = ui.code.value.trim().toUpperCase();
  if (code.replace(/-/g, '').length < 6) { ui.fehler.textContent = 'Code eingeben'; return; }
  const b = $('#koppelKnopf'); b.disabled = true; b.textContent = 'Kopple …';
  try {
    const r = await net.koppeln(code);
    net.setzeToken(r.token); ui.code.value = '';
    log('info', 'Gekoppelt', { geraet: r.device_id ?? r.id ?? null });
    zeigeStart();
  } catch (err) {
    ui.fehler.textContent = err.status === 403 ? 'Code falsch oder abgelaufen' : err.status === 429 ? 'Zu viele Versuche, kurz warten' : err.message;
    log('warn', 'Koppeln fehlgeschlagen', { status: err.status });
  }
  b.disabled = false; b.textContent = 'Koppeln';
});
ui.abmelden.addEventListener('click', () => { net.vergissToken(); zeigeStart(); });

// ---------- Szene + Physik (im Hintergrund laden) ----------
let szene = null;
const audio = erstelleAudio(log);
const bereitP = (async () => {
  const [{ erstellePhysik }, { erstelleSzene }] = await Promise.all([import('./physik.js'), import('./szene.js')]);
  const physik = await erstellePhysik(log);
  szene = erstelleSzene({
    canvas: $('#welt'), log, physik, debug: DEBUG,
    beiSprechen: (an, quelle) => (an ? hoerStart(quelle) : hoerEnde(quelle)),
    beiRegal: { liste: () => net.regal(), laden: (id) => ladeVomServer(id) },
  });
  szene.beiEnde = () => zeigeStart();
  if (DEBUG) logVerlauf().forEach((e) => szene.debugZeile(e));
  log('info', 'Szene bereit');
  return szene;
})();
bereitP.catch((e) => { log('error', 'Szene/Physik laden fehlgeschlagen: ' + e.message, { stack: String(e.stack).slice(0, 1200) }); ui.hinweis.textContent = 'Fehler beim Laden: ' + e.message; });

async function xrInfo() {
  if (!navigator.xr) return { ar: false, vr: false };
  const [ar, vr] = await Promise.all([navigator.xr.isSessionSupported('immersive-ar').catch(() => false), navigator.xr.isSessionSupported('immersive-vr').catch(() => false)]);
  return { ar, vr };
}
xrInfo().then((x) => {
  log('info', 'XR-Unterstützung', x);
  ui.los.textContent = x.ar || x.vr ? 'Jimmy starten' : 'Jimmy starten (ohne Brille)';
  if (!x.ar && !x.vr) ui.hinweis.textContent = 'Kein WebXR – Vorschau am Bildschirm, Leertaste halten zum Sprechen.';
});

ui.los.addEventListener('click', async () => {
  ui.los.disabled = true;
  try {
    // Mikro-Erlaubnis vor dem XR-Start (in der Nutzer-Geste)
    audio.kontext();
    const mik = await audio.mikroHolen();
    if (!mik) ui.hinweis.textContent = 'Ohne Mikro geht nur Text – Erlaubnis in den Browser-Einstellungen geben.';
    const s = await bereitP;
    const x = await xrInfo();
    if (x.ar || x.vr) {
      ui.start.hidden = true;
      try { await s.starteXR(); }
      catch (e) { log('error', 'XR-Start fehlgeschlagen: ' + e.message); ui.hinweis.textContent = 'XR-Start ging nicht: ' + e.message; zeigeStart(); }
    } else {
      ui.start.hidden = true; ui.laeuft.hidden = false;
      s.starteDesktop();
      log('info', 'Desktop-Vorschau gestartet');
    }
  } finally { ui.los.disabled = false; }
});
$('#zurueck').addEventListener('click', () => zeigeStart());

// ---------- Sprache: zuhören → STT → Chat (SSE) → TTS ----------
let zustand = 'bereit', chatAbbruch = null, ttsKette = null, generation = 0;
const saetze = [];

function hoerStart(quelle) {
  if (!net.hatToken()) { szene && szene.kugel.untertitel('Erst koppeln', 'status'); return; }
  if (!audio.hatMikro) { szene && szene.kugel.untertitel('Kein Mikro', 'status'); log('warn', 'Zuhören ohne Mikro'); return; }
  // Unterbrechen: laufende Antwort stoppen
  stoppeAntwort();
  if (!audio.aufnahmeStarten()) return;
  zustand = 'hoert';
  szene.kugel.untertitel('Ich höre …', 'status');
  log('debug', 'Zuhören an', { quelle });
}

async function hoerEnde(quelle) {
  if (zustand !== 'hoert') return;
  zustand = 'denkt';
  const { blob, dauer } = await audio.aufnahmeStoppen();
  log('debug', 'Zuhören aus', { quelle, dauer_ms: Math.round(dauer), bytes: blob ? blob.size : 0 });
  if (!blob) { zustand = 'bereit'; szene.kugel.untertitel('Zu kurz – Geste halten und sprechen', 'status'); return; }
  szene.kugel.untertitel('…', 'status');
  let text = '';
  try {
    const r = await net.stt(blob);
    text = (r && r.text || '').trim();
    log('info', 'STT', { zeichen: text.length, dauer_ms: r && r.dauer_ms });
  } catch (e) {
    zustand = 'bereit';
    szene.kugel.untertitel(e.status === 503 ? 'Spracherkennung gerade aus' : 'Nicht verstanden (' + e.message + ')', 'status');
    log('error', 'STT-Fehler: ' + e.message, { status: e.status }); return;
  }
  if (!text) { zustand = 'bereit'; szene.kugel.untertitel('Nichts verstanden', 'status'); return; }
  await frage(text);
}

function stoppeAntwort() {
  generation++;
  if (chatAbbruch) { chatAbbruch.abort(); chatAbbruch = null; }
  saetze.length = 0; audio.stoppe();
  if (zustand === 'spricht' || zustand === 'denkt') zustand = 'bereit';
}

// Text an Jimmy (auch für __jimmy.sage). Liefert {antwort, ereignisse}
async function frage(text) {
  await bereitP;
  stoppeAntwort();
  const gen = generation;
  zustand = 'denkt';
  szene.kugel.untertitel(text, 'lias');
  let antwort = '', offen = '';
  const ereignisse = [];
  const ac = new AbortController(); chatAbbruch = ac;
  const t0 = performance.now();
  let ersteDelta = 0;
  const neuerSatz = (s) => { s = fuerSprache(s); if (s) { saetze.push(s); sprecheKette(gen); } };
  await net.chat(text, {
    start: (d) => ereignisse.push(['start', d]),
    delta: (d) => {
      if (gen !== generation) return;
      if (!ersteDelta) ersteDelta = performance.now() - t0;
      antwort += d.text || ''; offen += d.text || '';
      szene.kugel.untertitel(antwort, 'jimmy');
      const { saetze: fertig, rest } = teileSaetze(offen);
      offen = rest; fertig.forEach(neuerSatz);
    },
    tool: (d) => { ereignisse.push(['tool', d]); if (gen === generation && !antwort && d.status === 'start') szene.kugel.untertitel(d.label || 'Jimmy arbeitet …', 'status'); },
    modell: (d) => { ereignisse.push(['modell', d]); log('info', 'Event modell', d); if (d && d.id !== undefined) ladeVomServer(d.id); },
    szene: (d) => { ereignisse.push(['szene', d]); log('info', 'Event szene', d); szenenAktion(d); },
    proposal: (d) => ereignisse.push(['proposal', d]),
    done: (d) => { ereignisse.push(['done', d]); },
    error: (d) => {
      ereignisse.push(['error', d]);
      if (d && d.detail === 'Abgebrochen') return;
      log('error', 'Chat-Fehler: ' + (d && d.detail), d);
      if (gen === generation) szene.kugel.untertitel('Fehler: ' + (d && d.detail || 'unbekannt'), 'status');
    },
  }, ac.signal);
  if (chatAbbruch === ac) chatAbbruch = null;
  if (gen === generation) {
    if (offen.trim()) neuerSatz(offen);
    if (!antwort && !ereignisse.some((e) => e[0] === 'error')) szene.kugel.untertitel('Erledigt.', 'jimmy');
    if (!saetze.length && !audio.spielt && zustand === 'denkt') zustand = 'bereit';
  }
  log('info', 'Chat fertig', { zeichen: antwort.length, erste_ms: Math.round(ersteDelta), gesamt_ms: Math.round(performance.now() - t0), events: ereignisse.map((e) => e[0]) });
  return { antwort, ereignisse };
}

// TTS: Sätze nacheinander holen und abspielen (der nächste wird schon geholt, während einer läuft)
let vorgeholt = null;
function sprecheKette(gen) {
  if (ttsKette) return;
  ttsKette = (async () => {
    try {
      while (saetze.length && gen === generation) {
        const s = saetze.shift();
        const p = vorgeholt && vorgeholt.text === s ? vorgeholt.p : net.tts(s);
        vorgeholt = null;
        let ton;
        try { ton = await p; } catch (e) { log('error', 'TTS-Fehler: ' + e.message, { status: e.status }); continue; }
        if (gen !== generation) break;
        if (saetze.length) { const n = saetze[0]; vorgeholt = { text: n, p: net.tts(n) }; vorgeholt.p.catch(() => {}); }
        zustand = 'spricht';
        try { await audio.spiele(ton.daten); } catch (e) { log('error', 'Abspielen fehlgeschlagen: ' + e.message); }
      }
    } finally {
      ttsKette = null;
      if (gen === generation && !saetze.length && zustand === 'spricht') zustand = 'bereit';
      if (saetze.length && gen === generation) sprecheKette(gen);
    }
  })();
}

async function ladeVomServer(id) {
  await bereitP;
  try {
    const r = await net.holeModell(id);
    const m = r.modell || r;
    const erg = szene.ladeModell(m, { id: r.id ?? id });
    if (!erg.ok) szene.kugel.untertitel('Modell kaputt: ' + erg.fehler.join(', '), 'status');
    return erg;
  } catch (e) { log('error', 'Modell laden fehlgeschlagen: ' + e.message, { id }); szene.kugel.untertitel('Modell nicht geladen', 'status'); return { ok: false, fehler: [e.message] }; }
}

function szenenAktion(d) {
  if (!d || !szene) return false;
  const id = d.modell_id ?? undefined;
  switch (d.aktion) {
    case 'zerlegen': return szene.zerlegen(id);
    case 'zusammensetzen': return szene.zusammensetzen(id);
    case 'wegraeumen': return szene.wegraeumen(id);
    case 'alles_wegraeumen': szene.allesWegraeumen(); return true;
    default: log('warn', 'Unbekannte Szenen-Aktion', d); return false;
  }
}

// Pegel → Kugel (jedes Frame)
function pegelSchleife() {
  if (szene) {
    let p = 0;
    if (zustand === 'hoert') p = audio.mikroPegel();
    else if (audio.spielt) p = audio.sprechPegel();
    szene.kugel.setzePegel(p);
    szene.kugel.setzeGluehen(zustand === 'hoert' ? 0.95 : zustand === 'denkt' ? 0.75 + 0.2 * Math.sin(performance.now() / 220) : zustand === 'spricht' ? 0.9 : 0.55);
  }
  requestAnimationFrame(pegelSchleife);
}
requestAnimationFrame(pegelSchleife);
// In XR läuft window.requestAnimationFrame nicht → Pegel zusätzlich im XR-Takt
bereitP.then((s) => {
  const orig = s.kugel.update;
  s.kugel.update = (dt, zeit, cam) => {
    let p = 0;
    if (zustand === 'hoert') p = audio.mikroPegel(); else if (audio.spielt) p = audio.sprechPegel();
    s.kugel.setzePegel(p);
    orig(dt, zeit, cam);
  };
}).catch(() => {});

// ---------- Selbsttest-Haken (Emulator/Playwright) ----------
window.__jimmy = {
  bereit: () => bereitP.then(() => true),
  ladeModell: async (json, id) => { await bereitP; return szene.ladeModell(json, { id }); },
  ladeVomServer,
  zerlegen: async (id) => { await bereitP; return szene.zerlegen(id); },
  zusammensetzen: async (id) => { await bereitP; return szene.zusammensetzen(id); },
  wegraeumen: async (id) => { await bereitP; return szene.wegraeumen(id); },
  szene: (aktion, modell_id) => szenenAktion({ aktion, modell_id }),
  sage: (text) => frage(String(text)),
  wuerfel: async () => { await bereitP; return szene.neuerWuerfel().id; },
  regal: async () => { await bereitP; return szene.oeffneRegal(); },
  menue: async (id) => { await bereitP; szene.menueAktion(id); },
  tts: async (text, engine) => { audio.kontext(); const r = await net.tts(text, engine); const t0 = performance.now(); const sp = audio.spiele(r.daten); let maxPegel = 0; const iv = setInterval(() => { maxPegel = Math.max(maxPegel, audio.sprechPegel()); }, 30); await sp; clearInterval(iv); return { stimme: r.stimme, bytes: r.daten.byteLength, dauer_ms: Math.round(performance.now() - t0), maxPegel: +maxPegel.toFixed(3) }; },
  hoeren: (an) => (an ? hoerStart('test') : hoerEnde('test')),
  status: () => ({ zustand, token: net.tokenHerkunft(), logSitzung, mikro: audio.hatMikro, ...(szene ? szene.status() : { szene: false }) }),
  log: (msg, data) => { log('info', 'Test: ' + msg, data); logJetzt(); },
  logJetzt,
  get _szene() { return szene; },
};

// ---------- PWA ----------
if ('serviceWorker' in navigator && !EMU && !import.meta.env.DEV) {
  navigator.serviceWorker.register('./sw.js').then(() => log('debug', 'Service Worker registriert')).catch((e) => log('warn', 'Service Worker: ' + e.message));
}

zeigeStart();
