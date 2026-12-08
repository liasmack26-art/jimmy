import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleOneEuro, erstelleOneEuroVec3, erstelleOneEuroQuat, erstelleTotbandVec3, erstelleTotbandQuat, FILTER_GRIFF, FILTER_GRIFF_QUAT } from '../src/hand/filter.js';
import { erstelleWurfMesser } from '../src/hand/wurf.js';
import { zufall } from './handposen.js';

const DT = 1000 / 90;

test('One-Euro (+ Totband): ruhiger Punkt mit ±3 mm Jitter steht praktisch still', () => {
  const rnd = zufall(7);
  const f = erstelleOneEuroVec3(FILTER_GRIFF), tb = erstelleTotbandVec3();
  const ruhe = new THREE.Vector3(0.1, 1.2, -0.4);
  let maxAbw = 0, maxTb = 0; const anfang = new THREE.Vector3();
  for (let i = 0; i < 450; i++) {
    const roh = ruhe.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.006));
    const g = f.filter(roh, i * DT);
    const s = tb.filter(g, i * DT);
    if (i === 45) anfang.copy(s);
    if (i > 45) { maxAbw = Math.max(maxAbw, g.distanceTo(ruhe)); maxTb = Math.max(maxTb, s.distanceTo(anfang)); }
  }
  assert.ok(maxAbw < 0.0015, `One-Euro max. Abweichung ${(maxAbw * 1000).toFixed(2)} mm`);
  assert.ok(maxTb < 0.0002, `mit Totband max. Bewegung ${(maxTb * 1000).toFixed(2)} mm`);
});

for (const [name, opt] of [['Standard', {}], ['Griff', FILTER_GRIFF]]) test(`One-Euro (${name}): Bewegung mit 1 m/s folgt mit < 30 ms Nachlauf`, () => {
  const f = erstelleOneEuroVec3(opt);
  const v = 1.0; // m/s
  let fehler = 0;
  for (let i = 0; i < 90; i++) {
    const t = i * DT;
    const roh = new THREE.Vector3(v * t / 1000, 1, 0);
    fehler = roh.x - f.filter(roh, t).x;
  }
  const nachlaufMs = (fehler / v) * 1000;
  assert.ok(nachlaufMs < 30, `Nachlauf ${nachlaufMs.toFixed(1)} ms`);
});

test('One-Euro skalar + Lücke setzt zurück', () => {
  const f = erstelleOneEuro();
  f.filter(0, 0); f.filter(0, 10);
  assert.equal(f.filter(5, 1000), 5, 'nach langer Lücke kein Nachschleifen');
});

test('One-Euro Quaternion: Zittern ±1° wird geglättet', () => {
  const rnd = zufall(3);
  const f = erstelleOneEuroQuat(FILTER_GRIFF_QUAT), tb = erstelleTotbandQuat();
  const basis = new THREE.Quaternion();
  let maxW = 0, maxTb = 0; const anfang = new THREE.Quaternion();
  for (let i = 0; i < 450; i++) {
    const e = new THREE.Euler((rnd() * 2 - 1) * 0.0175, (rnd() * 2 - 1) * 0.0175, (rnd() * 2 - 1) * 0.0175);
    const g = f.filter(new THREE.Quaternion().setFromEuler(e), i * DT);
    const s = tb.filter(g, i * DT);
    if (i === 45) anfang.copy(s);
    if (i > 45) { maxW = Math.max(maxW, g.angleTo(basis)); maxTb = Math.max(maxTb, s.angleTo(anfang)); }
  }
  assert.ok(maxW < 1 * Math.PI / 180, `max. ${(maxW * 180 / Math.PI).toFixed(2)}°`);
  assert.ok(maxTb < 0.5 * Math.PI / 180, `mit Totband max. ${(maxTb * 180 / Math.PI).toFixed(2)}°`);
});

test('Wurf: Regression liefert die echte Geschwindigkeit, auch mit Jitter', () => {
  const rnd = zufall(11);
  const w = erstelleWurfMesser();
  const v = new THREE.Vector3(1.5, 2, -3);
  for (let i = 0; i < 30; i++) {
    const t = i * DT;
    const p = v.clone().multiplyScalar(t / 1000).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.002));
    w.add(p, t);
  }
  const g = w.geschwindigkeit();
  assert.ok(g.distanceTo(v) / v.length() < 0.12, `gemessen ${g.toArray().map((x) => x.toFixed(2))}`);
});

test('Wurf: Ruhe → ~0, zu wenig Samples → 0, Deckel bei Sprüngen', () => {
  const w = erstelleWurfMesser();
  w.add(new THREE.Vector3(), 0);
  assert.equal(w.geschwindigkeit().length(), 0);
  for (let i = 1; i < 10; i++) w.add(new THREE.Vector3(), i * DT);
  assert.ok(w.geschwindigkeit().length() < 1e-9);
  const s = erstelleWurfMesser();
  for (let i = 0; i < 10; i++) s.add(new THREE.Vector3(i * 1, 0, 0), i * DT); // 90 m/s
  assert.ok(s.geschwindigkeit().length() <= 15 + 1e-9);
});

test('Wurf: Winkelgeschwindigkeit', () => {
  const w = erstelleWurfMesser();
  for (let i = 0; i < 10; i++) w.add(new THREE.Vector3(), i * DT, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 5 * i * DT / 1000));
  const om = w.winkelGeschwindigkeit();
  assert.ok(Math.abs(om.y - 5) < 0.1 && Math.abs(om.x) < 1e-6, `ω=${om.toArray()}`);
});
