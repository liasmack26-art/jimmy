import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleHandSystem, handMerkmale, GELENKE } from '../src/hand/gesten.js';
import { unterarmPose } from '../src/hand/uhr.js';
import { erzeugeHand, simuliere, zufall, orientierung, handgelenkFuer, KOPF, OBEN, UNTEN, VORN, RECHTS, LINKS } from './handposen.js';

const typen = (ev) => ev.map((e) => e.typ).filter((t) => t !== 'handVerloren' && t !== 'handGefunden');
const anzahl = (ev, typ) => ev.filter((e) => e.typ === typ).length;

/** Phasen-Ablauf: [{ms, art, …erzeugeHand-Optionen}] für eine Seite. */
function phasen(liste) {
  const grenzen = []; let s = 0;
  for (const ph of liste) { grenzen.push([s, s + ph.ms, ph]); s += ph.ms; }
  return { dauer: s, bei: (t) => (grenzen.find(([a, b]) => t >= a && t < b) || grenzen[grenzen.length - 1])[2] };
}

test('Synthetische Hand hat alle 25 WebXR-Gelenke', () => {
  const h = erzeugeHand({ art: 'offen' });
  assert.deepEqual([...h.gelenke.keys()].sort(), [...GELENKE].sort());
  assert.ok(handMerkmale(h.gelenke, 'rechts'));
});

test('Ruhige, verrauschte Hände (±3 mm, ±1°, Aussetzer) lösen 10 s lang NICHTS aus', () => {
  const rnd = zufall(42);
  const sys = erstelleHandSystem({ zielSuche: () => 'wuerfel' });
  const luecke = { links: 0, rechts: 0 };
  const { ereignisse } = simuliere({
    sys, dauerMs: 10000,
    eingabe: () => {
      const e = {};
      for (const seite of ['links', 'rechts']) {
        if (luecke[seite] > 0) { luecke[seite]--; continue; }
        if (rnd() < 0.02) { luecke[seite] = 1 + Math.floor(rnd() * 20); continue; }
        e[seite] = erzeugeHand({ art: 'locker', seite, jitter: 0.003, winkelJitter: 1, rnd });
      }
      return e;
    },
  });
  assert.deepEqual(typen(ereignisse), []);
});

test('Pinch (Daumen+Zeige) wird erkannt: genau ein Start und ein Ende', () => {
  const rnd = zufall(1);
  const sys = erstelleHandSystem();
  const ph = phasen([{ ms: 300, art: 'offen' }, { ms: 500, art: 'pinch' }, { ms: 400, art: 'offen' }]);
  const { ereignisse } = simuliere({ sys, dauerMs: ph.dauer, eingabe: (t) => ({ rechts: erzeugeHand({ ...ph.bei(t), jitter: 0.003, rnd }) }) });
  assert.deepEqual(typen(ereignisse), ['pinchStart', 'pinchEnde']);
  assert.equal(ereignisse.find((e) => e.typ === 'pinchStart').seite, 'rechts');
});

test('Mittelfinger-Pinch = reden, nicht mit Zeige-Pinch verwechselt', () => {
  const rnd = zufall(2);
  const sys = erstelleHandSystem();
  const ph = phasen([{ ms: 300, art: 'offen' }, { ms: 600, art: 'mittel' }, { ms: 400, art: 'offen' }]);
  let startT = null;
  const { ereignisse } = simuliere({ sys, dauerMs: ph.dauer, eingabe: (t) => ({ links: erzeugeHand({ ...ph.bei(t), seite: 'links', jitter: 0.003, rnd }) }), nachher: (r, t) => { if (r.links.mittelStart) startT = t; } });
  assert.deepEqual(typen(ereignisse), ['mittelStart', 'mittelEnde']);
  assert.ok(startT - 300 >= 150, 'Haltezeit ≥ 150 ms');
});

test('Kurzes Antippen Daumen+Mittel (100 ms) startet kein Reden', () => {
  const sys = erstelleHandSystem();
  const ph = phasen([{ ms: 300, art: 'offen' }, { ms: 100, art: 'mittel' }, { ms: 400, art: 'offen' }]);
  const { ereignisse } = simuliere({ sys, dauerMs: ph.dauer, eingabe: (t) => ({ rechts: erzeugeHand(ph.bei(t)) }) });
  assert.deepEqual(typen(ereignisse), []);
});

test('Faust wird erkannt (ohne Pinch, ohne Rufen bei Handfläche unten)', () => {
  const rnd = zufall(3);
  const sys = erstelleHandSystem();
  const ph = phasen([{ ms: 400, art: 'offen' }, { ms: 500, art: 'faust' }, { ms: 300, art: 'offen' }]);
  const { ereignisse } = simuliere({ sys, dauerMs: ph.dauer, eingabe: (t) => ({ rechts: erzeugeHand({ ...ph.bei(t), jitter: 0.003, rnd }) }) });
  assert.deepEqual(typen(ereignisse), ['faustStart', 'faustEnde']);
});

