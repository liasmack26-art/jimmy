/**
 * One-Euro-Filter (Casiez et al. 2012) für Handtracking: glättet Zittern bei ruhiger Hand stark,
 * folgt schnellen Bewegungen fast ohne Nachlauf (Grenzfrequenz steigt mit der Geschwindigkeit).
 * Rein, ohne Browser, in node testbar.
 *
 * Öffentliche API
 *   FILTER_STANDARD                      – Standardwerte {minCutoff, beta, dCutoff, vRausch, lueckeMs}
 *   FILTER_GRIFF, FILTER_GRIFF_QUAT      – ruhigere Werte für Griffpose/Pinch-Punkt (gegriffene Objekte)
 *   erstelleTotbandVec3/Quat             – Ruhe-Anker hinter dem Filter (s. unten)
 *   erstelleOneEuro(opt?)                → { filter(x:number, t:ms):number, reset(), wert:number|null }
 *   erstelleOneEuroVec3(opt?)            → { filter(v:Vector3, t:ms, out?:Vector3):Vector3, reset(), wert:Vector3|null }
 *   erstelleOneEuroQuat(opt?)            → { filter(q:Quaternion, t:ms, out?:Quaternion):Quaternion, reset(), wert:Quaternion|null }
 *   opt.lueckeMs (Standard 300): Lücke zwischen zwei Samples, ab der der Filter neu startet
 *   (z. B. nach Tracking-Verlust, damit nichts von der alten Position „hinterherschleift“).
 *
 * Nutzung im Zusammenbau (pro Hand und Gelenk ein Filter, t = performance.now()):
 *   const f = erstelleOneEuroVec3();
 *   const pose = frame.getJointPose(xrHand.get('index-finger-tip'), refSpace);
 *   if (pose) { v.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
 *               const glatt = f.filter(v, t); }
 */
import * as THREE from 'three';

/** Standardwerte, abgestimmt auf Quest-3-Handtracking (~±3 mm Rauschen, 60–90 Hz). */
export const FILTER_STANDARD = {
  /** Grenzfrequenz bei Stillstand (Hz). Kleiner = ruhiger, aber träger beim Losgehen. */
  minCutoff: 1.0,
  /** Zuwachs der Grenzfrequenz pro m/s (bzw. rad/s). Groß = wenig Nachlauf bei schneller Hand. */
  beta: 18,
  /** Grenzfrequenz für die Geschwindigkeitsschätzung (Hz). */
  dCutoff: 2.0,
  /** Ab dieser Lücke (ms) zwischen zwei Samples wird der Filter zurückgesetzt. */
  lueckeMs: 300,
  /** „Rausch-Geschwindigkeit“ (m/s bzw. rad/s): so viel geschätzte Geschwindigkeit stammt typisch nur vom
   *  Zittern und erhöht die Grenzfrequenz NICHT (sonst macht das Zittern den Filter selbst durchlässig). */
  vRausch: 0,
};

/** Ruhiger eingestellt für alles, woran gegriffene Objekte hängen (Griffpose, Pinch-Punkt). */
export const FILTER_GRIFF = { minCutoff: 0.5, beta: 18, dCutoff: 1.0, vRausch: 0.06 };
/** Dasselbe für die Griff-Orientierung (Geschwindigkeit in rad/s). */
export const FILTER_GRIFF_QUAT = { minCutoff: 0.4, beta: 1.5, dCutoff: 1.0, vRausch: 0.5 };

// dt für die Glättung nach oben begrenzt: nach einem kurzen Tracking-Aussetzer soll ein einzelnes
// verrauschtes Sample nicht mit großem Gewicht durchschlagen.
const DT_MAX_S = 1 / 45;
const alphaVon = (cutoff, dtS) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / Math.min(dtS, DT_MAX_S));
};

/** Skalarer One-Euro-Filter. */
export function erstelleOneEuro(opt = {}) {
  const o = { ...FILTER_STANDARD, ...opt };
  let x = null, dx = 0, tAlt = 0;
  const api = {
    get wert() { return x; },
    reset() { x = null; dx = 0; },
    filter(wert, t) {
      const dtMs = t - tAlt;
      if (x === null || dtMs <= 0 || dtMs > o.lueckeMs) {
        if (x === null || dtMs > o.lueckeMs || dtMs < 0) { x = wert; dx = 0; }
        tAlt = t; return x;
      }
      const dtS = dtMs / 1000;
      const roh = (wert - x) / dtS;
      dx += alphaVon(o.dCutoff, dtS) * (roh - dx);
      const cutoff = o.minCutoff + o.beta * Math.max(0, Math.abs(dx) - o.vRausch);
      x += alphaVon(cutoff, dtS) * (wert - x);
      tAlt = t;
      return x;
    },
  };
  return api;
}

