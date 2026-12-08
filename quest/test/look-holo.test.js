import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { holoMaterial, macheHolo, macheEcht, istHolo, holoVon, originalMaterial, aktualisiereHolo, blendeEin, blendeAus, HOLO_ZEIT, KEINE_FRONT, kantenUeberlagerung } from '../src/look/holo.js';

const wuerfel = () => new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0x888888 }));

test('holoMaterial: Uniforms, additiv, teilt Zeit', () => {
  const a = holoMaterial(), b = holoMaterial({ deckkraft: 0.5, scanDichte: 100 });
  for (const n of ['uZeit', 'uDeck', 'uSicht', 'uFront', 'uFarbe', 'uHell', 'uTief', 'uScanDichte', 'uFlacker']) assert.ok(a.uniforms[n], n);
  assert.equal(a.blending, THREE.AdditiveBlending);
  assert.equal(a.depthWrite, false);
  assert.equal(b.uniforms.uDeck.value, 0.5);
  assert.equal(a.uniforms.uZeit, b.uniforms.uZeit);
  aktualisiereHolo(3.5, 0.01);
  assert.equal(HOLO_ZEIT.value, 3.5);
  assert.equal(a.uniforms.uFront.value, KEINE_FRONT);
});

test('macheHolo/macheEcht: Originale zurück, Kanten aus, idempotent', () => {
  const m = wuerfel(); const orig = m.material;
  const z = macheHolo(m);
  assert.equal(m.material, z.material);
  assert.ok(istHolo(m));
  assert.equal(originalMaterial(m), orig);
  const kanten = m.children.find((c) => c.name === 'holo-kanten');
  assert.ok(kanten && kanten.visible);
  macheHolo(m); // zweimal: Original bleibt gemerkt
  assert.equal(originalMaterial(m), orig);
  assert.equal(m.children.filter((c) => c.name === 'holo-kanten').length, 1);
  macheEcht(m);
  assert.equal(m.material, orig);
  assert.equal(istHolo(m), false);
  assert.equal(kanten.visible, false);
  macheHolo(m); assert.equal(kanten.visible, true, 'Kanten werden wiederverwendet');
  assert.equal(holoVon(m), z);
});

test('GLB-Gruppe mit Material-Array und keinHolo-Teil', () => {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const arr = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()];
  const a = new THREE.Mesh(geo, arr), b = wuerfel(), c = wuerfel();
  c.userData.keinHolo = true; const cOrig = c.material, bOrig = b.material;
  const unter = new THREE.Group(); unter.add(b);
  g.add(a, unter, c);
  macheHolo(g);
  assert.ok(a.material.isShaderMaterial && b.material.isShaderMaterial);
  assert.equal(c.material, cOrig);
  macheEcht(g);
  assert.equal(a.material, arr);
  assert.equal(b.material, bOrig);
});

test('Geometrie ohne Normalen bekommt welche; große Meshes ohne Kanten', () => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  macheHolo(m);
  assert.ok(geo.attributes.normal);
  const gross = wuerfel();
  const l = kantenUeberlagerung(gross, { maxDreiecke: 4 });
  assert.equal(l.length, 0);
});

test('blendeEin/blendeAus animieren uSicht', () => {
  const m = wuerfel(); const { material } = macheHolo(m);
  blendeEin(m, 0.4);
  assert.equal(material.uniforms.uSicht.value, 0);
  aktualisiereHolo(0, 0.2); assert.ok(Math.abs(material.uniforms.uSicht.value - 0.5) < 1e-6);
  aktualisiereHolo(0, 0.3); assert.equal(material.uniforms.uSicht.value, 1);
  let fertig = false;
  blendeAus(m, 0.2, () => { fertig = true; });
  aktualisiereHolo(0, 0.25);
  assert.equal(material.uniforms.uSicht.value, 0); assert.ok(fertig);
});
