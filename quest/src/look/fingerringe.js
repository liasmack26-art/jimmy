/**
 * fingerringe.js – kleine Hologramm-Ringe an Daumen-, Zeige- und Mittelfingerspitze einer Hand (sichtbares Gesten-Feedback).
 * Ring = feiner Kreis mit 12 Skalenpunkten; ein heller Bogen füllt sich mit dem Pinch-Fortschritt (0..1).
 * Bei 'greift' zieht sich der Ring zusammen und leuchtet voll, zwischen Daumen und Zeigefinger erscheint eine feine Linie.
 * Bei 'spricht' pulsiert der Mittelfinger-Ring (Daumen+Mittelfinger = mit Jimmy reden).
 * 3 Billboards + 1 Linie pro Hand, additiv.
 *
 * Öffentliche API
 *   erstelleFingerringe({groesse=0.018 (Durchmesser m), versatz=0.012 (m Richtung Kamera)}) → fr
 *   fr.objekt            THREE.Group (in die Welt hängen; Positionen sind Welt-Koordinaten)
 *   fr.update(dt, {daumen, zeige, mittel: Vector3|null, kopf: Vector3 (Kamera-Position),
 *                  pinch: 0..1, mittelPinch: 0..1, zustand: 'aus'|'bereit'|'greift'|'spricht'})
 *   fr.zustand           letzter Zustand
 *   fr.ringe             {daumen, zeige, mittel} (Meshes, zum Testen)
 *
 * Zusammenbau (F):
 *   const frL = erstelleFingerringe(); szene.add(frL.objekt);
 *   frL.update(dt, { daumen: h.gelenke.get('thumb-tip').p, zeige: …'index-finger-tip', mittel: …'middle-finger-tip',
 *                    kopf: kamera.position, pinch: zustand.pinchFortschritt, mittelPinch: …, zustand: greiftGerade ? 'greift' : 'bereit' });
 */
import * as THREE from 'three';

