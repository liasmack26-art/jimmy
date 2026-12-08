import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstellePartikel } from '../src/look/partikel.js';

test('Partikel-Pool: begrenzt, altert, kein Leck', () => {
  const p = erstellePartikel({ max: 50 });
  const o = new THREE.Vector3(0, 1, 0);
  assert.equal(p.emit(o, 30), 30);
  assert.equal(p.emit(o, 30), 20, 'nur so viele wie frei');
  assert.equal(p.aktive, 50); assert.equal(p.frei, 0);
  for (let i = 0; i < 300; i++) p.update(1 / 72);
  assert.equal(p.aktive, 0); assert.equal(p.frei, 50);
  for (let r = 0; r < 20; r++) { p.emit(o, 40, { art: r % 2 ? 'staub' : 'funke' }); for (let i = 0; i < 400; i++) p.update(1 / 72); }
  assert.equal(p.aktive, 0); assert.equal(p.frei, 50);
  p.emit(o, 10); p.leeren(); assert.equal(p.aktive, 0); assert.equal(p.frei, 50);
});

test('Funken fallen, bewegen sich weg vom Ursprung', () => {
  const p = erstellePartikel({ max: 10 });
  p.emit(new THREE.Vector3(0, 1, 0), 10, { art: 'funke', leben: 2, geschw: 0.3 });
  for (let i = 0; i < 30; i++) p.update(1 / 72);
  const pos = p.objekt.geometry.attributes.position;
  let y = 0; for (let i = 0; i < 10; i++) y += pos.getY(i);
  assert.ok(y / 10 < 1, 'Schwerkraft');
});
