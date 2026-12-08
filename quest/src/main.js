// Jimmy Quest (Stufe 2): Startseite (Kopplung), dann Mixed Reality mit Hologramm-Labor, Gesten und Vollduplex-Gespräch.
// XR-Start: requestSession läuft SYNCHRON im Klick (kein await davor) – sonst „requires user activation“ auf der Quest.
import './style.css';
import { log, installiereFehlerFang, onLog, logVerlauf, logJetzt, sitzung as logSitzung } from './log.js';
import * as net from './api.js';
import { erstelleAudio } from './audio.js';
import { erstelleKlang } from './look/klang.js';
import { erstelleSprecher } from './sprecher.js';
import { erstelleGespraech } from './gespraech.js';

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
    dev.installRuntime({ forceInstall: true });
    dev.stereoEnabled = false;
    window.__jimmyEmu = dev;
    log('info', 'IWER-Emulator aktiv (Meta Quest 3)');
  } catch (e) { log('error', 'IWER laden fehlgeschlagen: ' + e.message); }
}

log('info', 'Start', { url: location.pathname + location.search, xr: !!navigator.xr, sw: 'serviceWorker' in navigator, standalone: matchMedia('(display-mode: standalone)').matches, token: net.tokenHerkunft() });

// ---------- Einstellungen (Ring/Kugel, Lautstärke, Debug) ----------
const K_EIN = 'jimmy-quest-einstellungen';
let einstellungen = { anzeige: 'ring', lautstaerke: 0.7, debug: DEBUG };
try { einstellungen = { ...einstellungen, ...JSON.parse(localStorage.getItem(K_EIN) || '{}') }; } catch (e) { /* egal */ }
if (DEBUG) einstellungen.debug = true;
function speichereEinstellungen(teil) {
  einstellungen = { ...einstellungen, ...teil };
  try {
    const alt = JSON.parse(localStorage.getItem(K_EIN) || '{}');
    localStorage.setItem(K_EIN, JSON.stringify({ ...alt, ...teil }));
  } catch (e) { /* egal */ }
}

// ---------- Debug-Panel (DOM) ----------
let szene = null;
if (DEBUG) {
  const p = $('#debug'); p.hidden = false;
  const zeile = (e) => {
    const d = document.createElement('div'); d.className = 'dl ' + e.lvl;
    d.textContent = `${new Date(e.t).toLocaleTimeString('de-DE')} ${e.lvl.toUpperCase()} ${e.msg}${e.data ? ' ' + JSON.stringify(e.data).slice(0, 300) : ''}`;
    p.appendChild(d); while (p.childElementCount > 120) p.firstChild.remove(); p.scrollTop = p.scrollHeight;
  };
  logVerlauf().forEach(zeile);
  onLog((e) => { zeile(e); if (szene) szene.debugZeile(e); });
} else onLog((e) => { if (szene && (e.lvl !== 'debug')) szene.debugZeile(e); });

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
    sprecher.ladeSchnipsel({ mhm: 'Mhm.', okay: 'Okay.' }).catch(() => {});
  } catch (err) {
    ui.fehler.textContent = err.status === 403 ? 'Code falsch oder abgelaufen' : err.status === 429 ? 'Zu viele Versuche, kurz warten' : err.message;
    log('warn', 'Koppeln fehlgeschlagen', { status: err.status });
  }
  b.disabled = false; b.textContent = 'Koppeln';
});
ui.abmelden.addEventListener('click', () => { net.vergissToken(); zeigeStart(); });