test('Rufen: Handfläche nach oben + Faust schließen', () => {
  const rnd = zufall(4);
  const q = orientierung(VORN, OBEN);
  const sys = erstelleHandSystem();
  const ph = phasen([{ ms: 500, art: 'offen', q }, { ms: 500, art: 'faust', q }]);
  let oben = false;
  const { ereignisse } = simuliere({ sys, dauerMs: ph.dauer, eingabe: (t) => ({ links: erzeugeHand({ ...ph.bei(t), seite: 'links', jitter: 0.003, rnd }) }), nachher: (r) => { oben ||= r.links.handflaecheOben; } });
  assert.ok(oben);
  assert.deepEqual(typen(ereignisse), ['faustStart', 'rufen']);
});

test('Force-Pull: offene Hand ≥ 0,4 s zum Objekt ausgestreckt → ziehen (einmal)', () => {
  const rnd = zufall(5);
  const q = orientierung(OBEN, VORN); // Finger hoch, Handfläche nach vorn
  const p = new THREE.Vector3(-0.17, 1.35, -0.6);
  let gesucht = 0;
  const sys = erstelleHandSystem({ zielSuche: (o, r) => { gesucht++; return r.z < -0.8 ? 'wuerfel' : null; } });
  let fortschritt = 0;
  const { ereignisse } = simuliere({ sys, dauerMs: 1500, eingabe: () => ({ links: erzeugeHand({ art: 'offen', seite: 'links', p, q, jitter: 0.003, rnd }) }), nachher: (r) => { fortschritt = Math.max(fortschritt, r.links.ziehFortschritt); } });
  assert.ok(gesucht > 0);
  assert.deepEqual(typen(ereignisse), ['ziehen']);
  assert.equal(ereignisse.find((e) => e.typ === 'ziehen').id, 'wuerfel');
  assert.equal(fortschritt, 1);
});

test('Kein Force-Pull mit lockerer Hand am Körper', () => {
  const sys = erstelleHandSystem({ zielSuche: () => 'wuerfel' });
  const { ereignisse } = simuliere({ sys, dauerMs: 1500, eingabe: () => ({ rechts: erzeugeHand({ art: 'locker' }) }) });
  assert.deepEqual(typen(ereignisse), []);
});

// Linkes Handgelenk vor dem Gesicht, Handrücken (Uhr) zum Kopf
function uhrHand(rnd, jitter = 0.003) {
  const kopf = KOPF();
  const p = new THREE.Vector3(-0.05, 1.33, -0.3);
  const weg = p.clone().sub(kopf.p).normalize(); // Handfläche zeigt vom Kopf weg
  return erzeugeHand({ art: 'locker', seite: 'links', p, q: orientierung(RECHTS, weg), jitter, rnd });
}

test('Uhr: Handgelenk zum Gesicht + Tipp mit rechtem Zeigefinger → uhrTipp (einmal pro Antippen)', () => {
  const rnd = zufall(6);
  const kopf = KOPF();
  const ohne = uhrHand(Math.random, 0);
  const arm = unterarmPose(ohne.gelenke, 'links', kopf);
  const qR = orientierung(LINKS, UNTEN);
  const fern = arm.uhrPunkt.clone().add(new THREE.Vector3(0.15, 0, 0));
  // Zyklus 1100 ms: 0–400 fern, 400–600 hin, 600–900 auf der Uhr, 900–1100 weg; ab 1100 nochmal (ab 300 ms des Zyklus)
  const zielBei = (t) => {
    const tt = t < 1100 ? t : t - 1100 + 300;
    const a = tt < 400 ? 0 : tt < 600 ? (tt - 400) / 200 : tt < 900 ? 1 : tt < 1100 ? 1 - (tt - 900) / 200 : 0;
    return fern.clone().lerp(arm.uhrPunkt, a);
  };
  let zumGesicht = false;
  const { ereignisse } = simuliere({
    sys: erstelleHandSystem(), dauerMs: 2000,
    eingabe: (t) => ({
      links: uhrHand(rnd),
      rechts: erzeugeHand({ art: 'zeigen', q: qR, p: handgelenkFuer(zielBei(t), { art: 'zeigen', q: qR, gelenk: 'index-finger-tip' }), jitter: 0.003, rnd }),
    }),
    nachher: (r) => { zumGesicht ||= r.links.handgelenkZumGesicht; },
  });
  assert.ok(zumGesicht, 'Handgelenk zum Gesicht erkannt');
  assert.equal(anzahl(ereignisse, 'uhrTipp'), 2);
  assert.equal(anzahl(ereignisse, 'pinchStart'), 0);
});

