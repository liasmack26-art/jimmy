/**
 * raum.js – Raumdaten der Quest: lesen (XRFrame), Raum-Scan anstoßen, exportieren, an den Pi senden, Boden schätzen.
 * Läuft auch in Node (keine Browser-Globals beim Import; localStorage/api werden übergeben).
 *
 * Öffentliche API:
 *   leseRaumFrame(frame, refSpace) → snapshot
 *       {ebenen?: [{quelle, id, art:'ebene', label, orientierung, p:[x,y,z], q:[x,y,z,w], polygon:[[x,z]…], geaendert}],
 *        meshes?: [{quelle, id, art:'mesh', label, p, q, positionen:Float32Array, indizes:Uint32Array, geaendert}]}
 *       (ebenen/meshes fehlen, wenn das Feature nicht aktiv ist)
 *   exportiereScan(snapshot, {geraet, bodenY, tiefenpunkte?: Float32Array, jetzt?: Date}) → Raum-Scan-JSON (Format STUFE2-SPEC)
 *   scanZuSnapshot(scan) → snapshot (für physik.raumAusDaten, z. B. gespeicherten Raum laden, wenn live nichts da ist)
 *   f32ZuBase64 / base64ZuF32 / u32ZuBase64 / base64ZuU32
 *   erstelleRaum({log, speicher = localStorage|null, geraet = 'Quest 3'}) → raum
 *       raum.update(frame, refSpace, t(ms), session) → snapshot     // jeden Frame oder gedrosselt; stößt ggf. Raum-Scan an
 *       raum.zustand → 'aus'|'warte'|'ok'|'leer'|'scan'|'nicht-moeglich'
 *       raum.hinweis() → {zustand, anzeigen:bool, titel, text}        // für F (HUD)
 *       raum.scanNeu(session) → Promise<bool>                         // Uhr-Menü „Raum neu scannen“ (ignoriert Merker)
 *       raum.sendeScan(api, {erzwingen, tiefenpunkte}) → Promise<Antwort|null>  // PUT room/scan, max. alle 60 s, nur bei wesentlicher Änderung
 *       raum.export(opts) → Scan-JSON | null      raum.info() → {ebenen, meshes, labels}
 *       raum.sitzungStart(t) / raum.sitzungEnde()
 *   erstelleBodenSchaetzer() → {update(kopfY, handYs[]) → y, kalibriere(handY) → y, y}
 *       Fallback ohne Raum: local-floor (y=0) gilt, bis Hände/Kopf es widerlegen (Hand ≥ 15 Aufrufe am Stück unter −3 cm, Kopf > 2,2 m).
 *
 * Zusammenbau (F):
 *   import { erstelleRaum, erstelleBodenSchaetzer } from './raum.js';
 *   const raum = erstelleRaum({ log, speicher: localStorage });  const boden = erstelleBodenSchaetzer();
 *   session.addEventListener('end', () => raum.sitzungEnde());
 *   // Schleife:
 *   const snap = raum.update(frame, ref, performance.now(), session);
 *   physik.raumAusDaten(snap);                                   // statt physik.raumAusFrame (Frame nur einmal lesen)
 *   if (raum.zustand !== 'ok') physik.setzeErsatzBoden(boden.update(kopf.y, [handL?.y, handR?.y]));
 *   hud.raumHinweis(raum.hinweis());
 *   raum.sendeScan(api, { tiefenpunkte: tiefe.punkte() });         // gedrosselt, Promise ignorieren/loggen
 */

export const SCAN_MERKER = 'jimmy-quest-raumscan-angestossen';
const WARTEZEIT = 3000;      // ms nach Sitzungsstart, bevor „keine Raumdaten“ gilt (Meta: 2–3 s)
const SENDE_ABSTAND = 60000; // ms

