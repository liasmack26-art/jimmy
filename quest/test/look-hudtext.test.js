import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleHudText } from '../src/look/hudtext.js';
import { erstelleFingerringe } from '../src/look/fingerringe.js';
import { erstelleSchatten } from '../src/look/schatten.js';

function fakeCanvas(w, h) {
  const aufrufe = [];
  const ctx = new Proxy({ measureText: (t) => ({ width: t.length * 30 }), createLinearGradient: () => ({ addColorStop() {} }) }, {
    get: (o, k) => (k in o ? o[k] : (...a) => aufrufe.push([k, ...a])), set: (o, k, v) => { o[k] = v; return true; },
  });
  return { width: w, height: h, getContext: () => ctx, aufrufe };
}

test('HUD-Text ohne Canvas (Node): kein Absturz', () => {
  const l = erstelleHudText('Würfel', { unter: '6 cm' });
  assert.equal(l.hatTextur, false); assert.equal(l.text, 'Würfel');
  assert.ok(l.breite > 0);
  l.setzeText('Motor'); assert.equal(l.text, 'Motor');
  l.update(new THREE.PerspectiveCamera());
});

test('HUD-Text mit Canvas: Großbuchstaben, scharf genug, Führungslinie', () => {
  let letzte = null;
  const l = erstelleHudText('Würfel', { unter: 'masse 0,2 kg', hoehe: 0.014, erzeugeCanvas: (w, h) => (letzte = fakeCanvas(w, h)) });
  assert.ok(l.hatTextur);
  const texte = letzte.aufrufe.filter((a) => a[0] === 'fillText').map((a) => a[1]).join('');
  assert.ok(texte.includes('W') && texte.includes('Ü') && !/[a-zäöü]/.test(texte), 'nur Großbuchstaben');
  // Pixel pro Meter: 64 px auf 14 mm
  assert.ok(letzte.width / l.breite > 4000);
  const szene = new THREE.Scene(); szene.add(l.objekt);
  l.objekt.position.set(0.1, 1, -0.5);
  const ziel = new THREE.Vector3(0, 0.9, -0.5); l.setzeZiel(ziel);
  const cam = new THREE.PerspectiveCamera(); cam.position.set(0, 1.2, 0); szene.add(cam); cam.updateMatrixWorld();
  l.update(cam);
  const linie = l.objekt.children.find((c) => c.isLine);
  assert.ok(linie.visible);
  const p = new THREE.Vector3().fromBufferAttribute(linie.geometry.attributes.position, 0);
  l.objekt.updateMatrixWorld(); p.applyMatrix4(l.objekt.matrixWorld);
  assert.ok(p.distanceTo(ziel) < 1e-6, 'Linie endet am Ziel');
  l.setzeZiel(null); l.update(cam); assert.equal(linie.visible, false);
});

test('Fingerringe: Pinch-Fortschritt und Zustände', () => {
  const fr = erstelleFingerringe();
  const e = { daumen: new THREE.Vector3(0, 1, -0.3), zeige: new THREE.Vector3(0.02, 1, -0.3), mittel: new THREE.Vector3(0.03, 1, -0.3), kopf: new THREE.Vector3(0, 1.5, 0) };
  for (let i = 0; i < 60; i++) fr.update(1 / 72, { ...e, pinch: 0.5, zustand: 'bereit' });
  assert.ok(Math.abs(fr.ringe.zeige.material.uniforms.uFort.value - 0.5) < 0.02);
  assert.ok(fr.ringe.zeige.visible);
  for (let i = 0; i < 60; i++) fr.update(1 / 72, { ...e, pinch: 1, zustand: 'greift' });
  assert.ok(fr.ringe.zeige.material.uniforms.uHell.value > 0.9);
  assert.ok(fr.linie.visible);
  for (let i = 0; i < 60; i++) fr.update(1 / 72, { ...e, zustand: 'spricht', mittelPinch: 1 });
  assert.ok(fr.ringe.mittel.material.uniforms.uPuls.value > 0.9);
  for (let i = 0; i < 120; i++) fr.update(1 / 72, { zustand: 'aus' });
  assert.ok(!fr.ringe.daumen.visible && !fr.ringe.zeige.visible && !fr.ringe.mittel.visible && !fr.linie.visible);
});

test('Schatten: liegt auf Fläche, blasser je höher, Holo = Fleck', () => {
  const s = erstelleSchatten();
  const lauf = (e) => { for (let i = 0; i < 120; i++) s.update(1 / 72, e); };
  lauf({ p: new THREE.Vector3(0, 0.78, 0), flaecheY: 0.75, radius: 0.03 });
  const nah = s.staerke; assert.ok(Math.abs(s.objekt.position.y - 0.7515) < 1e-6);
  lauf({ p: new THREE.Vector3(0, 1.0, 0), flaecheY: 0.75, radius: 0.03 });
  assert.ok(s.staerke < nah);
  lauf({ p: new THREE.Vector3(0, 0.78, 0), flaecheY: 0.75, radius: 0.03, holo: 1 });
  const [sch, fleck] = s.objekt.children; assert.ok(fleck.visible && !sch.visible);
  lauf({ p: new THREE.Vector3(0, 0.78, 0), flaecheY: null });
  assert.ok(s.staerke < 0.01);
});