const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = `
uniform float uFort; uniform float uHell; uniform float uZeit; uniform float uPuls; uniform float uSicht;
uniform vec3 uFarbe; uniform vec3 uWeiss;
varying vec2 vUv;
const float TAU = 6.2831853;
void main(){
  vec2 p = vUv - 0.5; float r = length(p) * 2.0;          // 0..1 bis Rand
  float aa = fwidth(r) * 1.2;
  float ring = 1.0 - smoothstep(0.0, aa + 0.015, abs(r - 0.70) - 0.008);
  // Winkel ab 12 Uhr im Uhrzeigersinn 0..1
  float w = fract(atan(p.x, p.y) / TAU + 1.0);
  float bogen = (1.0 - smoothstep(0.0, aa + 0.02, abs(r - 0.70) - 0.03)) * step(w, uFort) * step(0.001, uFort);
  // 12 Skalenpunkte außen
  float fw = fract(w * 12.0); float tick = (1.0 - smoothstep(0.0, 0.08, min(fw, 1.0 - fw))) * (1.0 - smoothstep(0.0, aa + 0.015, abs(r - 0.90) - 0.025));
  float hof = exp(-((r - 0.70) / 0.14) * ((r - 0.70) / 0.14)) * 0.14;
  float puls = uPuls * (0.5 + 0.5 * sin(uZeit * 9.0 - r * 8.0));
  float a = (ring * (0.45 + 0.4 * uHell) + bogen * 0.9 + tick * 0.5 + hof * (0.4 + uHell + puls)) * uSicht;
  vec3 col = mix(uFarbe, uWeiss, clamp(bogen * 0.45 + uHell * 0.3, 0.0, 1.0));
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

const ZIEL = {
  aus: { sicht: 0, hell: 0, skala: 1 },
  bereit: { sicht: 0.45, hell: 0, skala: 1 },
  greift: { sicht: 1, hell: 1, skala: 0.72 },
  spricht: { sicht: 0.8, hell: 0.6, skala: 1 },
};

export function erstelleFingerringe(opt = {}) {
  const groesse = opt.groesse ?? 0.018;
  const objekt = new THREE.Group(); objekt.name = 'fingerringe';
  const geo = new THREE.PlaneGeometry(1, 1);
  const farbe = new THREE.Color(opt.farbe ?? '#7fd8ff'), weiss = new THREE.Color(opt.hell ?? '#dff6ff');
  function ringMesh(name) {
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { uFort: { value: 0 }, uHell: { value: 0 }, uZeit: { value: 0 }, uPuls: { value: 0 }, uSicht: { value: 0 }, uFarbe: { value: farbe }, uWeiss: { value: weiss } },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    m.name = 'fingerring-' + name; m.renderOrder = 40; m.visible = false; m.raycast = () => {};
    m.scale.setScalar(groesse);
    objekt.add(m);
    return m;
  }
  const ringe = { daumen: ringMesh('daumen'), zeige: ringMesh('zeige'), mittel: ringMesh('mittel') };
  // feine Linie Daumen ↔ Zeigefinger
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const linie = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: weiss, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  linie.frustumCulled = false; linie.visible = false; linie.renderOrder = 40; linie.raycast = () => {};
  objekt.add(linie);

  let zeit = 0, zustand = 'aus';
  const tmp = new THREE.Vector3(), versatz = opt.versatz ?? 0.012;
  const glatt = { daumen: { sicht: 0, hell: 0, skala: 1, fort: 0, puls: 0 }, zeige: { sicht: 0, hell: 0, skala: 1, fort: 0, puls: 0 }, mittel: { sicht: 0, hell: 0, skala: 1, fort: 0, puls: 0 } };

  function setze(name, pos, kopf, ziel, fort, puls, dt) {
    const m = ringe[name], g = glatt[name], u = m.material.uniforms;
    const f = 1 - Math.exp(-dt * 14);
    const sichtZiel = pos ? ziel.sicht : 0;
    g.sicht += (sichtZiel - g.sicht) * f; g.hell += (ziel.hell - g.hell) * f; g.skala += (ziel.skala - g.skala) * f;
    g.fort += (fort - g.fort) * (1 - Math.exp(-dt * 22)); g.puls += (puls - g.puls) * f;
    m.visible = !!pos && g.sicht > 0.01;
    if (!pos) return;
    m.position.copy(pos);
    // leicht zur Kamera versetzt, damit Hand-Modell/Fingerkuppe den Ring nicht verdeckt
    if (kopf) { tmp.subVectors(kopf, pos); const l = tmp.length(); if (l > 1e-6) m.position.addScaledVector(tmp, Math.min(versatz, l * 0.5) / l); m.lookAt(kopf); }
    m.scale.setScalar(groesse * g.skala);
    u.uSicht.value = g.sicht; u.uHell.value = g.hell; u.uFort.value = g.fort; u.uZeit.value = zeit; u.uPuls.value = g.puls;
  }

  return {
    objekt, ringe, linie,
    get zustand() { return zustand; },
    update(dt, e = {}) {
      zeit += dt;
      zustand = ZIEL[e.zustand] ? e.zustand : 'aus';
      const z = ZIEL[zustand];
      const pinch = Math.max(0, Math.min(1, e.pinch ?? 0)), mp = Math.max(0, Math.min(1, e.mittelPinch ?? 0));
      const pinchZiel = { ...z, sicht: zustand === 'bereit' ? z.sicht * (0.35 + 0.65 * pinch) : z.sicht };
      const fort = zustand === 'greift' ? 1 : pinch;
      setze('daumen', e.daumen, e.kopf, pinchZiel, Math.max(fort, mp), 0, dt);
      setze('zeige', e.zeige, e.kopf, pinchZiel, fort, 0, dt);
      const mz = zustand === 'spricht' ? z : { ...ZIEL.bereit, sicht: zustand === 'aus' ? 0 : ZIEL.bereit.sicht * (0.25 + 0.75 * mp) };
      setze('mittel', e.mittel, e.kopf, mz, zustand === 'spricht' ? 1 : mp, zustand === 'spricht' ? 1 : 0, dt);
      // Linie
      const lp = e.daumen && e.zeige && zustand !== 'aus' ? Math.max(pinch * pinch, zustand === 'greift' ? 1 : 0) : 0;
      linie.material.opacity += (lp * 0.55 - linie.material.opacity) * (1 - Math.exp(-dt * 14));
      linie.visible = linie.material.opacity > 0.02 && !!(e.daumen && e.zeige);
      if (linie.visible) { const a = lg.attributes.position; a.setXYZ(0, e.daumen.x, e.daumen.y, e.daumen.z); a.setXYZ(1, e.zeige.x, e.zeige.y, e.zeige.z); a.needsUpdate = true; }
    },
  };
}
