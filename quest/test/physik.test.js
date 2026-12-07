import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstellePhysik } from '../src/physik.js';

const stumm = () => {};
const pose = (x, y, z) => ({ transform: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } });
function ebene(y, groesse, t = 1, label = 'table') {
  const h = groesse / 2;
  return { planeSpace: { y }, orientation: 'horizontal', semanticLabel: label, lastChangedTime: t,
    polygon: [{ x: -h, z: -h }, { x: h, z: -h }, { x: h, z: h }, { x: -h, z: h }] };
}
const frame = (ebenen, meshes) => ({ detectedPlanes: new Set(ebenen), detectedMeshes: meshes ? new Set(meshes) : undefined, getPose: (s) => pose(0, s.y ?? 0, -0.5) });
const fallen = (ph, k, s = 2) => { for (let i = 0; i < s * 72; i++) ph.schritt(1 / 72); return k.obj.position.y; };

test('Ersatz-Boden y=0, wenn nichts erkannt', async () => {
  const ph = await erstellePhysik(stumm);
  assert.equal(ph.hatErsatzBoden(), true);
  const obj = new THREE.Object3D(); obj.position.set(0, 1, -0.5);
  const k = ph.neuerKoerper(obj, new THREE.Vector3(0.05, 0.05, 0.05));
  assert.ok(Math.abs(fallen(ph, k) - 0.05) < 0.01);
});

test('Tisch-Ebene wird Kollider, Würfel landet drauf; Änderung + Wegfall', async () => {
  const ph = await erstellePhysik(stumm);
  const tisch = ebene(0.75, 0.8);
  ph.zimmerAktualisieren(frame([tisch]), {});
  assert.equal(ph.zimmer.size, 1);
  assert.equal(ph.hatErsatzBoden(), true, 'Tisch ist kein Boden');
  const obj = new THREE.Object3D(); obj.position.set(0, 1.3, -0.5);
  const k = ph.neuerKoerper(obj, new THREE.Vector3(0.05, 0.05, 0.05));
  assert.ok(Math.abs(fallen(ph, k) - 0.8) < 0.015, 'liegt auf dem Tisch: ' + obj.position.y);
  // Strahl von oben trifft den Tisch (greifbare Körper ignoriert)
  const hit = ph.strahl(new THREE.Vector3(0.2, 1.5, -0.5), new THREE.Vector3(0, -1, 0));
  assert.ok(Math.abs(hit.punkt.y - 0.75) < 0.01);
  // Ebene geändert (lastChangedTime) → neu gebaut; Boden erkannt → Ersatz-Boden aus
  const body1 = ph.zimmer.get(tisch).body;
  tisch.lastChangedTime = 2;
  const boden = ebene(0, 4, 1, 'floor'); boden.planeSpace = { y: 0 };
  ph.zimmerAktualisieren(frame([tisch, boden]), {});
  assert.notEqual(ph.zimmer.get(tisch).body, body1);
  assert.equal(ph.hatErsatzBoden(), false);
  // Tisch weg → Kollider weg
  ph.zimmerAktualisieren(frame([boden]), {});
  assert.equal(ph.zimmer.size, 1);
  assert.ok(Math.abs(fallen(ph, k) - 0.05) < 0.015, 'fällt auf den Boden: ' + obj.position.y);
});

test('Mesh wird Trimesh-Kollider; Halten/Werfen', async () => {
  const ph = await erstellePhysik(stumm);
  const mesh = { meshSpace: { y: 0.4 }, lastChangedTime: 1, semanticLabel: 'couch',
    vertices: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 3, 2]) };
  ph.zimmerAktualisieren(frame([], [mesh]), {});
  assert.equal(ph.zimmer.size, 1);
  const obj = new THREE.Object3D(); obj.position.set(0, 1, -0.5);
  const k = ph.neuerKoerper(obj, new THREE.Vector3(0.05, 0.05, 0.05));
  assert.ok(Math.abs(fallen(ph, k) - 0.45) < 0.02, 'liegt auf dem Mesh: ' + obj.position.y);
  ph.halten(k);
  ph.bewegeGehalten(k, new THREE.Vector3(0, 1.2, -0.5), new THREE.Quaternion());
  ph.schritt(1 / 72); ph.schritt(1 / 72);
  ph.loslassen(k, new THREE.Vector3(0, 0, -3));
  ph.schritt(1 / 72); ph.schritt(1 / 72);
  assert.ok(obj.position.z < -0.5, 'fliegt nach vorne: ' + obj.position.z);
});
