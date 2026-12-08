// G Gesten-Härtung: e2e-Gestentests (IWER Quest 3 + Playwright) mit simulierten Hand-Gelenkdaten.
// Realistische Quest-Posen: ±3 mm Jitter je Gelenk, ±1° am Handgelenk, kurze Tracking-Aussetzer (20–80 ms).
// Jedes Szenario läuft in einer frischen Seite (frische XR-Sitzung, Tisch 74 cm, Würfel liegt und ruht).
// Ereignisse werden in der Seite direkt an greifen.js / gesten.js abgegriffen (window.__ev).
// Aufruf: node e2e/gesten.mjs [filter]   (filter = Teil des Szenario-Namens, optional)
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
const FILTER = process.argv[2] || '';
const ergebnisse = [];
let szenario = '';
const pruefe = (name, ok, info) => { ergebnisse.push({ szenario, name, ok: !!ok, info }); console.log(`${ok ? 'OK  ' : 'FAIL'} [${szenario}] ${name}${info !== undefined ? ' – ' + (typeof info === 'string' ? info : JSON.stringify(info)) : ''}`); };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const mm = (x) => +(x * 1000).toFixed(1);

// ---------- Raum ----------
const TISCH_Y = 0.74;
const RAUM = { ebenen: [
  { label: 'table', p: [0, TISCH_Y, -0.55], breite: 1.0, tiefe: 0.7 },
  { label: 'wall', orientierung: 'vertical', p: [0, 1.3, -1.6], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], breite: 3, tiefe: 2.6 },
] };
const KOPF_J = { p: [0, 1.6, 0], q: [0, 0, 0, 1] };
const KOPF_V = { p: new THREE.Vector3(0, 1.6, 0), q: new THREE.Quaternion() };

// ---------- Hände (Node) ----------
const MS = 20; // 50 Hz
const ser = (hand) => { if (!hand) return null; const o = {}; for (const [n, j] of hand.gelenke) o[n] = [j.p.x, j.p.y, j.p.z, j.q.x, j.q.y, j.q.z, j.q.w, j.r]; return o; };
let rnd = zufall(1);
/** Realistische Hand: ±3 mm Jitter je Gelenk, ±1° Handgelenk. p = Handgelenk. */
const hand = (art, seite, p, opt = {}) => erzeugeHand({ art, seite, p, q: opt.q || null, jitter: opt.jitter ?? 0.003, winkelJitter: opt.winkel ?? 1, rnd, pinchAbstand: opt.pinchAbstand, mittelAbstand: opt.mittelAbstand });
/** Hand so, dass der Pinch-Punkt (bzw. gelenk) auf ziel liegt */
const handBei = (art, seite, ziel, opt = {}) => hand(art, seite, handgelenkFuer(ziel, { art: opt.bezug || 'pinch', seite, q: opt.q || null, gelenk: opt.gelenk || null }), opt);
/**
 * Folge mit Echtzeit-Abspielung. fn(t, i) → {links?: Hand, rechts?: Hand, kopf?}. Kurze Tracking-Aussetzer (1–4 Frames)
 * mit Wahrscheinlichkeit `aussetzer` je Frame und Hand, außer wenn ruhig(t) true ist. Letzter Frame nie Aussetzer.
 */
function folge(dauerMs, fn, { aussetzer = 0.01, ruhig = () => false, seed = 11 } = {}) {
  const r = zufall(seed); const luecke = { links: 0, rechts: 0 };
  const f = []; const n = Math.ceil(dauerMs / MS);
  for (let i = 0; i < n; i++) {
    const t = i * MS; const e = fn(t, i) || {};
    const fr = { kopf: e.kopf || KOPF_J };
    for (const s of ['links', 'rechts']) {
      let h = e[s] ? ser(e[s]) : null;
      if (h && i < n - 1) {
        if (luecke[s] > 0) { luecke[s]--; h = null; }
        else if (!ruhig(t) && r() < aussetzer) { luecke[s] = Math.floor(r() * 3); h = null; }
      }
      fr[s] = h;
    }
    f.push(fr);
  }
  return { folge: f, ms: MS };
}
const lerp = (a, b, x) => a.clone().lerp(b, Math.max(0, Math.min(1, x)));

// ---------- Browser ----------
const mock = await starteMock(Number(process.env.JIMMY_PORT) || 18766);
const basis = mock.url;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JIMMY_CHROME || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, permissions: ['microphone'] });
const alleFehler = [];

// einmal koppeln (Token bleibt im localStorage des Kontexts)
{
  const p = await ctx.newPage();
  await p.goto(basis + '/quest/?emu=1', { waitUntil: 'load' });
  await p.waitForFunction(() => window.__jimmy, null, { timeout: 15000 });
  await p.fill('#code', 'TESTCODE'); await p.click('#koppelKnopf');
  await p.waitForSelector('#bereit:not([hidden])', { timeout: 5000 });
  await p.close();
}

let page = null;
const jimmy = (fn, ...a) => page.evaluate(fn, ...a);
const status = () => jimmy(() => window.__jimmy.status());
const objekt = (s, art) => s.objekte.find((o) => o.art === art);
const haende = (q) => jimmy((x) => window.__jimmy.haende(x), q);
const spiele = async (q, extraMs = 150) => { await haende(q); await warte(q.folge.length * MS + extraMs); };
const ev = (filter = {}) => jimmy((f) => window.__ev.filter((e) => Object.entries(f).every(([k, v]) => e[k] === v)), filter);
const evReset = () => jimmy(() => { window.__ev.length = 0; });
const zaehle = async (typ) => (await ev({ typ })).length;

async function neueSitzung({ init = null } = {}) {
  if (page) await page.close().catch(() => {});
  page = await ctx.newPage();
  const fehler = [];
  page.on('pageerror', (e) => fehler.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') fehler.push('console: ' + m.text()); });
  page.__fehler = fehler;
  if (init) await page.addInitScript(init);
  await page.goto(basis + '/quest/?emu=1', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__jimmy, null, { timeout: 15000 });
  await page.evaluate(() => window.__jimmy.bereit());
  await page.waitForFunction(() => !document.querySelector('#los').disabled, null, { timeout: 10000 });
  await jimmy((r) => window.__jimmy.raum(r), RAUM);
  await page.click('#los');
  await page.waitForFunction(() => window.__jimmy.status().xr, null, { timeout: 15000 });
  await page.waitForFunction(() => { const w = window.__jimmy.status().objekte.find((o) => o.art === 'wuerfel'); return w && w.ruht && w.zustand === 'echt'; }, null, { timeout: 15000 });
  await jimmy(() => {
    const sz = window.__jimmy._szene; window.__ev = [];
    const v3 = (v) => (v ? [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)] : null);
    for (const typ of ['greifen', 'loslassen', 'loeschen', 'zweiHandStart', 'zweiHandEnde', 'zerlegen', 'zusammensetzen', 'knuellen'])
      sz.greifen.on(typ, (e) => window.__ev.push({ q: 'g', typ, id: e.id, seite: e.seite, v: v3(e.v), grund: e.grund, t: performance.now() }));
    for (const typ of ['pinchStart', 'pinchEnde', 'mittelStart', 'mittelEnde', 'rufen', 'uhrTipp', 'ziehen', 'ueberSchulter', 'handVerloren'])
      sz.handSystem.on(typ, (e) => window.__ev.push({ q: 'h', typ, id: e.id, seite: e.seite, t: performance.now() }));
    // Probe: Positionsverlauf eines Objekts (alle ~16 ms)
    window.__probeStart = (id) => {
      const o = sz.objekte.finde(id); const p0 = o.obj.position.clone();
      window.__probe = { o, p0, max: 0, sprung: 0, minY: Infinity, letzt: p0.clone(), punkte: [] };
      clearInterval(window.__probeIv);
      window.__probeIv = setInterval(() => {
        const P = window.__probe; const p = P.o.obj.position;
        P.max = Math.max(P.max, p.distanceTo(P.p0)); P.sprung = Math.max(P.sprung, p.distanceTo(P.letzt)); P.minY = Math.min(P.minY, p.y);
        P.letzt.copy(p); if (P.punkte.length < 4000) P.punkte.push([+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4), Math.round(performance.now())]);
      }, 16);
      return true;
    };
    window.__probeStop = () => { clearInterval(window.__probeIv); const P = window.__probe; return { max: P.max, sprung: P.sprung, minY: P.minY, punkte: P.punkte }; };
    window.__quat = (id) => { const o = sz.objekte.finde(id); const q = o.obj.quaternion; return [q.x, q.y, q.z, q.w]; };
  });
  return page;
}
async function wuerfelStatus() { const s = await status(); return objekt(s, 'wuerfel'); }

