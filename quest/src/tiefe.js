/**
 * tiefe.js – XR-Sitzungsoptionen mit gestuftem Fallback + optionales Depth-Sensing (Tiefenpunkte für den Raum-Scan).
 * Läuft in Node (keine Browser-Globals beim Import).
 *
 * Stand Quest-Browser (Recherche 2026-12, siehe PLAN-OBJEKTE.md): 'depth-sensing' gibt es auf Quest 3/3S, aber nur
 * 'gpu-optimized' (Tiefe als WebGL-Textur-Array, uint16). 'cpu-optimized' bietet der Quest-Browser nicht an → Punkte
 * holen wir per gedrosseltem readPixels aus der Textur (experimentell, schaltet sich bei Fehler selbst ab).
 * 'camera-access' (Rohkamera) lehnt der Quest-Browser ab („not supported for mode: immersive-ar“) → nur auf Wunsch (mitKamera).
 * Achtung: Der Fehlschlag im Quest-Log vom 2026-12-07 20:44 war „The requested session requires user activation“,
 * also KEIN Feature-Problem: requestSession muss direkt im Klick-Handler laufen (kein await davor, z. B. isSessionSupported
 * vorher cachen). Bei diesem Fehler probiert starteSitzung keine weitere Stufe, sondern wirft mit fehler.brauchtKlick = true.
 *
 * Öffentliche API:
 *   BASIS_FEATURES, DEPTH_OPTIONEN, STUFEN
 *   sitzungsOptionen(stufe = 0, {mitKamera=false}) → {requiredFeatures, optionalFeatures, depthSensing?}   // 0 voll, 1 ohne depth/camera, 2 minimal
 *   starteSitzung(xr, modus, {log, speicher, mitKamera}) → Promise<{session, stufe, name}>
 *       probiert Stufe 0→1→2 (Start bei zuletzt erfolgreicher Stufe, max. 1 Tag gemerkt); wirft bei Klick-Fehler sofort.
 *   tiefeInfo(session) → {aktiv, nutzung, format}
 *   tiefeZuPunkten({tiefe(u,v)→m|null, projektion:Float32Array(16), ansicht:Float32Array(16)}, raster=[24,18]) → number[] (xyz, Ref-Raum)
 *   erstelleTiefe({log, rasterM=0.04, maxPunkte=60000, intervall=1500}) → tiefe
 *       tiefe.start(session)  tiefe.update(frame, refSpace, t(ms), {gl, binding})  // binding = new XRWebGLBinding(session, gl)
 *       tiefe.punkte() → Float32Array (xyz, je Voxel 4 cm ein Punkt)   tiefe.anzahl   tiefe.status()   tiefe.leeren()
 *
 * Zusammenbau (F):
 *   import { starteSitzung, erstelleTiefe } from './tiefe.js';
 *   btn.onclick = async () => {                       // requestSession direkt im Klick, nichts davor awaiten!
 *     try { const { session, name } = await starteSitzung(navigator.xr, 'immersive-ar', { log, speicher: localStorage }); … }
 *     catch (e) { if (e.brauchtKlick) zeigeKnopf('Nochmal tippen'); }
 *   };
 *   const tiefe = erstelleTiefe({ log }); tiefe.start(session);
 *   const binding = tiefe.status().aktiv && typeof XRWebGLBinding !== 'undefined' ? new XRWebGLBinding(session, renderer.getContext()) : null;
 *   // Schleife (vor dem Rendern): tiefe.update(frame, ref, performance.now(), { gl: renderer.getContext(), binding });
 *   // Scan: raum.sendeScan(api, { tiefenpunkte: tiefe.punkte() });
 */
import * as THREE from 'three';

