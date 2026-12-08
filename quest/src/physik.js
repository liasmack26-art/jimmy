/**
 * physik.js – Physik mit Rapier (compat 0.21, WASM eingebettet). Stufe 2.
 *
 * Zimmer (WebXR-Ebenen + Meshes) = unsichtbare, STABILE statische Kollider:
 *  - nur bei echter Änderung neu gebaut (Pose > 1,5 cm / 2°, Geometrie > 1 cm; lastChangedTime allein reicht nicht),
 *  - beim Umbau erst der neue Kollider, dann der alte weg (nie eine Lücke unter ruhenden Körpern),
 *  - verschwundene Flächen erst nach FEHLT_MAX Aufrufen ohne Sicht entfernen; ein komplett LEERER Snapshot
 *    (Quest liefert kurz gar keine Ebenen, z. B. beim Neu-Scan) zählt nicht als „alles weg“ (sonst fiele der Würfel durch den Tisch),
 *    eine leere Liste nur einer Art (ebenen: [] bei vorhandenen Meshes) entfernt diese Art ebenfalls nicht,
 *  - Ebenen = 2-cm-Platte UNTER der Fläche (Konvexhülle), Meshes = Trimesh (FIX_INTERNAL_EDGES),
 *  - Ersatz-Boden mit Hysterese (wird nie gelöscht, nur verschoben; bei echtem Boden 5 cm darunter als Netz).
 * Körper: dynamisch mit CCD, realistische Masse (Dichte kg/m³ oder Masse kg), Reibung, Abprall, Rollwiderstand
 * (Kugeln, konstante Verzögerung), Sleeping. Fester Takt 1/90 s mit Akkumulator, Anzeige interpoliert.
 * Schwerkraft-Modi + Zeitlupe mit weichem Übergang (0,6 s). Kontakt-Ereignisse mit Impuls, Ruhe-Ereignisse.
 *
 * Öffentliche API:
 *   const ph = await erstellePhysik(log)                 // log(lvl, msg, data)
 *   ph.neuerKoerper(obj3d, form, opt) → k
 *       form: THREE.Vector3 (halbe Ausdehnung, Box) | {form:'box', halb} | {form:'kugel', radius}
 *             | {form:'konvex', punkte: Float32Array|number[] (lokal, xyz…)}
 *       opt:  {masse (kg) | dichte (kg/m³, Std. 600), reibung 0.6, abprall 0.3, ccd true, rollwiderstand 0.04 (nur Kugeln)}
 *   ph.neueGroesse(k, halb|form)   ph.entferne(k)
 *   ph.halten(k)  ph.bewegeGehalten(k, p, q)  ph.setzeZiel(k, p, q)          // kinematisch halten
 *   ph.loslassen(k, v?, w?)  ph.wirf(k, v?, w?)                              // v/w: {x,y,z}; ohne v → aus Ziel-Verlauf
 *   ph.setzeKinematisch(k, an)  ph.einfrieren(k, an)  ph.setzePose(k, p, q?)
 *   ph.schwerkraft(modus?) → aktueller Modus   // 'normal'|'mond'|'mars'|'jupiter'|'schwerelos'
 *   ph.zeitlupe(an?) → bool                    // Zeitfaktor 0,25
 *   ph.onKontakt(cb({a, b, impuls, staerke, punkt})) → abmelden()   // a/b = Körper k oder {art:'raum', label}
 *   ph.onRuhe(cb(k)) → abmelden()
 *   ph.raumAusFrame(frame, refSpace)  (= zimmerAktualisieren)   ph.raumAusDaten(snapshot)
 *   ph.setzeErsatzBoden(y)  ph.hatErsatzBoden()  ph.bodenHoehe()
 *   ph.schritt(dt)   ph.strahl(origin, dir, max=5, nurZimmer=true) → {abstand, punkt, label}|null
 *   ph.status() → {modus, zeitlupe, kollider, ersatzBoden, koerper, schlafen, labels}
 *   Felder: RAPIER, welt, koerper (Set), zimmer (Map Quelle→Eintrag), TAKT
 *
 * Zusammenbau (F):
 *   const physik = await erstellePhysik(log);
 *   physik.onKontakt(({ a, impuls, staerke, punkt }) => { klang.kontakt(staerke, punkt); haptik(a, staerke); });
 *   physik.onRuhe((k) => materialisieren.fertig(k.obj));
 *   // in der XR-Schleife (jeder Frame ok, intern billig; baut nur bei echter Änderung):
 *   physik.raumAusFrame(frame, renderer.xr.getReferenceSpace());
 *   physik.schritt(dt);
 *   // Uhr-Menü / Stimme: physik.schwerkraft('mond'); physik.zeitlupe(true);
 */
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { leseRaumFrame } from './raum.js';

