/**
 * Uhr am linken Handgelenk: Unterarm-Pose (Handgelenk + geschätzter Ellbogen), „Handgelenk zum Gesicht“
 * und Tipp des rechten Zeigefingers auf die Uhr. Rein, ohne Browser, in node testbar.
 *
 * Öffentliche API
 *   UHR_STANDARD                       – Schwellen (Meter / ms / Skalarprodukt), s. unten
 *   handflaechenNormale(gelenke, seite, out?) → Vector3|null  Normale AUS der Handfläche heraus
 *   handRichtung(gelenke, out?)        → Vector3|null  Handgelenk → Mittelfinger-Knöchel (normiert)
 *   unterarmPose(gelenke, seite, kopf?, out?) → null | {
 *       handgelenk:Vector3, ellbogen:Vector3 (geschätzt), richtung:Vector3 (Ellbogen→Handgelenk),
 *       uhrNormale:Vector3 (Handrücken = Zifferblatt), uhrPunkt:Vector3 (Mitte Zifferblatt),
 *       q:Quaternion (lokal +x = Unterarm Richtung Hand, +y = Zifferblatt-Normale), laenge:number }
 *   zumGesichtWert(unterarm, kopf) → -1..1   (1 = Zifferblatt schaut genau zum Kopf, -1 wenn zu weit weg)
 *   erstelleUhrTipp(opt?) → { update({bereit:boolean, uhrPunkt:Vector3|null, finger:Vector3|null}, t:ms)
 *                               → {tipp:boolean, abstand:number, naehe:0..1}, reset() }
 *     bereit = Handgelenk ist zum Gesicht gedreht (mit Hysterese, macht gesten.js).
 *     Nach einem Tipp muss der Finger erst wieder > wegRadius weg, bevor der nächste zählt.
 *
 * gelenke: Map<string,{p:Vector3,q?:Quaternion,r?:number}> mit WebXR-Namen ('wrist','index-finger-phalanx-proximal',…)
 * kopf: {p:Vector3, q:Quaternion} (Viewer-Pose aus frame.getViewerPose(refSpace).transform)
 *
 * Nutzung im Zusammenbau (normalerweise über erstelleHandSystem in gesten.js, das alles aufruft):
 *   const arm = unterarmPose(handLinks.gelenke, 'links', kopf);
 *   if (arm) uhrmenue.setzePose(arm.handgelenk, arm.ellbogen, arm.q);
 */
import * as THREE from 'three';

export const UHR_STANDARD = {
  unterarmLaenge: 0.26,  // Handgelenk–Ellbogen (m), Durchschnitt Jugendliche/Erwachsene
  uhrVersatz: 0.012,     // Zifferblatt liegt ~1,2 cm über der Gelenkmitte (Handrücken)
  uhrZurueck: 0.025,     // … und ~2,5 cm Richtung Ellbogen
  gesichtMaxAbstand: 0.75, // weiter weg vom Kopf zählt nie als „zum Gesicht“
  gesichtAn: 0.72,       // Skalarprodukt Zifferblatt-Normale · Richtung zum Kopf (≈ 44°)
  gesichtAus: 0.5,       // (≈ 60°) Hysterese
  gesichtHaltAn: 150,    // ms
  gesichtHaltAus: 250,   // ms (kurzes Wegdrehen schließt nicht sofort)
  tippRadius: 0.028,     // Zeigefingerspitze näher als 2,8 cm am Zifferblatt = Tipp
  wegRadius: 0.06,       // danach erst wieder > 6 cm weg, bevor der nächste Tipp zählt
  tippPause: 400,        // ms Mindestabstand zwischen zwei Tipps
};

const V = () => new THREE.Vector3();
const pos = (g, n) => { const j = g && g.get(n); return j && j.p ? j.p : null; };

/** Normale aus der Handfläche heraus (rechts: Kreuzprodukt Zeige- × Kleinfinger-Knöchel, links gespiegelt). */
export function handflaechenNormale(gelenke, seite, out = V()) {
  const w = pos(gelenke, 'wrist');
  const i = pos(gelenke, 'index-finger-phalanx-proximal') || pos(gelenke, 'index-finger-metacarpal');
  const k = pos(gelenke, 'pinky-finger-phalanx-proximal') || pos(gelenke, 'pinky-finger-metacarpal');
  if (!w || !i || !k) return null;
  const a = V().subVectors(i, w), b = V().subVectors(k, w);
  out.crossVectors(a, b);
  if (out.lengthSq() < 1e-12) return null;
  out.normalize();
  if (seite === 'links') out.negate();
  return out;
}

