import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleKnueller, falte, erstellePapierkugel } from '../src/ui/knuellen.js';

function modell() {
  const g = new THREE.Group();
  const m = new THREE.MeshBasicMaterial();
  const a = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.1, 4, 2, 2), m); a.position.set(0, 0.1, 0); a.rotation.z = 0.3;
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 16), m); b.position.set(0.05, 0.2, 0.02); b.scale.set(1, 1.2, 1);
  const geteilt = new THREE.SphereGeometry(0.05, 12, 8);
  const c = new THREE.Mesh(geteilt, m); c.position.set(-0.1, 0.25, 0);
  g.add(a, b, c);
  g.position.set(0.3, 1.1, -0.5); g.rotation.y = 0.7;
  return { g, geteilt };
}
const weltPunkte = (g) => { g.updateMatrixWorld(true); const r = []; g.traverse((o) => { if (o.isMesh && !o.userData.knuellKugel) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) r.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld)); } }); return r; };

test('Fortschritt 0 = exakt Original, Originalgeometrie unverändert', () => {
  const { g, geteilt } = modell();
  const vorher = weltPunkte(g).map((p) => p.toArray());
  const kopie = geteilt.attributes.position.array.slice();
  const k = erstelleKnueller(g);
  k.setzeFortschritt(0.6); k.setzeFortschritt(1); k.setzeFortschritt(0);
  const nachher = weltPunkte(g).map((p) => p.toArray());
  assert.deepEqual(nachher, vorher);
  assert.deepEqual(geteilt.attributes.position.array, kopie, 'geteilte Geometrie nicht angefasst');
  assert.equal(k.kugel.visible, false);
});

test('Fortschritt 1 = alles innerhalb Radius 4 cm um die Mitte', () => {
  const { g } = modell();
  const k = erstelleKnueller(g, { radius: 0.04 });
  k.setzeFortschritt(1);
  const mitte = k.mitteLokal.clone().applyMatrix4(g.matrixWorld);
  const ps = weltPunkte(g);
  const max = Math.max(...ps.map((p) => p.distanceTo(mitte)));
  assert.ok(max <= 0.04 + 1e-6, 'max Abstand ' + max);
  assert.ok(max > 0.025, 'nicht zu einem Punkt kollabiert');
  assert.equal(k.kugel.visible, true);
  const { objekt, radius } = k.fertig();
  assert.equal(radius, 0.04);
  assert.ok(objekt.position.distanceTo(mitte) < 1e-6);
});

test('Zwischenstufen monoton kleiner, zurücksetzen stellt Original her', () => {
  const { g } = modell();
  const vorher = weltPunkte(g).map((p) => p.toArray());
  const k = erstelleKnueller(g);
  const mitte = k.mitteLokal.clone().applyMatrix4(g.matrixWorld);
  let letzt = Infinity;
  for (const f of [0.2, 0.5, 0.8, 1]) {
    k.setzeFortschritt(f);
    const m = Math.max(...weltPunkte(g).map((p) => p.distanceTo(mitte)));
    assert.ok(m < letzt, `f=${f}: ${m}`); letzt = m;
  }
  k.zuruecksetzen();
  assert.deepEqual(weltPunkte(g).map((p) => p.toArray()), vorher);
});

test('Skalierte Gruppe: Radius gilt in Welt-Metern', () => {
  const { g } = modell(); g.scale.setScalar(2.5);
  const k = erstelleKnueller(g, { radius: 0.04 });
  k.setzeFortschritt(1);
  const mitte = k.mitteLokal.clone().applyMatrix4(g.matrixWorld);
  const max = Math.max(...weltPunkte(g).map((p) => p.distanceTo(mitte)));
  assert.ok(max <= 0.0401, String(max));
});

test('Faltenmuster deterministisch und begrenzt, Papierkugel baut', () => {
  const d = new THREE.Vector3(0.3, 0.5, -0.8).normalize();
  assert.equal(falte(d, 7), falte(d.clone(), 7));
  for (let i = 0; i < 200; i++) { const v = new THREE.Vector3(Math.sin(i), Math.cos(i * 1.7), Math.sin(i * 0.3)).normalize(); const f = falte(v); assert.ok(f >= -1 && f <= 1); }
  const k = erstellePapierkugel(0.04);
  assert.equal(k.userData.radius, 0.04);
});
