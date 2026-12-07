import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pruefeModell, baueModell, berechneExplosion, FORMEN } from '../src/modell.js';
import { ALLE_FORMEN } from './testmodell.js';

test('prüfen: gültiges Modell mit allen Formen', () => {
  const r = pruefeModell(ALLE_FORMEN);
  assert.equal(r.ok, true);
  assert.deepEqual(r.fehler, []);
  assert.equal(r.modell.teile.length, 7);
  assert.deepEqual([...new Set(r.modell.teile.map((t) => t.form))].sort(), [...FORMEN].sort());
});

test('prüfen: klemmt und wirft Kaputtes raus', () => {
  const r = pruefeModell({ name: 'x', groesse: 99, teile: [
    { form: 'würfel' },
    { form: 'box', groesse: [100, -1, 'a'], farbe: 'rot', material: 'holz', pos: [0, 0, 999] },
    { form: 'extrusion', punkte: [[0, 0], [1, 1]], tiefe: 0.1 },
  ] });
  assert.equal(r.ok, true);
  assert.equal(r.modell.teile.length, 1);
  const b = r.modell.teile[0];
  assert.deepEqual(b.groesse, [5, 0.001, 0.05]);
  assert.equal(b.farbe, '#c8ccd4');
  assert.equal(b.material, 'matt');
  assert.equal(b.pos[2], 5);
  assert.equal(r.modell.groesse, 2);
  assert.equal(r.fehler.length, 2);
});

test('prüfen: leer/kaputt → nicht ok', () => {
  assert.equal(pruefeModell(null).ok, false);
  assert.equal(pruefeModell({ teile: [] }).ok, false);
  assert.equal(pruefeModell({ teile: [{ form: 'nix' }] }).ok, false);
});

test('prüfen: max 80 Teile', () => {
  const teile = Array.from({ length: 95 }, (_, i) => ({ form: 'kugel', radius: 0.01, pos: [i * 0.01, 0, 0] }));
  const r = pruefeModell({ teile });
  assert.equal(r.modell.teile.length, 80);
  assert.match(r.fehler[0], /zu viele/);
});

test('bauen: Gruppe auf groesse skaliert, steht auf y=0, Mitte x=z=0', () => {
  const { modell } = pruefeModell(ALLE_FORMEN);
  const b = baueModell(modell);
  assert.equal(b.teile.length, 7);
  for (const t of b.teile) assert.ok(t.mesh.geometry.attributes.position.count > 0, t.daten.name);
  b.gruppe.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(b.gruppe);
  const s = box.getSize(new THREE.Vector3());
  assert.ok(Math.abs(Math.max(s.x, s.y, s.z) - 0.4) < 1e-6, 'größte Ausdehnung = groesse');
  assert.ok(Math.abs(box.min.y) < 1e-6, 'steht auf y=0');
  const c = box.getCenter(new THREE.Vector3());
  assert.ok(Math.abs(c.x) < 1e-6 && Math.abs(c.z) < 1e-6, 'Mitte bei x=z=0');
  // Extrusion zentriert entlang Z
  const ex = b.teile.find((t) => t.daten.form === 'extrusion').mesh.geometry;
  ex.computeBoundingBox();
  assert.ok(Math.abs(ex.boundingBox.min.z + 0.003) < 1e-9 && Math.abs(ex.boundingBox.max.z - 0.003) < 1e-9);
  // Materialien
  const mat = Object.fromEntries(b.teile.map((t) => [t.daten.material, t.mesh.material]));
  assert.ok(mat.glas.transmission > 0.5 && mat.glas.transparent);
  assert.ok(mat.metall.metalness > 0.8);
  assert.ok(mat.leuchtend.emissiveIntensity > 1);
  // Rotation in Grad
  const rumpf = b.teile[0].mesh;
  assert.ok(Math.abs(rumpf.rotation.z - Math.PI / 2) < 1e-9);
});

test('Explosion: Richtung explosion, sonst Gruppe/Mitte → Teil, Mitte → oben', () => {
  const teile = [
    { mitte: [1, 0, 0], gruppe: null, explosion: null },
    { mitte: [0, 0, 0], gruppe: null, explosion: [0, 0, 3] },
    { mitte: [0, 0, 0], gruppe: null, explosion: null },
    { mitte: [-1, 1, 0], gruppe: 'A', explosion: null },
    { mitte: [-1, -1, 0], gruppe: 'A', explosion: null },
  ];
  const o = berechneExplosion(teile, [0, 0, 0], 2);
  const n = (v) => Math.hypot(...v);
  assert.ok(o[0][0] > 0 && Math.abs(o[0][1]) < 1e-9);
  assert.ok(o[1][2] > 0 && Math.abs(o[1][0]) < 1e-9, 'explosion zeigt die Richtung');
  assert.ok(o[2][1] > 0 && Math.abs(o[2][0]) < 1e-9, 'Teil in der Mitte → nach oben');
  assert.deepEqual(o[3], o[4], 'gleiche Gruppe → gleicher Versatz');
  assert.ok(o[3][0] < 0 && Math.abs(o[3][1]) < 1e-9);
  for (const v of o) assert.ok(n(v) > 0.2 && n(v) < 3);
});
