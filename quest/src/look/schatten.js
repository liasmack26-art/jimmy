/**
 * schatten.js – weicher Kontaktschatten auf einer waagrechten Fläche (Tisch/Boden) unter einem Objekt.
 * Massiv: dunkle, weiche Scheibe (normales Alpha-Blending → dunkelt im Passthrough die echte Fläche ab).
 * Hologramm: statt Schatten ein eisblauer Projektions-Fleck mit feinem Ring (additiv), wie unter Starks Holo-Tisch.
 * Je höher das Objekt, desto größer und blasser. 2 kleine Quads, keine Shadow-Maps.
 *
 * Öffentliche API
 *   erstelleSchatten({radius=0.04}) → s
 *   s.objekt                  THREE.Group (in die Welt hängen)
 *   s.update(dt, {p: Vector3 (Objekt-Mitte, Welt), flaecheY: number|null, radius?: number (halbe Objektbreite),
 *                 holo: 0..1, unterkante?: number (Welt-y der Objekt-Unterseite, sonst p.y - radius)})
 *   s.staerke                 aktuelle Deckkraft des Schattens (0..1)
 *   flaecheY = null → Schatten blendet aus.
 *
 * Zusammenbau (F):
 *   const sch = erstelleSchatten(); szene.add(sch.objekt);
 *   sch.update(dt, { p: wuerfel.position, flaecheY: physik.flaecheUnter(wuerfel.position)?.y ?? null, radius: 0.03 * skala, holo: istHolo ? 1 : 0 });
 */
import * as THREE from 'three';

const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS_SCHATTEN = `
uniform float uStaerke; uniform float uWeich; varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.0;
  float a = exp(-r * r * (3.0 + 5.0 * (1.0 - uWeich))) * (1.0 - smoothstep(0.85, 1.0, r));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a * uStaerke);
}`;
const FS_FLECK = `
uniform float uStaerke; uniform float uZeit; uniform vec3 uFarbe; uniform vec3 uHell; varying vec2 vUv;
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0;
  float aa = fwidth(r) * 1.5;
  float fleck = exp(-r * r * 6.0) * 0.35;
  float ring = (1.0 - smoothstep(0.0, aa + 0.01, abs(r - 0.62) - 0.006)) * 0.8;
  float ring2 = (1.0 - smoothstep(0.0, aa + 0.01, abs(r - 0.80) - 0.003)) * 0.35;
  // drehende Segmente auf dem äußeren Ring
  float w = atan(p.y, p.x) / 6.2831853 + uZeit * 0.05;
  ring2 *= step(0.35, fract(w * 6.0));
  float a = (fleck + ring + ring2) * uStaerke * (1.0 - smoothstep(0.9, 1.0, r));
  gl_FragColor = vec4(mix(uFarbe, uHell, ring), clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

export function erstelleSchatten(opt = {}) {
  const objekt = new THREE.Group(); objekt.name = 'kontaktschatten';
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const sMat = new THREE.ShaderMaterial({ uniforms: { uStaerke: { value: 0 }, uWeich: { value: 0.5 } }, vertexShader: VS, fragmentShader: FS_SCHATTEN, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const fMat = new THREE.ShaderMaterial({ uniforms: { uStaerke: { value: 0 }, uZeit: { value: 0 }, uFarbe: { value: new THREE.Color('#7fd8ff') }, uHell: { value: new THREE.Color('#dff6ff') } }, vertexShader: VS, fragmentShader: FS_FLECK, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const schatten = new THREE.Mesh(geo, sMat), fleck = new THREE.Mesh(geo, fMat);
  schatten.renderOrder = 1; fleck.renderOrder = 2;
  for (const m of [schatten, fleck]) { m.raycast = () => {}; m.visible = false; objekt.add(m); }

  let staerke = 0, holoG = 0, zeit = 0;
  return {
    objekt,
    get staerke() { return staerke; },
    update(dt, e = {}) {
      zeit += dt;
      const r = e.radius ?? opt.radius ?? 0.04;
      const da = e.p && e.flaecheY !== null && e.flaecheY !== undefined;
      const unten = e.unterkante ?? (e.p ? e.p.y - r : 0);
      const h = da ? Math.max(0, unten - e.flaecheY) : 1;
      const ziel = da ? Math.max(0, 1 - h / 0.45) : 0;
      const f = 1 - Math.exp(-dt * 10);
      staerke += (ziel - staerke) * f;
      holoG += ((e.holo ?? 0) - holoG) * f;
      if (da) objekt.position.set(e.p.x, e.flaecheY + 0.0015, e.p.z);
      const s = r * 2 * (1.25 + h * 3.2);
      schatten.scale.set(s, 1, s); fleck.scale.set(r * 2 * (1.5 + h * 1.5), 1, r * 2 * (1.5 + h * 1.5));
      sMat.uniforms.uStaerke.value = staerke * 0.6 * (1 - holoG);
      sMat.uniforms.uWeich.value = Math.min(1, 0.3 + h * 4);
      fMat.uniforms.uStaerke.value = staerke * 0.9 * holoG;
      fMat.uniforms.uZeit.value = zeit;
      schatten.visible = sMat.uniforms.uStaerke.value > 0.005;
      fleck.visible = fMat.uniforms.uStaerke.value > 0.005;
    },
  };
}
