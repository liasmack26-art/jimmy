// Emulator-Test Stufe 2 (IWER, Quest 3) mit Playwright/Chromium headless gegen den Ersatz-Server (e2e/mockserver.mjs).
// Hände werden mit test/handposen.js in Node erzeugt (echte WebXR-Gelenknamen, mit Rauschen) und über
// window.__jimmy.haende({folge, ms}) eingespeist; der Tisch über window.__jimmy.raum({ebenen}).
// Mit JIMMY_BASIS=https://…/jimmy und JIMMY_TOKEN=… gegen den echten Pi (dann ohne Mock-spezifische Tests).
// Screenshots nach JIMMY_SHOTS (Standard: ./e2e/bilder).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { starteMock, BIBLIOTHEK } from './mockserver.mjs';
import { ALLE_FORMEN } from '../test/testmodell.js';
import { erzeugeHand, handgelenkFuer, zufall, orientierung, RECHTS, LINKS, UNTEN, VORN, OBEN } from '../test/handposen.js';
import { unterarmPose } from '../src/hand/uhr.js';

const SHOTS = process.env.JIMMY_SHOTS || path.resolve('e2e', 'bilder');
fs.mkdirSync(SHOTS, { recursive: true });
const ECHT = !!process.env.JIMMY_BASIS;
const ergebnisse = [];
const pruefe = (name, ok, info) => { ergebnisse.push({ name, ok: !!ok, info }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${info !== undefined ? ' – ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`); };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---------- Hand-Folgen (Node) ----------
const MS = 20; // 50 Hz
const ser = (hand) => { if (!hand) return null; const o = {}; for (const [n, j] of hand.gelenke) o[n] = [j.p.x, j.p.y, j.p.z, j.q.x, j.q.y, j.q.z, j.q.w, j.r]; return o; };
// Handfläche nach unten, Finger nach vorn (−z): Standard-Orientierung aus handposen
function folge(dauerMs, fn) { const f = []; for (let i = 0; i * MS < dauerMs; i++) f.push(fn(i * MS, i)); return { folge: f, ms: MS }; }

let mock = null, basis;
if (ECHT) basis = process.env.JIMMY_BASIS.replace(/\/$/, '');
else { mock = await starteMock(Number(process.env.JIMMY_PORT) || 18765); basis = mock.url; }

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JIMMY_CHROME || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
const page = await ctx.newPage();
const fehler = [];
page.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') fehler.push('console: ' + m.text()); });

const jimmy = (fn, ...a) => page.evaluate(fn, ...a);
const status = () => jimmy(() => window.__jimmy.status());
const objekt = (s, art) => s.objekte.find((o) => o.art === art);
const haende = (q) => jimmy((x) => window.__jimmy.haende(x), q);
const blickRunter = (winkel) => page.evaluate((a) => { const h = -a / 2; window.__jimmyEmu.quaternion.set(Math.sin(h), 0, 0, Math.cos(h)); }, winkel);

try {
  if (ECHT) await page.addInitScript((t) => localStorage.setItem('jimmy-quest-token', t), process.env.JIMMY_TOKEN);
  await page.goto(basis + '/quest/?emu=1&debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jimmy, null, { timeout: 15000 });
  await page.evaluate(() => window.__jimmy.bereit());
  pruefe('Seite lädt, Szene + Physik bereit', true);
  if (!ECHT) {
    pruefe('Startseite zeigt Koppeln', await page.isVisible('#koppeln'));
    await page.fill('#code', 'TESTCODE');
    await page.click('#koppelKnopf');
    await page.waitForSelector('#bereit:not([hidden])', { timeout: 5000 });
    pruefe('Koppeln per Einmal-Code', (await status()).token === 'quest');
  }
  await page.waitForFunction(() => !document.querySelector('#los').disabled, null, { timeout: 10000 });
  await page.screenshot({ path: path.join(SHOTS, '01-start.png') });

  // Simulierter Tisch (Tischplatte 74 cm, 1,0 × 0,7 m, vor Lias) – vor dem XR-Start setzen
  const TISCH_Y = 0.74;
  await jimmy((y) => window.__jimmy.raum({ ebenen: [{ label: 'table', p: [0, y, -0.55], breite: 1.0, tiefe: 0.7 }, { label: 'wall', orientierung: 'vertical', p: [0, 1.3, -1.6], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], breite: 3, tiefe: 2.6 }] }), TISCH_Y);

  // XR-Start: requestSession muss im selben Klick-Task laufen (Quest: „requires user activation“)
  await page.evaluate(() => {
    const xr = navigator.xr; const orig = xr.requestSession.bind(xr);
    window.__imKlick = false; window.__xrAufrufe = [];
    document.querySelector('#los').addEventListener('click', () => { window.__imKlick = true; setTimeout(() => { window.__imKlick = false; }, 0); }, { capture: true });
    xr.requestSession = (...a) => { window.__xrAufrufe.push({ imKlick: window.__imKlick, aktiv: navigator.userActivation ? navigator.userActivation.isActive : null }); return orig(...a); };
  });
  await page.click('#los');
  await page.waitForFunction(() => window.__jimmy.status().xr, null, { timeout: 15000 });
  const aufrufe = await page.evaluate(() => window.__xrAufrufe);
  let s = await status();
  pruefe('XR-Start: requestSession direkt im Klick (kein await davor)', aufrufe.length >= 1 && aufrufe[0].imKlick === true, aufrufe);
  pruefe('XR-Sitzung im Emulator (immersive-ar)', s.xr && s.modus === 'immersive-ar', { stufe: s.merkmale.stufe, features: s.merkmale.aktiv });
  const xrFehler = (mock ? mock.log : []).filter((e) => /XR-Start fehlgeschlagen/.test(e.msg));
  pruefe('XR-Start ohne Fehler', !xrFehler.length && !fehler.length, xrFehler.map((e) => e.msg).concat(fehler).slice(0, 3));

  // Würfel liegt ruhig auf dem simulierten Tisch
  await warte(5000);
  s = await status();
  let w = objekt(s, 'wuerfel');
  pruefe('Raum: Tisch erkannt (Kollider)', s.raum.zustand === 'ok' && s.physik.kollider >= 1, { raum: s.raum, kollider: s.physik.kollider, labels: s.physik.labels });
  pruefe('Würfel 6 cm liegt auf dem Tisch', w && Math.abs(w.pos[1] - (TISCH_Y + 0.03)) < 0.006, w && w.pos);
  const w5 = w.pos;
  await warte(2000);
  s = await status(); w = objekt(s, 'wuerfel');
  const ruhe = dist(w5, w.pos);
  pruefe('Würfel bleibt ruhig (< 2 mm in 2 s)', ruhe < 0.002, { mm: +(ruhe * 1000).toFixed(2), zustand: w.zustand, ruht: w.ruht });
  pruefe('Würfel materialisiert (echt) nach dem Liegen', w.zustand === 'echt', w.zustand);
  await blickRunter(0.95);
  await warte(500);
  await page.screenshot({ path: path.join(SHOTS, '02-wuerfel-auf-tisch.png') });

  // Verrauschte Hände ohne Pinch direkt am Würfel → nichts bewegt sich
  const wp = new THREE.Vector3(...w.pos);
  const rnd = zufall(42);
  await haende(folge(3000, (t) => ({
    rechts: ser(erzeugeHand({ art: t % 1200 < 600 ? 'offen' : 'locker', seite: 'rechts', p: handgelenkFuer(wp.clone().add(new THREE.Vector3(0, 0.05, 0)), { art: 'locker' }), jitter: 0.003, winkelJitter: 2, rnd })),
    links: ser(erzeugeHand({ art: 'locker', seite: 'links', p: wp.clone().add(new THREE.Vector3(-0.12, 0.08, 0.05)), jitter: 0.003, rnd })),
  })));
  await warte(3200);
  s = await status(); w = objekt(s, 'wuerfel');
  const rausch = dist(w5, w.pos);
  pruefe('Verrauschte Hände ohne Pinch: Würfel bewegt sich nicht', rausch < 0.002 && !w.gehalten && w.skala === 1, { mm: +(rausch * 1000).toFixed(2), skala: w.skala, ereignisse: s.haende.ereignisse });

  // Greifen per Pinch, anheben, loslassen → fällt zurück auf den Tisch
  const ziel = wp.clone();
  const hg = handgelenkFuer(ziel, { art: 'pinch' });
  const greifFolge = folge(3200, (t) => {
    let art = 'offen', p = hg.clone();
    if (t >= 400) art = 'pinch';
    if (t >= 900 && t < 1500) p.y += 0.25 * (t - 900) / 600;
    if (t >= 1500) p.y += 0.25;
    if (t >= 2300) art = 'offen';
    return { rechts: ser(erzeugeHand({ art, seite: 'rechts', p, jitter: 0.001, rnd })) };
  });
  await haende(greifFolge);
  await warte(1150);
  s = await status();
  const gehalten1 = objekt(s, 'wuerfel').gehalten, haelt = s.haende.rechts.haelt;
  await warte(900);
  s = await status();
  const oben = objekt(s, 'wuerfel').pos, holo = objekt(s, 'wuerfel').zustand;
  await page.screenshot({ path: path.join(SHOTS, '03-gegriffen.png') });
  pruefe('Pinch greift Würfel (nah)', gehalten1 && haelt === w.id, { gehalten: gehalten1, haelt });
  pruefe('Würfel folgt der Hand nach oben, als Hologramm', oben[1] > w5[1] + 0.2 && holo === 'holo', { oben, holo });
  await warte(3000);
  s = await status(); w = objekt(s, 'wuerfel');
  pruefe('Loslassen → fällt zurück auf den Tisch', !w.gehalten && Math.abs(w.pos[1] - (TISCH_Y + 0.03)) < 0.01, w.pos);
  await haende(null);

  // Modell (alle Formen) laden, zerlegen, zusammensetzen
  const erg = await jimmy((m) => window.__jimmy.ladeModell(m), ALLE_FORMEN);
  pruefe('ladeModell (alle Formen)', erg.ok && erg.teile === 7, erg);
  await warte(1500);
  s = await status();
  const m = objekt(s, 'modell');
  pruefe('Modell steht vor Lias', m && m.pos[2] < -0.2 && m.pos[1] > 0, m && m.pos);
  const vorher = m.teile.map((t) => t.pos);
  await jimmy(() => window.__jimmy.zerlegen());
  await warte(1600);
  s = await status();
  let m2 = objekt(s, 'modell');
  const weg = m2.teile.map((t, i) => Math.hypot(t.pos[0] - m2.pos[0] - (vorher[i][0] - m.pos[0]), t.pos[1] - m2.pos[1] - (vorher[i][1] - m.pos[1]), t.pos[2] - m2.pos[2] - (vorher[i][2] - m.pos[2])));
  pruefe('Zerlegen: alle Teile bewegt', m2.zerlegt === 1 && weg.every((d) => d > 0.03), weg.map((d) => +d.toFixed(2)));
  await page.screenshot({ path: path.join(SHOTS, '04-modell-zerlegt.png') });
  await jimmy(() => window.__jimmy.zusammensetzen());
  await warte(1600);
  s = await status();
  m2 = objekt(s, 'modell');
  const rel = m2.teile.map((t, i) => Math.hypot(t.pos[0] - m2.pos[0] - (vorher[i][0] - m.pos[0]), t.pos[1] - m2.pos[1] - (vorher[i][1] - m.pos[1]), t.pos[2] - m2.pos[2] - (vorher[i][2] - m.pos[2])));
  pruefe('Zusammensetzen: Teile zurück', m2.zerlegt === 0 && rel.every((d) => d < 0.005), rel.map((d) => +d.toFixed(3)));

  // GLB aus der (Mock-)Bibliothek
  if (!ECHT) {
    const g = await jimmy((info) => window.__jimmy.ladeGlb('models/library/testturm.glb', info), BIBLIOTHEK[0]);
    pruefe('GLB laden (fetch mit Token → GLTFLoader)', g.ok && g.teile === 3, g);
    await warte(800);
    s = await status();
    const gl = objekt(s, 'glb');
    pruefe('GLB hat Lizenz + 3 Teile + Größe ≈ skala_m', gl && gl.lizenz === 'CC BY 4.0' && gl.teile.length === 3, gl && { name: gl.name, pos: gl.pos, lizenz: gl.lizenz });
    await jimmy(() => window.__jimmy.zerlegen());
    await warte(1500);
    s = await status();
    pruefe('GLB zerlegen nach Teil-Meshes', objekt(s, 'glb').zerlegt === 1);
    await page.screenshot({ path: path.join(SHOTS, '05-glb-zerlegt.png') });
    await jimmy(() => window.__jimmy.zusammensetzen());
    // per Chat-Event modell_glb (ersetzt das gleiche Modell)
    const r = await jimmy(() => window.__jimmy.sage('Zeig mir den Turm aus der Bibliothek'));
    await warte(1200);
    s = await status();
    pruefe('Chat → Event modell_glb → GLB geladen', r.ereignisse.some((e) => e[0] === 'modell_glb') && s.objekte.filter((o) => o.art === 'glb').length === 1, { events: r.ereignisse.map((e) => e[0]) });
  }

  // Physik-Modi: Uhr-Menü-Weg (direkt) und per Chat-Event
  await jimmy(() => window.__jimmy.physik('mars'));
  s = await status();
  pruefe('Physik-Modus Mars + HUD-Hinweis', s.physik.modus === 'mars' && /MARS/.test(s.hud.text), { modus: s.physik.modus, hud: s.hud.text });
  if (!ECHT) {
    await jimmy(() => window.__jimmy.sage('Mondschwerkraft bitte'));
    await warte(300);
    s = await status();
    pruefe('Chat → szene physik mond', s.physik.modus === 'mond' && /MOND/.test(s.hud.text), { modus: s.physik.modus, hud: s.hud.text });
  }
  await jimmy(() => window.__jimmy.physik('zeitlupe'));
  s = await status();
  pruefe('Zeitlupe an', s.physik.zeitlupe === true, s.physik);
  await jimmy(() => window.__jimmy.physik('normal'));
  s = await status();
  pruefe('Zurück auf Normal', s.physik.modus === 'normal' && s.physik.zeitlupe === false);

  // Gespräch (Vollduplex über WS-Mock) → Ring sichtbar → Satz → Chat → Szene
  if (!ECHT) {
    mock.liveText = 'Zerleg das Modell';
    await jimmy(() => window.__jimmy.hoeren(true));
    await page.waitForFunction(() => ['zuhoeren', 'lias', 'denkt', 'jimmy'].includes(window.__jimmy.status().gespraech.zustand), null, { timeout: 5000 }).catch(() => {});
    await warte(700);
    s = await status();
    pruefe('Gespräch live (WebSocket) + Ring sichtbar', s.gespraech.modus === 'live' && s.ring.modus !== 'aus' && s.ring.anKamera, { gespraech: s.gespraech, ring: s.ring });
    await jimmy(() => window.__jimmy.hoeren(false));
    await page.waitForFunction(() => { const st = window.__jimmy.status(); return st.objekte.some((o) => o.modell !== undefined && o.zerlegt === 1); }, null, { timeout: 9000 }).catch(() => {});
    s = await status();
    pruefe('Gesprochen „Zerleg das Modell“ → Chat → zerlegt', s.objekte.some((o) => o.zerlegt === 1), { ws: mock.ws, aufrufe: mock.aufrufe.filter((a) => /stt|chat|tts/.test(a)).slice(-6) });
    pruefe('Gesprächsmodus bleibt offen', s.gespraech.zustand !== 'aus', s.gespraech);
    await page.screenshot({ path: path.join(SHOTS, '06-ring-gespraech.png') });
    pruefe('TTS abgerufen (satzweise)', mock.aufrufe.includes('POST tts'));
    await jimmy(() => window.__jimmy.gespraechStopp());
  }

  // Kugel statt Ring umschalten (gespeichert)
  await jimmy(() => window.__jimmy.anzeige('kugel'));
  await warte(200);
  s = await status();
  const gespeichert = await page.evaluate(() => JSON.parse(localStorage.getItem('jimmy-quest-einstellungen') || '{}').anzeige);
  pruefe('Kugel umschalten (sichtbar, Ring aus, gespeichert)', s.kugel.sichtbar && s.ring.modus === 'aus' && gespeichert === 'kugel', { kugel: s.kugel.sichtbar, ring: s.ring.modus, gespeichert });
  await jimmy(() => window.__jimmy.anzeige('ring'));

  // Wand-Fenster nur auf Befehl
  if (!ECHT) {
    await jimmy(() => window.__jimmy.sage('Häng mir den Tagesplan an die Wand'));
    s = await status();
    pruefe('Chat → szene fenster → Zeichen-Modus', s.zeichnet === 'tag', { zeichnet: s.zeichnet, hud: s.hud.text });
    // Rechteck mit der Fingerspitze an die Wand (z = −1,6) zeichnen
    const wandZ = -1.6 + 0.01, ecken = [[-0.3, 1.1], [0.3, 1.1], [0.3, 1.5], [-0.3, 1.5], [-0.3, 1.1]];
    const pts = []; for (let i = 0; i < 4; i++) for (let k = 0; k <= 10; k++) { const a = ecken[i], b = ecken[i + 1]; pts.push([a[0] + (b[0] - a[0]) * k / 10, a[1] + (b[1] - a[1]) * k / 10]); }
    const zeichneFolge = folge(pts.length * 60 + 1200, (t) => {
      const i = Math.floor(t / 60);
      const weg = i >= pts.length;
      const p = weg ? [0.1, 1.2, -1.2] : [pts[i][0], pts[i][1], wandZ];
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0));
      return { rechts: ser(erzeugeHand({ art: 'zeigen', seite: 'rechts', p: handgelenkFuer(new THREE.Vector3(...p), { art: 'zeigen', gelenk: 'index-finger-tip', q }), q })) };
    });
    await haende(zeichneFolge);
    await warte(pts.length * 60 + 1500);
    s = await status();
    const f = s.fenster.find((x) => x.inhalt === 'tag');
    pruefe('Rechteck an die Wand gezeichnet → Fenster', !!f && Math.abs(f.breite - 0.6) < 0.08 && Math.abs(f.hoehe - 0.4) < 0.08, { fenster: s.fenster, zeichnet: s.zeichnet });
    pruefe('Fenster-Daten von /api/day geholt', mock.aufrufe.some((a) => a.startsWith('GET day/')));
    await haende(null);
    const ok2 = await jimmy(() => window.__jimmy.fenster('wetter', { punkte: [[0.5, 1.2, -1.59], [0.9, 1.2, -1.59], [0.9, 1.45, -1.59], [0.5, 1.45, -1.59]] }));
    s = await status();
    pruefe('Wetter-Fenster (direkt) + gespeichert', ok2 && s.fenster.length === 2 && (await page.evaluate(() => JSON.parse(localStorage.getItem('jimmy-quest-fenster') || '[]').length)) === 2);
    await blickRunter(0.15);
    await warte(800);
    await page.screenshot({ path: path.join(SHOTS, '07-wandfenster.png') });
  }

  // Gesten-Rauchtest (gründliche Gesten-Tests: eigener Unterauftrag): Uhr-Menü, Rufen, Knüllen → Papierkugel
  await blickRunter(0);
  const KOPF_J = { p: [0, 1.6, 0], q: [0, 0, 0, 1] }, kopfV = { p: new THREE.Vector3(0, 1.6, 0), q: new THREE.Quaternion() };
  {
    const rnd2 = zufall(6);
    const pU = new THREE.Vector3(-0.05, 1.33, -0.3);
    const uhrHand = (j = 0.002) => erzeugeHand({ art: 'locker', seite: 'links', p: pU, q: orientierung(RECHTS, pU.clone().sub(kopfV.p).normalize()), jitter: j, rnd: rnd2 });
    const arm = unterarmPose(uhrHand(0).gelenke, 'links', kopfV);
    const qR = orientierung(LINKS, UNTEN);
    const fern = arm.uhrPunkt.clone().add(new THREE.Vector3(0.15, 0, 0));
    await haende(folge(1400, (t) => {
      const a = t < 500 ? 0 : t < 700 ? (t - 500) / 200 : t < 1000 ? 1 : t < 1200 ? 1 - (t - 1000) / 200 : 0;
      return { kopf: KOPF_J, links: ser(uhrHand()), rechts: ser(erzeugeHand({ art: 'zeigen', q: qR, p: handgelenkFuer(fern.clone().lerp(arm.uhrPunkt, a), { art: 'zeigen', q: qR, gelenk: 'index-finger-tip' }), jitter: 0.002, rnd: rnd2 })) };
    }));
    await warte(1700);
    s = await status();
    pruefe('Uhr-Menü: Handgelenk zum Gesicht + Tipp → offen', s.menue.offen, { menue: s.menue, links: s.haende.links.gesicht, ereignisse: s.haende.ereignisse });
    await page.screenshot({ path: path.join(SHOTS, '08-uhrmenue.png') });
    // Rufen: linke Handfläche nach oben, dann Faust
    const qO = orientierung(VORN, OBEN), pR = new THREE.Vector3(-0.15, 1.15, -0.35);
    await haende(folge(1300, (t) => ({ kopf: KOPF_J, links: ser(erzeugeHand({ art: t < 600 ? 'offen' : 'faust', seite: 'links', p: pR, q: qO, jitter: 0.002, rnd: rnd2 })) })));
    await warte(1100);
    s = await status();
    const gerufen = s.objekte.find((o) => o.flug && o.flug.startsWith('rufen'));
    pruefe('Rufen (Handfläche oben → Faust): Objekt fliegt her', !!gerufen, { ereignisse: s.haende.ereignisse, objekte: s.objekte.map((o) => [o.id, o.flug]) });
    await haende(null);
    await warte(6500); // schwebt 6 s, dann fällt es wieder
    // Knüllen: beide Hände pinchen den Würfel seitlich und drücken ihn zusammen
    s = await status();
    const wk = objekt(s, 'wuerfel');
    const mitte = new THREE.Vector3(...wk.pos);
    const seit = (h) => ({ l: mitte.clone().add(new THREE.Vector3(-h, 0, 0)), r: mitte.clone().add(new THREE.Vector3(h, 0, 0)) });
    await haende(folge(2200, (t) => {
      const h = t < 900 ? 0.045 : Math.max(0.01, 0.045 - (t - 900) / 1000 * 0.08);
      const z = seit(h);
      return {
        kopf: KOPF_J,
        rechts: ser(erzeugeHand({ art: t < 150 ? 'offen' : 'pinch', p: handgelenkFuer(z.r), jitter: 0.001, rnd: rnd2 })),
        links: ser(erzeugeHand({ art: t < 400 ? 'offen' : 'pinch', seite: 'links', p: handgelenkFuer(z.l, { seite: 'links' }), jitter: 0.001, rnd: rnd2 })),
      };
    }));
    await warte(2600);
    s = await status();
    pruefe('Zwei Hände zusammendrücken → Papierkugel', s.objekte.some((o) => o.art === 'papier') && !s.objekte.some((o) => o.id === wk.id), { ereignisse: s.haende.ereignisse, objekte: s.objekte.map((o) => o.id + ':' + o.art) });
    pruefe('Papierkugel liegt danach in der Hand (Pinch hält)', s.objekte.some((o) => o.art === 'papier' && o.gehalten), s.objekte.filter((o) => o.art === 'papier'));
    await haende(null);
  }

  // TTS abspielen (Analyser-Pegel)
  const t = await jimmy(() => window.__jimmy.tts('Hallo Lias, hier ist Jimmy.', 'edge')).catch((e) => ({ fehler: e.message }));
  pruefe('TTS abspielen mit Pegel', !t.fehler && t.bytes > 1000 && t.maxPegel > 0, t);

  if (ECHT && process.env.JIMMY_SAGE) {
    const r = await jimmy((x) => window.__jimmy.sage(x), process.env.JIMMY_SAGE);
    await warte(4000);
    s = await status();
    pruefe('Echter Chat: ' + process.env.JIMMY_SAGE, r.antwort.length > 0 || r.ereignisse.some((e) => /modell/.test(e[0])), { antwort: r.antwort.slice(0, 200), events: r.ereignisse.map((e) => e[0]) });
  }

  // Log am Server
  await jimmy(() => window.__jimmy.log('e2e-ende', { ok: true }));
  await warte(1500);
  if (mock) {
    const msgs = mock.log.map((e) => e.msg);
    pruefe('Log kommt am Server an', msgs.includes('XR-Sitzung gestartet') && msgs.includes('Test: e2e-ende'), { eintraege: mock.log.length });
  }
  await page.evaluate(() => window.__jimmy._szene.sitzung.end());
  await warte(500);
  pruefe('Sitzungsende → Startseite', await page.isVisible('#start'));
} catch (e) {
  pruefe('Ablauf', false, e.message + ' ' + String(e.stack).split('\n').slice(1, 3).join(' '));
  await page.screenshot({ path: path.join(SHOTS, 'fehler.png') }).catch(() => {});
}

const echteFehler = fehler.filter((f) => !/favicon|ERR_ABORTED/.test(f));
pruefe('Keine JS-/Konsolenfehler', !echteFehler.length, echteFehler.slice(0, 5));
await browser.close();
if (mock) mock.srv.close();
const nOk = ergebnisse.filter((e) => e.ok).length;
console.log(`\n${nOk}/${ergebnisse.length} ok`);
fs.writeFileSync(path.join(SHOTS, 'ergebnis.json'), JSON.stringify(ergebnisse, null, 2));
process.exit(nOk === ergebnisse.length ? 0 : 1);
