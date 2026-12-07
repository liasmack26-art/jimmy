// Emulator-Test (IWER, Quest 3) mit Playwright/Chromium headless.
// Ohne Env: gegen den Ersatz-Server (e2e/mockserver.mjs). Mit JIMMY_BASIS=https://…/jimmy und JIMMY_TOKEN=… gegen den echten Pi.
// Screenshots nach JIMMY_SHOTS (Standard: ./e2e-shots).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { starteMock } from './mockserver.mjs';
import { ALLE_FORMEN } from '../test/testmodell.js';

const SHOTS = process.env.JIMMY_SHOTS || path.resolve('e2e-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const ECHT = !!process.env.JIMMY_BASIS;
const ergebnisse = [];
const pruefe = (name, ok, info) => { ergebnisse.push({ name, ok: !!ok, info }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${info !== undefined ? ' – ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`); };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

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

try {
  // Token: Mock → per Einmal-Code koppeln (UI-Test); echt → Token vorab setzen
  if (ECHT) await page.addInitScript((t) => localStorage.setItem('jimmy-quest-token', t), process.env.JIMMY_TOKEN);
  await page.goto(basis + '/quest/?emu=1&debug=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jimmy, null, { timeout: 15000 });
  await page.evaluate(() => window.__jimmy.bereit());
  pruefe('Seite lädt, Szene + Physik bereit', true);
  if (!ECHT) {
    pruefe('Startseite zeigt Koppeln', await page.isVisible('#koppeln'));
    await page.fill('#code', 'TESTCODE');
    await page.screenshot({ path: path.join(SHOTS, '01-koppeln.png') });
    await page.click('#koppelKnopf');
    await page.waitForSelector('#bereit:not([hidden])', { timeout: 5000 });
    pruefe('Koppeln per Einmal-Code', (await status()).token === 'quest');
  }
  await page.screenshot({ path: path.join(SHOTS, '02-start.png') });

  // XR starten
  await page.click('#los');
  await page.waitForFunction(() => window.__jimmy.status().xr, null, { timeout: 15000 });
  let s = await status();
  pruefe('XR-Sitzung im Emulator', s.xr && s.modus === 'immersive-ar', { modus: s.modus, features: s.merkmale.aktiv, blend: s.merkmale.blend });
  await warte(2500);
  s = await status();
  const w = s.objekte.find((o) => o.art === 'wuerfel');
  pruefe('Würfel fällt auf den Boden (y≈0.05)', w && Math.abs(w.pos[1] - 0.05) < 0.02, w && w.pos);
  pruefe('Kugel rendert vor Lias', s.kugel.pos[2] < -0.5 && s.kugel.pos[1] > 1, s.kugel.pos);
  pruefe('Ersatz-Boden aktiv (keine Ebenen im Emulator)', s.zimmer.ersatzBoden);
  const pix = await page.evaluate(() => {
    const c = document.querySelector('#welt'); const gl = c.getContext('webgl2');
    return { w: c.width, h: c.height, gl: !!gl };
  });
  pruefe('WebGL-Canvas da', pix.gl && pix.w > 100, pix);
  // Kopf etwas nach unten neigen, damit Würfel und Modell im Bild sind (Blickrichtung waagrecht bleibt gleich)
  await page.evaluate(() => { const a = -0.62 / 2; window.__jimmyEmu.quaternion.set(Math.sin(a), 0, 0, Math.cos(a)); });
  await warte(400);
  await page.screenshot({ path: path.join(SHOTS, '03-xr-kugel-wuerfel.png') });

  // Modell mit allen Formen
  const erg = await jimmy((m) => window.__jimmy.ladeModell(m), ALLE_FORMEN);
  pruefe('ladeModell (alle Formen)', erg.ok && erg.teile === 7, erg);
  await warte(1500);
  s = await status();
  const m = s.objekte.find((o) => o.art === 'modell');
  pruefe('Modell steht vor Lias und ruht', m && m.pos[2] < -0.2 && m.pos[1] > 0 && m.pos[1] < 0.5, m && m.pos);
  pruefe('Modell hat 7 Teile mit Formen', m && m.teile.length === 7 && new Set(m.teile.map((t) => t.form)).size === 7);
  await page.screenshot({ path: path.join(SHOTS, '04-modell.png') });
  const vorher = m.teile.map((t) => t.pos);

  // Zerlegen
  await jimmy(() => window.__jimmy.zerlegen());
  await warte(1600);
  s = await status();
  let m2 = s.objekte.find((o) => o.art === 'modell');
  const weg = m2.teile.map((t, i) => Math.hypot(t.pos[0] - m2.pos[0] - (vorher[i][0] - m.pos[0]), t.pos[1] - m2.pos[1] - (vorher[i][1] - m.pos[1]), t.pos[2] - m2.pos[2] - (vorher[i][2] - m.pos[2]))); // relativ zum Modell (wird angehoben)
  pruefe('Zerlegen: alle Teile bewegt', m2.zerlegt === 1 && weg.every((d) => d > 0.05), weg.map((d) => +d.toFixed(2)));
  await page.screenshot({ path: path.join(SHOTS, '05-zerlegt.png') });
  // Zusammensetzen
  await jimmy(() => window.__jimmy.zusammensetzen());
  await warte(1600);
  s = await status();
  m2 = s.objekte.find((o) => o.art === 'modell');
  const p0 = m.pos, p1 = m2.pos; // Modell wurde beim Zerlegen angehoben → relative Lage vergleichen
  const rel = m2.teile.map((t, i) => Math.hypot(t.pos[0] - p1[0] - (vorher[i][0] - p0[0]), t.pos[1] - p1[1] - (vorher[i][1] - p0[1]), t.pos[2] - p1[2] - (vorher[i][2] - p0[2])));
  pruefe('Zusammensetzen: Teile zurück', m2.zerlegt === 0 && rel.every((d) => d < 0.005), rel.map((d) => +d.toFixed(3)));

  // Greifen mit der emulierten Hand (Pinch) und loslassen
  const greif = await page.evaluate(async () => {
    const dev = window.__jimmyEmu, st = () => window.__jimmy.status();
    const wu = st().objekte.find((o) => o.art === 'wuerfel');
    dev.primaryInputMode = 'hand';
    await new Promise((r) => setTimeout(r, 400));
    const h = dev.hands.right;
    // Greifpunkt (Pinch-Mitte) bei geschlossenem Pinch messen, dann offen zum Würfel fahren und schließen
    const e = window.__jimmy._szene.eingabe.seiten.rechts;
    h.position.set(wu.pos[0] + 2, wu.pos[1] + 0.3, wu.pos[2]); // weit rechts: Strahl trifft nichts
    h.updatePinchValue(1);
    await new Promise((r) => setTimeout(r, 300));
    const off = e.greifPunkt.clone().sub(h.position);
    h.updatePinchValue(0);
    await new Promise((r) => setTimeout(r, 300));
    h.position.set(wu.pos[0] - off.x, wu.pos[1] - off.y, wu.pos[2] - off.z);
    await new Promise((r) => setTimeout(r, 300));
    h.updatePinchValue(1);
    await new Promise((r) => setTimeout(r, 400));
    const gehalten = st().objekte.find((o) => o.id === wu.id).gehalten;
    const art = e.art;
    h.position.set(h.position.x, h.position.y + 0.5, h.position.z);
    await new Promise((r) => setTimeout(r, 400));
    const oben = st().objekte.find((o) => o.id === wu.id).pos;
    h.updatePinchValue(0);
    await new Promise((r) => setTimeout(r, 2000));
    const unten = st().objekte.find((o) => o.id === wu.id).pos;
    return { art, gehalten, start: wu.pos, oben, unten, pinch: +e.pinchWert.toFixed(3) };
  });
  pruefe('Hand-Pinch greift Würfel', greif.art === 'hand' && greif.gehalten, greif);
  pruefe('Würfel folgt der Hand nach oben', greif.oben[1] > greif.start[1] + 0.3, greif.oben);
  pruefe('Loslassen → fällt wieder auf den Boden', Math.abs(greif.unten[1] - 0.05) < 0.02, greif.unten);

  // Regal
  const regal = await jimmy(() => window.__jimmy.regal());
  pruefe('Regal (GET api/models)', Array.isArray(regal) && regal.length > 0, { anzahl: regal.length, erstes: regal[0] && regal[0].name });
  await warte(300);
  await page.screenshot({ path: path.join(SHOTS, '06-regal.png') });
  await jimmy(() => window.__jimmy._szene.regalPanel.beiKlick('zu'));

  if (!ECHT) {
    // Sprache: aufnehmen (Fake-Mikro) → STT → Chat-Event szene → zerlegen
    await jimmy(() => window.__jimmy.hoeren(true));
    await warte(1200);
    await jimmy(() => window.__jimmy.hoeren(false));
    await page.waitForFunction(() => { const m = window.__jimmy.status().objekte.find((o) => o.art === 'modell'); return m && m.zerlegt === 1; }, null, { timeout: 8000 }).catch(() => {});
    s = await status();
    pruefe('Sprache → STT → Chat → szene:zerlegen', s.objekte.find((o) => o.art === 'modell').zerlegt === 1, { aufrufe: mock.aufrufe.filter((a) => /stt|chat|tts/.test(a)) });
    // sage(): modell-Event lädt Modell vom Server
    const r = await jimmy(() => window.__jimmy.sage('Gib mir einen Würfel'));
    await warte(1500);
    s = await status();
    pruefe('sage() → Event modell → Modell vom Server', r.ereignisse.some((e) => e[0] === 'modell') && s.objekte.some((o) => o.serverId === 1), { antwort: r.antwort, untertitel: s.kugel.untertitel });
    pruefe('TTS abgerufen', mock.aufrufe.includes('POST tts'));
    await page.screenshot({ path: path.join(SHOTS, '07-sage.png') });
  }

  // TTS abspielen (Analyser-Pegel)
  const t = await jimmy(() => window.__jimmy.tts('Hallo Lias, hier ist Jimmy.', 'edge')).catch((e) => ({ fehler: e.message }));
  pruefe('TTS abspielen mit Pegel', !t.fehler && t.bytes > 1000 && t.maxPegel > 0, t);

  if (ECHT && process.env.JIMMY_SAGE) {
    const r = await jimmy((x) => window.__jimmy.sage(x), process.env.JIMMY_SAGE);
    await warte(4000);
    s = await status();
    pruefe('Echter Chat: ' + process.env.JIMMY_SAGE, r.antwort.length > 0 || r.ereignisse.some((e) => e[0] === 'modell'), { antwort: r.antwort.slice(0, 200), events: r.ereignisse.map((e) => e[0]), objekte: s.objekte.map((o) => o.name || o.art) });
    await page.screenshot({ path: path.join(SHOTS, '09-echt-sage.png') });
  }
  if (ECHT && process.env.JIMMY_MODELL_ID) {
    const r = await jimmy((id) => window.__jimmy.ladeVomServer(id), process.env.JIMMY_MODELL_ID);
    pruefe('Beispiel-Modell vom Pi', r.ok, r);
    await warte(1500);
    await jimmy(() => window.__jimmy.zerlegen());
    await warte(1800);
    s = await status();
    const mm = s.objekte.find((o) => String(o.serverId) === String(process.env.JIMMY_MODELL_ID));
    pruefe('Beispiel-Modell zerlegt', mm && mm.zerlegt === 1, mm && { name: mm.name, teile: mm.teile.length });
    await page.screenshot({ path: path.join(SHOTS, '08-echt-zerlegt.png') });
  }

  // Log am Server
  await jimmy(() => window.__jimmy.log('e2e-ende', { ok: true }));
  await warte(1500);
  if (mock) {
    const msgs = mock.log.map((e) => e.msg);
    pruefe('Log kommt am Server an', msgs.includes('XR-Sitzung gestartet') && msgs.includes('Test: e2e-ende'), { eintraege: mock.log.length, ohneToken: mock.log.filter((e) => !e.auth).length });
  }
  // XR beenden
  await page.evaluate(() => window.__jimmy._szene.sitzung.end());
  await warte(500);
  pruefe('Sitzungsende → Startseite', await page.isVisible('#start'));
} catch (e) {
  pruefe('Ablauf', false, e.message);
  await page.screenshot({ path: path.join(SHOTS, 'fehler.png') }).catch(() => {});
}

const echteFehler = fehler.filter((f) => !/favicon|ERR_ABORTED/.test(f));
pruefe('Keine JS-Fehler', !echteFehler.length, echteFehler.slice(0, 5));
await browser.close();
if (mock) mock.srv.close();
const nOk = ergebnisse.filter((e) => e.ok).length;
console.log(`\n${nOk}/${ergebnisse.length} ok`);
fs.writeFileSync(path.join(SHOTS, 'ergebnis.json'), JSON.stringify(ergebnisse, null, 2));
process.exit(nOk === ergebnisse.length ? 0 : 1);