const SZENARIEN = [];
const szene = (name, fn) => SZENARIEN.push({ name, fn });

// =====================================================================================================
szene('Ruhe 30 s + Raum-Updates + Hand am Würfel', async () => {
  await neueSitzung();
  const w = await wuerfelStatus(); const c = V(w.pos);
  await jimmy((id) => window.__probeStart(id), w.id);
  rnd = zufall(101);
  // 10 s: rechte Hand ruhig 4–6 cm über/neben dem Würfel (offen/locker wechselnd, kein Pinch), linke daneben
  const nah = folge(10000, (t) => ({
    rechts: hand(t % 2400 < 1200 ? 'offen' : 'locker', 'rechts', handgelenkFuer(c.clone().add(new THREE.Vector3(0.0, 0.055, 0.0)), { art: 'locker' }), { winkel: 2 }),
    links: hand('locker', 'links', c.clone().add(new THREE.Vector3(-0.13, 0.07, 0.06))),
  }), { aussetzer: 0.02 });
  await haende(nah);
  // 300 Raum-„Aktualisierungen“ (gleiche XRPlane-Objekte, ±3 mm Rauschen, neue lastChangedTime) über 30 s
  const r2 = zufall(7); const n = (a) => (r2() * 2 - 1) * a;
  const t0 = Date.now();
  for (let i = 0; i < 300; i++) {
    const e = RAUM.ebenen.map((x) => ({ ...x, p: x.p.map((v) => v + n(0.003)), breite: x.breite + n(0.002), tiefe: x.tiefe + n(0.002) }));
    await jimmy((r) => window.__jimmy.raum(r), { ebenen: e });
    if (i === 100) await haende(null);
    const soll = t0 + (i + 1) * 100; const rest = soll - Date.now(); if (rest > 0) await warte(rest);
  }
  const pr = await jimmy(() => window.__probeStop());
  const s = await status(); const w2 = objekt(s, 'wuerfel');
  pruefe('Würfel bewegt sich in 30 s nicht (Hand 10 s nah, 300 Raum-Updates)', pr.max < 0.001, { max_mm: mm(pr.max) });
  pruefe('kein Greifen/Pinch, Skala 1, bleibt massiv', (await zaehle('greifen')) === 0 && (await zaehle('pinchStart')) === 0 && w2.skala === 1 && w2.zustand === 'echt' && !w2.gehalten, { ev: (await ev()).map((e) => e.typ), zustand: w2.zustand });
  pruefe('Raum-Kollider stabil (Tisch + Wand)', s.physik.kollider === 2, s.physik);
  // Quest liefert kurz gar keine Ebenen (z. B. Neu-Scan) → Würfel fällt nicht durch den Tisch
  await jimmy((id) => window.__probeStart(id), w.id);
  await jimmy((r) => window.__jimmy.raum({ ...r, leer: true }), RAUM);
  await warte(2000);
  await jimmy((r) => window.__jimmy.raum(r), RAUM);
  await warte(800);
  const pr2 = await jimmy(() => window.__probeStop());
  pruefe('2 s ohne Raumdaten → Würfel bleibt auf dem Tisch', pr2.max < 0.001 && (await status()).physik.kollider === 2, { max_mm: mm(pr2.max) });
});

// =====================================================================================================
szene('Zwei-Hand skalieren + drehen', async () => {
  await neueSitzung();
  const w = await wuerfelStatus(); const c = V(w.pos);
  const q0 = await jimmy((id) => window.__quat(id), w.id);
  rnd = zufall(202);
  const H = 0.042; // Pinch-Punkte 1,2 cm neben den Seitenflächen
  const hoch = new THREE.Vector3(0, 0.15, 0);
  // Zeitplan (ms): 300 rechts pincht, 600 links pincht, 600–1400 anheben, 1400–3600 ruhig (2600–3100 ±2,5 mm),
  // 3600–5100 langsam auseinander (×2), 5100–6100 Achse um 40° drehen, 6600 links los, 7000 rechts los
  const pos = (t) => {
    const m = c.clone().add(hoch.clone().multiplyScalar(Math.min(1, Math.max(0, (t - 600) / 800))));
    let h = H;
    if (t >= 2600 && t < 3100) h = H + 0.0025;
    if (t >= 3600) h = H + H * Math.min(1, (t - 3600) / 1500);
    const w = t >= 5100 ? Math.min(1, (t - 5100) / 1000) * 40 * Math.PI / 180 : 0;
    const d = new THREE.Vector3(Math.cos(w), 0, -Math.sin(w)).multiplyScalar(h);
    return { l: m.clone().sub(d), r: m.clone().add(d) };
  };
  const f = folge(8500, (t) => {
    const p = pos(Math.min(t, 6500));
    return {
      rechts: handBei(t < 300 || t >= 7000 ? 'offen' : 'pinch', 'rechts', p.r),
      links: handBei(t < 600 || t >= 6600 ? 'offen' : 'pinch', 'links', p.l),
    };
  }, { ruhig: (t) => t > 6400 && t < 7200 });
  await haende(f);
  await warte(1500);
  const sA = await wuerfelStatus();
  await warte(1000); // t ≈ 2500
  const sRuhe = await wuerfelStatus();
  await warte(800); // t ≈ 3300 (nach der kleinen Bewegung)
  const sKlein = await wuerfelStatus();
  await warte(2700); // t ≈ 6000
  await warte(400);
  const sGross = await wuerfelStatus();
  const q1 = await jimmy((id) => window.__quat(id), w.id);
  const winkel = new THREE.Quaternion(...q1).angleTo(new THREE.Quaternion(...q0)) * 180 / Math.PI;
  pruefe('Zwei-Hand-Start nur einmal', (await zaehle('zweiHandStart')) === 1, (await ev()).map((e) => e.typ));
  pruefe('Totzone: ruhige Hände + ±2,5 mm → Skala exakt 1, kein Wandern', sRuhe.skala === 1 && sKlein.skala === 1 && V(sRuhe.pos).distanceTo(V(sA.pos)) < 0.004, { skala: [sRuhe.skala, sKlein.skala], drift_mm: mm(V(sRuhe.pos).distanceTo(V(sA.pos))) });
  const soll = 2 / 1.08;
  pruefe('Langsam auseinander (×2) → Skala ≈ 1,85', Math.abs(sGross.skala - soll) < 0.12, { skala: sGross.skala, soll: +soll.toFixed(2) });
  pruefe('Achse 40° gedreht → Würfel ≈ 31,5° gedreht (−6° Totzone −2,5° Spiel)', Math.abs(winkel - 31.5) < 5, { winkel: +winkel.toFixed(1) });
  pruefe('kein zerlegen/knüllen', (await zaehle('zerlegen')) === 0 && (await zaehle('knuellen')) === 0);
  await warte(4000);
  const sEnde = await wuerfelStatus();
  pruefe('Loslassen: Skala bleibt (springt nicht zurück)', Math.abs(sEnde.skala - sGross.skala) < 1e-3, { vorher: sGross.skala, nachher: sEnde.skala });
  const sollY = TISCH_Y + 0.03 * sEnde.skala;
  pruefe('Großer Würfel liegt mit neuer Größe auf dem Tisch (Kollider skaliert)', Math.abs(sEnde.pos[1] - sollY) < 0.008 && sEnde.ruht, { y: sEnde.pos[1], soll: +sollY.toFixed(3), ruht: sEnde.ruht });
  await haende(null);
});

