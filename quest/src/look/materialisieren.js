/**
 * materialisieren.js – Übergang Hologramm ↔ massiv (~0,7 s) wie in Tony Starks Werkstatt:
 * eine helle Scan-Front läuft von unten nach oben (zu 'echt') bzw. von oben nach unten (zu 'holo').
 * Unter der Front: echtes Material (per Clipping-Ebene), darüber: Hologramm (Shader schneidet unter uFront ab).
 * Dazu ein feiner Laser-Rahmen um das Objekt auf Höhe der Front und Funken am Rand.
 *
 * WICHTIG: renderer.localClippingEnabled = true setzen (sonst ist der massive Teil während des Übergangs
 * schon ganz sichtbar – funktioniert trotzdem, nur weniger schön).
 *
 * Öffentliche API
 *   materialisiere(obj3d, {zu='echt'|'holo', dauer=0.7, partikel?, klang?, beiFertig?(obj, zu)}) → ue
 *   ue.update(dt) → true solange es läuft
 *   ue.fortschritt (0..1), ue.fertig (bool), ue.zu
 *   ue.abbrechen()  springt sofort in den Endzustand (beiFertig wird aufgerufen)
 *   laufendeUebergaenge() → Anzahl (zum Debuggen)
 *   Ein neuer Übergang am selben Objekt bricht den alten sauber ab.
 *
 * Zusammenbau (F):
 *   import { materialisiere } from './look/materialisieren.js';
 *   // Objekt kommt auf dem Tisch zur Ruhe (physik.onRuhe) →
 *   const ue = materialisiere(wuerfel, { zu: 'echt', partikel: funken, klang, beiFertig: () => physik.setzeKinematisch(k, false) });
 *   // pro Frame: ue.update(dt)   (oder alle laufenden in einer Liste halten)
 *   // Objekt wird gegriffen → materialisiere(wuerfel, { zu: 'holo', dauer: 0.45 })
 */
import * as THREE from 'three';
import { macheHolo, macheEcht, holoVon, originalMaterial, KEINE_FRONT, HOLO_FARBEN } from './holo.js';

const laufend = new Map(); // obj → Übergang
export function laufendeUebergaenge() { return laufend.size; }

const box = new THREE.Box3();
const glatt = (x) => x * x * (3 - 2 * x);

