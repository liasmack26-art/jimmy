/**
 * Zusammenknüllen (D2, Auftrag Punkt 11): verformt eine beliebige Three-Gruppe (Würfel, Modell, GLB, Wand-Fenster)
 * wie ein Blatt Papier zu einer zerknitterten Hologramm-Papierkugel (r ≈ 4 cm).
 * Jeder Vertex läuft (mit Verdrillung und Falten-Wellen) auf eine Knitterkugel zu; ab ~55 % blendet die
 * Low-Poly-Knitterkugel (gleiches Faltenmuster, etwas größer) ein. Fortschritt 0 = exakt Original.
 * Die Original-Geometrien werden nicht verändert (Klone), `zuruecksetzen()` stellt alles wieder her.
 *
 * Öffentliche API
 *   erstelleKnueller(gruppe, opt?) → knueller
 *     opt: {radius=0.04 (Welt-Meter), stil?, seed=7, normalenBis=45000 (Vertices, darüber keine Normalen-Neuberechnung), dreieckeMax=14000 (Budget fürs Verfeinern)}
 *     knueller.setzeFortschritt(f 0..1)   (z. B. aus Zwei-Hand-Abstand: f = 1 - abstand/abstandStart)
 *     knueller.fortschritt · knueller.kugel (Vorschau-Kugel in der Gruppe) · knueller.mitteLokal (Vector3)
 *     knueller.fertig() → {objekt: THREE.Group (eigenständige Papierkugel mit Welt-Pose), radius}
 *         → F: szene.add(objekt); szene.remove(gruppe); physik.neuerKoerper(objekt, {form:'kugel', radius}, …)
 *     knueller.zuruecksetzen()  (Original-Geometrien zurück, Kugel weg)   knueller.dispose()
 *   erstellePapierkugel(radius, opt?) → THREE.Group (nur die Knitterkugel, z. B. zum Neuerzeugen aus Speicherung)
 *   falte(richtung:Vector3, seed) → -1..1 (Faltenmuster, deterministisch)
 *
 * Beispiel (F):
 *   if (ereignis.knuellen) knueller = erstelleKnueller(modell.objekt);
 *   knueller.setzeFortschritt(THREE.MathUtils.clamp(1 - handAbstand / startAbstand * 1.4, 0, 1));
 *   if (knueller.fortschritt >= 1) { const { objekt, radius } = knueller.fertig(); … }
 */
import * as THREE from 'three';
import { mitStil } from './stil.js';

function zufall(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const faltenCache = new Map();
function faltenEbenen(seed) {
  if (faltenCache.has(seed)) return faltenCache.get(seed);
  const z = zufall(seed); const e = [];
  for (let i = 0; i < 9; i++) {
    const n = new THREE.Vector3(z() * 2 - 1, z() * 2 - 1, z() * 2 - 1).normalize();
    e.push({ n, o: (z() * 2 - 1) * 0.6, a: 0.5 + z() * 0.5 });
  }
  faltenCache.set(seed, e); return e;
}
/** Knitter-Muster: Summe scharfer Falten (|n·d - o|), Ergebnis grob in -1..1. */
export function falte(d, seed = 7) {
  let s = 0, norm = 0;
  for (const { n, o, a } of faltenEbenen(seed)) { s += a * (Math.abs(n.x * d.x + n.y * d.y + n.z * d.z - o) - 0.5); norm += a * 0.5; }
  return Math.max(-1, Math.min(1, s / norm * 1.6));
}

export function erstellePapierkugel(radius = 0.04, opt = {}) {
  const stil = mitStil(opt.stil);
  const seed = opt.seed ?? 7;
  const geo = new THREE.IcosahedronGeometry(radius, 2); // nicht-indiziert → flache Facetten
  const pos = geo.attributes.position, d = new THREE.Vector3();
  // gleiche Ecke → gleiche Verschiebung (Facetten bleiben geschlossen)
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    const r = radius * (1 + 0.12 * falte(d, seed));
    pos.setXYZ(i, d.x * r, d.y * r, d.z * r);
  }
  geo.computeVertexNormals();
  const g = new THREE.Group(); g.name = 'papierkugel';
  const m = new THREE.Mesh(geo, stil.flaeche({ deckkraft: 0.14, rand: 0.9 })); m.renderOrder = 12;
  const k = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 1), stil.linie({ deckkraft: 0.85 })); k.renderOrder = 13;
  g.add(m, k);
  g.userData.radius = radius;
  return g;
}