// =====================================================================================================
szene('Zwei-Hand nur am selben Objekt', async () => {
  await neueSitzung();
  const w = await wuerfelStatus(); const c = V(w.pos);
  rnd = zufall(303);
  const f = folge(3500, (t) => ({
    rechts: handBei(t < 200 || t >= 3000 ? 'offen' : 'pinch', 'rechts', c.clone().add(new THREE.Vector3(0.042, 0.1 * Math.min(1, Math.max(0, (t - 400) / 400)), 0))),
    links: handBei(t < 900 || t >= 2800 ? 'offen' : 'pinch', 'links', c.clone().add(new THREE.Vector3(-0.25 - 0.25 * Math.min(1, Math.max(0, (t - 1200) / 1200)), 0.1, 0))),
  }));
  await spiele(f, 300);
  const s = await wuerfelStatus();
  pruefe('Linke Hand pincht in der Luft → kein Zwei-Hand, Skala 1', (await zaehle('zweiHandStart')) === 0 && s.skala === 1, { ev: (await ev({ q: 'g' })).map((e) => e.typ), skala: s.skala });
  await warte(2500);
  const s2 = await wuerfelStatus();
  pruefe('… Würfel danach wieder auf dem Tisch', Math.abs(s2.pos[1] - (TISCH_Y + 0.03)) < 0.006 && s2.ruht, s2.pos);
  await haende(null);
});

// =====================================================================================================
szene('Werfen mit Schwung', async () => {
  await neueSitzung();
  const w = await wuerfelStatus(); const c = V(w.pos);
  rnd = zufall(404);
  const oben = new THREE.Vector3(0.05, 1.0, -0.35);
  const v = new THREE.Vector3(0, 0.6, -2.0);
  const tr = 1600; // Loslass-Zeitpunkt (ms); Finger öffnen 60 ms vorher
  const pfad = (t) => {
    if (t < 300) return c.clone();
    if (t < 900) return lerp(c, oben.clone().addScaledVector(v, -0.3), (t - 300) / 600);
    const a = oben.clone().addScaledVector(v, -0.3);
    if (t < tr - 300) return a;
    if (t < tr + 100) return oben.clone().addScaledVector(v, (t - tr) / 1000);
    return oben.clone().addScaledVector(v, 0.1);
  };
  await jimmy((id) => window.__probeStart(id), w.id);
  await haende(folge(2600, (t) => ({ rechts: handBei(t < 150 || t >= tr - 60 ? 'offen' : 'pinch', 'rechts', pfad(t)) }), { ruhig: (t) => t > tr - 400 && t < tr + 150 }));
  await warte(2600 + 6000);
  const pr = await jimmy(() => window.__probeStop());
  const los = await ev({ typ: 'loslassen' });
  const vl = los.length ? V(los[0].v) : new THREE.Vector3();
  pruefe('Ein Greifen, ein Loslassen', (await zaehle('greifen')) === 1 && los.length === 1, (await ev({ q: 'g' })).map((e) => e.typ));
  pruefe('Wurfgeschwindigkeit plausibel (≈ 2,1 m/s nach vorn)', vl.length() > 1.4 && vl.length() < 2.9 && vl.z < -1.3, { v: los[0] && los[0].v, betrag: +vl.length().toFixed(2) });
  const s = await wuerfelStatus();
  const aufTisch = Math.abs(s.pos[1] - (TISCH_Y + 0.03)) < 0.008, aufBoden = Math.abs(s.pos[1] - 0.03) < 0.008;
  pruefe('Würfel landet, rollt aus und kommt zur Ruhe (Tisch oder Boden)', s.ruht && (aufTisch || aufBoden) && !s.gehalten, { pos: s.pos, ruht: s.ruht, flug: s.flug, ev: (await ev()).map((e) => e.typ) });
  pruefe('offene Hand bleibt nach dem Wurf ausgestreckt (Handfläche unten) → kein Force-Pull', (await zaehle('ziehen')) === 0 && !s.flug, { ev: (await ev()).map((e) => e.typ) });
  pruefe('nie durch Tisch/Boden (min. Höhe ≥ 2,5 cm), nicht durch die Wand', pr.minY > 0.025 && s.pos[2] > -1.6, { minY: +pr.minY.toFixed(3), z: s.pos[2] });
  pruefe('fliegt wirklich (Weg > 30 cm)', V(s.pos).distanceTo(c) > 0.3, { weg_m: +V(s.pos).distanceTo(c).toFixed(2) });
  await haende(null);
});

// =====================================================================================================
// Knüllen mit beiden Händen; danach hält die rechte Hand die Papierkugel (pincht weiter)
async function knuelle(c, endeR) {
  const seit = (h) => ({ l: c.clone().add(new THREE.Vector3(-h, 0, 0)), r: c.clone().add(new THREE.Vector3(h, 0, 0)) });
  await spiele(folge(2300, (t) => {
    const h = t < 900 ? 0.042 : Math.max(0.008, 0.042 - (t - 900) / 1000 * 0.08);
    const z = seit(h);
    return { rechts: handBei(t < 150 ? 'offen' : 'pinch', 'rechts', z.r), links: handBei(t < 400 || t > 2100 ? 'offen' : 'pinch', 'links', z.l) };
  }), 300);
  const s = await status();
  const ball = s.objekte.find((o) => o.art === 'papier');
  // rechte Hand trägt die Kugel weiter zu endeR
  const start = seit(0.008).r;
  if (endeR) await spiele(folge(900, (t) => ({ rechts: handBei('pinch', 'rechts', lerp(start, endeR, t / 700)) }), { aussetzer: 0 }), 100);
  return ball;
}
/** Wurf: Hand fliegt mit v durch R (Loslassen bei R, Finger öffnen 60 ms vorher), davor 0,4 s ruhig am Ausholpunkt */
function wurfFolge(von, R, v, seite = 'rechts') {
  const aus = R.clone().addScaledVector(v, -0.3); const tr = 1300;
  return folge(1900, (t) => {
    let p;
    if (t < 500) p = lerp(von, aus, t / 450);
    else if (t < tr - 300) p = aus;
    else if (t < tr + 100) p = R.clone().addScaledVector(v, (t - tr) / 1000);
    else p = R.clone().addScaledVector(v, 0.1);
    return { [seite]: handBei(t >= tr - 60 ? 'offen' : 'pinch', seite, p) };
  }, { ruhig: (t) => t > tr - 400 && t < tr + 150 });
}
const zielV = (R, ziel, T) => new THREE.Vector3((ziel.x - R.x) / T, (ziel.y - R.y + 0.5 * 9.81 * T * T) / T, (ziel.z - R.z) / T);

