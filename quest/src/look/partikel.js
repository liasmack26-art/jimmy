/**
 * partikel.js – Funken und Hologramm-Staub als EIN THREE.Points (ein Draw-Call), fester Pool ohne Allokation pro Frame.
 *
 * Öffentliche API
 *   erstellePartikel({max=600, farbe='#7fd8ff', hell='#dff6ff', aufloesung=1600}) → p
 *   p.objekt                  THREE.Points (in die Welt hängen, Koordinaten = Welt)
 *   p.emit(punkt:Vector3, anzahl=12, {art:'funke'|'staub', v?:Vector3, geschw=0.25, streuung=1,
 *          leben=0.6, groesse=0.004 (m), schwerkraft=-1.2, zug=2.5}) → Anzahl tatsächlich erzeugt
 *   p.update(dt)              bewegt/altert, tote Partikel zurück in den Pool
 *   p.aktive                  Anzahl lebender Partikel
 *   p.leeren()                alles weg
 *   p.setzeAufloesung(px)     Bildhöhe in Pixel (für Punktgröße in Metern), XR: ca. Höhe eines Auges
 *
 * Funken: hell, kurz, mit Schwerkraft, ziehen Schweif durch Abklingen. Staub: langsam schwebend, sanft pulsierend.
 *
 * Zusammenbau (F):
 *   const funken = erstellePartikel(); szene.add(funken.objekt);
 *   funken.emit(kontaktPunkt, 16, { art: 'funke' });    // pro Frame: funken.update(dt)
 */
import * as THREE from 'three';

const VS = `
attribute float aGroesse; attribute float aLeben; attribute float aArt;
uniform float uAufl;
varying float vLeben; varying float vArt;
void main(){
  vLeben = aLeben; vArt = aArt;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = aGroesse * (aArt > 0.5 ? (0.6 + 0.4 * aLeben) : 1.0);
  gl_PointSize = aLeben <= 0.0 ? 0.0 : clamp(s * projectionMatrix[1][1] * uAufl * 0.5 / max(-mv.z, 0.05), 1.0, 48.0);
}`;
const FS = `
uniform vec3 uFarbe; uniform vec3 uHell;
varying float vLeben; varying float vArt;
void main(){
  if (vLeben <= 0.0) discard;
  vec2 d = gl_PointCoord - 0.5; float r = length(d) * 2.0;
  float kern = exp(-r * r * 9.0); float hof = exp(-r * r * 2.5) * 0.35;
  float a = (kern + hof) * (vArt > 0.5 ? vLeben : sin(vLeben * 3.14159) * 0.6);
  vec3 col = mix(uFarbe, uHell, kern * (vArt > 0.5 ? 0.9 : 0.4));
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

export function erstellePartikel(opt = {}) {
  const max = opt.max ?? 600;
  const pos = new Float32Array(max * 3), vel = new Float32Array(max * 3);
  const leben = new Float32Array(max), dauer = new Float32Array(max), groesse = new Float32Array(max), art = new Float32Array(max);
  const schwer = new Float32Array(max), zug = new Float32Array(max);
  const frei = []; for (let i = max - 1; i >= 0; i--) frei.push(i);
  const lebend = new Uint8Array(max);
  let aktive = 0;

  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aLeben = new THREE.BufferAttribute(leben, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aLeben', aLeben);
  geo.setAttribute('aGroesse', new THREE.BufferAttribute(groesse, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aArt', new THREE.BufferAttribute(art, 1).setUsage(THREE.DynamicDrawUsage));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uFarbe: { value: new THREE.Color(opt.farbe ?? '#7fd8ff') }, uHell: { value: new THREE.Color(opt.hell ?? '#dff6ff') }, uAufl: { value: opt.aufloesung ?? 1600 } },
    vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const objekt = new THREE.Points(geo, mat);
  objekt.frustumCulled = false; objekt.renderOrder = 30; objekt.name = 'partikel'; objekt.raycast = () => {};

  const markiere = () => {
    for (const n of ['position', 'aLeben', 'aGroesse', 'aArt']) geo.attributes[n].needsUpdate = true;
  };

  function emit(p, anzahl = 12, o = {}) {
    const istFunke = (o.art ?? 'funke') === 'funke';
    const g = o.geschw ?? (istFunke ? 0.25 : 0.03), st = o.streuung ?? 1;
    let n = 0;
    for (; n < anzahl && frei.length; n++) {
      const i = frei.pop(); lebend[i] = 1; aktive++;
      const j = i * 3;
      pos[j] = p.x; pos[j + 1] = p.y; pos[j + 2] = p.z;
      // zufällige Richtung (Kugel), plus Grundrichtung
      let x = Math.random() * 2 - 1, y = Math.random() * 2 - 1, z = Math.random() * 2 - 1;
      const l = Math.hypot(x, y, z) || 1; const s = g * (0.35 + Math.random() * 0.65) * st / l;
      vel[j] = x * s + (o.v?.x ?? 0); vel[j + 1] = y * s + (o.v?.y ?? 0); vel[j + 2] = z * s + (o.v?.z ?? 0);
      const d = (o.leben ?? (istFunke ? 0.6 : 1.6)) * (0.6 + Math.random() * 0.4);
      dauer[i] = d; leben[i] = 1;
      groesse[i] = (o.groesse ?? (istFunke ? 0.004 : 0.003)) * (0.6 + Math.random() * 0.6);
      art[i] = istFunke ? 1 : 0;
      schwer[i] = o.schwerkraft ?? (istFunke ? -1.2 : 0.02);
      zug[i] = o.zug ?? (istFunke ? 2.5 : 0.8);
    }
    if (n) markiere();
    return n;
  }

  function update(dt) {
    if (!aktive) return;
    for (let i = 0; i < max; i++) {
      if (!lebend[i]) continue;
      leben[i] -= dt / dauer[i];
      if (leben[i] <= 0) { leben[i] = 0; lebend[i] = 0; aktive--; frei.push(i); continue; }
      const j = i * 3, f = Math.max(0, 1 - zug[i] * dt);
      vel[j] *= f; vel[j + 1] = vel[j + 1] * f + schwer[i] * dt; vel[j + 2] *= f;
      pos[j] += vel[j] * dt; pos[j + 1] += vel[j + 1] * dt; pos[j + 2] += vel[j + 2] * dt;
    }
    markiere();
  }

  function leeren() {
    for (let i = 0; i < max; i++) if (lebend[i]) { lebend[i] = 0; leben[i] = 0; frei.push(i); }
    aktive = 0; markiere();
  }

  return {
    objekt, emit, update, leeren, max,
    get aktive() { return aktive; },
    get frei() { return frei.length; },
    setzeAufloesung(px) { mat.uniforms.uAufl.value = px; },
  };
}
