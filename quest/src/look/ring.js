/**
 * ring.js – kopffester Jarvis-Ring am Rand des Sichtfelds (wie Iron-Mans Helm-HUD): eine filigrane, abgerundete
 * Rahmenlinie nahe am Sichtrand mit feinen Skalenstrichen, segmentiert, Ecken leicht betont. Mitte bleibt frei.
 * Ein einziges Band-Mesh, alles im Shader (1 Draw-Call, additiv, ohne Tiefentest).
 *
 * Modi
 *   'aus'       ausgeblendet (baut sich von unten Mitte nach oben ab)
 *   'zuhoeren'  ruhige Linie, atmet leise (Gesprächsmodus offen)
 *   'lias'      Lias spricht: gleichmäßige Wellen rundum, Amplitude = Pegel, etwas heller/weißer
 *   'denkt'     langsames Kreisen: zwei Kometen-Bögen laufen um den Rand
 *   'jimmy'     Jimmy spricht: Pulse laufen von unten Mitte beidseitig den Rand hoch und treffen sich oben, Stärke = Pegel
 * Beim Einschalten zeichnet sich der Ring von unten Mitte nach oben auf (Aufbau-Flackern), beim Ausschalten umgekehrt.
 *
 * Öffentliche API
 *   erstelleRing({abstand=0.5, breite=0.88, hoehe=0.76 (Meter, ganze Ausdehnung), rundung=4 (Superellipse-Exponent)}) → ring
 *   ring.objekt               THREE.Mesh – an die Kamera hängen (kamera.add(ring.objekt)), steht bei z = -abstand
 *   ring.setzeModus(m)        'aus'|'zuhoeren'|'lias'|'denkt'|'jimmy'
 *   ring.modus                aktueller Modus
 *   ring.setzePegel(0..1)     Sprachpegel (Lias oder Jimmy), gefedert
 *   ring.update(dt)           pro Frame
 *   ring.sichtbarkeit         0..1 (aktuelle Einblendung)
 *   ring.setzeGroesse(breite, hoehe)
 *   ring.passeAnProjektion(projectionMatrix, anteil=0.86)  Größe aus Kamera-Projektion (Desktop/XR-Auge), anteil des Sichtfelds
 *   ring.uniforms             (Debug)
 * Quest 3: Standardgröße umrahmt bei 0,5 m etwa 85 % des Sichtfelds eines Auges (~100° × 96°).
 *
 * Zusammenbau (F):
 *   const ring = erstelleRing(); kamera.add(ring.objekt);   // im XR: dieselbe three-Kamera, die der Renderer nutzt (szene muss kamera enthalten)
 *   gespraech: beiZustand: (z) => ring.setzeModus(z), beiPegel: (x) => ring.setzePegel(x)
 *   pro Frame: ring.update(dt)
 */
import * as THREE from 'three';

export const RING_MODI = ['aus', 'zuhoeren', 'lias', 'denkt', 'jimmy'];

const N = 512; // Stützpunkte entlang des Rands
const HB = 0.016; // halbe Bandbreite (Platz für Glühen und Auslenkung)

const VS = `
attribute float aU; attribute float aV; attribute vec2 aNorm;
uniform float uZeit; uniform vec4 uW; uniform float uPegel;
varying float vU; varying float vD;
const float TAU = 6.2831853;
float puls(float u, float t){
  // Abstand von unten Mitte (0..0.5) → Pulse laufen beidseitig hoch
  float s = min(u, 1.0 - u);
  float r = 0.0;
  for (int i = 0; i < 3; i++){ float pos = fract(t * 0.30 + float(i) / 3.0) * 0.5; float q = (s - pos) / 0.022; r += exp(-q * q); }
  return r;
}
void main(){
  vU = aU;
  float welle = sin(aU * TAU * 28.0 - uZeit * 5.0) * (0.65 + 0.35 * sin(aU * TAU * 3.0 + uZeit * 1.1));
  float ausl = uW.y * uPegel * 0.0065 * welle + uW.w * uPegel * 0.0045 * puls(aU, uZeit);
  float d = aV * ${HB.toFixed(4)};
  vD = d;
  vec3 p = position + vec3(aNorm * (d + ausl), 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FS = `