szene('Knüllen → Mülleimer, daneben, Force-Pull, über die Schulter', async () => {
  await neueSitzung();
  let w = await wuerfelStatus(); let c = V(w.pos);
  rnd = zufall(505);
  const E = new THREE.Vector3(0.85, 0, -0.5);
  await jimmy((e) => window.__jimmy._szene.eimer.setzePosition(window.__jimmy._szene.eimer.position.clone().set(e[0], e[1], e[2])), E.toArray());
  const R = new THREE.Vector3(0.42, 1.05, -0.42);
  const ball = await knuelle(c, R.clone().addScaledVector(zielV(R, new THREE.Vector3(E.x, 0.3, E.z), 0.45), -0.3));
  pruefe('Knüllen → Papierkugel in der rechten Hand', ball && ball.gehalten && (await status()).haende.rechts.haelt === ball.id, ball);
  if (!ball) return;
  const s0 = await status(); const eimer0 = s0.eimer;
  const v = zielV(R, new THREE.Vector3(E.x, 0.3, E.z), 0.45);
  await jimmy((id) => window.__probeStart(id), ball.id);
  await spiele(wurfFolge(R.clone().addScaledVector(v, -0.3), R, v), 1800);
  const pr = await jimmy(() => window.__probeStop());
  let s = await status();
  const los = (await ev({ typ: 'loslassen', id: ball.id }))[0];
  pruefe('Treffer im Mülleimer → Punkte + Kugel gelöscht', s.eimer.treffer === eimer0.treffer + 1 && s.eimer.gesamt > eimer0.gesamt && !s.objekte.some((o) => o.id === ball.id) && /TREFFER|REKORD/.test(s.hud.text),
    { eimer: s.eimer, hud: s.hud.text, v: los && los.v, soll: v.toArray().map((x) => +x.toFixed(2)), letzte: pr.punkte.slice(-3) });

  // zweiter Würfel → knüllen → daneben werfen (links neben den Tisch) → bleibt liegen
  await jimmy(() => window.__jimmy.wuerfel());
  await page.waitForFunction(() => { const w = window.__jimmy.status().objekte.find((o) => o.art === 'wuerfel'); return w && w.ruht; }, null, { timeout: 8000 });
  w = await wuerfelStatus(); c = V(w.pos);
  const R2 = new THREE.Vector3(-0.42, 1.05, -0.42), v2 = new THREE.Vector3(-1.2, 0.4, -0.1);
  const ball2 = await knuelle(c, R2.clone().addScaledVector(v2, -0.3));
  pruefe('zweite Papierkugel', !!ball2 && ball2.gehalten, ball2);
  if (!ball2) return;
  await spiele(wurfFolge(R2.clone().addScaledVector(v2, -0.3), R2, v2), 300);
  await haende(null);
  await page.waitForFunction((id) => { const b = window.__jimmy.status().objekte.find((o) => o.id === id); return b && b.ruht; }, ball2.id, { timeout: 10000 }).catch(() => {});
  s = await status();
  const b2 = s.objekte.find((o) => o.id === ball2.id);
  pruefe('Daneben → Kugel bleibt am Boden liegen (kein Treffer)', b2 && b2.ruht && b2.pos[1] < 0.1 && b2.pos[1] > 0.01 && s.eimer.treffer === eimer0.treffer + 1, { b2: b2 && b2.pos, eimer: s.eimer });
  if (!b2) return;

  // Force-Pull: linke Hand offen zur Kugel ausstrecken, Handfläche zur Kugel → fliegt her; dann Pinch → in der Hand
  const B = V(b2.pos);
  const schulter = new THREE.Vector3(-0.17, 1.36, 0);
  const richt = B.clone().sub(schulter).normalize();
  const flaeche = schulter.clone().addScaledVector(richt, 0.52);
  const finger = OBEN.clone().addScaledVector(richt, -OBEN.dot(richt)).normalize();
  const qZ = orientierung(finger, richt);
  const wrist = handgelenkFuer(flaeche, { art: 'offen', seite: 'links', q: qZ, gelenk: 'middle-finger-metacarpal' });
  await evReset();
  await haende(folge(3400, (t) => ({ links: hand(t < 2600 ? 'offen' : 'pinch', 'links', wrist, { q: qZ }) }), { aussetzer: 0.005 }));
  await warte(1300);
  s = await status();
  const fliegt = s.objekte.find((o) => o.id === ball2.id);
  pruefe('Force-Pull: offene Hand ausgestreckt → „ziehen“, Kugel fliegt her', (await zaehle('ziehen')) === 1 && fliegt && fliegt.flug && fliegt.flug.startsWith('zieh'), { ev: (await ev()).map((e) => e.typ), flug: fliegt && fliegt.flug });
  await warte(2400);
  s = await status();
  const inHand = s.objekte.find((o) => o.id === ball2.id);
  pruefe('… Pinch → Kugel liegt in der Hand', inHand && inHand.gehalten && s.haende.links.haelt === ball2.id, { kugel: inHand, links: s.haende.links });

  // über die Schulter nach hinten werfen = löschen
  const hinten = new THREE.Vector3(-0.2, 1.62, 0.05), vS = new THREE.Vector3(0, 0.3, 2.2);
  await spiele(wurfFolge(wrist.clone().add(new THREE.Vector3(0, 0.05, 0.1)), hinten, vS, 'links'), 600);
  s = await status();
  pruefe('Über die Schulter werfen → gelöscht', (await zaehle('ueberSchulter')) === 1 && (await zaehle('loeschen')) === 1 && !s.objekte.some((o) => o.id === ball2.id), { ev: (await ev()).map((e) => e.typ), hud: s.hud.text });
  await haende(null);
});