export const SCHWERKRAFT = { normal: 9.81, mond: 1.62, mars: 3.71, jupiter: 24.79, schwerelos: 0 };
const TAKT = 1 / 90;
const MAX_SCHRITTE = 6;
const UEBERGANG = 0.6;            // s, weicher Wechsel von Schwerkraft/Zeitfaktor
const ZEITLUPE = 0.25;
const PLATTE = 0.02;              // Dicke der Ebenen-Kollider (m)
const POSE_TOL = 0.015, WINKEL_TOL = 2 * Math.PI / 180, GEO_TOL = 0.01;
export const FEHLT_MAX = 45;             // Aufrufe ohne Sicht (~0,5 s bei 90 Hz), bis ein Raum-Kollider entfernt wird
const BODEN_AN = 2, BODEN_AUS = 10; // Hysterese echter Boden (Aufrufe)
const LOG_ABSTAND = 10000;        // ms zwischen Raum-Zusammenfassungen im Log

// Material je Label: [Reibung, Abprall]
const MATERIAL = {
  floor: [0.75, 0.2], table: [0.6, 0.3], wall: [0.5, 0.3], ceiling: [0.5, 0.3], couch: [0.9, 0.05], bed: [0.9, 0.05],
  chair: [0.6, 0.2], shelf: [0.6, 0.25], screen: [0.4, 0.3], 'wall art': [0.5, 0.3], window: [0.4, 0.35], door: [0.5, 0.3],
  storage: [0.6, 0.25], lamp: [0.5, 0.2], plant: [0.9, 0.05],
};
const material = (label) => MATERIAL[label] || [0.65, 0.2];