export const BASIS_FEATURES = ['hand-tracking', 'plane-detection', 'mesh-detection', 'anchors', 'hit-test'];
// Nur gültige Enum-Werte (unbekannte Werte würden requestSession mit TypeError scheitern lassen)
export const DEPTH_OPTIONEN = { usagePreference: ['cpu-optimized', 'gpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] };
export const STUFEN = ['voll', 'ohne-tiefe', 'minimal'];
const STUFE_MERKER = 'jimmy-quest-sitzungsstufe';

export function sitzungsOptionen(stufe = 0, { mitKamera = false } = {}) {
  if (stufe <= 0) {
    const opt = ['depth-sensing', ...BASIS_FEATURES];
    if (mitKamera) opt.push('camera-access');
    return { requiredFeatures: ['local-floor'], optionalFeatures: opt, depthSensing: { ...DEPTH_OPTIONEN, usagePreference: [...DEPTH_OPTIONEN.usagePreference], dataFormatPreference: [...DEPTH_OPTIONEN.dataFormatPreference] } };
  }
  if (stufe === 1) return { requiredFeatures: ['local-floor'], optionalFeatures: [...BASIS_FEATURES] };
  return { requiredFeatures: ['local-floor'], optionalFeatures: ['hand-tracking'] };
}

const istKlickFehler = (e) => !!e && (e.name === 'SecurityError' || e.name === 'NotAllowedError' || /user activation|user gesture/i.test(String(e.message)));
const istBelegt = (e) => !!e && (e.name === 'InvalidStateError' || /already|active session/i.test(String(e.message)));

export async function starteSitzung(xr, modus, { log = () => {}, speicher = null, mitKamera = false } = {}) {
  if (!xr) throw new Error('WebXR fehlt (kein navigator.xr)');
  let start = 0;
  try {
    const m = speicher && JSON.parse(speicher.getItem(STUFE_MERKER) || 'null');
    if (m && Date.now() - m.zeit < 86400000 && m.stufe > 0 && m.stufe < STUFEN.length) start = m.stufe;
  } catch (e) { /* egal */ }
  let letzterFehler = null;
  for (let stufe = start; stufe < STUFEN.length; stufe++) {
    try {
      const session = await xr.requestSession(modus, sitzungsOptionen(stufe, { mitKamera }));
      try { if (speicher) speicher.setItem(STUFE_MERKER, JSON.stringify({ stufe, zeit: Date.now() })); } catch (e) { /* egal */ }
      if (stufe > 0) log('warn', 'XR: Sitzung mit Fallback-Stufe ' + STUFEN[stufe], { vorher: letzterFehler && String(letzterFehler.message).slice(0, 200) });
      return { session, stufe, name: STUFEN[stufe] };
    } catch (e) {
      letzterFehler = e;
      if (istKlickFehler(e) || istBelegt(e)) { if (istKlickFehler(e)) e.brauchtKlick = true; throw e; }
      log('warn', 'XR: requestSession Stufe ' + STUFEN[stufe] + ' fehlgeschlagen', { name: e && e.name, fehler: String(e && e.message).slice(0, 200) });
    }
  }
  throw letzterFehler || new Error('XR-Sitzung nicht möglich');
}

export function tiefeInfo(session) {
  const f = session && session.enabledFeatures ? [...session.enabledFeatures] : [];
  let nutzung = null, format = null;
  try { nutzung = session.depthUsage || null; format = session.depthDataFormat || null; } catch (e) { /* nicht aktiv → wirft */ }
  return { aktiv: f.includes('depth-sensing') && !!nutzung, nutzung, format };
}

// ---------- reine Mathematik (testbar) ----------
const mInv = new THREE.Matrix4(), mView = new THREE.Matrix4(), v4 = new THREE.Vector4(), v3 = new THREE.Vector3();
/** u,v ∈ [0,1] „normalized view coordinates“ (0,0 = oben links). tiefe(u,v) = Meter entlang −z der Ansicht. */
export function tiefeZuPunkten({ tiefe, projektion, ansicht }, raster = [24, 18], minM = 0.2, maxM = 6) {
  mInv.fromArray(projektion).invert(); mView.fromArray(ansicht);
  const aus = [];
  const [nx, ny] = raster;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const u = (i + 0.5) / nx, v = (j + 0.5) / ny;
    const d = tiefe(u, v);
    if (!(d > minM && d < maxM)) continue;
    v4.set(u * 2 - 1, 1 - v * 2, 1, 1).applyMatrix4(mInv);
    v3.set(v4.x / v4.w, v4.y / v4.w, v4.z / v4.w);
    if (v3.z >= 0) continue;
    v3.multiplyScalar(d / -v3.z).applyMatrix4(mView);
    aus.push(v3.x, v3.y, v3.z);
  }
  return aus;
}
/** 2D-Punkt (u,v) mit einer 4×4-Matrix (Spaltenform, z. B. normDepthBufferFromNormView.matrix) umrechnen */
export function wendeAn2D(m, u, v) {
  if (!m) return [u, v];
  const x = m[0] * u + m[4] * v + m[12], y = m[1] * u + m[5] * v + m[13], w = m[3] * u + m[7] * v + m[15] || 1;
  return [x / w, y / w];
}

// ---------- Sammler ----------
export function erstelleTiefe({ log = () => {}, rasterM = 0.04, maxPunkte = 60000, intervall = 1500 } = {}) {
  let info = { aktiv: false, nutzung: null, format: null };
  let letzt = -Infinity, gpuKaputt = false, cpuKaputt = false, fehlerGeloggt = false;
  const voxel = new Map();
  let daten = new Float32Array(3 * 4096), n = 0;

  function fuegeHinzu(pts) {
    let neu = 0;
    for (let i = 0; i < pts.length; i += 3) {
      const key = Math.round(pts[i] / rasterM) + ',' + Math.round(pts[i + 1] / rasterM) + ',' + Math.round(pts[i + 2] / rasterM);
      const idx = voxel.get(key);
      if (idx !== undefined) {          // gleitender Mittelwert im Voxel
        daten[idx] = (daten[idx] * 3 + pts[i]) / 4; daten[idx + 1] = (daten[idx + 1] * 3 + pts[i + 1]) / 4; daten[idx + 2] = (daten[idx + 2] * 3 + pts[i + 2]) / 4;
        continue;
      }
      if (n >= maxPunkte) break;
      if ((n + 1) * 3 > daten.length) { const g = new Float32Array(Math.min(daten.length * 2, maxPunkte * 3)); g.set(daten); daten = g; }
      voxel.set(key, n * 3); daten.set([pts[i], pts[i + 1], pts[i + 2]], n * 3); n++; neu++;
    }
    return neu;
  }

  function einmalFehler(was, e) {
    if (fehlerGeloggt) return; fehlerGeloggt = true;
    log('warn', 'Tiefe: ' + was + ' geht nicht, abgeschaltet', { fehler: String(e && e.message || e).slice(0, 200) });
  }

  // GPU-Weg (Quest): Tiefentextur gedrosselt per readPixels lesen. Experimentell, GL-Zustand wird wiederhergestellt.
  let fb = null;
  function leseGpu(gl, dInfo) {
    const alt = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    if (!fb) fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    try {
      if (dInfo.textureType === 'texture-array') gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, dInfo.texture, 0, dInfo.imageIndex || 0);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dInfo.texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer unvollständig');
      const fmt = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT), typ = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
      const w = dInfo.width, h = dInfo.height;
      const kanaele = { [gl.RED]: 1, [gl.RG]: 2, [gl.RGBA]: 4, [gl.RED_INTEGER]: 1, [gl.RG_INTEGER]: 2, [gl.RGBA_INTEGER]: 4 }[fmt];
      if (!kanaele) throw new Error('Leseformat ' + fmt);
      const Arr = typ === gl.FLOAT ? Float32Array : typ === gl.UNSIGNED_SHORT ? Uint16Array : typ === gl.UNSIGNED_INT ? Uint32Array : Uint8Array;
      const buf = new Arr(w * h * kanaele);
      gl.readPixels(0, 0, w, h, fmt, typ, buf);
      const roh = (x, y) => {
        const i = (y * w + x) * kanaele;
        if (Arr === Uint8Array) return kanaele >= 2 ? buf[i] + buf[i + 1] * 256 : buf[i]; // luminance-alpha: lo/hi
        return buf[i];
      };
      return roh;
    } finally {
      try {
        if (dInfo.textureType === 'texture-array') gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
        else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      } catch (e) { /* egal */ }
      gl.bindFramebuffer(gl.FRAMEBUFFER, alt);
    }
  }

  const tiefe = {
    get anzahl() { return n; },
    start(session) { info = tiefeInfo(session); letzt = -Infinity; log('info', 'Tiefe: ' + (info.aktiv ? 'aktiv' : 'nicht verfügbar'), info); return info; },
    update(frame, ref, t, { gl = null, binding = null } = {}) {
      if (!info.aktiv || t - letzt < intervall || n >= maxPunkte) return 0;
      letzt = t;
      const pose = frame.getViewerPose && frame.getViewerPose(ref);
      const view = pose && pose.views && pose.views[0];
      if (!view) return 0;
      let tiefeFn = null;
      try {
        if (info.nutzung === 'cpu-optimized' && !cpuKaputt) {
          const d = frame.getDepthInformation(view);
          if (d) tiefeFn = (u, v) => d.getDepthInMeters(u, v);
        } else if (info.nutzung === 'gpu-optimized' && !gpuKaputt && gl && binding) {
          const d = binding.getDepthInformation(view);
          if (d) {
            const roh = leseGpu(gl, d), m = d.normDepthBufferFromNormView && d.normDepthBufferFromNormView.matrix;
            const s = d.rawValueToMeters || 0.001;
            tiefeFn = (u, v) => {
              const [a, b] = wendeAn2D(m, u, v);
              if (a < 0 || a > 1 || b < 0 || b > 1) return null;
              return roh(Math.min(d.width - 1, Math.floor(a * d.width)), Math.min(d.height - 1, Math.floor(b * d.height))) * s;
            };
          }
        }
      } catch (e) {
        if (info.nutzung === 'cpu-optimized') cpuKaputt = true; else gpuKaputt = true;
        einmalFehler(info.nutzung, e);
        return 0;
      }
      if (!tiefeFn) return 0;
      const pts = tiefeZuPunkten({ tiefe: tiefeFn, projektion: view.projectionMatrix, ansicht: view.transform.matrix });
      return fuegeHinzu(pts);
    },
    punkte: () => daten.slice(0, n * 3),
    leeren() { voxel.clear(); n = 0; },
    status: () => ({ ...info, punkte: n, gpuKaputt, cpuKaputt }),
    _fuegeHinzu: fuegeHinzu,
  };
  return tiefe;
}