// =====================================================================================================
szene('Gespräch (Daumen+Mittelfinger) + Mikro-Nachfrage', async () => {
  // Mikro-Abfragen bis nach dem XR-Start werden abgelehnt (Lias übersieht/verneint sie), danach erlaubt
  await neueSitzung({ init: () => {
    const md = navigator.mediaDevices; const orig = md.getUserMedia.bind(md); let n = 0;
    md.getUserMedia = (c) => { n++; window.__gumAufrufe = n; return window.__gumErlaubt ? orig(c) : Promise.reject(new DOMException('abgelehnt (Test)', 'NotAllowedError')); };
  } });
  const w = await wuerfelStatus(); const c = V(w.pos);
  pruefe('Mikro beim XR-Start abgelehnt', (await status()).mikro === false);
  const gumVorher = await page.evaluate(() => { window.__gumErlaubt = true; return window.__gumAufrufe; });
  rnd = zufall(606);
  mock.liveText = '';
  // Daumen+Mittelfinger direkt am Würfel (Mittel-Pinch-Punkt am Würfel), 1,5 s halten
  const mittelZiel = c.clone().add(new THREE.Vector3(0.04, 0.02, 0));
  const mHand = (art, opt = {}) => hand(art, 'rechts', handgelenkFuer(mittelZiel, { art: 'mittel', gelenk: 'middle-finger-tip' }), opt);
  await haende(folge(1800, (t) => ({ rechts: mHand(t < 200 ? 'offen' : 'mittel') })));
  await warte(900);
  const hud1 = (await status()).hud.text;
  await warte(1100);
  let s = await status();
  pruefe('Daumen+Mittel startet Gespräch', (await zaehle('mittelStart')) === 1 && s.gespraech.zustand !== 'aus', { gespraech: s.gespraech, ev: (await ev()).map((e) => e.typ) });
  pruefe('… fragt Mikro neu an + HUD-Hinweis', /MIKROFON/.test(hud1) && s.mikro === true && (await page.evaluate(() => window.__gumAufrufe)) > gumVorher, { hud1, hud: s.hud.text, mikro: s.mikro });
  pruefe('… kein Greifen am Würfel', (await zaehle('greifen')) === 0 && (await zaehle('pinchStart')) === 0);
  // Während Mittel-Pinch zusätzlich Zeigefinger an den Daumen → kein Zeige-Pinch / kein Greifen
  const beide = (t) => {
    const h = mHand('mittel');
    const d = h.gelenke.get('thumb-tip').p, z = h.gelenke.get('index-finger-tip').p;
    if (t > 300) z.copy(d).add(new THREE.Vector3(0.006, 0.002, 0));
    return h;
  };
  await spiele(folge(1500, (t) => ({ rechts: beide(t) })), 200);
  pruefe('Während Mittel-Pinch: Zeigefinger an Daumen → kein Greifen', (await zaehle('pinchStart')) === 0 && (await zaehle('greifen')) === 0, (await ev()).map((e) => e.typ));
  await spiele(folge(600, () => ({ rechts: mHand('offen') })), 200);
  pruefe('Mittel-Pinch endet', (await zaehle('mittelEnde')) === 1);
  await jimmy(() => window.__jimmy.gespraechStopp());
  // umgekehrt: Würfel mit Zeige-Pinch halten, dann zusätzlich Mittelfinger an Daumen → kein Gespräch
  await evReset();
  const pz = c.clone().add(new THREE.Vector3(0.04, 0, 0));
  const zeigeDanMittel = (t) => {
    const h = handBei(t < 200 ? 'offen' : 'pinch', 'rechts', pz.clone().add(new THREE.Vector3(0, t > 600 ? 0.08 : 0, 0)));
    if (t > 900) { const d = h.gelenke.get('thumb-tip').p; h.gelenke.get('middle-finger-tip').p.copy(d).add(new THREE.Vector3(0.006, -0.002, 0)); }
    return h;
  };
  await spiele(folge(2000, (t) => ({ rechts: zeigeDanMittel(t) })), 200);
  s = await status();
  pruefe('Würfel gehalten + Mittelfinger dazu → kein Gespräch', (await zaehle('greifen')) === 1 && (await zaehle('mittelStart')) === 0 && s.gespraech.zustand === 'aus', { ev: (await ev()).map((e) => e.typ), gespraech: s.gespraech.zustand });
  await haende(null);
  await jimmy(() => window.__jimmy.logJetzt && window.__jimmy.logJetzt());
  await warte(800);
  pruefe('Mikro-Anfrage + Ablehnung im Log', mock.log.some((e) => /Mikro wird angefragt/.test(e.msg)) && mock.log.some((e) => /Mikro verweigert/.test(e.msg)), mock.log.filter((e) => /Mikro/.test(e.msg)).map((e) => e.msg));
  page.__fehler.splice(0, page.__fehler.length, ...page.__fehler.filter((f) => !/Mikro verweigert|abgelehnt \(Test\)/.test(f)));
});

// =====================================================================================================
szene('Rufen (Handfläche oben + Faust)', async () => {
  await neueSitzung();
  const w = await wuerfelStatus();
  rnd = zufall(707);
  const qO = orientierung(VORN, OBEN), pR = new THREE.Vector3(-0.15, 1.15, -0.35);
  // nur Faust ohne vorher Handfläche oben → kein Rufen
  await spiele(folge(1200, (t) => ({ links: hand(t < 500 ? 'locker' : 'faust', 'links', pR) })), 300);
  pruefe('Faust ohne Handfläche oben → kein Rufen', (await zaehle('rufen')) === 0);
  await spiele(folge(1500, (t) => ({ links: hand(t < 700 ? 'offen' : 'faust', 'links', pR, { q: qO }) })), 300);
  let s = await status();
  const o = s.objekte.find((x) => x.id === w.id);
  pruefe('Handfläche oben → Faust: Würfel fliegt her', (await zaehle('rufen')) === 1 && o.flug && o.flug.startsWith('rufen'), { flug: o.flug, ev: (await ev()).map((e) => e.typ) });
  await haende(null);
  await warte(8500);
  s = await status();
  const o2 = s.objekte.find((x) => x.id === w.id);
  pruefe('… schwebt, fällt dann und liegt ruhig (nicht durch Tisch/Boden)', !o2.flug && o2.ruht && (Math.abs(o2.pos[1] - (TISCH_Y + 0.03)) < 0.008 || Math.abs(o2.pos[1] - 0.03) < 0.008), o2);
});

// =====================================================================================================
szene('Uhr-Menü bedienen', async () => {
  await neueSitzung();
  rnd = zufall(808);
  const pU = new THREE.Vector3(-0.05, 1.33, -0.3);
  const qUhr = orientierung(RECHTS, pU.clone().sub(KOPF_V.p).normalize());
  const uhrHand = (q = qUhr, p = pU) => hand('locker', 'links', p, { q, jitter: 0.002 });
  const qR = orientierung(LINKS, UNTEN);
  const tippFolge = (uhrPunkt, links, dauer = 1400) => {
    const fern = uhrPunkt.clone().add(new THREE.Vector3(0.15, 0, 0));
    return folge(dauer, (t) => {
      const a = t < 500 ? 0 : t < 700 ? (t - 500) / 200 : t < 1000 ? 1 : t < 1200 ? 1 - (t - 1000) / 200 : 0;
      return { links: links(), rechts: hand('zeigen', 'rechts', handgelenkFuer(lerp(fern, uhrPunkt, a), { art: 'zeigen', q: qR, gelenk: 'index-finger-tip' }), { q: qR, jitter: 0.002 }) };
    }, { aussetzer: 0 });
  };
  // 1) Handgelenk NICHT zum Gesicht (Handfläche nach oben → Zifferblatt zeigt zum Boden) + Tipp → bleibt zu
  const qWeg = orientierung(VORN, OBEN), pWeg = new THREE.Vector3(-0.1, 1.05, -0.4);
  const armWeg = unterarmPose(hand('locker', 'links', pWeg, { q: qWeg, jitter: 0 }).gelenke, 'links', KOPF_V);
  await spiele(tippFolge(armWeg.uhrPunkt, () => uhrHand(qWeg, pWeg)), 300);
  let s = await status();
  pruefe('Tipp ohne Handgelenk zum Gesicht → Menü bleibt zu', !s.menue.offen && (await zaehle('uhrTipp')) === 0, { menue: s.menue, gesicht: s.haende.links.gesicht });
  // 2) Handgelenk zum Gesicht + Tipp → auf
  const arm = unterarmPose(hand('locker', 'links', pU, { q: qUhr, jitter: 0 }).gelenke, 'links', KOPF_V);
  await spiele(tippFolge(arm.uhrPunkt, () => uhrHand()), 600);
  s = await status();
  pruefe('Handgelenk zum Gesicht + Tipp → Menü offen (Seite SYSTEM)', s.menue.offen && s.menue.seite === 'einstellungen', s.menue);
  // Menü-Geometrie aus der Seite (Weltpunkte)
  const welt = (x, y, z) => jimmy((a) => { const m = window.__jimmy._szene.menue; m.objekt.updateMatrixWorld(true); return m.objekt.localToWorld(m.objekt.position.clone().set(a[0], a[1], a[2])).toArray(); }, [x, y, z]);
  const knopf = (id, wert, tiefe) => jimmy((a) => { const p = window.__jimmy._szene.menue.knopfPunkt(a[0], a[1], a[2]); return p && p.toArray(); }, [id, wert, tiefe]);
  // Finger fährt von vor der Fläche (+3 cm) auf die Fläche (−0,5 cm) und wieder weg; optional seitlich wischen
  const beruehrFolge = async (vorA, aufA, aufB = aufA, vorB = vorA) => {
    const [va, ua, ub, vb] = [V(vorA), V(aufA), V(aufB), V(vorB)];
    const qF = orientierung(ua.clone().sub(va).normalize(), new THREE.Vector3(0, -1, 0.3).normalize());
    await spiele(folge(1500, (t) => {
      let p;
      if (t < 300) p = va.clone().add(new THREE.Vector3(0, 0.06, 0)).lerp(va, t / 300);
      else if (t < 500) p = lerp(va, ua, (t - 300) / 200);
      else if (t < 800) p = lerp(ua, ub, (t - 500) / 300);
      else if (t < 1000) p = lerp(ub, vb, (t - 800) / 200);
      else p = vb.clone().add(new THREE.Vector3(0, 0.06 * (t - 1000) / 500, 0));
      return { links: uhrHand(), rechts: hand('zeigen', 'rechts', handgelenkFuer(p, { art: 'zeigen', q: qF, gelenk: 'index-finger-tip' }), { q: qF, jitter: 0.0015, winkel: 0.5 }) };
    }, { aussetzer: 0 }), 300);
  };
  // 3) Wischen (Finger auf der Fläche 8 cm nach links) → nächste Seite PHYSIK
  await beruehrFolge(await welt(0.04, -0.01, 0.03), await welt(0.04, -0.01, -0.005), await welt(-0.04, -0.01, -0.005), await welt(-0.04, -0.01, 0.03));
  s = await status();
  pruefe('Wischen → Seite PHYSIK', s.menue.offen && s.menue.seite === 'physik', s.menue);
  // 4) MARS antippen
  await beruehrFolge(await knopf('modus', 'mars', 0.03), await knopf('modus', 'mars', -0.005));
  s = await status();
  pruefe('Physik-Modus MARS gewählt (+ HUD)', s.physik.modus === 'mars' && /MARS/.test(s.hud.text) && s.menue.offen, { modus: s.physik.modus, hud: s.hud.text, menue: s.menue });
  // 5) zurückwischen (nach rechts) → SYSTEM, ANZEIGE antippen → Kugel
  await beruehrFolge(await welt(-0.04, -0.01, 0.03), await welt(-0.04, -0.01, -0.005), await welt(0.04, -0.01, -0.005), await welt(0.04, -0.01, 0.03));
  s = await status();
  pruefe('Zurückwischen → SYSTEM', s.menue.seite === 'einstellungen', s.menue);
  await beruehrFolge(await knopf('anzeige', undefined, 0.03), await knopf('anzeige', undefined, -0.005));
  s = await status();
  pruefe('ANZEIGE antippen → Kugel statt Ring', s.anzeige === 'kugel' && s.kugel.sichtbar, { anzeige: s.anzeige });
  pruefe('Menü blieb beim Bedienen offen (kein Uhr-Tipp)', s.menue.offen && (await zaehle('uhrTipp')) === 1, { ev: (await ev({ q: 'h' })).map((e) => e.typ) });
  // 6) Arm wegdrehen → zu
  await spiele(folge(1500, () => ({ links: uhrHand(qWeg, pWeg) })), 200);
  s = await status();
  pruefe('Arm wegdrehen → Menü zu', !s.menue.offen, s.menue);
  await haende(null);
  await jimmy(() => window.__jimmy.physik('normal'));
});

