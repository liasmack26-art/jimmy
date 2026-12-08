import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstellePhysik } from '../src/physik.js';
import { stumm, fakeEbene, fakeFrame, laufe, wuerfel, zufall } from './physik-hilfe.js';

const ref = {};
const TISCH = 0.75, KANTE = 0.06;

async function aufTisch() {
  const ph = await erstellePhysik(stumm);
  const tisch = fakeEbene([0, TISCH, -0.5], 0.8);
  const boden = fakeEbene([0, 0, -0.5], 5, { label: 'floor' });
  for (let i = 0; i < 3; i++) ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  const w = wuerfel(ph, [0.05, 1.1, -0.45], KANTE);
  laufe(ph, 2);
  return { ph, tisch, boden, ...w };
}
const liegt = (obj) => Math.abs(obj.position.y - (TISCH + KANTE / 2)) < 0.006;

test('6-cm-Würfel fällt auf Tisch (0,75) und bleibt liegen – 300× unveränderte Raumdaten', async () => {
  const { ph, tisch, boden, obj } = await aufTisch();
  assert.ok(liegt(obj), 'liegt: ' + obj.position.y);
  const body = ph.zimmer.get(tisch).body;
  for (let i = 0; i < 300; i++) { ph.raumAusFrame(fakeFrame([tisch, boden]), ref); ph.schritt(1 / 90); }
  assert.equal(ph.zimmer.get(tisch).body, body, 'nicht neu gebaut');
  assert.ok(liegt(obj), 'liegt noch: ' + obj.position.y);
});

test('Verrauschte Ebenen (±2 mm, neue lastChangedTime) → kein Umbau, kein Durchfallen', async () => {
  const { ph, tisch, boden, obj } = await aufTisch();
  const body = ph.zimmer.get(tisch).body;
  const r = zufall(7), j = () => (r() * 2 - 1) * 0.002;
  const poly0 = tisch.polygon.map((v) => ({ ...v }));
  for (let i = 0; i < 300; i++) {
    tisch.planeSpace.pose.transform.position = { x: j(), y: TISCH + j(), z: -0.5 + j() };
    tisch.polygon = poly0.map((v) => ({ x: v.x + j(), y: 0, z: v.z + j() }));
    tisch.lastChangedTime = 2 + i;
    ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
    ph.schritt(1 / 90); ph.schritt(1 / 90);
  }
  assert.equal(ph.zimmer.get(tisch).body, body, 'Jitter baut nicht neu');
  assert.ok(liegt(obj), 'liegt noch: ' + obj.position.y);
});

test('Echte Verschiebung (3 cm) → Umbau ohne Lücke, Würfel bleibt auf dem Tisch', async () => {
  const { ph, tisch, boden, obj } = await aufTisch();
  const body = ph.zimmer.get(tisch).body;
  tisch.planeSpace.pose.transform.position = { x: 0.03, y: TISCH, z: -0.5 };
  tisch.lastChangedTime = 9;
  ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  assert.notEqual(ph.zimmer.get(tisch).body, body);
  assert.equal(ph.zimmer.size, 2, 'alter Kollider entfernt');
  laufe(ph, 1);
  assert.ok(liegt(obj), 'liegt noch: ' + obj.position.y);
});

test('Kurzer Aussetzer der Ebene (5 Frames leer) → Würfel fällt nicht', async () => {
  const { ph, tisch, boden, obj } = await aufTisch();
  for (let i = 0; i < 5; i++) { ph.raumAusFrame(fakeFrame([]), ref); laufe(ph, 0.1); }
  ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  laufe(ph, 0.5);
  assert.ok(liegt(obj), 'liegt noch: ' + obj.position.y);
  assert.equal(ph.hatErsatzBoden(), false, 'Boden-Hysterese hält');
});

test('8-m/s-Wurf tunnelt nicht durch eine 2-cm-Fläche (Tisch von oben, Wand seitlich)', async () => {
  const ph = await erstellePhysik(stumm);
  const tisch = fakeEbene([0, TISCH, -0.5], 0.8);
  // Wand: vertikale Ebene bei z=-2, Normale +z (Ebenen-y-Achse → Welt +z: Drehung -90° um x… hier +90°)
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const wand = fakeEbene([0, 1.2, -2], 2, { label: 'wall', orientierung: 'vertical', q: [q.x, q.y, q.z, q.w] });
  ph.raumAusFrame(fakeFrame([tisch, wand]), ref);
  const a = wuerfel(ph, [0, 1.6, -0.5], KANTE);
  ph.wirf(a.k, { x: 0, y: -8, z: 0 });
  const b = wuerfel(ph, [0, 1.2, -0.5], KANTE);
  ph.wirf(b.k, { x: 0, y: 0, z: -8 });
  for (let i = 0; i < 90; i++) {
    ph.schritt(1 / 90);
    assert.ok(a.obj.position.y > TISCH - 0.01, 'Tisch getunnelt: ' + a.obj.position.y);
    assert.ok(b.obj.position.z > -2 + 0.0, 'Wand getunnelt: ' + b.obj.position.z);
  }
  // auch mit 1/30-s-Frames (Ruckler)
  const c = wuerfel(ph, [0.2, 1.6, -0.5], KANTE);
  ph.wirf(c.k, { x: 0, y: -8, z: 0 });
  for (let i = 0; i < 30; i++) { ph.schritt(1 / 30); assert.ok(c.obj.position.y > TISCH - 0.01, 'Ruckler getunnelt: ' + c.obj.position.y); }
});

test('Ebene als 2-cm-Platte unter der Fläche: Oberkante = Ebene', async () => {
  const ph = await erstellePhysik(stumm);
  ph.raumAusFrame(fakeFrame([fakeEbene([0, TISCH, 0], 1)]), ref);
  const oben = ph.strahl(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, -1, 0));
  const unten = ph.strahl(new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(0, 1, 0));
  assert.ok(Math.abs(oben.punkt.y - TISCH) < 1e-3, 'oben ' + oben.punkt.y);
  assert.ok(Math.abs(unten.punkt.y - (TISCH - 0.02)) < 1e-3, 'unten ' + unten.punkt.y);
});

test('Ersatz-Boden: setzeErsatzBoden mit 2-cm-Hysterese', async () => {
  const ph = await erstellePhysik(stumm);
  ph.setzeErsatzBoden(0.01);
  assert.equal(ph.bodenHoehe(), 0);
  ph.setzeErsatzBoden(-0.1);
  assert.ok(Math.abs(ph.bodenHoehe() + 0.1) < 1e-9);
  const { obj } = wuerfel(ph, [0, 0.5, 0], KANTE);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - (-0.1 + KANTE / 2)) < 0.006, 'y=' + obj.position.y);
});