// ---------- Base64 (Browser + Node, ohne Buffer) ----------
function bytesZuBase64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function base64ZuBytes(b64) {
  const s = atob(b64), u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
export const f32ZuBase64 = (a) => bytesZuBase64(new Uint8Array(Float32Array.from(a).buffer));
export const u32ZuBase64 = (a) => bytesZuBase64(new Uint8Array(Uint32Array.from(a).buffer));
export const base64ZuF32 = (b) => new Float32Array(base64ZuBytes(b).buffer);
export const base64ZuU32 = (b) => new Uint32Array(base64ZuBytes(b).buffer);

// ---------- Frame lesen ----------
const ids = new WeakMap();
let naechsteId = 1;
function idFuer(obj, praefix) {
  if (!obj || typeof obj !== 'object') return praefix + naechsteId++;
  let id = ids.get(obj);
  if (!id) { id = praefix + naechsteId++; ids.set(obj, id); }
  return id;
}
const pq = (pose) => {
  const t = pose.transform, o = t.orientation;
  return { p: [t.position.x, t.position.y, t.position.z], q: [o.x, o.y, o.z, o.w ?? 1] };
};

export function leseRaumFrame(frame, ref) {
  const snap = {};
  const ebenen = frame && frame.detectedPlanes;
  if (ebenen) {
    snap.ebenen = [];
    for (const pl of ebenen) {
      let pose = null;
      try { pose = frame.getPose(pl.planeSpace, ref); } catch (e) { pose = null; }
      if (!pose || !pl.polygon) continue;
      snap.ebenen.push({ quelle: pl, id: idFuer(pl, 'p'), art: 'ebene', label: pl.semanticLabel || null, orientierung: pl.orientation || null,
        ...pq(pose), polygon: Array.from(pl.polygon, (v) => [v.x, v.z]), geaendert: pl.lastChangedTime });
    }
  }
  const meshes = frame && frame.detectedMeshes;
  if (meshes) {
    snap.meshes = [];
    for (const me of meshes) {
      let pose = null;
      try { pose = frame.getPose(me.meshSpace, ref); } catch (e) { pose = null; }
      if (!pose || !me.vertices || !me.indices) continue;
      snap.meshes.push({ quelle: me, id: idFuer(me, 'm'), art: 'mesh', label: me.semanticLabel || null,
        ...pq(pose), positionen: me.vertices, indizes: me.indices, geaendert: me.lastChangedTime });
    }
  }
  return snap;
}

// ---------- Export / Import ----------
export function exportiereScan(snap, opt = {}) {
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const scan = {
    version: 1, frame: 'local-floor', erfasst: (opt.jetzt || new Date()).toISOString(), geraet: opt.geraet || 'Quest 3',
    ebenen: (snap.ebenen || []).map((e) => ({ id: e.id, label: e.label || e.orientierung || 'unbekannt', orientierung: e.orientierung || null,
      pose: { p: e.p.map(r6), q: e.q.map(r6) }, polygon: e.polygon.map(([x, z]) => [r6(x), r6(z)]) })),
    meshes: (snap.meshes || []).map((m) => ({ id: m.id, label: m.label || 'mesh', pose: { p: m.p.map(r6), q: m.q.map(r6) },
      positionen: f32ZuBase64(m.positionen), indizes: u32ZuBase64(m.indizes) })),
    anker: { boden_y: opt.bodenY ?? 0, hinweis: 'Koordinaten im WebXR-Raum local-floor dieser Sitzung (Meter, y oben). Umrechnung ins Zimmer-Frame über anker/Referenzpunkte, sobald vorhanden.' },
  };
  if (opt.tiefenpunkte && opt.tiefenpunkte.length) scan.tiefenpunkte = { anzahl: opt.tiefenpunkte.length / 3, positionen: f32ZuBase64(opt.tiefenpunkte) };
  return scan;
}

export function scanZuSnapshot(scan) {
  return {
    ebenen: (scan.ebenen || []).map((e) => ({ id: 'scan-' + e.id, art: 'ebene', label: e.label, orientierung: e.orientierung,
      p: e.pose.p, q: e.pose.q, polygon: e.polygon, geaendert: 0 })),
    meshes: (scan.meshes || []).map((m) => ({ id: 'scan-' + m.id, art: 'mesh', label: m.label, p: m.pose.p, q: m.pose.q,
      positionen: base64ZuF32(m.positionen), indizes: base64ZuU32(m.indizes), geaendert: 0 })),
  };
}

// Grobe Signatur: Anzahl, Labels, Fläche (dm²), Vertex-Anzahl (/200), Positionen (dm)
function flaeche(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % poly.length]; a += x1 * z2 - x2 * z1; } return Math.abs(a / 2); }
export function scanMass(snap) {
  const e = snap.ebenen || [], m = snap.meshes || [];
  return { ebenen: e.length, meshes: m.length,
    labels: [...e, ...m].map((x) => x.label || x.orientierung || '?').sort().join(','),
    flaeche: e.reduce((s, x) => s + flaeche(x.polygon), 0),
    vertices: m.reduce((s, x) => s + x.positionen.length / 3, 0),
    lage: [...e, ...m].map((x) => x.p) };
}
/** wesentlich = andere Anzahl/Labels, Fläche ±5 %, Vertices ±5 %, oder ein Teil > 10 cm verschoben */
export function wesentlichAnders(a, b) {
  if (!a || !b) return true;
  if (a.ebenen !== b.ebenen || a.meshes !== b.meshes || a.labels !== b.labels) return true;
  if (Math.abs(a.flaeche - b.flaeche) > 0.05 * Math.max(a.flaeche, 0.5)) return true;
  if (Math.abs(a.vertices - b.vertices) > 0.05 * Math.max(a.vertices, 100)) return true;
  for (let i = 0; i < a.lage.length; i++) { const p = a.lage[i], q = b.lage[i]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 0.1) return true; }
  return false;
}