// =====================================================================================================
szene('Tracking-Verlust beim Halten + Pinch-Flackern', async () => {
  await neueSitzung();
  const w = await wuerfelStatus(); const c = V(w.pos);
  rnd = zufall(909);
  const oben = c.clone().add(new THREE.Vector3(0, 0.2, 0));
  // greifen, 20 cm anheben, halten; ab 2,0 s keine Hand mehr (Tracking weg)
  const f = folge(2000, (t) => ({ rechts: handBei(t < 200 ? 'offen' : 'pinch', 'rechts', lerp(c, oben, (t - 400) / 600)) }), { ruhig: (t) => t > 1600 });
  await haende(f);
  await warte(1900);
  const gehalten = await wuerfelStatus();
  await jimmy((id) => window.__probeStart(id), w.id);
  await haende({ folge: [{ kopf: KOPF_J, links: null, rechts: null }], ms: 20 });
  await warte(250);
  const nachAusfall = await wuerfelStatus();
  await warte(3000);
  const pr = await jimmy(() => window.__probeStop());
  const s = await wuerfelStatus();
  pruefe('gehalten vor dem Ausfall', gehalten.gehalten && gehalten.pos[1] > c.y + 0.15, gehalten.pos);
  pruefe('kurz nach Ausfall (250 ms) noch an Ort und Stelle', V(nachAusfall.pos).distanceTo(V(gehalten.pos)) < 0.004, { mm: mm(V(nachAusfall.pos).distanceTo(V(gehalten.pos))) });
  const los = (await ev({ typ: 'loslassen' }))[0];
  pruefe('… dann Loslassen „verloren“ ohne Schwung', los && los.grund === 'verloren' && V(los.v).length() === 0, los);
  const dxz = Math.hypot(s.pos[0] - gehalten.pos[0], s.pos[2] - gehalten.pos[2]);
  pruefe('fällt sauber senkrecht auf den Tisch (kein Sprung)', Math.abs(s.pos[1] - (TISCH_Y + 0.03)) < 0.006 && dxz < 0.01 && pr.sprung < 0.06 && s.ruht, { pos: s.pos, seitlich_mm: mm(dxz), groessterSchritt_mm: mm(pr.sprung) });
  // Hand kommt pinchend an anderer Stelle zurück → nichts springt, nichts wird gegriffen
  await evReset();
  await jimmy((id) => window.__probeStart(id), w.id);
  await spiele(folge(1200, () => ({ rechts: handBei('pinch', 'rechts', c.clone().add(new THREE.Vector3(0.25, 0.3, 0.1))) })), 300);
  const pr2 = await jimmy(() => window.__probeStop());
  pruefe('Hand kehrt (pinchend) woanders zurück → Würfel bleibt liegen', pr2.max < 0.001 && (await zaehle('greifen')) === 0, { mm: mm(pr2.max) });
  // Pinch-Flackern an der Schwelle direkt am Würfel (1,0 ↔ 2,2 cm im 20-ms-Takt, dann meist zu)
  await evReset();
  await spiele(folge(3000, (t, i) => ({ rechts: handBei(t < 200 ? 'offen' : 'pinch', 'rechts', c.clone().add(new THREE.Vector3(0.042, 0, 0)), { pinchAbstand: (t < 1500 ? i % 2 : i % 4 === 0) ? 0.022 : 0.010 }) })), 200);
  pruefe('Pinch-Flackern → höchstens ein Greifen, kein Loslassen', (await zaehle('greifen')) <= 1 && (await zaehle('loslassen')) === 0, (await ev({ q: 'g' })).map((e) => e.typ));
  await haende(null);
});

