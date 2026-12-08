// Hilfen für Physik-/Raum-Tests: Fake-XRFrame mit Ebenen und Meshes.
import * as THREE from 'three';

export const stumm = () => {};
export function xrPose(p, q = [0, 0, 0, 1]) {
  return { transform: { position: { x: p[0], y: p[1], z: p[2] }, orientation: { x: q[0], y: q[1], z: q[2], w: q[3] } } };
}
/** Fake-XRPlane, horizontal, quadratisch (Seitenlänge groesse), Mitte p */
export function fakeEbene(p, groesse, { label = 'table', t = 1, orientierung = 'horizontal', q } = {}) {
  const h = groesse / 2;
  return { planeSpace: { pose: xrPose(p, q) }, orientation: orientierung, semanticLabel: label, lastChangedTime: t,
    polygon: [{ x: -h, y: 0, z: -h }, { x: h, y: 0, z: -h }, { x: h, y: 0, z: h }, { x: -h, y: 0, z: h }] };
}
export function fakeMesh(p, { label = 'couch', t = 1, vertices, indices } = {}) {
  return { meshSpace: { pose: xrPose(p) }, semanticLabel: label, lastChangedTime: t,
    vertices: vertices || new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), indices: indices || new Uint32Array([0, 2, 1, 0, 3, 2]) };
}
export function fakeFrame(ebenen, meshes) {
  return { detectedPlanes: ebenen ? new Set(ebenen) : undefined, detectedMeshes: meshes ? new Set(meshes) : undefined,
    getPose: (space) => space.pose || null };
}
export function laufe(ph, sekunden, dt = 1 / 90) { for (let i = 0; i < Math.round(sekunden / dt); i++) ph.schritt(dt); }
export function wuerfel(ph, p, kante = 0.06, opt = {}) {
  const obj = new THREE.Object3D(); obj.position.set(p[0], p[1], p[2]);
  const k = ph.neuerKoerper(obj, new THREE.Vector3(kante / 2, kante / 2, kante / 2), opt);
  return { obj, k };
}
// deterministischer Zufall
export function zufall(seed = 1) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
