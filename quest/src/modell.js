// Modell-JSON v1 (siehe QUEST-VERTRAG.md): prüfen/klemmen, three-Gruppe bauen, Explosion berechnen.
// Läuft auch in node (Unit-Tests): nur three-Kern, keine DOM-Sachen.
import * as THREE from 'three';

export const FORMEN = ['box', 'zylinder', 'kegel', 'kugel', 'torus', 'kapsel', 'extrusion'];
export const MATERIALIEN = ['matt', 'glanz', 'metall', 'glas', 'leuchtend', 'gummi'];
export const MAX_TEILE = 80;

const zahl = (v, def, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};
const vec3 = (v, def, min, max) => (Array.isArray(v) && v.length === 3 ? v.map((x, i) => zahl(x, def[i], min, max)) : def.slice());
const masz = (v, def) => zahl(v, def, 0.001, 5);

// Prüft und klemmt. Gibt {ok, fehler:[…], modell} zurück; kaputte Teile fallen raus.
export function pruefeModell(json) {
  const fehler = [];
  if (!json || typeof json !== 'object') return { ok: false, fehler: ['kein Objekt'], modell: null };
  if (json.version !== undefined && Number(json.version) !== 1) fehler.push('version ist nicht 1');
  const roh = Array.isArray(json.teile) ? json.teile : [];
  if (!roh.length) return { ok: false, fehler: [...fehler, 'keine teile'], modell: null };
  if (roh.length > MAX_TEILE) fehler.push(`zu viele Teile (${roh.length}), nur ${MAX_TEILE} benutzt`);
  const teile = [];
  roh.slice(0, MAX_TEILE).forEach((t, i) => {
    if (!t || typeof t !== 'object') { fehler.push(`teil ${i}: kein Objekt`); return; }
    const form = String(t.form || '').toLowerCase();
    if (!FORMEN.includes(form)) { fehler.push(`teil ${i}: unbekannte form "${t.form}"`); return; }
    const p = {
      name: String(t.name || `Teil ${i + 1}`).slice(0, 40),
      gruppe: t.gruppe ? String(t.gruppe).slice(0, 40) : null,
      form,
      pos: vec3(t.pos, [0, 0, 0], -5, 5),
      rot: vec3(t.rot, [0, 0, 0], -3600, 3600),
      farbe: /^#[0-9a-f]{6}$/i.test(t.farbe || '') ? t.farbe : '#c8ccd4',
      material: MATERIALIEN.includes(t.material) ? t.material : 'matt',
      explosion: Array.isArray(t.explosion) ? vec3(t.explosion, [0, 0, 0], -5, 5) : null,
    };
    if (form === 'box') p.groesse = vec3(t.groesse, [0.05, 0.05, 0.05], 0.001, 5);
    else if (form === 'zylinder') { p.radius = masz(t.radius, 0.03); p.hoehe = masz(t.hoehe, 0.1); p.radius_oben = t.radius_oben === undefined || t.radius_oben === null ? p.radius : zahl(t.radius_oben, p.radius, 0, 5); }
    else if (form === 'kegel') { p.radius = masz(t.radius, 0.03); p.hoehe = masz(t.hoehe, 0.1); }
    else if (form === 'kugel') p.radius = masz(t.radius, 0.03);
    else if (form === 'torus') { p.radius = masz(t.radius, 0.05); p.rohr = masz(t.rohr, 0.01); }
    else if (form === 'kapsel') { p.radius = masz(t.radius, 0.02); p.hoehe = Math.max(masz(t.hoehe, 0.1), 2 * p.radius); }
    else if (form === 'extrusion') {
      const pk = Array.isArray(t.punkte) ? t.punkte.filter((q) => Array.isArray(q) && q.length >= 2 && Number.isFinite(+q[0]) && Number.isFinite(+q[1])).slice(0, 64).map((q) => [zahl(q[0], 0, -5, 5), zahl(q[1], 0, -5, 5)]) : [];
      if (pk.length < 3) { fehler.push(`teil ${i} (${p.name}): extrusion braucht 3–64 punkte`); return; }
      p.punkte = pk; p.tiefe = masz(t.tiefe, 0.02);
    }
    teile.push(p);
  });
  if (!teile.length) return { ok: false, fehler: [...fehler, 'kein gültiges Teil'], modell: null };
  const modell = {
    version: 1,
    name: String(json.name || 'Modell').slice(0, 60),
    beschreibung: json.beschreibung ? String(json.beschreibung).slice(0, 300) : '',
    groesse: zahl(json.groesse, 0.3, 0.05, 2),
    teile,
  };
  return { ok: true, fehler, modell };
}

// Geometrie zu einem (geprüften) Teil
export function baueGeometrie(t) {
  switch (t.form) {
    case 'box': return new THREE.BoxGeometry(t.groesse[0], t.groesse[1], t.groesse[2]);
    case 'zylinder': return new THREE.CylinderGeometry(t.radius_oben, t.radius, t.hoehe, 32);
    case 'kegel': return new THREE.ConeGeometry(t.radius, t.hoehe, 32);
    case 'kugel': return new THREE.SphereGeometry(t.radius, 32, 16);
    case 'torus': return new THREE.TorusGeometry(t.radius, t.rohr, 16, 48);
    case 'kapsel': return new THREE.CapsuleGeometry(t.radius, Math.max(t.hoehe - 2 * t.radius, 0), 8, 16);
    case 'extrusion': {
      const s = new THREE.Shape(t.punkte.map(([x, y]) => new THREE.Vector2(x, y)));
      const g = new THREE.ExtrudeGeometry(s, { depth: t.tiefe, bevelEnabled: false, curveSegments: 8 });
      g.translate(0, 0, -t.tiefe / 2);
      return g;
    }
    default: throw new Error('unbekannte form ' + t.form);
  }
}