// ---------- Raum-Zustand ----------
export function erstelleRaum({ log = () => {}, speicher = null, geraet = 'Quest 3' } = {}) {
  let t0 = null, letzt = null, angestossenSitzung = false, zuletztGesendet = -Infinity, gesendetMass = null, sendetGerade = false;
  const raum = { zustand: 'aus' };

  const merker = () => { try { return speicher && speicher.getItem(SCAN_MERKER); } catch (e) { return null; } };
  const merke = () => { try { if (speicher) speicher.setItem(SCAN_MERKER, new Date().toISOString()); } catch (e) { /* egal */ } };

  async function stosseAn(session, grund) {
    if (!session || typeof session.initiateRoomCapture !== 'function') { raum.zustand = 'nicht-moeglich'; return false; }
    if (angestossenSitzung) return false;                // Meta: nur einmal pro Sitzung erlaubt
    angestossenSitzung = true; merke();
    raum.zustand = 'scan';
    log('info', 'Raum: Raum-Scan angestoßen (initiateRoomCapture)', { grund });
    try {
      const r = session.initiateRoomCapture();           // Promise (kann laut Bug-Report auch synchron werfen)
      if (r && typeof r.then === 'function') await r;
      return true;
    } catch (e) {
      log('warn', 'Raum: initiateRoomCapture fehlgeschlagen', { fehler: String(e && e.message || e) });
      raum.zustand = 'nicht-moeglich';
      return false;
    }
  }

  raum.sitzungStart = (t) => { t0 = t; angestossenSitzung = false; raum.zustand = 'warte'; };
  raum.sitzungEnde = () => { t0 = null; raum.zustand = 'aus'; };

  raum.update = (frame, ref, t, session) => {
    if (t0 === null) raum.sitzungStart(t);
    const snap = leseRaumFrame(frame, ref);
    const n = (snap.ebenen ? snap.ebenen.length : 0) + (snap.meshes ? snap.meshes.length : 0);
    letzt = snap;
    if (n > 0) { if (raum.zustand !== 'ok') log('info', 'Raum: Raumdaten da', { ebenen: snap.ebenen?.length || 0, meshes: snap.meshes?.length || 0 }); raum.zustand = 'ok'; }
    else if (raum.zustand === 'ok') raum.zustand = 'warte', t0 = t; // kurz leer (z. B. nach Scan): erneut warten
    else if (raum.zustand === 'warte' && t - t0 > WARTEZEIT) {
      const unterstuetzt = !!(snap.ebenen || snap.meshes);
      if (!unterstuetzt) raum.zustand = 'nicht-moeglich';
      else if (!merker() && session && typeof session.initiateRoomCapture === 'function') stosseAn(session, 'keine Raumdaten');
      else raum.zustand = session && typeof session.initiateRoomCapture === 'function' ? 'leer' : 'nicht-moeglich';
      if (raum.zustand !== 'scan') log('info', 'Raum: keine Raumdaten', { zustand: raum.zustand, schonAngestossen: !!merker() });
    }
    return snap;
  };

  raum.scanNeu = (session) => stosseAn(session, 'manuell');

  raum.hinweis = () => {
    switch (raum.zustand) {
      case 'ok': return { zustand: 'ok', anzeigen: false, titel: 'RAUM ERFASST', text: '' };
      case 'warte': return { zustand: 'warte', anzeigen: false, titel: 'SUCHE RAUM', text: 'Raumdaten werden geladen …' };
      case 'scan': return { zustand: 'scan', anzeigen: true, titel: 'RAUM-SCAN', text: 'Schau dich langsam im Zimmer um: Boden, Wände, Tisch, Möbel. Danach bestätigen.' };
      case 'leer': return { zustand: 'leer', anzeigen: true, titel: 'KEIN RAUMMODELL', text: 'Uhr-Menü → Raum neu scannen, oder Quest-Einstellungen → Physischer Raum → Raumeinrichtung. Boden wird bis dahin geschätzt.' };
      case 'nicht-moeglich': return { zustand: 'nicht-moeglich', anzeigen: true, titel: 'KEIN RAUMMODELL', text: 'Quest-Einstellungen → Physischer Raum → Raumeinrichtung machen, dann neu starten. Boden wird geschätzt.' };
      default: return { zustand: 'aus', anzeigen: false, titel: '', text: '' };
    }
  };

  raum.export = (opt = {}) => (letzt && ((letzt.ebenen && letzt.ebenen.length) || (letzt.meshes && letzt.meshes.length)) ? exportiereScan(letzt, { geraet, ...opt }) : null);
  raum.info = () => {
    const labels = {};
    for (const x of [...(letzt?.ebenen || []), ...(letzt?.meshes || [])]) { const l = x.label || x.orientierung || '?'; labels[l] = (labels[l] || 0) + 1; }
    return { ebenen: letzt?.ebenen?.length || 0, meshes: letzt?.meshes?.length || 0, labels };
  };

  raum.sendeScan = async (api, opt = {}) => {
    if (sendetGerade || !letzt) return null;
    const jetzt = opt.jetzt ?? Date.now();
    if (!opt.erzwingen && jetzt - zuletztGesendet < SENDE_ABSTAND) return null;
    const mass = scanMass(letzt);
    if (!mass.ebenen && !mass.meshes) return null;
    if (!opt.erzwingen && !wesentlichAnders(mass, gesendetMass)) return null;
    const scan = raum.export({ tiefenpunkte: opt.tiefenpunkte, bodenY: opt.bodenY });
    if (!scan) return null;
    sendetGerade = true; zuletztGesendet = jetzt;
    try {
      const antwort = await api('room/scan', { method: 'PUT', body: scan });
      gesendetMass = mass;
      log('info', 'Raum: Scan gesendet', { ebenen: mass.ebenen, meshes: mass.meshes, groesse: antwort && antwort.groesse });
      return antwort;
    } catch (e) {
      log('warn', 'Raum: Scan senden fehlgeschlagen', { fehler: String(e && e.message || e) });
      return null;
    } finally { sendetGerade = false; }
  };

  return raum;
}