test('Uhr: Tipp aufs Handgelenk zählt NICHT, wenn es nicht zum Gesicht gedreht ist', () => {
  const kopf = KOPF();
  // Handfläche nach oben → Uhr zeigt nach unten, weg vom Gesicht
  const qL = orientierung(VORN, OBEN);
  const links2 = erzeugeHand({ art: 'locker', seite: 'links', q: qL });
  const arm2 = unterarmPose(links2.gelenke, 'links', kopf);
  const qR = orientierung(LINKS, UNTEN);
  const sys = erstelleHandSystem();
  const { ereignisse } = simuliere({
    sys, dauerMs: 1200,
    eingabe: (t) => {
      const a = t < 400 ? 0 : t < 600 ? (t - 400) / 200 : 1;
      const ziel = arm2.uhrPunkt.clone().add(new THREE.Vector3(0.15, 0, 0)).lerp(arm2.uhrPunkt, a);
      return { links: erzeugeHand({ art: 'locker', seite: 'links', q: qL }), rechts: erzeugeHand({ art: 'zeigen', q: qR, p: handgelenkFuer(ziel, { art: 'zeigen', q: qR, gelenk: 'index-finger-tip' }) }) };
    },
  });
  assert.ok(arm2);
  assert.equal(anzahl(ereignisse, 'uhrTipp'), 0);
});

test('Unterarm-Pose: Ellbogen ~26 cm hinter dem Handgelenk, Richtung zur Hand', () => {
  const h = erzeugeHand({ art: 'offen', seite: 'links' });
  const a = unterarmPose(h.gelenke, 'links', KOPF());
  assert.ok(Math.abs(a.handgelenk.distanceTo(a.ellbogen) - 0.26) < 1e-6);
  assert.ok(a.richtung.z < -0.7, 'Unterarm zeigt nach vorn (Richtung Hand)');
  assert.ok(a.uhrNormale.y > 0.9, 'Handfläche unten → Uhr oben');
});

function bewegtePinchHand({ v, start, dauerPinch = 300, dauerLos = 200, seite = 'rechts', rnd }) {
  return (t) => {
    const p = start.clone().addScaledVector(v, t / 1000);
    const art = t < 100 ? 'offen' : t < 100 + dauerPinch ? 'pinch' : 'offen';
    return { [seite]: erzeugeHand({ art, seite, p, jitter: 0.002, rnd }) };
  };
}

test('Wurf: Geschwindigkeit beim Loslassen ist plausibel (Regression, ohne Haltezeit-Verfälschung)', () => {
  const rnd = zufall(8);
  const v = new THREE.Vector3(1, 1.5, -3);
  const sys = erstelleHandSystem();
  const { ereignisse } = simuliere({ sys, dauerMs: 600, eingabe: (t) => bewegtePinchHand({ v, start: new THREE.Vector3(0.2, 1.0, 0), rnd })(t) });
  const e = ereignisse.find((x) => x.typ === 'pinchEnde');
  assert.ok(e, 'losgelassen');
  assert.ok(e.v.distanceTo(v) / v.length() < 0.2, `v=${e.v.toArray().map((x) => x.toFixed(2))}`);
  assert.equal(e.ueberSchulter, false);
});

test('Über die Schulter werfen wird erkannt, normaler Wurf nach vorn nicht', () => {
  const rnd = zufall(9);
  const sys = erstelleHandSystem();
  const v = new THREE.Vector3(0, 0.5, 3); // nach hinten (+z), Kopf blickt nach −z
  const { ereignisse } = simuliere({ sys, dauerMs: 500, eingabe: bewegtePinchHand({ v, start: new THREE.Vector3(0.2, 1.4, -0.45), dauerPinch: 250, rnd }) });
  assert.equal(anzahl(ereignisse, 'ueberSchulter'), 1);
  assert.equal(ereignisse.find((x) => x.typ === 'pinchEnde').ueberSchulter, true);

  const sys2 = erstelleHandSystem();
  const r2 = simuliere({ sys: sys2, dauerMs: 500, eingabe: bewegtePinchHand({ v: new THREE.Vector3(0, 0.5, -3), start: new THREE.Vector3(0.2, 1.4, 0.1), dauerPinch: 250, rnd }) });
  assert.equal(anzahl(r2.ereignisse, 'ueberSchulter'), 0);
});

test('Hand verschwindet während des Pinch → Ende mit verloren, Wurf = 0', () => {
  const sys = erstelleHandSystem();
  const { ereignisse } = simuliere({ sys, dauerMs: 800, eingabe: (t) => (t < 300 ? { rechts: erzeugeHand({ art: 'pinch' }) } : {}) });
  const e = ereignisse.find((x) => x.typ === 'pinchEnde');
  assert.ok(e && e.verloren);
  assert.equal(e.v.length(), 0);
});