/** Richtung Handgelenk → Mittelfinger-Knöchel. */
export function handRichtung(gelenke, out = V()) {
  const w = pos(gelenke, 'wrist');
  const m = pos(gelenke, 'middle-finger-phalanx-proximal') || pos(gelenke, 'middle-finger-metacarpal');
  if (!w || !m) return null;
  out.subVectors(m, w);
  if (out.lengthSq() < 1e-12) return null;
  return out.normalize();
}

/** Unterarm-Pose mit geschätztem Ellbogen. */
export function unterarmPose(gelenke, seite, kopf = null, out = null, S = UHR_STANDARD) {
  const w = pos(gelenke, 'wrist');
  const n = handflaechenNormale(gelenke, seite);
  const hr = handRichtung(gelenke);
  if (!w || !n || !hr) return null;
  const r = out || { handgelenk: V(), ellbogen: V(), richtung: V(), uhrNormale: V(), uhrPunkt: V(), q: new THREE.Quaternion(), laenge: S.unterarmLaenge };
  r.handgelenk.copy(w);
  // Kandidat A: Unterarm in Verlängerung der Hand (gerades Handgelenk)
  const a = V().copy(w).addScaledVector(hr, -S.unterarmLaenge);
  if (kopf) {
    // Kandidat B: Richtung zur geschätzten Schulter (unter/neben dem Kopf)
    const rechts = V(1, 0, 0).applyQuaternion(kopf.q); rechts.y = 0;
    if (rechts.lengthSq() < 1e-6) rechts.set(1, 0, 0); rechts.normalize();
    const schulter = V().copy(kopf.p).add(V(0, -0.24, 0)).addScaledVector(rechts, seite === 'links' ? -0.17 : 0.17);
    const zurSchulter = V().subVectors(schulter, w);
    if (zurSchulter.lengthSq() > 1e-6) {
      const b = V().copy(w).addScaledVector(zurSchulter.normalize(), S.unterarmLaenge);
      a.lerp(b, 0.35);
    }
  }
  r.richtung.subVectors(w, a);
  if (r.richtung.lengthSq() < 1e-9) r.richtung.copy(hr);
  r.richtung.normalize();
  r.ellbogen.copy(w).addScaledVector(r.richtung, -S.unterarmLaenge);
  // Zifferblatt-Normale = Handrücken, senkrecht zum Unterarm gemacht
  r.uhrNormale.copy(n).negate();
  r.uhrNormale.addScaledVector(r.richtung, -r.uhrNormale.dot(r.richtung));
  if (r.uhrNormale.lengthSq() < 1e-9) r.uhrNormale.copy(n).negate();
  r.uhrNormale.normalize();
  r.uhrPunkt.copy(w).addScaledVector(r.uhrNormale, S.uhrVersatz).addScaledVector(r.richtung, -S.uhrZurueck);
  const z = V().crossVectors(r.richtung, r.uhrNormale).normalize();
  r.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r.richtung, r.uhrNormale, z));
  r.laenge = S.unterarmLaenge;
  return r;
}

/** Wie genau schaut das Zifferblatt zum Kopf? (1 = genau, -1 = weg oder zu weit). */
export function zumGesichtWert(unterarm, kopf, S = UHR_STANDARD) {
  if (!unterarm || !kopf) return -1;
  const zumKopf = V().subVectors(kopf.p, unterarm.uhrPunkt);
  const d = zumKopf.length();
  if (d > S.gesichtMaxAbstand || d < 1e-6) return -1;
  return unterarm.uhrNormale.dot(zumKopf.divideScalar(d));
}

/** Tipp-Erkennung rechter Zeigefinger → Zifferblatt. */
export function erstelleUhrTipp(opt = {}) {
  const S = { ...UHR_STANDARD, ...opt };
  let scharf = false, letzterTipp = -Infinity; // erst scharf, wenn der Finger einmal weit weg war
  const erg = { tipp: false, abstand: Infinity, naehe: 0 };
  return {
    reset() { scharf = false; letzterTipp = -Infinity; },
    update({ bereit, uhrPunkt, finger }, t) {
      erg.tipp = false;
      if (!uhrPunkt || !finger) { erg.abstand = Infinity; erg.naehe = 0; return erg; }
      const d = finger.distanceTo(uhrPunkt);
      erg.abstand = d;
      erg.naehe = Math.max(0, Math.min(1, (S.wegRadius - d) / (S.wegRadius - S.tippRadius)));
      if (d > S.wegRadius) scharf = true;
      if (bereit && scharf && d < S.tippRadius && t - letzterTipp >= S.tippPause) {
        erg.tipp = true; scharf = false; letzterTipp = t;
      }
      return erg;
    },
  };
}