export function baueMaterial(t) {
  const color = new THREE.Color(t.farbe);
  switch (t.material) {
    case 'glanz': return new THREE.MeshPhysicalMaterial({ color, roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 });
    case 'metall': return new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.92 });
    case 'glas': return new THREE.MeshPhysicalMaterial({ color, roughness: 0.04, metalness: 0, transmission: 0.92, thickness: 0.02, ior: 1.45, transparent: true, opacity: 0.55, depthWrite: false });
    case 'leuchtend': return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6, roughness: 0.5 });
    case 'gummi': return new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.8), roughness: 1, metalness: 0 });
    default: return new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 });
  }
}

const GRAD = Math.PI / 180;

// Baut aus einem geprüften Modell eine Gruppe. Innen: "inhalt" (auf groesse skaliert, steht auf y=0, Mitte x=z=0).
// Rückgabe: {gruppe, inhalt, teile:[{mesh, daten, basis:Vector3, mitte:Vector3}], skala, halb:Vector3 (halbe Ausdehnung in Metern nach Skala)}
export function baueModell(modell) {
  const gruppe = new THREE.Group();
  gruppe.name = 'modell:' + modell.name;
  const inhalt = new THREE.Group();
  gruppe.add(inhalt);
  const teile = [];
  for (const d of modell.teile) {
    const mesh = new THREE.Mesh(baueGeometrie(d), baueMaterial(d));
    mesh.name = d.name;
    mesh.position.fromArray(d.pos);
    mesh.rotation.set(d.rot[0] * GRAD, d.rot[1] * GRAD, d.rot[2] * GRAD, 'XYZ');
    mesh.castShadow = mesh.receiveShadow = false;
    inhalt.add(mesh);
    teile.push({ mesh, daten: d, basis: mesh.position.clone(), basisQuat: mesh.quaternion.clone(), mitte: new THREE.Vector3() });
  }
  // Teil-Mitten im Modell-Raum (unskaliert): Geometrie-Box durch die lokale Matrix des Teils
  for (const t of teile) {
    t.mesh.updateMatrix();
    t.mesh.geometry.computeBoundingBox();
    t.mesh.geometry.boundingBox.clone().applyMatrix4(t.mesh.matrix).getCenter(t.mitte);
  }
  // Ausdehnung im Modell-Raum
  inhalt.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inhalt);
  const ausd = box.getSize(new THREE.Vector3());
  const groessteAusd = Math.max(ausd.x, ausd.y, ausd.z, 1e-4);
  const skala = modell.groesse / groessteAusd;
  // Mitte unten auf (0,0,0) schieben, dann skalieren
  const mitte = box.getCenter(new THREE.Vector3());
  inhalt.scale.setScalar(skala);
  inhalt.position.set(-mitte.x * skala, -box.min.y * skala, -mitte.z * skala);
  const halb = ausd.clone().multiplyScalar(skala / 2);
  return { gruppe, inhalt, teile, skala, halb, mitteModell: mitte, groesse: modell.groesse };
}

// Explosion: Versatz pro Teil (Modell-Raum, unskaliert). Rein: teile = [{mitte:[x,y,z], gruppe, explosion}], mitte = [x,y,z]
// Richtung: explosion (falls gesetzt und nicht 0), sonst Mitte der Gruppe → weg von der Modell-Mitte, sonst nach oben.
export function berechneExplosion(teile, mitte, ausdehnung, faktor = 0.55) {
  const len = (v) => Math.hypot(v[0], v[1], v[2]);
  const norm = (v) => { const l = len(v); return l > 1e-6 ? v.map((x) => x / l) : null; };
  // Gruppen-Mitten
  const gm = new Map();
  for (const t of teile) {
    if (!t.gruppe) continue;
    const e = gm.get(t.gruppe) || { s: [0, 0, 0], n: 0 };
    e.s = e.s.map((x, i) => x + t.mitte[i]); e.n++;
    gm.set(t.gruppe, e);
  }
  const basis = ausdehnung * faktor;
  return teile.map((t, i) => {
    let dir = null, weite = basis;
    if (t.explosion && len(t.explosion) > 1e-6) {
      dir = norm(t.explosion); // nur Richtung, Weite wie alle anderen
    } else {
      const g = t.gruppe && gm.get(t.gruppe);
      const quelle = g && g.n > 1 ? g.s.map((x) => x / g.n) : t.mitte;
      const v = quelle.map((x, k) => x - mitte[k]);
      dir = norm(v);
      if (dir) weite = basis * (0.6 + 0.8 * Math.min(1, len(v) / Math.max(ausdehnung * 0.5, 1e-6)));
      else {
        // Teil liegt genau in der Mitte: leicht nach oben, je nach Index gestaffelt
        dir = [0, 1, 0]; weite = basis * (0.5 + 0.1 * (i % 3));
      }
    }
    return dir.map((x) => x * weite);
  });
}