// --- Verfeinern: Dreiecke an den Kanten-Mitten teilen (Form bleibt exakt, nur mehr Vertices für Falten) ---
function arbeitsGeometrie(g) {
  const ni = g.index ? g.toNonIndexed() : g.clone();
  for (const name of Object.keys(ni.attributes)) if (!['position', 'normal', 'uv'].includes(name)) ni.deleteAttribute(name);
  ni.morphAttributes = {};
  ni.clearGroups();
  return ni;
}
function teilTiefen(g, rel, kante) {
  const pos = g.attributes.position, n = pos.count / 3;
  const tiefen = new Uint8Array(n); let dreiecke = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < n; t++) {
    a.fromBufferAttribute(pos, t * 3).applyMatrix4(rel); b.fromBufferAttribute(pos, t * 3 + 1).applyMatrix4(rel); c.fromBufferAttribute(pos, t * 3 + 2).applyMatrix4(rel);
    const l = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const d = l > kante ? Math.min(4, Math.ceil(Math.log2(l / kante))) : 0;
    tiefen[t] = d; dreiecke += 4 ** d;
  }
  return { tiefen, dreiecke };
}
function verfeinere(g, tiefen) {
  const namen = Object.keys(g.attributes);
  const quellen = namen.map((nm) => g.attributes[nm]);
  const ziele = namen.map(() => []);
  const ecke = (attr, i) => { const r = []; for (let k = 0; k < attr.itemSize; k++) r.push(attr.array[i * attr.itemSize + k]); return r; };
  const mit = (x, y) => x.map((w, k) => (w + y[k]) / 2);
  function teile(dr, d) { // dr: je Attribut [A,B,C]
    if (d === 0) { dr.forEach((tri, j) => { for (const p of tri) ziele[j].push(...p); }); return; }
    const m = dr.map(([A, B, C]) => [mit(A, B), mit(B, C), mit(C, A)]);
    teile(dr.map(([A], j) => [A, m[j][0], m[j][2]]), d - 1);
    teile(dr.map(([, B], j) => [m[j][0], B, m[j][1]]), d - 1);
    teile(dr.map(([, , C], j) => [m[j][2], m[j][1], C]), d - 1);
    teile(dr.map((_, j) => [m[j][0], m[j][1], m[j][2]]), d - 1);
  }
  for (let t = 0; t < tiefen.length; t++) teile(quellen.map((a) => [ecke(a, t * 3), ecke(a, t * 3 + 1), ecke(a, t * 3 + 2)]), tiefen[t]);
  const neu = new THREE.BufferGeometry();
  namen.forEach((nm, j) => neu.setAttribute(nm, new THREE.Float32BufferAttribute(ziele[j], quellen[j].itemSize)));
  return neu;
}