uniform float uZeit; uniform vec4 uW; uniform float uPegel; uniform float uSicht;
uniform vec3 uFarbe; uniform vec3 uHell; uniform float uMeterProPixel;
varying float vU; varying float vD;
const float TAU = 6.2831853;
float hash(float n){ return fract(sin(n) * 43758.5453); }
float puls(float u, float t){
  float s = min(u, 1.0 - u); float r = 0.0;
  for (int i = 0; i < 3; i++){ float pos = fract(t * 0.30 + float(i) / 3.0) * 0.5; float q = (s - pos) / 0.022; r += exp(-q * q); }
  return r;
}
void main(){
  float d = vD;
  float w = max(0.0011, uMeterProPixel * 1.2);                 // Kernlinie ~1 mm, nie dünner als ~1 Pixel
  float kern = exp(-(d / w) * (d / w));
  float hof = exp(-abs(d) / 0.0035) * 0.22;
  // Segmente: 8 kleine Lücken, Ecken betont
  float seg = smoothstep(0.0, 0.01, abs(fract(vU * 8.0 + 0.0625) - 0.5) * 2.0 - 0.03);
  float ecke = pow(abs(sin(vU * TAU * 2.0)), 10.0);
  // Skalenstriche innen (d<0): fein alle 1/160, länger alle 1/16
  float fu = fract(vU * 160.0); float fu2 = fract(vU * 16.0);
  float strichB = 1.0 - smoothstep(0.0, 0.11, min(fu, 1.0 - fu));
  float strichL = 1.0 - smoothstep(0.0, 0.012, min(fu2, 1.0 - fu2));
  float innen = -d;
  float striche = strichB * step(0.0016, innen) * step(innen, 0.0042) * 0.32 + strichL * step(0.0016, innen) * step(innen, 0.0075) * 0.55;
  striche *= 0.55 + 0.45 * ecke;
  // Grundhelligkeit je Modus
  float atem = 0.80 + 0.20 * sin(uZeit * 1.4);
  float basis = uW.x * atem * 0.62 + uW.y * (0.55 + uPegel * 0.9) + uW.z * 0.42 + uW.w * (0.5 + uPegel * 0.5);
  float hell = 0.0;
  // denkt: zwei Kometen kreisen langsam
  float k1 = fract(uZeit * 0.16 - vU), k2 = fract(uZeit * 0.16 + 0.5 - vU);
  hell += uW.z * (exp(-k1 * 9.0) + exp(-k2 * 9.0)) * 1.3;
  // jimmy: Pulse
  hell += uW.w * puls(vU, uZeit) * (0.7 + uPegel * 1.6);
  // lias: Wellen-Glanz
  hell += uW.y * uPegel * (0.5 + 0.5 * sin(vU * TAU * 28.0 - uZeit * 5.0)) * 0.6;
  // Aufbau/Abbau: von unten Mitte nach oben, leichtes Flackern an der Kante
  float s = min(vU, 1.0 - vU) * 2.0;
  float kante = uSicht * 1.08 - s;
  float maske = smoothstep(0.0, 0.04, kante);
  float funkeln = step(0.0, kante) * (1.0 - step(0.06, kante)) * step(0.5, hash(floor(uZeit * 30.0) + floor(vU * 64.0)));
  float sicht = smoothstep(0.0, 0.25, uSicht);
  float a = ((kern * (basis + hell) * seg * (0.8 + 0.35 * ecke)) + hof * (basis + hell * 1.4) + striche * basis) * maske * sicht;
  a += funkeln * kern * 0.9 * sicht;
  vec3 col = mix(uFarbe, uHell, clamp(kern * 0.55 + hell * 0.25 + uW.y * 0.25, 0.0, 1.0));
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

function superellipse(breite, hoehe, n) {
  // Punkte von unten Mitte (θ = -90°) gegen den Uhrzeigersinn, gleichmäßig nach Bogenlänge
  const roh = [];
  const M = 4096;
  for (let i = 0; i <= M; i++) {
    const th = -Math.PI / 2 + (i / M) * Math.PI * 2;
    const c = Math.cos(th), s = Math.sin(th);
    roh.push([Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * breite / 2, Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * hoehe / 2]);
  }
  const laengen = [0];
  for (let i = 1; i < roh.length; i++) laengen.push(laengen[i - 1] + Math.hypot(roh[i][0] - roh[i - 1][0], roh[i][1] - roh[i - 1][1]));
  const L = laengen[laengen.length - 1];
  const pkt = []; let j = 0;
  for (let k = 0; k <= N; k++) {
    const ziel = (k / N) * L;
    while (j < laengen.length - 2 && laengen[j + 1] < ziel) j++;
    const f = (ziel - laengen[j]) / Math.max(1e-9, laengen[j + 1] - laengen[j]);
    pkt.push([roh[j][0] + (roh[j + 1][0] - roh[j][0]) * f, roh[j][1] + (roh[j + 1][1] - roh[j][1]) * f]);
  }
  return pkt;
}

function baueGeometrie(geo, breite, hoehe, n, abstand) {
  const pkt = superellipse(breite, hoehe, n);
  const pos = new Float32Array((N + 1) * 2 * 3), u = new Float32Array((N + 1) * 2), v = new Float32Array((N + 1) * 2), nor = new Float32Array((N + 1) * 2 * 2);
  for (let k = 0; k <= N; k++) {
    const a = pkt[Math.max(0, k - 1)], b = pkt[Math.min(N, k + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    if (k === 0 || k === N) { tx = 1; ty = 0; } // unten Mitte: Tangente waagrecht
    const l = Math.hypot(tx, ty) || 1;
    const nx = ty / l, ny = -tx / l; // nach außen (gegen den Uhrzeigersinn umlaufen)
    for (let s = 0; s < 2; s++) {
      const i = k * 2 + s;
      pos.set([pkt[k][0], pkt[k][1], -abstand], i * 3);
      u[i] = k / N; v[i] = s ? 1 : -1; nor[i * 2] = nx; nor[i * 2 + 1] = ny;
    }
  }
  const idx = [];
  for (let k = 0; k < N; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aU', new THREE.BufferAttribute(u, 1));
  geo.setAttribute('aV', new THREE.BufferAttribute(v, 1));
  geo.setAttribute('aNorm', new THREE.BufferAttribute(nor, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
}

export function erstelleRing(opt = {}) {
  const abstand = opt.abstand ?? 0.5;
  let breite = opt.breite ?? 0.88, hoehe = opt.hoehe ?? 0.76;
  const rundung = opt.rundung ?? 4;
  const geo = new THREE.BufferGeometry();
  baueGeometrie(geo, breite, hoehe, rundung, abstand);
  const uniforms = {
    uZeit: { value: 0 }, uW: { value: new THREE.Vector4() }, uPegel: { value: 0 }, uSicht: { value: 0 },
    uFarbe: { value: new THREE.Color(opt.farbe ?? '#7fd8ff') }, uHell: { value: new THREE.Color(opt.hell ?? '#dff6ff') },
    uMeterProPixel: { value: opt.meterProPixel ?? 0.0004 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const objekt = new THREE.Mesh(geo, mat);
  objekt.name = 'jarvis-ring'; objekt.renderOrder = 999; objekt.frustumCulled = false; objekt.visible = false; objekt.raycast = () => {};

  let modus = 'aus', zeit = 0, sicht = 0, pegel = 0, pv = 0, pegelZiel = 0;
  const gewicht = [0, 0, 0, 0]; // zuhoeren, lias, denkt, jimmy
  const index = { zuhoeren: 0, lias: 1, denkt: 2, jimmy: 3 };
  let lastModus = 'zuhoeren';

  const ring = {
    objekt, uniforms,
    get modus() { return modus; },
    get sichtbarkeit() { return sicht; },
    get pegel() { return pegel; },
    setzeModus(m) {
      if (!RING_MODI.includes(m)) m = 'aus';
      modus = m;
      if (m !== 'aus') lastModus = m;
    },
    setzePegel(x) { pegelZiel = Math.max(0, Math.min(1, Number(x) || 0)); },
    setzeGroesse(b, h) { breite = b; hoehe = h; baueGeometrie(geo, breite, hoehe, rundung, abstand); },
    passeAnProjektion(proj, anteil = 0.86) {
      const e = proj.elements; // e[0] = 1/tan(halbeBreite), e[5] = 1/tan(halbeHoehe) (symmetrisch genähert)
      ring.setzeGroesse(2 * abstand * anteil / e[0], 2 * abstand * anteil / e[5]);
    },
    update(dt) {
      zeit += dt;
      // Pegel-Feder (schnell hoch, weich zurück)
      const k = 140, d = 14;
      pv += (pegelZiel - pegel) * k * dt - pv * d * dt; pegel = Math.max(0, Math.min(1.3, pegel + pv * dt));
      // Sichtbarkeit: Aufbau 0,55 s, Abbau 0,45 s
      const ziel = modus === 'aus' ? 0 : 1;
      sicht = ziel > sicht ? Math.min(1, sicht + dt / 0.55) : Math.max(0, sicht - dt / 0.45);
      // Modus-Gewichte weich überblenden (~0,25 s)
      const aktiv = index[modus === 'aus' ? lastModus : modus];
      const f = 1 - Math.exp(-dt * 9);
      for (let i = 0; i < 4; i++) gewicht[i] += ((i === aktiv ? 1 : 0) - gewicht[i]) * f;
      uniforms.uW.value.set(gewicht[0], gewicht[1], gewicht[2], gewicht[3]);
      uniforms.uPegel.value = pegel; uniforms.uZeit.value = zeit; uniforms.uSicht.value = sicht;
      objekt.visible = sicht > 0.001;
    },
  };
  return ring;
}