// =====================================================================================================
szene('Zerlegen/Zusammensetzen per Geste + Einzelteile', async () => {
  await neueSitzung();
  rnd = zufall(1010);
  // Würfel weg, Modell auf den Tisch
  await jimmy(() => { const sz = window.__jimmy._szene; for (const o of [...sz.objekte.liste]) sz.objekte.entferne(o); });
  const erg = await jimmy((m) => window.__jimmy.ladeModell(m), ALLE_FORMEN);
  await page.waitForFunction(() => { const m = window.__jimmy.status().objekte.find((o) => o.art === 'modell'); return m && m.ruht; }, null, { timeout: 10000 }).catch(() => {});
  let s = await status(); let m = objekt(s, 'modell');
  const halb = await jimmy((id) => window.__jimmy._szene.objekte.finde(id).halbBasis.toArray(), m.id);
  const mitte = V(m.pos);
  const relVorher = m.teile.map((t) => V(t.pos).sub(mitte));
  const H = halb[0] + 0.012;
  // beide Hände pinchen seitlich, kurz halten, dann schnell auseinanderreißen (je 0,9 m/s), dann loslassen
  await spiele(folge(2600, (t) => {
    const h = t < 1000 ? H : H + Math.min(0.2, (t - 1000) / 1000 * 0.9);
    return { rechts: handBei(t < 200 || t > 2000 ? 'offen' : 'pinch', 'rechts', mitte.clone().add(new THREE.Vector3(h, 0.02, 0))),
      links: handBei(t < 500 || t > 2000 ? 'offen' : 'pinch', 'links', mitte.clone().add(new THREE.Vector3(-h, 0.02, 0))) };
  }, { ruhig: (t) => t > 900 && t < 1300 }), 1200);
  s = await status(); m = objekt(s, 'modell');
  pruefe('Auseinanderreißen → zerlegt (Teile schweben)', (await zaehle('zerlegen')) === 1 && m.zerlegt === 1 && !m.gehalten, { zerlegt: m.zerlegt, ev: (await ev({ q: 'g' })).map((e) => e.typ), skala: m.skala });
  pruefe('… Skala beim Reißen nicht verändert', Math.abs(m.skala - 1) < 0.1, m.skala);
  // ein Einzelteil greifen und 10 cm anheben
  const t0 = m.teile.map((t) => V(t.mitte));
  let ia = 0; { let best = -1; t0.forEach((p, i) => { const d = p.y; if (d > best) { best = d; ia = i; } }); } // oberstes Teil (frei zugänglich)
  const pa = t0[ia];
  await spiele(folge(1600, (t) => ({ rechts: handBei(t < 200 || t > 1300 ? 'offen' : 'pinch', 'rechts', lerp(pa, pa.clone().add(new THREE.Vector3(0, 0.1, 0)), (t - 500) / 500)) })), 300);
  s = await status(); m = objekt(s, 'modell');
  const t1 = m.teile.map((t) => V(t.mitte));
  const bewegt = t1[ia].distanceTo(pa), andere = Math.max(...t1.map((p, i) => (i === ia ? 0 : p.distanceTo(t0[i]))));
  pruefe('Einzelteil einzeln greifen + verschieben (andere Teile bleiben)', (await ev({ typ: 'greifen' })).some((e) => e.id === m.id + '#' + ia) && Math.abs(bewegt - 0.1) < 0.02 && andere < 0.003,
    { teil: m.teile[ia].name, bewegt_cm: +(bewegt * 100).toFixed(1), andere_mm: mm(andere), ev: (await ev({ q: 'g' })).map((e) => e.typ + ':' + e.id) });
  pruefe('… losgelassenes Teil bleibt schweben', !m.teile[ia].gehalten && m.zerlegt === 1);
  // zwei weit auseinanderliegende Teile in beide Hände, Hände zusammenführen → zusammensetzen
  let pi = 0, pj = 1, dmax = 0;
  for (let i = 0; i < t1.length; i++) for (let j = 0; j < t1.length; j++) if (t1[i].x < t1[j].x && t1[i].distanceTo(t1[j]) > dmax) { dmax = t1[i].distanceTo(t1[j]); pi = i; pj = j; }
  const pl = t1[pi], prr = t1[pj], mid = pl.clone().add(prr).multiplyScalar(0.5);
  await spiele(folge(2400, (t) => ({
    links: handBei(t < 300 || t > 2000 ? 'offen' : 'pinch', 'links', lerp(pl, mid.clone().add(new THREE.Vector3(-0.01, 0, 0)), (t - 700) / 900)),
    rechts: handBei(t < 200 || t > 2000 ? 'offen' : 'pinch', 'rechts', lerp(prr, mid.clone().add(new THREE.Vector3(0.01, 0, 0)), (t - 700) / 900)),
  }), { ruhig: (t) => t > 500 && t < 1800 }), 1500);
  s = await status(); m = objekt(s, 'modell');
  const mNeu = V(m.pos);
  const rel = m.teile.map((t, i) => V(t.pos).sub(mNeu).distanceTo(relVorher[i]));
  pruefe('Zwei Teile zusammenführen → zusammengesetzt, alle Teile (auch das verschobene) zurück', (await zaehle('zusammensetzen')) === 1 && m.zerlegt === 0 && rel.every((d) => d < 0.005),
    { ev: (await ev({ q: 'g' })).map((e) => e.typ + ':' + e.id), rel_mm: rel.map(mm), zerlegt: m.zerlegt });
  await warte(3000);
  s = await status(); m = objekt(s, 'modell');
  pruefe('… Modell fällt danach auf den Tisch und ruht', m.ruht && m.pos[1] > TISCH_Y && m.pos[1] < TISCH_Y + 0.4, m.pos);
  // GLB: Teile einzeln greifbar, beim Zusammensetzen zurück
  const g = await jimmy((info) => window.__jimmy.ladeGlb('models/library/testturm.glb', info), BIBLIOTHEK[0]);
  await warte(1500);
  s = await status(); let gl = objekt(s, 'glb');
  const gRel = gl.teile.map((t) => V(t.pos).sub(V(gl.pos)));
  await jimmy(() => window.__jimmy.zerlegen());
  await warte(1800);
  s = await status(); gl = objekt(s, 'glb');
  const gt = gl.teile.map((t) => V(t.mitte));
  let ig = 0; gt.forEach((p, i) => { if (p.y > gt[ig].y) ig = i; });
  await evReset();
  await spiele(folge(1500, (t) => ({ rechts: handBei(t < 200 || t > 1200 ? 'offen' : 'pinch', 'rechts', lerp(gt[ig], gt[ig].clone().add(new THREE.Vector3(0.08, 0.05, 0)), (t - 500) / 400)) })), 300);
  s = await status(); gl = objekt(s, 'glb');
  pruefe('GLB-Einzelteil greifen + verschieben', g.ok && (await ev({ typ: 'greifen' })).some((e) => e.id === gl.id + '#' + ig) && V(gl.teile[ig].mitte).distanceTo(gt[ig]) > 0.07, { ev: (await ev({ q: 'g' })).map((e) => e.typ + ':' + e.id), weg_cm: +(V(gl.teile[ig].mitte).distanceTo(gt[ig]) * 100).toFixed(1) });
  await jimmy(() => window.__jimmy.zusammensetzen());
  await warte(1600);
  s = await status(); gl = objekt(s, 'glb');
  const gR = gl.teile.map((t, i) => V(t.pos).sub(V(gl.pos)).distanceTo(gRel[i]));
  pruefe('GLB zusammensetzen → verschobenes Teil kehrt zurück', gl.zerlegt === 0 && gR.every((d) => d < 0.005), gR.map(mm));
  await haende(null);
});