// ---------- Audio, Klang, Sprecher, Gespräch ----------
const audio = erstelleAudio(log);
const klang = erstelleKlang({ kontext: () => audio.kontext(), lautstaerke: einstellungen.lautstaerke });
const sprecher = erstelleSprecher({
  audio, log,
  tts: (text, signal) => net.api('tts', { body: { text }, headers: { Accept: 'audio/mpeg' }, roh: true, signal }).then((r) => r.arrayBuffer()),
});
let chatAbbruch = null;
const gespraech = erstelleGespraech({
  audio, api: net, sprecher, log,
  beiText: (t) => { frage(t); },
  beiZustand: (z, vorher) => { log('debug', 'Gespräch: ' + vorher + ' → ' + z); if (z === 'zuhoeren' && vorher === 'aus') klang.ringAn(); if (z === 'aus' && vorher !== 'aus') klang.ringAus(); },
  beiPegel: () => {},
  beiUnterbrechung: () => { if (chatAbbruch) { chatAbbruch.abort(); chatAbbruch = null; } },
  beiTeil: (t) => szene && szene.untertitel(t, 'lias'),
  beiEnde: (grund) => { log('info', 'Gespräch Ende', { grund }); if (szene && grund === 'danke') szene.untertitel('Gerne!', 'jimmy'); },
});
if (net.hatToken()) sprecher.ladeSchnipsel({ mhm: 'Mhm.', okay: 'Okay.' }).catch(() => {});
function sprechGeste(an, quelle) {
  if (!net.hatToken()) { szene && szene.untertitel('Erst koppeln', 'status'); return; }
  if (!audio.hatMikro && an) {
    // noch kein Mikro (z. B. Abfrage beim XR-Start abgelehnt/übersehen) → jetzt sauber anfragen, mit HUD-Hinweis
    log('info', 'Mikro wird angefragt (Sprech-Geste)', { quelle });
    if (szene) szene.hinweis('MIKROFON', 'Bitte Mikrofon erlauben, damit ich dich höre.', 4000);
    audio.mikroHolen().then((ok) => {
      if (ok) { if (szene) szene.hinweis('MIKROFON BEREIT', 'Sprich einfach.', 1800); return; }
      log('warn', 'Kein Mikro → Reden geht nicht', { quelle });
      if (szene) { szene.hinweis('KEIN MIKROFON', 'Quest-Browser: Schloss-Symbol → Mikrofon erlauben, dann neu starten.', 7000); szene.untertitel('Kein Mikro – Erlaubnis geben', 'status'); }
    });
  }
  log('debug', 'Sprech-Geste ' + (an ? 'an' : 'aus'), { quelle });
  if (an) gespraech.druecken(); else gespraech.loslassen();
}

// ---------- Szene + Physik (im Hintergrund laden) ----------
async function regalListe() {
  const [lib, eigen] = await Promise.all([net.api('models/library').catch(() => []), net.regal().catch(() => [])]);
  return [
    ...(Array.isArray(lib) ? lib : []).map((m) => ({ id: 'lib:' + m.id, name: m.name, unter: m.kategorie || 'Bibliothek', teile: m.teile })),
    ...(Array.isArray(eigen) ? eigen : []).map((m) => ({ id: 'm:' + m.id, name: m.name || 'Modell ' + m.id, unter: 'Eigenes Regal', teile: m.teile })),
  ];
}
let bibliothek = null;
async function regalLaden(id) {
  id = String(id);
  if (id.startsWith('lib:')) {
    const lid = id.slice(4);
    if (!bibliothek) bibliothek = await net.api('models/library').catch(() => []);
    const e = (bibliothek || []).find((m) => m.id === lid) || { id: lid, name: lid };
    return ladeGlb('models/library/' + encodeURIComponent(lid) + '.glb', e);
  }
  return ladeVomServer(id.startsWith('m:') ? id.slice(2) : id);
}

const bereitP = (async () => {
  const [{ erstellePhysik }, { erstelleSzene }] = await Promise.all([import('./physik.js'), import('./szene.js')]);
  const physik = await erstellePhysik(log);
  szene = erstelleSzene({
    canvas: $('#welt'), log, physik, klang, api: net.api, debug: einstellungen.debug, einstellungen, speichereEinstellungen,
    sprache: () => ({ zustand: gespraech.zustand(), pegel: gespraech.pegel() }),
    beiSprechen: sprechGeste,
    beiRegal: { liste: regalListe, laden: regalLaden },
  });
  szene.beiEnde = () => { gespraech.stopp('stopp'); zeigeStart(); };
  if (DEBUG) logVerlauf().forEach((e) => szene.debugZeile(e));
  log('info', 'Szene bereit');
  return szene;
})();
bereitP.catch((e) => { log('error', 'Szene/Physik laden fehlgeschlagen: ' + e.message, { stack: String(e.stack).slice(0, 1200) }); ui.hinweis.textContent = 'Fehler beim Laden: ' + e.message; });

// XR-Unterstützung VORHER klären (im Klick darf nichts mehr awaitet werden)
let xr = null;
const xrP = (async () => {
  if (!navigator.xr) return { ar: false, vr: false };
  const [ar, vr] = await Promise.all([navigator.xr.isSessionSupported('immersive-ar').catch(() => false), navigator.xr.isSessionSupported('immersive-vr').catch(() => false)]);
  return { ar, vr };
})();
ui.los.disabled = true; ui.los.textContent = 'Lade …';
Promise.all([xrP, bereitP]).then(([x]) => {
  xr = x;
  log('info', 'XR-Unterstützung', x);
  ui.los.disabled = false;
  ui.los.textContent = x.ar || x.vr ? 'Jimmy starten' : 'Jimmy starten (ohne Brille)';
  if (!x.ar && !x.vr) ui.hinweis.textContent = 'Kein WebXR – Vorschau am Bildschirm, Leertaste halten zum Sprechen.';
}).catch(() => {});
// Mikro schon vorab holen, wenn die Erlaubnis da ist (dann ohne Abfrage)
try { navigator.permissions && navigator.permissions.query({ name: 'microphone' }).then((p) => { if (p.state === 'granted') audio.mikroHolen(); }).catch(() => {}); } catch (e) { /* egal */ }

