import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleRing, RING_MODI } from '../src/look/ring.js';

const lauf = (r, s) => { for (let i = 0; i < s * 72; i++) r.update(1 / 72); };

test('Ring: aus → sichtbar → aus, weich', () => {
  const r = erstelleRing();
  assert.equal(r.objekt.visible, false);
  r.setzeModus('zuhoeren'); r.update(0.1);
  assert.ok(r.sichtbarkeit > 0 && r.sichtbarkeit < 1);
  lauf(r, 1); assert.equal(r.sichtbarkeit, 1); assert.equal(r.objekt.visible, true);
  r.setzeModus('aus'); r.update(0.1); assert.ok(r.objekt.visible);
  lauf(r, 1); assert.equal(r.sichtbarkeit, 0); assert.equal(r.objekt.visible, false);
});

test('Ring: Modus-Gewichte blenden über, unbekannt = aus', () => {
  const r = erstelleRing();
  r.setzeModus('lias'); lauf(r, 1);
  assert.ok(r.uniforms.uW.value.y > 0.99);
  r.setzeModus('jimmy'); r.update(1 / 72);
  const w = r.uniforms.uW.value; assert.ok(w.y > 0.5 && w.w < 0.5, 'nicht hart');
  lauf(r, 1); assert.ok(r.uniforms.uW.value.w > 0.99 && r.uniforms.uW.value.y < 0.01);
  r.setzeModus('quatsch'); assert.equal(r.modus, 'aus');
  assert.deepEqual(RING_MODI, ['aus', 'zuhoeren', 'lias', 'denkt', 'jimmy']);
});

test('Ring: Pegel gefedert und begrenzt', () => {
  const r = erstelleRing(); r.setzeModus('lias');
  r.setzePegel(5); r.update(1 / 72); assert.ok(r.pegel < 1);
  lauf(r, 1); assert.ok(Math.abs(r.pegel - 1) < 0.05);
  r.setzePegel(-3); lauf(r, 1); assert.ok(r.pegel < 0.05);
});

test('Ring: Geometrie liegt vor der Kamera, Mitte frei, Größe aus Projektion', () => {
  const r = erstelleRing({ abstand: 0.5 });
  const p = r.objekt.geometry.attributes.position;
  let minR = Infinity;
  for (let i = 0; i < p.count; i++) { assert.ok(Math.abs(p.getZ(i) + 0.5) < 1e-6); minR = Math.min(minR, Math.hypot(p.getX(i), p.getY(i))); }
  assert.ok(minR > 0.3, 'Mitte frei');
  const cam = new THREE.PerspectiveCamera(90, 1, 0.01, 10);
  r.passeAnProjektion(cam.projectionMatrix, 0.8);
  let maxX = 0; for (let i = 0; i < p.count; i++) maxX = Math.max(maxX, Math.abs(r.objekt.geometry.attributes.position.getX(i)));
  assert.ok(Math.abs(maxX - 0.4) < 0.01, 'halbe Breite = 0,5 * tan45 * 0,8');
});