// =====================================================================================================
szene('Wand-Fenster: verschieben, Ecke ziehen, wegknüllen', async () => {
  await neueSitzung();
  rnd = zufall(1111);
  await jimmy(() => window.__jimmy.fenster('wetter', { punkte: [[-0.2, 1.1, -1.59], [0.2, 1.1, -1.59], [0.2, 1.4, -1.59], [-0.2, 1.4, -1.59]] }));
  await warte(300);
  let s = await status(); let f = s.fenster[0];
  pruefe('Fenster an der Wand', !!f, s.fenster);
  if (!f) return;
  const M = V(f.mitte), z = M.z + 0.01;
  const qW = orientierung(new THREE.Vector3(0, 0, -1), UNTEN);
  // Rahmen oben greifen und 20 cm nach rechts, 5 cm runter ziehen
  const a = new THREE.Vector3(M.x, M.y + f.hoehe / 2 - 0.012, z), b = a.clone().add(new THREE.Vector3(0.2, -0.05, 0));
  await spiele(folge(1600, (t) => ({ rechts: handBei(t < 200 || t > 1300 ? 'offen' : 'pinch', 'rechts', lerp(a, b, (t - 400) / 600), { q: qW }) })), 300);
  s = await status(); const f2 = s.fenster[0];
  const dM = V(f2.mitte).sub(M);
  pruefe('Rahmen ziehen → Fenster verschoben (≈ +20 cm x, −5 cm y)', Math.abs(dM.x - 0.2) < 0.02 && Math.abs(dM.y + 0.05) < 0.02 && Math.abs(f2.breite - f.breite) < 0.005, { d: dM.toArray().map((x) => +x.toFixed(3)), breite: f2.breite });
  // Ecke rechts-unten 10 cm nach rechts, 8 cm nach unten ziehen
  const M2 = V(f2.mitte);
  const e = new THREE.Vector3(M2.x + f2.breite / 2, M2.y - f2.hoehe / 2, z), e2 = e.clone().add(new THREE.Vector3(0.1, -0.08, 0));
  await spiele(folge(1600, (t) => ({ rechts: handBei(t < 200 || t > 1300 ? 'offen' : 'pinch', 'rechts', lerp(e, e2, (t - 400) / 600), { q: qW }) })), 300);
  s = await status(); const f3 = s.fenster[0];
  pruefe('Ecke ziehen → größer (≈ +10 cm breit, +8 cm hoch)', Math.abs(f3.breite - f2.breite - 0.1) < 0.02 && Math.abs(f3.hoehe - f2.hoehe - 0.08) < 0.02, { vorher: [f2.breite, f2.hoehe], nachher: [f3.breite, f3.hoehe] });
  // wegknüllen: beide Hände pinchen den Rahmen links/rechts und gehen zusammen
  const M3 = V(f3.mitte);
  const l0 = new THREE.Vector3(M3.x - f3.breite / 2 + 0.012, M3.y, z), r0 = new THREE.Vector3(M3.x + f3.breite / 2 - 0.012, M3.y, z);
  await spiele(folge(2200, (t) => ({
    rechts: handBei(t < 200 ? 'offen' : 'pinch', 'rechts', lerp(r0, M3.clone().setZ(z + 0.05), (t - 600) / 1000), { q: qW }),
    links: handBei(t < 400 ? 'offen' : 'pinch', 'links', lerp(l0, M3.clone().setZ(z + 0.05), (t - 600) / 1000), { q: qW }),
  }), { ruhig: (t) => t > 150 && t < 700 }), 400);
  s = await status();
  pruefe('Wegknüllen → Fenster weg, Papierkugel da', s.fenster.length === 0 && s.objekte.some((o) => o.art === 'papier'), { fenster: s.fenster.length, objekte: s.objekte.map((o) => o.art) });
  await haende(null);
});

// =====================================================================================================
szene('Controller: Strahl-Greifen, Trigger, A/X reden, B/Y zerlegen', async () => {
  await neueSitzung();
  await haende(null);
  const w = await wuerfelStatus(); const c = V(w.pos);
  const ctl = (seite, p, ziel) => jimmy((a) => {
    const dev = window.__jimmyEmu; dev.primaryInputMode = 'controller';
    const c = dev.controllers[a.seite === 'links' ? 'left' : 'right'];
    c.position.set(a.p[0], a.p[1], a.p[2]); c.quaternion.set(a.q[0], a.q[1], a.q[2], a.q[3]);
  }, { seite, p: p.toArray(), q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), ziel.clone().sub(p).normalize()).toArray() });
  const knopf = (seite, id, wert) => jimmy((a) => { const c = window.__jimmyEmu.controllers[a.seite === 'links' ? 'left' : 'right']; c.updateButtonValue(a.id, a.wert); }, { seite, id, wert });
  const P = new THREE.Vector3(0.25, 1.15, -0.05);
  await ctl('rechts', P, c);
  await ctl('links', new THREE.Vector3(-0.3, 1.0, 0), new THREE.Vector3(-0.3, 0.5, -1));
  await warte(400);
  await knopf('rechts', 'trigger', 1);
  await warte(500);
  let s = await status();
  pruefe('Strahl + Trigger greift den Würfel aus 50 cm', s.haende.rechts.haelt === w.id && objekt(s, 'wuerfel').gehalten, { haelt: s.haende.rechts.haelt });
  // Controller 20 cm anheben (Würfel folgt, Abstand bleibt)
  for (let i = 1; i <= 10; i++) { await ctl('rechts', P.clone().add(new THREE.Vector3(0, 0.02 * i, 0)), c.clone().add(new THREE.Vector3(0, 0.02 * i, 0))); await warte(40); }
  await warte(300);
  s = await status();
  const hoch = objekt(s, 'wuerfel').pos[1] - c.y;
  pruefe('… Würfel folgt dem Controller (+20 cm)', Math.abs(hoch - 0.2) < 0.03, { hoch: +hoch.toFixed(3) });
  await knopf('rechts', 'trigger', 0);
  await warte(2500);
  s = await status();
  pruefe('Trigger los → fällt zurück auf den Tisch', !objekt(s, 'wuerfel').gehalten && Math.abs(objekt(s, 'wuerfel').pos[1] - (TISCH_Y + 0.03)) < 0.008, objekt(s, 'wuerfel').pos);
  // A halten → reden
  mock.liveText = '';
  await knopf('rechts', 'a-button', 1); await warte(1200);
  s = await status();
  pruefe('A gedrückt → Gespräch an', s.gespraech.zustand !== 'aus', s.gespraech);
  await knopf('rechts', 'a-button', 0); await warte(300);
  await jimmy(() => window.__jimmy.gespraechStopp()); await warte(300);
  await knopf('links', 'x-button', 1); await warte(1200);
  s = await status();
  pruefe('X gedrückt → Gespräch an', s.gespraech.zustand !== 'aus', s.gespraech);
  await knopf('links', 'x-button', 0); await warte(300);
  await jimmy(() => window.__jimmy.gespraechStopp());
  // B / Y → Modell zerlegen / zusammensetzen
  await jimmy((m) => window.__jimmy.ladeModell(m), ALLE_FORMEN);
  await warte(1200);
  await knopf('rechts', 'b-button', 1); await warte(150); await knopf('rechts', 'b-button', 0);
  await warte(1500);
  s = await status();
  pruefe('B → Modell zerlegt', objekt(s, 'modell').zerlegt === 1, objekt(s, 'modell').zerlegt);
  await knopf('links', 'y-button', 1); await warte(150); await knopf('links', 'y-button', 0);
  await warte(1500);
  s = await status();
  pruefe('Y → wieder zusammengesetzt', objekt(s, 'modell').zerlegt === 0, objekt(s, 'modell').zerlegt);
  await jimmy(() => { window.__jimmyEmu.controllers.right.updateButtonValue('trigger', 0); });
});

// =====================================================================================================
for (const sz of SZENARIEN) {
  if (FILTER && !sz.name.toLowerCase().includes(FILTER.toLowerCase())) continue;
  szenario = sz.name;
  const t0 = Date.now();
  try { await sz.fn(); }
  catch (e) { pruefe('Ablauf', false, e.message + ' ' + String(e.stack).split('\n').slice(1, 3).join(' ')); }
  if (page) {
    await page.screenshot({ path: path.join(SHOTS, 'g-' + sz.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40) + '.png') }).catch(() => {});
    const f = (page.__fehler || []).filter((x) => !/favicon|ERR_ABORTED/.test(x));
    pruefe('Keine JS-/Konsolenfehler', !f.length, f.slice(0, 4));
    alleFehler.push(...f);
  }
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
if (page) await page.close().catch(() => {});
await browser.close();
mock.srv.close();
const nOk = ergebnisse.filter((e) => e.ok).length;
console.log(`\nGesten: ${nOk}/${ergebnisse.length} ok`);
fs.writeFileSync(path.join(SHOTS, 'gesten-ergebnis.json'), JSON.stringify(ergebnisse, null, 2));
process.exit(nOk === ergebnisse.length ? 0 : 1);