export async function erstellePhysik(log = () => {}) {
  await RAPIER.init();
  const welt = new RAPIER.World({ x: 0, y: -SCHWERKRAFT.normal, z: 0 });
  welt.timestep = TAKT;
  try { welt.integrationParameters.numSolverIterations = 6; } catch (e) { /* ältere API */ }
  const ereignisse = new RAPIER.EventQueue(true);

  const koerper = new Set();
  const zimmer = new Map();            // Quelle (XRPlane/XRMesh/id) → {body, art, label, p, q, geo, geaendert, fehlt, radius}
  const besitzer = new Map();          // Collider-Handle → {k} | {raum: eintrag}
  const kontaktCbs = new Set(), ruheCbs = new Set();
  const pairZeit = new Map();
  let zeit = 0;                        // Simulationszeit (s)
  let abfrageAlt = false;              // Broadphase kennt neue Raum-Kollider erst nach einem Schritt
  let echtZeit = 0;                    // reale Zeit (s), für Übergänge

  // ---------- Ersatz-Boden (nie entfernen, nur verschieben) ----------
  let ersatzY = 0, echterBodenY = 0, bodenEcht = false, bodenGesehen = 0, bodenFehlt = 0;
  const bodenBody = welt.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  const bodenCol = welt.createCollider(RAPIER.ColliderDesc.cuboid(60, 0.5, 60).setFriction(0.75).setRestitution(0.2)
    .setContactForceEventThreshold(1e6), bodenBody);
  besitzer.set(bodenCol.handle, { raum: { art: 'ersatz', label: 'floor' } });
  function bodenSetzen() {
    const top = bodenEcht ? echterBodenY - 0.05 : ersatzY;
    const alt = bodenBody.translation().y + 0.5;
    if (Math.abs(alt - top) < 1e-4) return;
    bodenBody.setTranslation({ x: 0, y: top - 0.5, z: 0 }, true);
    // Körper knapp über dem alten/neuen Boden wecken
    for (const k of koerper) if (!k.gehalten) { const y = k.body.translation().y; if (y < Math.max(alt, top) + 0.5) k.body.wakeUp(); }
  }
  function setzeErsatzBoden(y) {
    if (!Number.isFinite(y)) return;
    y = Math.max(-1, Math.min(1, y));
    if (Math.abs(y - ersatzY) < 0.02) return;          // Hysterese 2 cm
    ersatzY = y;
    if (!bodenEcht) { bodenSetzen(); log('info', 'Physik: Ersatz-Boden auf y=' + y.toFixed(2)); }
  }

  // ---------- Raum ----------
  const zusammenfassung = { neu: 0, umgebaut: 0, entfernt: 0 };
  let letzterLog = -Infinity, ersterBau = true;

  function quatWinkel(a, b) { const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]); return 2 * Math.acos(Math.min(1, d)); }
  function poseAnders(e, s) {
    const dx = e.p[0] - s.p[0], dy = e.p[1] - s.p[1], dz = e.p[2] - s.p[2];
    return Math.hypot(dx, dy, dz) > POSE_TOL || quatWinkel(e.q, s.q) > WINKEL_TOL;
  }
  function bbox2(poly) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const [x, z] of poly) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, z); d = Math.max(d, z); }
    return [a, b, c, d];
  }
  function geoAnders(e, s) {
    if (s.art === 'ebene') {
      const A = e.geo, B = s.polygon;
      if (A.length === B.length) { for (let i = 0; i < A.length; i++) if (Math.abs(A[i][0] - B[i][0]) > GEO_TOL || Math.abs(A[i][1] - B[i][1]) > GEO_TOL) return true; return false; }
      const x = bbox2(A), y = bbox2(B);
      return x.some((v, i) => Math.abs(v - y[i]) > GEO_TOL);
    }
    const A = e.geo.positionen, B = s.positionen;
    if (A.length !== B.length || e.geo.indizes.length !== s.indizes.length) return true;
    for (let i = 0; i < A.length; i++) if (Math.abs(A[i] - B[i]) > GEO_TOL) return true;
    return false;
  }
  function baueKollider(s) {
    const [reib, abp] = material(s.label);
    let desc = null, radius = 0.5;
    if (s.art === 'ebene') {
      if (!s.polygon || s.polygon.length < 3) return null;
      const pts = [];
      for (const [x, z] of s.polygon) { pts.push(x, 0, z, x, -PLATTE, z); radius = Math.max(radius, Math.hypot(x, z)); }
      desc = RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
      if (!desc) { const [a, b, c, d] = bbox2(s.polygon); desc = RAPIER.ColliderDesc.cuboid(Math.max((b - a) / 2, 0.01), PLATTE / 2, Math.max((d - c) / 2, 0.01)).setTranslation((a + b) / 2, -PLATTE / 2, (c + d) / 2); }
    } else {
      if (!s.positionen || !s.indizes || s.indizes.length < 3) return null;
      for (let i = 0; i < s.positionen.length; i += 3) radius = Math.max(radius, Math.hypot(s.positionen[i], s.positionen[i + 1], s.positionen[i + 2]));
      const v = new Float32Array(s.positionen), ix = new Uint32Array(s.indizes);
      try { desc = RAPIER.ColliderDesc.trimesh(v, ix, RAPIER.TriMeshFlags ? RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES : undefined); }
      catch (e) { desc = null; }
      if (!desc) try { desc = RAPIER.ColliderDesc.trimesh(v, ix); } catch (e) { desc = null; }
    }
    if (!desc) return null;
    const body = welt.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setTranslation(s.p[0], s.p[1], s.p[2]).setRotation({ x: s.q[0], y: s.q[1], z: s.q[2], w: s.q[3] }));
    let col;
    try { col = welt.createCollider(desc.setFriction(reib).setRestitution(abp).setContactForceEventThreshold(1e6), body); }
    catch (e) { welt.removeRigidBody(body); log('warn', 'Physik: Raum-Kollider fehlgeschlagen', { label: s.label, fehler: e.message }); return null; }
    return { body, col, radius };
  }
  function weckeUm(p, r) {
    for (const k of koerper) {
      if (k.gehalten || !k.body.isSleeping()) continue;
      const t = k.body.translation();
      if (Math.hypot(t.x - p[0], t.y - p[1], t.z - p[2]) < r + 0.3) k.body.wakeUp();
    }
  }
  function raumWeg(key) {
    const e = zimmer.get(key); if (!e) return;
    besitzer.delete(e.col.handle);
    weckeUm(e.p, e.radius);
    welt.removeRigidBody(e.body);
    zimmer.delete(key);
    abfrageAlt = true;
  }

  /** Raum aus einem Snapshot (leseRaumFrame oder entpackter Scan) übernehmen. Baut nur bei echter Änderung. */
  function raumAusDaten(snap) {
    if (!snap) return;
    const nEbenen = snap.ebenen ? snap.ebenen.length : 0, nMeshes = snap.meshes ? snap.meshes.length : 0;
    if (!nEbenen && !nMeshes) return;   // leerer Snapshot = keine Information (nichts entfernen, Boden-Hysterese unverändert)
    const gesehen = new Set();
    let bodenJetzt = false, bodenY = Infinity;
    const liste = [...(snap.ebenen || []), ...(snap.meshes || [])];
    for (const s of liste) {
      const key = s.quelle || s.id;
      gesehen.add(key);
      const istBoden = s.label === 'floor' || (s.art === 'ebene' && s.orientierung === 'horizontal' && s.p[1] < 0.25 && !s.label);
      if (istBoden) { bodenJetzt = true; bodenY = Math.min(bodenY, s.p[1]); }
      const alt = zimmer.get(key);
      if (alt) {
        alt.fehlt = 0;
        const geaendertZeit = alt.geaendert !== s.geaendert;
        const umbau = poseAnders(alt, s) || (geaendertZeit && geoAnders(alt, s));
        alt.geaendert = s.geaendert;
        if (!umbau) continue;
      }
      const neu = baueKollider(s);
      if (!neu) continue;
      const eintrag = { body: neu.body, col: neu.col, art: s.art, label: s.label || (s.art === 'ebene' ? s.orientierung : 'mesh'), id: s.id,
        p: s.p.slice(), q: s.q.slice(), geaendert: s.geaendert, fehlt: 0, radius: neu.radius,
        geo: s.art === 'ebene' ? s.polygon.map((v) => v.slice()) : { positionen: Float32Array.from(s.positionen), indizes: Uint32Array.from(s.indizes) } };
      besitzer.set(neu.col.handle, { raum: eintrag });
      if (alt) { raumWeg(key); zusammenfassung.umgebaut++; } else zusammenfassung.neu++;  // erst neu, dann alt weg
      zimmer.set(key, eintrag);
      weckeUm(eintrag.p, eintrag.radius);
      abfrageAlt = true;
    }
    // Boden-Hysterese (vor dem Entfernen, damit der Ersatz-Boden rechtzeitig hochkommt)
    if (bodenJetzt) { bodenGesehen++; bodenFehlt = 0; echterBodenY = bodenY; } else { bodenFehlt++; bodenGesehen = 0; }
    if (!bodenEcht && bodenGesehen >= BODEN_AN) { bodenEcht = true; bodenSetzen(); log('info', 'Physik: echter Boden erkannt, Ersatz-Boden wird Sicherheitsnetz'); }
    else if (bodenEcht && bodenFehlt >= BODEN_AUS) { bodenEcht = false; bodenSetzen(); log('info', 'Physik: echter Boden fehlt, Ersatz-Boden aktiv'); }
    else if (bodenEcht && bodenJetzt) bodenSetzen();
    // Verschwundenes erst nach FEHLT_MAX Aufrufen entfernen (nur Arten, die der Snapshot überhaupt liefert)
    for (const [key, e] of [...zimmer]) {
      if (gesehen.has(key)) continue;
      if ((e.art === 'ebene' && !nEbenen) || (e.art === 'mesh' && !nMeshes)) continue;
      if (++e.fehlt >= FEHLT_MAX) { raumWeg(key); zusammenfassung.entfernt++; }
    }
    const jetzt = Date.now();
    const summe = zusammenfassung.neu + zusammenfassung.umgebaut + zusammenfassung.entfernt;
    if (summe && (ersterBau || jetzt - letzterLog > LOG_ABSTAND)) {
      log(ersterBau ? 'info' : 'debug', 'Physik: Raum aktualisiert', { ...zusammenfassung, kollider: zimmer.size, ersatzBoden: !bodenEcht });
      zusammenfassung.neu = zusammenfassung.umgebaut = zusammenfassung.entfernt = 0;
      letzterLog = jetzt; ersterBau = false;
    }
  }
  function raumAusFrame(frame, ref) { if (frame) raumAusDaten(leseRaumFrame(frame, ref)); }

  // ---------- Körper ----------
  let modus = 'normal', zeitlupeAn = false;
  const gStart = { g: SCHWERKRAFT.normal, f: 1, t: -1 }, gZiel = { g: SCHWERKRAFT.normal, f: 1 };
  let gJetzt = SCHWERKRAFT.normal, fJetzt = 1;
  const daempfung = (k) => {
    const zg = modus === 'schwerelos';
    return { lin: (k.opt.daempfung ?? 0.03) + (zg ? 0.12 : 0), ang: (k.form.form === 'kugel' ? 0.05 : 0.12) + (zg ? 0.1 : 0) };
  };
  function normForm(form) {
    if (form && form.form) {
      if (form.form === 'kugel') return { form: 'kugel', radius: Math.max(form.radius || 0.03, 0.003) };
      if (form.form === 'konvex') return { form: 'konvex', punkte: Float32Array.from(form.punkte) };
      const h = form.halb || form;
      return { form: 'box', halb: new THREE.Vector3(h.x, h.y, h.z) };
    }
    return { form: 'box', halb: new THREE.Vector3(form.x, form.y, form.z) };
  }
  function kolliderDesc(f, opt) {
    let d;
    if (f.form === 'kugel') d = RAPIER.ColliderDesc.ball(f.radius);
    else if (f.form === 'konvex') d = RAPIER.ColliderDesc.convexHull(f.punkte);
    if (!d) { const h = f.halb || new THREE.Vector3(0.03, 0.03, 0.03); d = RAPIER.ColliderDesc.cuboid(Math.max(h.x, 0.004), Math.max(h.y, 0.004), Math.max(h.z, 0.004)); }
    if (opt.masse) d.setMass(opt.masse); else d.setDensity(opt.dichte || 600);
    return d.setFriction(opt.reibung ?? 0.6).setRestitution(opt.abprall ?? 0.3)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
  }
  function setzeSchwelle(k) { k.collider.setContactForceEventThreshold(Math.max(0.3, k.body.mass() * 30)); }
  function neuerKollider(k) {
    const neu = welt.createCollider(kolliderDesc(k.form, k.opt), k.body);
    if (k.collider) { besitzer.delete(k.collider.handle); welt.removeCollider(k.collider, true); }
    k.collider = neu; besitzer.set(neu.handle, { k });
    setzeSchwelle(k);
  }
  function neuerKoerper(obj, form, opt = {}) {
    const f = normForm(form);
    const body = welt.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(obj.position.x, obj.position.y, obj.position.z)
      .setRotation({ x: obj.quaternion.x, y: obj.quaternion.y, z: obj.quaternion.z, w: obj.quaternion.w })
      .setCcdEnabled(opt.ccd !== false));
    const k = { body, obj, form: f, halb: f.halb ? f.halb.clone() : new THREE.Vector3(f.radius || 0.03, f.radius || 0.03, f.radius || 0.03),
      collider: null, gehalten: false, eingefroren: false, opt, schlief: false, ziele: [],
      vorP: new THREE.Vector3().copy(obj.position), vorQ: new THREE.Quaternion().copy(obj.quaternion) };
    neuerKollider(k);
    const d = daempfung(k); body.setLinearDamping(d.lin); body.setAngularDamping(d.ang);
    koerper.add(k);
    return k;
  }
  function neueGroesse(k, form) {
    const f = form instanceof THREE.Vector3 || (form && form.x !== undefined && !form.form) ? { form: k.form.form === 'kugel' ? 'kugel' : 'box', halb: form, radius: form.x } : form;
    k.form = normForm(f.form === 'kugel' ? { form: 'kugel', radius: f.radius ?? f.halb?.x } : f);
    if (k.form.halb) k.halb.copy(k.form.halb); else k.halb.setScalar(k.form.radius || 0.03);
    neuerKollider(k);                                    // erst neuer Kollider, dann alter weg
  }
  function entferne(k) {
    if (!koerper.has(k)) return;
    besitzer.delete(k.collider.handle);
    welt.removeRigidBody(k.body); koerper.delete(k);
  }
  const kin = () => RAPIER.RigidBodyType.KinematicPositionBased;
  function halten(k) { k.gehalten = true; k.ziele.length = 0; k.body.setBodyType(kin(), true); }
  function setzeZiel(k, pos, quat) {
    k.body.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z });
    if (quat) k.body.setNextKinematicRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    k.ziele.push({ t: echtZeit, x: pos.x, y: pos.y, z: pos.z });
    if (k.ziele.length > 8) k.ziele.shift();
  }
  function begrenze(v, max) { const l = Math.hypot(v.x, v.y, v.z); const f = l > max ? max / l : 1; return { x: v.x * f, y: v.y * f, z: v.z * f }; }
  function vorAufJetzt(k) { const t = k.body.translation(), r = k.body.rotation(); k.vorP.set(t.x, t.y, t.z); k.vorQ.set(r.x, r.y, r.z, r.w); }
  function wirf(k, v, w) {
    k.gehalten = false; k.eingefroren = false;
    vorAufJetzt(k);                                     // kein Interpolations-Sprung nach dem Loslassen
    k.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    if (!v && k.ziele.length >= 2) {
      const a = k.ziele[0], b = k.ziele[k.ziele.length - 1], dt = b.t - a.t;
      if (dt > 0.005) v = { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt, z: (b.z - a.z) / dt };
    }
    k.body.setLinvel(v ? begrenze(v, 20) : { x: 0, y: 0, z: 0 }, true);
    k.body.setAngvel(w ? begrenze(w, 40) : { x: 0, y: 0, z: 0 }, true);
    k.ziele.length = 0; k.schlief = false;
    k.body.wakeUp();
  }
  function setzeKinematisch(k, an) {
    k.eingefroren = an;
    vorAufJetzt(k);
    k.body.setBodyType(an ? kin() : RAPIER.RigidBodyType.Dynamic, true);
    if (!an) { k.body.wakeUp(); k.schlief = false; }
  }
  function setzePose(k, pos, quat) {
    k.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    if (quat) k.body.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }, true);
    if (k.body.isDynamic()) { k.body.setLinvel({ x: 0, y: 0, z: 0 }, true); k.body.setAngvel({ x: 0, y: 0, z: 0 }, true); }
    k.vorP.set(pos.x, pos.y, pos.z); if (quat) k.vorQ.set(quat.x, quat.y, quat.z, quat.w);
    k.obj.position.set(pos.x, pos.y, pos.z); if (quat) k.obj.quaternion.set(quat.x, quat.y, quat.z, quat.w);
  }

  // ---------- Schwerkraft-Modi / Zeitlupe ----------
  function wechsel() {
    gStart.g = gJetzt; gStart.f = fJetzt; gStart.t = echtZeit;
    gZiel.g = SCHWERKRAFT[modus]; gZiel.f = zeitlupeAn ? ZEITLUPE : 1;
    for (const k of koerper) { const d = daempfung(k); k.body.setLinearDamping(d.lin); k.body.setAngularDamping(d.ang); if (!k.gehalten) k.body.wakeUp(); }
  }
  function schwerkraft(m) {
    if (m !== undefined) {
      if (!(m in SCHWERKRAFT)) throw new Error('Unbekannter Schwerkraft-Modus: ' + m);
      if (m !== modus) { modus = m; wechsel(); log('info', 'Physik: Schwerkraft ' + m, { g: SCHWERKRAFT[m] }); }
    }
    return modus;
  }
  function zeitlupe(an) {
    if (an !== undefined && !!an !== zeitlupeAn) { zeitlupeAn = !!an; wechsel(); log('info', 'Physik: Zeitlupe ' + (zeitlupeAn ? 'an' : 'aus')); }
    return zeitlupeAn;
  }
  function uebergang() {
    if (gStart.t < 0) return;
    const u = Math.min(1, (echtZeit - gStart.t) / UEBERGANG), s = u * u * (3 - 2 * u);
    gJetzt = gStart.g + (gZiel.g - gStart.g) * s;
    fJetzt = gStart.f + (gZiel.f - gStart.f) * s;
    welt.gravity = { x: 0, y: -gJetzt, z: 0 };
    if (u >= 1) gStart.t = -1;
  }

  // ---------- Ereignisse ----------
  const an = (set) => (cb) => { set.add(cb); return () => set.delete(cb); };
  const pv = { x: 0, y: 0, z: 0 };
  function kontakteAuswerten() {
    if (!kontaktCbs.size) { ereignisse.drainContactForceEvents(() => {}); return; }
    ereignisse.drainContactForceEvents((e) => {
      const h1 = e.collider1(), h2 = e.collider2();
      const o1 = besitzer.get(h1), o2 = besitzer.get(h2);
      if (!o1 || !o2) return;
      const ka = o1.k || o2.k; if (!ka) return;
      const impuls = e.totalForceMagnitude() * TAKT;
      const masse = Math.max(ka.body.mass(), 0.01);
      if (impuls < masse * 0.15) return;               // ≈ Aufprall mit > ~10 cm/s
      const schluessel = h1 < h2 ? h1 + ':' + h2 : h2 + ':' + h1;
      const letzt = pairZeit.get(schluessel);
      if (letzt !== undefined && zeit - letzt < 0.1) return;
      pairZeit.set(schluessel, zeit);
      if (pairZeit.size > 500) pairZeit.clear();
      let punkt = null;
      try {
        welt.contactPair(welt.getCollider(h1), welt.getCollider(h2), (m) => {
          if (!punkt && m.numSolverContacts && m.numSolverContacts() > 0) { const c = m.solverContactPoint(0, pv); if (c) punkt = new THREE.Vector3(c.x, c.y, c.z); }
        });
      } catch (x) { /* egal */ }
      if (!punkt) { const t = ka.body.translation(); punkt = new THREE.Vector3(t.x, t.y, t.z); }
      // a = immer ein Körper, b = anderer Körper oder Raum-Eintrag ({art, label})
      const ev = { a: o1.k ? o1.k : o2.k, b: o1.k ? (o2.k || o2.raum) : o1.raum, impuls, staerke: Math.min(1, impuls / (masse * 4)), punkt };
      for (const cb of kontaktCbs) try { cb(ev); } catch (x) { log('warn', 'onKontakt-Fehler: ' + x.message); }
    });
  }
  function ruheAuswerten() {
    for (const k of koerper) {
      if (k.gehalten || k.eingefroren) continue;
      const s = k.body.isSleeping();
      if (s && !k.schlief) for (const cb of ruheCbs) try { cb(k); } catch (x) { log('warn', 'onRuhe-Fehler: ' + x.message); }
      k.schlief = s;
    }
  }

  // Rollwiderstand für Kugeln: konstante Winkelverzögerung c·g/r, solange sie (ungefähr) auf etwas rollen
  function rollwiderstand() {
    if (gJetzt <= 0) return;
    for (const k of koerper) {
      if (k.form.form !== 'kugel' || k.gehalten || k.eingefroren || k.body.isSleeping()) continue;
      if (Math.abs(k.body.linvel().y) > 0.05) continue;
      const w = k.body.angvel(), l = Math.hypot(w.x, w.y, w.z);
      if (l < 1e-6) continue;
      const neu = Math.max(0, l - (k.opt.rollwiderstand ?? 0.04) * gJetzt / k.form.radius * TAKT), f = neu / l;
      k.body.setAngvel({ x: w.x * f, y: w.y * f, z: w.z * f }, false);
    }
  }

  // ---------- Schritt ----------
  let rest = 0;
  function schritt(dt) {
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    echtZeit += dt;
    uebergang();
    rest += dt * fJetzt;
    let n = 0;
    while (rest >= TAKT && n < MAX_SCHRITTE) {
      for (const k of koerper) { const t = k.body.translation(), r = k.body.rotation(); k.vorP.set(t.x, t.y, t.z); k.vorQ.set(r.x, r.y, r.z, r.w); }
      welt.step(ereignisse);
      zeit += TAKT; rest -= TAKT; n++; abfrageAlt = false;
      kontakteAuswerten();
      rollwiderstand();
    }
    if (n === MAX_SCHRITTE && rest >= TAKT) rest = 0;   // Rückstand verwerfen statt Todesspirale
    if (n) ruheAuswerten();
    const alpha = Math.min(1, rest / TAKT);
    const boden = bodenBody.translation().y + 0.5;
    for (const k of koerper) {
      if (k.gehalten) continue;
      const t = k.body.translation(), r = k.body.rotation();
      if (t.y < boden - 5) { setzePose(k, { x: t.x, y: boden + 1.2, z: t.z }); continue; }
      k.obj.position.set(k.vorP.x + (t.x - k.vorP.x) * alpha, k.vorP.y + (t.y - k.vorP.y) * alpha, k.vorP.z + (t.z - k.vorP.z) * alpha);
      k.obj.quaternion.copy(k.vorQ).slerp(new THREE.Quaternion(r.x, r.y, r.z, r.w), alpha);
    }
  }

  // ---------- Strahl ----------
  function strahl(origin, dir, max = 5, nurZimmer = true) {
    if (abfrageAlt) { welt.timestep = 0; welt.step(); welt.timestep = TAKT; abfrageAlt = false; } // Szenen-Abfrage auffrischen, nichts bewegt sich
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    let filter;
    if (nurZimmer) {
      const greifbar = new Set(); for (const k of koerper) greifbar.add(k.body.handle);
      filter = (c) => { const b = c.parent(); return !b || !greifbar.has(b.handle); };
    }
    const hit = welt.castRay(ray, max, true, undefined, undefined, undefined, undefined, filter);
    if (!hit) return null;
    const toi = hit.timeOfImpact ?? hit.toi;
    const o = besitzer.get(hit.collider.handle);
    return { abstand: toi, punkt: new THREE.Vector3(origin.x + dir.x * toi, origin.y + dir.y * toi, origin.z + dir.z * toi),
      label: o ? (o.raum ? o.raum.label : 'koerper') : null };
  }

  function status() {
    let schlafen = 0; for (const k of koerper) if (k.body.isSleeping()) schlafen++;
    const labels = {}; for (const e of zimmer.values()) labels[e.label] = (labels[e.label] || 0) + 1;
    return { modus, zeitlupe: zeitlupeAn, g: gJetzt, zeitfaktor: fJetzt, kollider: zimmer.size, ersatzBoden: !bodenEcht, bodenY: bodenBody.translation().y + 0.5, koerper: koerper.size, schlafen, labels };
  }

  return {
    RAPIER, welt, koerper, zimmer, TAKT,
    raumAusFrame, zimmerAktualisieren: raumAusFrame, raumAusDaten,
    neuerKoerper, neueGroesse, entferne,
    halten, bewegeGehalten: setzeZiel, setzeZiel, loslassen: wirf, wirf, einfrieren: setzeKinematisch, setzeKinematisch, setzePose,
    schwerkraft, zeitlupe, onKontakt: an(kontaktCbs), onRuhe: an(ruheCbs),
    schritt, strahl, status,
    setzeErsatzBoden, hatErsatzBoden: () => !bodenEcht, bodenHoehe: () => (bodenEcht ? echterBodenY : ersatzY),
  };
}
