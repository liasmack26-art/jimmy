/**
 * holo.js – Hologramm-Look im Stil der Jarvis-Werkstatt (Iron Man 2/3), Eisblau.
 *
 * Merkmale: Fresnel-Rand (Kanten der Silhouette glühen), feine Scanlines in Welt-y (laufen langsam),
 * ein breiter heller Abtast-Streifen, der ab und zu durchwandert, kaum merkliches Flackern,
 * filigrane Kantenlinien (EdgesGeometry, additiv). Additiv + depthWrite aus → billig, kein Postprocessing.
 * Der Shader kann unterhalb einer Welt-Höhe `uFront` abschneiden (Materialisieren, siehe materialisieren.js).
 *
 * Öffentliche API
 *   HOLO_FARBEN                         {haupt:'#7fd8ff', hell:'#dff6ff', tief:'#1a6fa0'}
 *   holoMaterial(opts?) → ShaderMaterial  opts: {farbe, hell, tief, deckkraft=1, scanDichte=260 (Linien/m),
 *                                        flackern=1, doppelseitig=true}
 *   kantenMaterial(holoMat) → ShaderMaterial für Linien (teilt Uniforms mit holoMat)
 *   kantenUeberlagerung(obj3d, {winkel=30, material?, maxDreiecke=60000}) → LineSegments[]
 *   macheHolo(obj3d, opts?) → {material, kantenMaterial}   merkt Original-Materialien (auch GLB-Gruppen, Material-Arrays)
 *   macheEcht(obj3d)                    Originale zurück, Kanten aus
 *   istHolo(obj3d) → bool,  holoVon(obj3d) → {material, kantenMaterial}|null,  originalMaterial(mesh)
 *   blendeEin(obj3d, dauer=0.4) / blendeAus(obj3d, dauer=0.3, beiFertig?)   Aufbau mit Flackern
 *   aktualisiereHolo(zeit, dt)          EINMAL pro Frame aufrufen (gemeinsame Zeit-Uniform + Ein-/Ausblenden)
 *   HOLO_ZEIT                           gemeinsame Uniform {value}
 *   Meshes mit userData.keinHolo = true werden übersprungen.
 *
 * Zusammenbau (F):
 *   import { macheHolo, macheEcht, aktualisiereHolo, blendeEin } from './look/holo.js';
 *   macheHolo(wuerfel); blendeEin(wuerfel);          // schwebt als Hologramm
 *   renderer.setAnimationLoop((t) => { aktualisiereHolo(t / 1000, dt); ... });
 *   macheEcht(wuerfel);                              // massiv (besser: materialisiere() aus materialisieren.js)
 */
import * as THREE from 'three';

export const HOLO_FARBEN = { haupt: '#7fd8ff', hell: '#dff6ff', tief: '#1a6fa0' };
export const HOLO_ZEIT = { value: 0 };
/** Wert für „kein Abschneiden“ */
export const KEINE_FRONT = -1e4;