export function materialisiere(obj, opt = {}) {
  const zu = opt.zu === 'holo' ? 'holo' : 'echt';
  const dauer = Math.max(0.05, opt.dauer ?? 0.7);
  laufend.get(obj)?.abbrechen(true);

  const zustand = macheHolo(obj); // sorgt für Holo-Material + gemerkte Originale
  const hm = zustand.material;
  const ebene = new THREE.Plane(new THREE.Vector3(0, -1, 0), KEINE_FRONT);
  const teile = []; // {mesh, orig, klon, geist}

  obj.traverse((o) => {
    if (!o.isMesh || o.userData.keinHolo || o.userData.holoTeil) return;
    const orig = originalMaterial(o);
    const klone = (Array.isArray(orig) ? orig : [orig]).map((m) => { const k = m.clone(); k.clippingPlanes = [ebene]; return k; });
    const klon = Array.isArray(orig) ? klone : klone[0];
    const geist = new THREE.Mesh(o.geometry, hm);
    geist.name = 'holo-geist'; geist.userData.holoTeil = true; geist.raycast = () => {};
    geist.renderOrder = (o.renderOrder || 0) + 1;
    teile.push({ mesh: o, orig, klon, geist });
  });
  for (const t of teile) { t.mesh.material = t.klon; t.mesh.add(t.geist); }

  // Laser-Rahmen auf Höhe der Front (Welt-Koordinaten, an der Wurzel der Szene)
  let wurzel = obj; while (wurzel.parent) wurzel = wurzel.parent;
  let rahmen = null;
  if (wurzel !== obj) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(5 * 3), 3));
    rahmen = new THREE.Line(g, new THREE.LineBasicMaterial({ color: HOLO_FARBEN.hell, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    rahmen.name = 'materialisieren-rahmen'; rahmen.frustumCulled = false; rahmen.renderOrder = 31; rahmen.raycast = () => {};
    wurzel.add(rahmen);
  }

  opt.klang?.materialisieren?.(zu);
  let t = 0, fertig = false, funkenRest = 0;
  const rand = 0.006;

  function setzeFront(p) {
    obj.updateWorldMatrix(true, true);
    box.setFromObject(obj);
    if (box.isEmpty()) return null;
    const lo = box.min.y - rand, hi = box.max.y + rand;
    const e = glatt(p);
    const y = zu === 'echt' ? lo + (hi - lo) * e : hi - (hi - lo) * e;
    hm.uniforms.uFront.value = y;
    hm.uniforms.uFrontBreite.value = Math.max(0.002, (hi - lo) * 0.06);
    ebene.constant = y; // behält y' <= y
    return y;
  }

  // Umriss in Objekt-Koordinaten (folgt der Drehung des Objekts), 4 Ecken auf mittlerer Höhe
  const lokalBox = new THREE.Box3(), hb = new THREE.Box3(), inv = new THREE.Matrix4(), mm = new THREE.Matrix4();
  obj.updateWorldMatrix(true, true); inv.copy(obj.matrixWorld).invert();
  for (const t of teile) {
    const g = t.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
    hb.copy(g.boundingBox).applyMatrix4(mm.multiplyMatrices(inv, t.mesh.matrixWorld)); lokalBox.union(hb);
  }
  const ecken = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  function umriss(y) {
    if (lokalBox.isEmpty()) return false;
    const m = 0.004, c = (lokalBox.min.y + lokalBox.max.y) / 2;
    const x0 = lokalBox.min.x - m, x1 = lokalBox.max.x + m, z0 = lokalBox.min.z - m, z1 = lokalBox.max.z + m;
    ecken[0].set(x0, c, z0); ecken[1].set(x1, c, z0); ecken[2].set(x1, c, z1); ecken[3].set(x0, c, z1);
    for (const e of ecken) { e.applyMatrix4(obj.matrixWorld); e.y = y; }
    return true;
  }

  function zeichneRahmen(y, p) {
    if (!rahmen || !umriss(y)) return;
    const a = rahmen.geometry.attributes.position;
    for (let i = 0; i < 5; i++) { const e = ecken[i % 4]; a.setXYZ(i, e.x, e.y, e.z); }
    a.needsUpdate = true;
    rahmen.material.opacity = Math.sin(Math.PI * Math.min(1, p)) * 0.9;
  }

  const v = new THREE.Vector3();
  function funken(y, dt) {
    const pt = opt.partikel; if (!pt || !umriss(y)) return;
    funkenRest += dt * 110;
    const n = Math.floor(funkenRest); funkenRest -= n;
    for (let i = 0; i < n; i++) {
      // zufälliger Punkt auf dem Umriss auf Höhe der Front
      const u = Math.random() * 4, s = Math.floor(u) % 4;
      v.lerpVectors(ecken[s], ecken[(s + 1) % 4], u - Math.floor(u));
      pt.emit(v, 1, { art: 'funke', geschw: 0.18, leben: 0.45, groesse: 0.0035, v: { x: 0, y: zu === 'echt' ? 0.05 : -0.02, z: 0 } });
    }
  }

  function ende() {
    fertig = true;
    for (const t of teile) {
      t.geist.removeFromParent();
      for (const k of Array.isArray(t.klon) ? t.klon : [t.klon]) k.dispose();
      t.mesh.material = zu === 'echt' ? t.orig : hm;
    }
    if (rahmen) { rahmen.removeFromParent(); rahmen.geometry.dispose(); rahmen.material.dispose(); }
    hm.uniforms.uFront.value = KEINE_FRONT;
    if (zu === 'echt') macheEcht(obj); else macheHolo(obj);
    laufend.delete(obj);
  }

  const ue = {
    zu,
    get fortschritt() { return Math.min(1, t / dauer); },
    get fertig() { return fertig; },
    update(dt) {
      if (fertig) return false;
      t += dt;
      const p = Math.min(1, t / dauer);
      const y = setzeFront(p);
      if (y !== null) { zeichneRahmen(y, p); funken(y, dt); }
      if (p >= 1) { ende(); opt.beiFertig?.(obj, zu); return false; }
      return true;
    },
    abbrechen(still = false) {
      if (fertig) return;
      ende();
      if (!still) opt.beiFertig?.(obj, zu);
    },
  };
  laufend.set(obj, ue);
  setzeFront(0);
  return ue;
}

export { holoVon };