// ---------- Boden-Schätzung ohne Raumdaten ----------
export function erstelleBodenSchaetzer() {
  // Eine Hand „unter dem Boden“ zählt erst, wenn sie UNTER_MIN Aufrufe am Stück dort war (ein Tracking-Ausreißer von
  // −0,5 m würde sonst den Ersatz-Boden absenken und einen darauf liegenden Würfel fallen lassen). Genommen wird der
  // höchste Wert dieser Strecke (robust gegen einzelne Ausreißer nach unten).
  const UNTER_MIN = 15;
  let y = 0, kopfHoch = null, handMin = Infinity, kalibriert = false, unterN = 0, unterMax = -Infinity;
  const s = {
    get y() { return y; },
    /** kopfY: Kopfhöhe (m, local-floor), handYs: Höhen der getrackten Hände/Fingerspitzen (null erlaubt) */
    update(kopfY, handYs = []) {
      if (Number.isFinite(kopfY)) kopfHoch = kopfHoch === null ? kopfY : Math.max(kopfY, kopfHoch - 0.0002);
      let tiefste = Infinity;
      for (const h of handYs) if (Number.isFinite(h)) tiefste = Math.min(tiefste, h);
      if (tiefste < -0.03) { unterN++; unterMax = Math.max(unterMax, tiefste); if (unterN >= UNTER_MIN) handMin = Math.min(handMin, unterMax); }
      else { unterN = 0; unterMax = -Infinity; }
      if (kalibriert) return y;
      let neu = 0;                                     // local-floor des Systems gilt …
      if (handMin < -0.03) neu = handMin - 0.01;       // … außer eine Hand war unter dem Boden
      else if (kopfHoch !== null && kopfHoch > 2.2) neu = kopfHoch - 1.65; // … oder der Kopf ist unplausibel hoch
      y = neu;
      return y;
    },
    /** Hand flach auf den Boden gelegt → Boden = Handhöhe − 1 cm */
    kalibriere(handY) { if (Number.isFinite(handY)) { y = handY - 0.01; kalibriert = true; } return y; },
  };
  return s;
}