const VS = `
varying vec3 vW; varying vec3 vN;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FS = `
uniform float uZeit; uniform float uDeck; uniform float uSicht; uniform float uFront; uniform float uFrontBreite;
uniform float uScanDichte; uniform float uFlacker;
uniform vec3 uFarbe; uniform vec3 uHell; uniform vec3 uTief;
varying vec3 vW; varying vec3 vN;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  if (vW.y < uFront) discard;
  vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  float nv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(1.0 - nv, 2.2);
  // feine Scanlines (Welt-y), antialiased, blenden aus, wenn zu dicht fürs Pixelraster
  float sy = vW.y * uScanDichte - uZeit * 0.6;
  float fw = max(fwidth(sy), 1e-4);
  float scan = (1.0 - smoothstep(0.0, fw * 1.2, abs(fract(sy) - 0.5) - 0.32)) * (1.0 - smoothstep(0.25, 0.6, fw));
  // breiter Abtast-Streifen, wandert langsam nach oben (alle ~5 s)
  float bq = (fract(vW.y * 1.6 - uZeit * 0.32) - 0.5) * 9.0; float band = exp(-bq * bq);
  // Flackern: sehr leise Grundunruhe + seltene kurze Aussetzer; stark beim Ein-/Ausblenden
  float t24 = floor(uZeit * 24.0);
  float flack = 1.0 - uFlacker * (0.035 * sin(uZeit * 47.0) + 0.22 * step(0.985, hash(t24)));
  float aufbau = uSicht >= 0.999 ? 1.0 : uSicht * step(hash(t24 + 7.0), uSicht * 1.25);
  vec3 col = uTief * 0.55 + uFarbe * (fres * 1.25 + scan * 0.22 + band * 0.25) + uHell * pow(fres, 5.0) * 0.8;
  float a = (0.05 + fres * 0.72 + scan * 0.10 + band * 0.12) * uDeck;
  // Scan-Front (Materialisieren): heller Streifen direkt über der Front
  if (uFront > -1000.0) { float g = exp(-(vW.y - uFront) / max(uFrontBreite, 1e-4)); col += uHell * g * 2.2; a += g * 0.9; }
  gl_FragColor = vec4(col, clamp(a * flack * aufbau, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

const VS_K = `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const FS_K = `
uniform float uZeit; uniform float uDeck; uniform float uSicht; uniform float uFront; uniform float uFlacker; uniform float uKante;
uniform vec3 uHell; uniform vec3 uFarbe;
varying vec3 vW;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  if (vW.y < uFront) discard;
  float t24 = floor(uZeit * 24.0);
  float flack = 1.0 - uFlacker * (0.03 * sin(uZeit * 61.0) + 0.25 * step(0.985, hash(t24 + 3.0)));
  float aufbau = uSicht >= 0.999 ? 1.0 : uSicht * step(hash(t24 + 11.0), uSicht * 1.3);
  // Datenpuls: leiser Helligkeitslauf entlang der Höhe
  float lauf = 0.82 + 0.18 * sin(vW.y * 90.0 - uZeit * 4.0);
  vec3 col = mix(uFarbe, uHell, 0.65);
  gl_FragColor = vec4(col, clamp(uKante * uDeck * lauf * flack * aufbau, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

function farbe(c) { return new THREE.Color(c); }

/** Hologramm-Material (ShaderMaterial, additiv). */
export function holoMaterial(opts = {}) {
  const uniforms = {
    uZeit: HOLO_ZEIT,
    uDeck: { value: opts.deckkraft ?? 1 },
    uSicht: { value: 1 },
    uFront: { value: KEINE_FRONT },
    uFrontBreite: { value: 0.004 },
    uScanDichte: { value: opts.scanDichte ?? 260 },
    uFlacker: { value: opts.flackern ?? 1 },
    uKante: { value: opts.kante ?? 0.85 },
    uFarbe: { value: farbe(opts.farbe ?? HOLO_FARBEN.haupt) },
    uHell: { value: farbe(opts.hell ?? HOLO_FARBEN.hell) },
    uTief: { value: farbe(opts.tief ?? HOLO_FARBEN.tief).multiplyScalar(0.25) },
  };
  const m = new THREE.ShaderMaterial({
    name: 'holo', uniforms, vertexShader: VS, fragmentShader: FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: opts.doppelseitig === false ? THREE.FrontSide : THREE.DoubleSide, toneMapped: false,
  });
  m.userData.holo = true;
  return m;
}

/** Linien-Material für Kanten, teilt die Uniform-Objekte mit dem Holo-Material (Front, Sicht, Farben). */
export function kantenMaterial(holoMat) {
  const u = holoMat.uniforms;
  const m = new THREE.ShaderMaterial({
    name: 'holo-kanten',
    uniforms: { uZeit: u.uZeit, uDeck: u.uDeck, uSicht: u.uSicht, uFront: u.uFront, uFlacker: u.uFlacker, uKante: u.uKante, uHell: u.uHell, uFarbe: u.uFarbe },
    vertexShader: VS_K, fragmentShader: FS_K,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  m.userData.holo = true;
  return m;
}

// Zustand: Objekt → {material, kantenMaterial}; Mesh → Original-Material; Mesh → Kanten; Geometrie → EdgesGeometry
const ZUSTAND = new WeakMap();
const ORIG = new WeakMap();
const KANTEN = new WeakMap();
const KANTEN_GEO = new WeakMap();
const animiert = new Map(); // obj → {von, nach, dauer, t, beiFertig}

function holoMeshes(obj) {
  const liste = [];
  obj.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.keinHolo || o.userData.holoTeil) return;
    liste.push(o);
  });
  return liste;
}

function dreiecke(geo) { return geo.index ? geo.index.count / 3 : (geo.attributes.position?.count || 0) / 3; }

/** Fügt allen Meshes filigrane Kantenlinien hinzu (oder schaltet vorhandene ein). */
export function kantenUeberlagerung(obj, opts = {}) {
  const winkel = opts.winkel ?? 30, max = opts.maxDreiecke ?? 60000;
  const mat = opts.material || kantenMaterial(opts.holoMaterial || holoMaterial());
  const ergebnis = [];
  for (const mesh of holoMeshes(obj)) {
    let l = KANTEN.get(mesh);
    if (!l) {
      const geo = mesh.geometry;
      if (!geo?.attributes?.position || dreiecke(geo) > max) continue;
      let eg = KANTEN_GEO.get(geo);
      if (!eg) { eg = new THREE.EdgesGeometry(geo, winkel); KANTEN_GEO.set(geo, eg); }
      l = new THREE.LineSegments(eg, mat);
      l.name = 'holo-kanten'; l.userData.holoTeil = true; l.raycast = () => {};
      l.renderOrder = (mesh.renderOrder || 0) + 1;
      mesh.add(l); KANTEN.set(mesh, l);
    }
    l.material = mat; l.visible = true;
    ergebnis.push(l);
  }
  return ergebnis;
}

/** Macht ein Objekt (auch GLB-Gruppe) zum Hologramm. Mehrfach aufrufen ist harmlos. */
export function macheHolo(obj, opts = {}) {
  let z = ZUSTAND.get(obj);
  if (!z) {
    const material = opts.material || holoMaterial(opts);
    z = { material, kantenMaterial: kantenMaterial(material) };
    ZUSTAND.set(obj, z);
  }
  for (const mesh of holoMeshes(obj)) {
    if (!ORIG.has(mesh)) ORIG.set(mesh, mesh.material);
    if (mesh.geometry && !mesh.geometry.attributes.normal && mesh.geometry.attributes.position) mesh.geometry.computeVertexNormals();
    mesh.material = z.material;
  }
  if (opts.kanten !== false) kantenUeberlagerung(obj, { ...opts, material: z.kantenMaterial });
  z.material.uniforms.uFront.value = KEINE_FRONT;
  obj.userData.holo = true;
  return z;
}

/** Stellt die Original-Materialien wieder her und blendet die Kanten aus. */
export function macheEcht(obj) {
  obj.traverse((o) => {
    if (o.isMesh && ORIG.has(o)) { o.material = ORIG.get(o); ORIG.delete(o); }
    const k = KANTEN.get(o); if (k) k.visible = false;
  });
  const z = ZUSTAND.get(obj);
  if (z) { z.material.uniforms.uFront.value = KEINE_FRONT; z.material.uniforms.uSicht.value = 1; }
  animiert.delete(obj);
  obj.userData.holo = false;
}

export function istHolo(obj) { return !!obj.userData.holo; }
export function holoVon(obj) { return ZUSTAND.get(obj) || null; }
/** Original-Material eines Meshes (oder das aktuelle, wenn es nie Holo war). */
export function originalMaterial(mesh) { return ORIG.has(mesh) ? ORIG.get(mesh) : mesh.material; }

/** Aufbau mit Flackern (0 → 1). */
export function blendeEin(obj, dauer = 0.4) {
  const z = ZUSTAND.get(obj) || macheHolo(obj);
  z.material.uniforms.uSicht.value = 0;
  animiert.set(obj, { von: 0, nach: 1, dauer, t: 0 });
}
/** Abbau mit Flackern (1 → 0), danach beiFertig(). */
export function blendeAus(obj, dauer = 0.3, beiFertig) {
  const z = ZUSTAND.get(obj); if (!z) { beiFertig?.(); return; }
  animiert.set(obj, { von: z.material.uniforms.uSicht.value, nach: 0, dauer, t: 0, beiFertig });
}

/** Einmal pro Frame: Zeit (Sekunden) und dt (Sekunden). */
export function aktualisiereHolo(zeit, dt = 0) {
  HOLO_ZEIT.value = zeit;
  for (const [obj, a] of animiert) {
    const z = ZUSTAND.get(obj); if (!z) { animiert.delete(obj); continue; }
    a.t += dt;
    const p = Math.min(1, a.t / Math.max(a.dauer, 1e-3));
    z.material.uniforms.uSicht.value = a.von + (a.nach - a.von) * p;
    if (p >= 1) { animiert.delete(obj); a.beiFertig?.(); }
  }
}