/** One-Euro für THREE.Vector3 (Geschwindigkeit = Betrag des Vektors, alle Achsen gleich stark geglättet). */
export function erstelleOneEuroVec3(opt = {}) {
  const o = { ...FILTER_STANDARD, ...opt };
  let x = null, n = 0; const dx = new THREE.Vector3(); const roh = new THREE.Vector3(); let tAlt = 0;
  return {
    get wert() { return x; },
    reset() { x = null; dx.set(0, 0, 0); },
    filter(v, t, out = new THREE.Vector3()) {
      const dtMs = t - tAlt;
      if (x === null || dtMs > o.lueckeMs || dtMs < 0) {
        x = v.clone(); dx.set(0, 0, 0); tAlt = t; n = 1; return out.copy(x);
      }
      n++;
      if (dtMs === 0) return out.copy(x);
      const dtS = dtMs / 1000;
      roh.subVectors(v, x).divideScalar(dtS);
      dx.lerp(roh, alphaVon(o.dCutoff, dtS));
      const cutoff = o.minCutoff + o.beta * Math.max(0, dx.length() - o.vRausch);
      // Einschwingen: anfangs mindestens gleitender Mittelwert (1/n), damit das erste verrauschte Sample nicht lange nachwirkt
      x.lerp(v, Math.max(alphaVon(cutoff, dtS), 1 / n));
      tAlt = t;
      return out.copy(x);
    },
  };
}

/** One-Euro für Quaternionen (Slerp, Geschwindigkeit = Winkelgeschwindigkeit in rad/s). */
export function erstelleOneEuroQuat(opt = {}) {
  // Winkel: 1 rad/s Drehung entspricht grob 0,1 m/s an der Fingerspitze → beta kleiner skalieren
  const o = { ...FILTER_STANDARD, minCutoff: 0.6, beta: 1.5, ...opt };
  let x = null, n = 0; let dw = 0; let tAlt = 0;
  return {
    get wert() { return x; },
    reset() { x = null; dw = 0; },
    filter(q, t, out = new THREE.Quaternion()) {
      const dtMs = t - tAlt;
      if (x === null || dtMs > o.lueckeMs || dtMs < 0) {
        x = q.clone(); dw = 0; tAlt = t; n = 1; return out.copy(x);
      }
      n++;
      if (dtMs === 0) return out.copy(x);
      const dtS = dtMs / 1000;
      const winkel = x.angleTo(q);
      dw += alphaVon(o.dCutoff, dtS) * (winkel / dtS - dw);
      const cutoff = o.minCutoff + o.beta * Math.max(0, Math.abs(dw) - o.vRausch);
      x.slerp(q, Math.max(alphaVon(cutoff, dtS), 1 / n));
      tAlt = t;
      return out.copy(x);
    },
  };
}

/**
 * Totband („Ruhe-Anker“) hinter dem One-Euro-Filter. Die ersten ~0,45 s nach (Neu-)Start ist der Anker der
 * Mittelwert der Eingabe (Einschwingen), danach steht er EXAKT still, solange die Eingabe innerhalb `radius`
 * bleibt. Verlässt sie den Radius, wird der Anker sofort mitgezogen (Abstand = radius) → bei echter Bewegung
 * kein Zeit-Nachlauf, nur ~radius räumlicher Versatz. Optional zieht `tau` (s) den Anker innen langsam nach.
 *   erstelleTotbandVec3(radius=0.0025, tau=∞) → { filter(v:Vector3, t:ms, out?) → Vector3, reset(), wert }
 *   erstelleTotbandQuat(winkel=0.8°, tau=∞)   → { filter(q:Quaternion, t:ms, out?) → Quaternion, reset(), wert }
 */
const EINSCHWING_N = 40; // die ersten ~0,45 s (bei 90 Hz) ist der Anker der Mittelwert der Eingabe
const zugVon = (tAlt, t, tau, n) => {
  const dtS = Math.max(0, Math.min(0.05, (t - tAlt) / 1000));
  const zug = Number.isFinite(tau) ? 1 - Math.exp(-dtS / tau) : 0;
  return n <= EINSCHWING_N ? Math.max(zug, 1 / n) : zug;
};

export function erstelleTotbandVec3(radius = 0.0025, tau = Infinity) {
  let a = null, tAlt = 0, n = 0; const d = new THREE.Vector3();
  return {
    get wert() { return a; },
    reset() { a = null; },
    filter(v, t, out = new THREE.Vector3()) {
      if (!a) { a = v.clone(); tAlt = t; n = 1; return out.copy(a); }
      n++;
      d.subVectors(v, a);
      const l = d.length();
      if (l > radius) a.addScaledVector(d, (l - radius) / l);
      a.lerp(v, zugVon(tAlt, t, tau, n));
      tAlt = t;
      return out.copy(a);
    },
  };
}

export function erstelleTotbandQuat(winkel = 0.8 * Math.PI / 180, tau = Infinity) {
  let a = null, tAlt = 0, n = 0;
  return {
    get wert() { return a; },
    reset() { a = null; },
    filter(q, t, out = new THREE.Quaternion()) {
      if (!a) { a = q.clone(); tAlt = t; n = 1; return out.copy(a); }
      n++;
      const w = a.angleTo(q);
      if (w > winkel) a.slerp(q, (w - winkel) / w);
      a.slerp(q, zugVon(tAlt, t, tau, n));
      tAlt = t;
      return out.copy(a);
    },
  };
}