ui.los.addEventListener('click', () => {
  if (!szene || !xr) return;
  // ALLES SYNCHRON bis requestSession (Quest: „requires user activation“)
  audio.kontext(); klang.entsperren();
  if (xr.ar || xr.vr) {
    const modus = xr.ar ? 'immersive-ar' : 'immersive-vr';
    let p;
    try { p = szene.starteXR(modus); } catch (e) { p = Promise.reject(e); }
    ui.start.hidden = true; ui.los.disabled = true;
    if (!audio.hatMikro) audio.mikroHolen().then((ok) => { if (!ok) log('warn', 'Ohne Mikro: nur Gesten, kein Reden'); });
    p.then(() => { ui.los.disabled = false; })
      .catch((e) => {
        ui.los.disabled = false;
        log('error', 'XR-Start fehlgeschlagen: ' + e.message, { name: e.name, brauchtKlick: !!e.brauchtKlick });
        zeigeStart();
        ui.hinweis.textContent = e.brauchtKlick ? 'Bitte nochmal auf „Jimmy starten“ tippen.' : 'XR-Start ging nicht: ' + e.message;
      });
  } else {
    ui.start.hidden = true; ui.laeuft.hidden = false;
    audio.mikroHolen();
    szene.starteDesktop();
    log('info', 'Desktop-Vorschau gestartet');
  }
});
$('#zurueck').addEventListener('click', () => zeigeStart());

// ---------- Chat: Text → Jimmy (SSE) → Sprecher + Szene ----------
async function frage(text) {
  await bereitP;
  if (chatAbbruch) { chatAbbruch.abort(); chatAbbruch = null; }
  const m = sprecher.neueAntwort();
  const ac = new AbortController(); chatAbbruch = ac;
  const t0 = performance.now();
  let antwort = '', ersteDelta = 0;
  const ereignisse = [];
  szene.untertitel(text, 'lias');
  try {
    await net.chat(text, {
      start: (d) => ereignisse.push(['start', d]),
      delta: (d) => {
        if (ac.signal.aborted) return;
        if (!ersteDelta) ersteDelta = performance.now() - t0;
        antwort += d.text || '';
        sprecher.text(d.text || '', m);
        szene.untertitel(antwort, 'jimmy');
      },
      tool: (d) => { ereignisse.push(['tool', d]); if (!antwort && d.status === 'start') szene.untertitel(d.label || 'Jimmy arbeitet …', 'status'); },
      modell: (d) => { ereignisse.push(['modell', d]); log('info', 'Event modell', d); if (d && d.id !== undefined) ladeVomServer(d.id); },
      modell_glb: (d) => { ereignisse.push(['modell_glb', d]); log('info', 'Event modell_glb', d); if (d && d.url) ladeGlb(d.url, d); },
      szene: (d) => { ereignisse.push(['szene', d]); log('info', 'Event szene', d); szenenAktion(d); },
      proposal: (d) => ereignisse.push(['proposal', d]),
      done: (d) => ereignisse.push(['done', d]),
      error: (d) => {
        ereignisse.push(['error', d]);
        if (d && d.detail === 'Abgebrochen') return;
        log('error', 'Chat-Fehler: ' + (d && d.detail), d);
        szene.untertitel('Fehler: ' + (d && d.detail || 'unbekannt'), 'status');
      },
    }, ac.signal);
  } finally {
    sprecher.ende(m);
    if (chatAbbruch === ac) chatAbbruch = null;
  }
  if (!antwort && !ac.signal.aborted && !ereignisse.some((e) => e[0] === 'error')) szene.untertitel('Erledigt.', 'jimmy');
  log('info', 'Chat fertig', { zeichen: antwort.length, erste_ms: Math.round(ersteDelta), gesamt_ms: Math.round(performance.now() - t0), events: ereignisse.map((e) => e[0]) });
  return { antwort, ereignisse };
}

async function ladeVomServer(id) {
  await bereitP;
  try {
    const r = await net.holeModell(id);
    const erg = szene.ladeModell(r.modell || r, { id: r.id ?? id });
    if (!erg.ok) szene.untertitel('Modell kaputt: ' + erg.fehler.join(', '), 'status');
    return erg;
  } catch (e) { log('error', 'Modell laden fehlgeschlagen: ' + e.message, { id }); szene.untertitel('Modell nicht geladen', 'status'); return { ok: false, fehler: [e.message] }; }
}