const glatt = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function erstelleKnueller(gruppe, opt = {}) {
  const R = opt.radius ?? 0.04, seed = opt.seed ?? 7;
  gruppe.updateMatrixWorld(true);
  const gruppeInv = new THREE.Matrix4().copy(gruppe.matrixWorld).invert();
  const weltSkala = new THREE.Vector3(); gruppe.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), weltSkala);
  const skalaG = (Math.abs(weltSkala.x) + Math.abs(weltSkala.y) + Math.abs(weltSkala.z)) / 3 || 1;
  const rLokal = R / skalaG; // Radius in Gruppen-Koordinaten

  // 1) Meshes sammeln + Ausdehnung (Gruppen-Koordinaten)
  const eintraege = [];
  const box = new THREE.Box3(); const v = new THREE.Vector3();
  const meshes = [];
  gruppe.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position || o.userData.knuellKugel) return;
    const rel = new THREE.Matrix4().multiplyMatrices(gruppeInv, o.matrixWorld);
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(rel));
    meshes.push({ o, rel });
  });
  const mitte = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const ausdehnung = box.isEmpty() ? rLokal : Math.max(rLokal, box.getSize(new THREE.Vector3()).length() / 2);
  // 2) Je Mesh eine verfeinerte Arbeits-Geometrie (Low-Poly-Teile brauchen Vertices für Falten).
  //    Bei Fortschritt 0 hängt wieder die unveränderte Original-Geometrie am Mesh.
  const budget = opt.dreieckeMax ?? 14000;
  let kante = ausdehnung / 9;
  const vorbereitet = meshes.map(({ o, rel }) => ({ o, rel, basis: arbeitsGeometrie(o.geometry) }));
  let tiefen;
  for (let versuch = 0; versuch < 12; versuch++) {
    let summe = 0;
    tiefen = vorbereitet.map(({ basis, rel }) => { const t = teilTiefen(basis, rel, kante); summe += t.dreiecke; return t; });
    if (summe <= budget) break;
    kante *= 1.4;
  }
  vorbereitet.forEach(({ o, rel, basis }, k) => {
    const relInv = rel.clone().invert();
    const original = o.geometry;
    const geo = verfeinere(basis, tiefen[k].tiefen);
    basis.dispose();
    const pos = geo.attributes.position;
    const pg = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      pg[i * 3] = v.x; pg[i * 3 + 1] = v.y; pg[i * 3 + 2] = v.z;
    }
    eintraege.push({ mesh: o, original, geo, rel, relInv, pg, ziel: null });
  });
  const rnd = zufall(seed + 1);
  const achse = new THREE.Vector3(rnd() - 0.5, 1, rnd() - 0.5).normalize();
  let gesamtVertices = 0;
  const w = new THREE.Vector3();
  for (const e of eintraege) {
    const n = e.pg.length / 3; gesamtVertices += n;
    e.ziel = new Float32Array(n * 3); e.richt = new Float32Array(n * 3); e.verz = new Float32Array(n); e.kn = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      v.set(e.pg[i * 3] - mitte.x, e.pg[i * 3 + 1] - mitte.y, e.pg[i * 3 + 2] - mitte.z);
      if (v.lengthSq() < 1e-12) v.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
      v.normalize();
      const r = rLokal * 0.85 * (1 + 0.12 * falte(v, seed));
      e.ziel[i * 3] = mitte.x + v.x * r; e.ziel[i * 3 + 1] = mitte.y + v.y * r; e.ziel[i * 3 + 2] = mitte.z + v.z * r;
      e.richt[i * 3] = v.x; e.richt[i * 3 + 1] = v.y; e.richt[i * 3 + 2] = v.z;
      // äußere Teile knicken zuerst ein (wie Papierränder), plus etwas Zufall je Richtung
      const dn = Math.min(1, Math.hypot(e.pg[i * 3] - mitte.x, e.pg[i * 3 + 1] - mitte.y, e.pg[i * 3 + 2] - mitte.z) / ausdehnung);
      e.verz[i] = 0.32 * (1 - dn) + 0.08 * (falte(v, seed + 5) * 0.5 + 0.5);
      // Knitter-Versatz aus der Position (scharfe Falten quer über das ganze Objekt, nicht nur je Richtung)
      w.set(e.pg[i * 3] - mitte.x, e.pg[i * 3 + 1] - mitte.y, e.pg[i * 3 + 2] - mitte.z).multiplyScalar(3.2 / ausdehnung);
      e.kn[i * 3] = falte(w, seed + 21); e.kn[i * 3 + 1] = falte(w, seed + 22); e.kn[i * 3 + 2] = falte(w, seed + 23);
    }
  }
  const normalenBis = opt.normalenBis ?? 45000;

  const kugel = erstellePapierkugel(R, { stil: opt.stil, seed });
  kugel.userData.knuellKugel = true; kugel.traverse((o) => { o.userData.knuellKugel = true; });
  kugel.position.copy(mitte); kugel.scale.setScalar(1e-3 / skalaG); kugel.visible = false;
  gruppe.add(kugel);

  let fortschritt = 0;
  const q = new THREE.Quaternion(), p = new THREE.Vector3(), rv = new THREE.Vector3();
  function setzeFortschritt(f) {
    f = Math.max(0, Math.min(1, Number(f) || 0));
    fortschritt = f;
    for (const en of eintraege) {
      if (f === 0) { en.mesh.geometry = en.original; continue; }
      en.mesh.geometry = en.geo;
      const pos = en.geo.attributes.position, arr = pos.array;
      const n = en.pg.length / 3;
      for (let i = 0; i < n; i++) {
        const i3 = i * 3;
        const vz = en.verz[i];
        const e = glatt(0, 1, (f - vz) / (1 - vz));
        const welle = Math.sin(Math.PI * e); // Zwischenzustand: Falten + Verdrillung, an den Enden 0
        p.set(en.pg[i3] + (en.ziel[i3] - en.pg[i3]) * e, en.pg[i3 + 1] + (en.ziel[i3 + 1] - en.pg[i3 + 1]) * e, en.pg[i3 + 2] + (en.ziel[i3 + 2] - en.pg[i3 + 2]) * e);
        if (welle > 1e-4) {
          rv.set(en.richt[i3], en.richt[i3 + 1], en.richt[i3 + 2]);
          // Falten-Wellen nach innen/außen + Knitter-Versatz (wird zum Ende hin wieder 0)
          const fa = falte(rv, seed + 3) * 0.2 * welle;
          p.x += (p.x - mitte.x) * fa; p.y += (p.y - mitte.y) * fa; p.z += (p.z - mitte.z) * fa;
          const amp = welle * (ausdehnung * 0.11 * (1 - e) + rLokal * 0.5 * e);
          p.x += en.kn[i3] * amp; p.y += en.kn[i3 + 1] * amp; p.z += en.kn[i3 + 2] * amp;
          // Verdrillung um die Achse, je nach Höhe entlang der Achse
          const h = (p.x - mitte.x) * achse.x + (p.y - mitte.y) * achse.y + (p.z - mitte.z) * achse.z;
          q.setFromAxisAngle(achse, welle * 0.9 * h / ausdehnung);
          p.sub(mitte).applyQuaternion(q).add(mitte);
        }
        p.applyMatrix4(en.relInv);
        arr[i3] = p.x; arr[i3 + 1] = p.y; arr[i3 + 2] = p.z;
      }
      pos.needsUpdate = true;
      if (gesamtVertices <= normalenBis && en.geo.attributes.normal) en.geo.computeVertexNormals();
    }
    // Kugel blendet ein
    const k = glatt(0.55, 1, f);
    kugel.visible = k > 0;
    kugel.scale.setScalar(Math.max(1e-3, k) / skalaG);
    kugel.rotation.set(0, (1 - k) * 2.5, 0);
    for (const en of eintraege) en.mesh.visible = f < 0.995;
  }

  const knueller = {
    get fortschritt() { return fortschritt; },
    kugel, mitteLokal: mitte, radius: R, gruppe,
    setzeFortschritt,
    fertig() {
      gruppe.updateMatrixWorld(true);
      const objekt = erstellePapierkugel(R, { stil: opt.stil, seed });
      const wp = mitte.clone().applyMatrix4(gruppe.matrixWorld);
      const wq = new THREE.Quaternion(); gruppe.getWorldQuaternion(wq);
      objekt.position.copy(wp); objekt.quaternion.copy(wq);
      objekt.userData.papierkugel = true;
      return { objekt, radius: R };
    },
    zuruecksetzen() {
      for (const en of eintraege) { en.mesh.geometry = en.original; en.mesh.visible = true; en.geo.dispose(); }
      gruppe.remove(kugel);
      eintraege.length = 0;
      fortschritt = 0;
    },
    dispose() {
      for (const en of eintraege) en.geo.dispose();
      kugel.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      gruppe.remove(kugel);
    },
  };
  return knueller;
}
