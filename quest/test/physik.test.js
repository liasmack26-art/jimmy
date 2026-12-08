import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstellePhysik, FEHLT_MAX } from '../src/physik.js';
import { stumm, fakeEbene, fakeMesh, fakeFrame, laufe, wuerfel } from './physik-hilfe.js';

const ref = {};

test('Ersatz-Boden y=0, wenn nichts erkannt', async () => {
  const ph = await erstellePhysik(stumm);
  assert.equal(ph.hatErsatzBoden(), true);
  const { obj } = wuerfel(ph, [0, 1, -0.5], 0.1);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.05) < 0.01, 'y=' + obj.position.y);
});

test('Tisch-Ebene wird Kollider, Würfel landet drauf; Änderung + Wegfall', async () => {
  const ph = await erstellePhysik(stumm);
  const tisch = fakeEbene([0, 0.75, -0.5], 0.8);
  ph.raumAusFrame(fakeFrame([tisch]), ref);
  assert.equal(ph.zimmer.size, 1);
  assert.equal(ph.hatErsatzBoden(), true, 'Tisch ist kein Boden');
  const { obj } = wuerfel(ph, [0, 1.3, -0.5], 0.1);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.8) < 0.015, 'liegt auf dem Tisch: ' + obj.position.y);
  const hit = ph.strahl(new THREE.Vector3(0.2, 1.5, -0.5), new THREE.Vector3(0, -1, 0));
  assert.ok(Math.abs(hit.punkt.y - 0.75) < 0.01);
  assert.equal(hit.label, 'table');
  // Geometrie wirklich geändert (größer) → neu gebaut; Boden erkannt (Hysterese: 2 Aufrufe) → Ersatz-Boden aus
  const body1 = ph.zimmer.get(tisch).body;
  tisch.lastChangedTime = 2;
  tisch.polygon = tisch.polygon.map((v) => ({ x: v.x * 1.2, y: 0, z: v.z * 1.2 }));
  const boden = fakeEbene([0, 0, 0], 4, { label: 'floor' });
  ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  assert.notEqual(ph.zimmer.get(tisch).body, body1);
  assert.equal(ph.hatErsatzBoden(), true, 'Hysterese: erst nach 2 Aufrufen');
  ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  assert.equal(ph.hatErsatzBoden(), false);
  // Tisch weg → Kollider erst nach FEHLT_MAX Aufrufen weg
  for (let i = 0; i < FEHLT_MAX - 1; i++) ph.raumAusFrame(fakeFrame([boden]), ref);
  assert.equal(ph.zimmer.size, 2, 'Gnadenfrist');
  ph.raumAusFrame(fakeFrame([boden]), ref);
  assert.equal(ph.zimmer.size, 1);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.05) < 0.015, 'fällt auf den Boden: ' + obj.position.y);
});

test('Mesh wird Trimesh-Kollider; Halten/Werfen (alte API)', async () => {
  const ph = await erstellePhysik(stumm);
  ph.raumAusFrame(fakeFrame([], [fakeMesh([0, 0.4, -0.5])]), ref);
  assert.equal(ph.zimmer.size, 1);
  const { obj, k } = wuerfel(ph, [0, 1, -0.5], 0.1);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.45) < 0.02, 'liegt auf dem Mesh: ' + obj.position.y);
  ph.halten(k);
  ph.bewegeGehalten(k, new THREE.Vector3(0, 1.2, -0.5), new THREE.Quaternion());
  laufe(ph, 2 / 90);
  ph.loslassen(k, new THREE.Vector3(0, 0, -3));
  laufe(ph, 2 / 90);
  assert.ok(obj.position.z < -0.5, 'fliegt nach vorne: ' + obj.position.z);
});

test('Einfrieren, setzePose, neueGroesse, entferne', async () => {
  const ph = await erstellePhysik(stumm);
  const { obj, k } = wuerfel(ph, [0, 1, 0]);
  ph.einfrieren(k, true);
  laufe(ph, 0.5);
  assert.ok(Math.abs(obj.position.y - 1) < 1e-6, 'eingefroren bleibt stehen');
  ph.einfrieren(k, false);
  ph.setzePose(k, new THREE.Vector3(0, 0.5, 0));
  ph.neueGroesse(k, new THREE.Vector3(0.1, 0.1, 0.1));
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.1) < 0.01, 'neue Größe: ' + obj.position.y);
  ph.entferne(k);
  assert.equal(ph.koerper.size, 0);
});