// GLB: url (relativ zu api/) oder ArrayBuffer. info = {id, name, lizenz, autor, skala_m, teile}
async function ladeGlb(quelle, info = {}) {
  await bereitP;
  try {
    let buf = quelle;
    if (typeof quelle === 'string') {
      const url = quelle.replace(/^\/?(jimmy\/)?api\//, '');
      const r = await net.api(url, { roh: true, headers: { Accept: 'model/gltf-binary' } });
      buf = await r.arrayBuffer();
    }
    if (!(buf instanceof ArrayBuffer)) throw new Error('kein ArrayBuffer');
    const kopfzeile = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
    if (kopfzeile !== 'glTF') throw new Error('keine GLB-Datei');
    const erg = await szene.ladeGlb(buf, info);
    if (!erg.ok) szene.untertitel('Modell kaputt: ' + (erg.fehler || []).join(', '), 'status');
    return erg;
  } catch (e) { log('error', 'GLB laden fehlgeschlagen: ' + e.message, { id: info.id }); szene.untertitel('Modell nicht geladen', 'status'); return { ok: false, fehler: [e.message] }; }
}

function szenenAktion(d) {
  if (!d || !szene) return false;
  const id = d.modell_id ?? undefined;
  switch (d.aktion) {
    case 'zerlegen': return szene.zerlegen(id);
    case 'zusammensetzen': return szene.zusammensetzen(id);
    case 'wegraeumen': return szene.wegraeumen(id);
    case 'alles_wegraeumen': szene.allesWeg(); return true;
    case 'physik': return szene.setzePhysik(d.modus);
    case 'fenster': return szene.fenster(d.inhalt);
    case 'wuerfel': return !!szene.rufeWuerfel();
    default: log('warn', 'Unbekannte Szenen-Aktion', d); return false;
  }
}

// ---------- Selbsttest-Haken (Emulator/Playwright) ----------
const warteSzene = async () => { await bereitP; return szene; };
window.__jimmy = {
  bereit: () => bereitP.then(() => true),
  ladeModell: async (json, id) => (await warteSzene()).ladeModell(json, { id }),
  ladeVomServer,
  ladeGlb: (quelle, info) => ladeGlb(quelle, info),
  zerlegen: async (id) => (await warteSzene()).zerlegen(id),
  zusammensetzen: async (id) => (await warteSzene()).zusammensetzen(id),
  wegraeumen: async (id) => (await warteSzene()).wegraeumen(id),
  szene: (aktion, extra = {}) => szenenAktion({ aktion, ...(typeof extra === 'object' ? extra : { modell_id: extra }) }),
  physik: async (modus) => (await warteSzene()).setzePhysik(modus),
  fenster: async (inhalt, quelle) => { const f = (await warteSzene()).fenster(inhalt, quelle); return quelle ? !!f : f; },
  anzeige: async (a) => (await warteSzene()).setzeAnzeige(a),
  sage: (text) => frage(String(text)),
  wuerfel: async () => (await warteSzene()).neuerWuerfel().id,
  rufeWuerfel: async () => (await warteSzene()).rufeWuerfel().id,
  regal: () => regalListe(),
  // Hände simulieren: fn(t) → {links, rechts, kopf?} | {links, rechts} | {folge:[…], ms} | null (aus). Format siehe eingabe.js
  haende: async (quelle) => { (await warteSzene()).eingabe.setzeTest(quelle); return true; },
  raum: async (daten) => { (await warteSzene()).raumTest(daten); return true; },
  hoeren: (an) => sprechGeste(!!an, 'test'),
  gespraechStopp: () => gespraech.stopp('stopp'),
  tts: async (text, engine) => { audio.kontext(); const r = await net.tts(text, engine); const t0 = performance.now(); const sp = audio.spiele(r.daten); let maxPegel = 0; const iv = setInterval(() => { maxPegel = Math.max(maxPegel, audio.sprechPegel()); }, 30); await sp; clearInterval(iv); return { stimme: r.stimme, bytes: r.daten.byteLength, dauer_ms: Math.round(performance.now() - t0), maxPegel: +maxPegel.toFixed(3) }; },
  status: () => ({
    token: net.tokenHerkunft(), logSitzung, mikro: audio.hatMikro,
    gespraech: { zustand: gespraech.zustand(), modus: gespraech.modus(), pegel: +gespraech.pegel().toFixed(3) },
    sprecher: { spricht: sprecher.spricht },
    ...(szene ? szene.status() : { szene: false }),
  }),
  log: (msg, data) => { log('info', 'Test: ' + msg, data); logJetzt(); },
  logJetzt,
  get _szene() { return szene; },
};

// ---------- PWA ----------
if ('serviceWorker' in navigator && !EMU && !import.meta.env.DEV) {
  navigator.serviceWorker.register('./sw.js').then(() => log('debug', 'Service Worker registriert')).catch((e) => log('warn', 'Service Worker: ' + e.message));
}

zeigeStart();
