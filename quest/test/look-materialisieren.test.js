import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { materialisiere, laufendeUebergaenge } from '../src/look/materialisieren.js';
import { macheHolo, istHolo, holoVon, KEINE_FRONT } from '../src/look/holo.js';
import { erstellePartikel } from '../src/look/partikel.js';

function aufbau() {
  const szene = new THREE.Scene();
  const orig = new THREE.MeshStandardMaterial();
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), orig);
  m.position.set(0, 0.8, -0.4); szene.add(m);
  return { szene, m, orig };
}
const lauf = (ue, s, dt = 1 / 72) => { let n = 0; while (ue.update(dt) && n < 1000) n++; return n; };

test('Holo → echt: Front läuft hoch, am Ende Original, aufgeräumt, Callback', () => {
  const { szene, m, orig } = aufbau();
  macheHolo(m);
  const pt = erstellePartikel({ max: 200 });
  let fertig = null; let klang = null;
  const ue = materialisiere(m, { zu: 'echt', partikel: pt, klang: { materialisieren: (z) => { klang = z; } }, beiFertig: (o, zu) => { fertig = zu; } });
  assert.equal(klang, 'echt');
  assert.equal(laufendeUebergaenge(), 1);
  const hm = holoVon(m).material;
  assert.ok(m.material !== orig && m.material.clippingPlanes?.length === 1, 'geklontes Original mit Clipping');
  assert.ok(m.children.some((c) => c.name === 'holo-geist'));
  const ys = [];
  for (let i = 0; i < 20; i++) { ue.update(1 / 72); ys.push(hm.uniforms.uFront.value); }
  assert.ok(ys[19] > ys[0], 'Front steigt');
  assert.ok(pt.aktive > 0, 'Funken');
  assert.ok(szene.children.some((c) => c.name === 'materialisieren-rahmen'));
  lauf(ue);
  assert.equal(ue.fertig, true); assert.equal(fertig, 'echt');
  assert.equal(m.material, orig);
  assert.equal(istHolo(m), false);
  assert.ok(!m.children.some((c) => c.name === 'holo-geist'));
  assert.ok(!szene.children.some((c) => c.name === 'materialisieren-rahmen'));
  assert.equal(hm.uniforms.uFront.value, KEINE_FRONT);
  assert.equal(laufendeUebergaenge(), 0);
});

test('echt → holo: Front läuft runter, am Ende Holo', () => {
  const { m, orig } = aufbau();
  const ue = materialisiere(m, { zu: 'holo', dauer: 0.3 });
  const hm = holoVon(m).material;
  ue.update(0.05); const a = hm.uniforms.uFront.value;
  ue.update(0.1); const b = hm.uniforms.uFront.value;
  assert.ok(b < a, 'Front sinkt');
  lauf(ue);
  assert.equal(m.material, hm); assert.ok(istHolo(m));
  assert.ok(!m.children.some((c) => c.name === 'holo-geist'));
  // und wieder zurück, Original unverändert
  const ue2 = materialisiere(m, { zu: 'echt', dauer: 0.2 }); lauf(ue2);
  assert.equal(m.material, orig);
});

test('Neuer Übergang bricht alten ab, abbrechen() springt ins Ziel', () => {
  const { m, orig } = aufbau();
  macheHolo(m);
  const ue1 = materialisiere(m, { zu: 'echt' }); ue1.update(0.1);
  let n = 0;
  const ue2 = materialisiere(m, { zu: 'holo', beiFertig: () => n++ });
  assert.equal(ue1.fertig, true);
  assert.equal(m.children.filter((c) => c.name === 'holo-geist').length, 1);
  ue2.abbrechen();
  assert.equal(n, 1); assert.ok(istHolo(m));
  const ue3 = materialisiere(m, { zu: 'echt' }); ue3.abbrechen();
  assert.equal(m.material, orig);
  assert.equal(laufendeUebergaenge(), 0);
});
