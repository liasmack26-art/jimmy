/**
 * Zwei-Hand-Manipulation eines Objekts: Skalieren + Drehen mit Totzonen, Auseinanderreißen (zerlegen),
 * Zusammenführen (zusammensetzen, nur bei zerlegtem Objekt) und Zusammendrücken (knüllen).
 * Wird von greifen.js benutzt, sobald BEIDE Hände dasselbe Objekt nah pinchen. Rein, in node testbar.
 *
 * Öffentliche API
 *   ZWEIHAND_STANDARD – Schwellen (s. unten)
 *   erstelleZweiHand(start, opt?) → { update(pL:Vector3, pR:Vector3, t:ms) → Ergebnis, gesperrt:boolean, d0 }
 *     start = { pL, pR, objP:Vector3, objQ:Quaternion, skala:number, basisSkala?:number, zerlegt?:boolean, zerlegbar?:boolean (Std. true), t:ms }
 *     zerlegbar = false (z. B. Würfel, Papierkugel): schnelles Auseinanderziehen löst KEIN „zerlegen“ aus (sonst würde die
 *     Sitzung gesperrt und die Skala auf den Wert von vor 250 ms zurückspringen) – es wird einfach weiter skaliert.
 *     Ergebnis = { p:Vector3, q:Quaternion, skala:number, skaliert:boolean, gedreht:boolean,
 *                  ereignis: null | {typ:'zerlegen'|'zusammensetzen'|'knuellen', skala} }
 *     Nach einem Ereignis ist die Sitzung „gesperrt“: das Objekt folgt nur noch der Mitte (kein Skalieren/Drehen),
 *     die Skala wird auf den Wert vor der schnellen Bewegung zurückgesetzt.
 *
 * Nutzung (normal über greifen.js): bei Zwei-Hand-Start
 *   const zh = erstelleZweiHand({ pL, pR, objP, objQ, skala: obj.skala, t });
 *   jedes Frame: const r = zh.update(pinchPunktLinks, pinchPunktRechts, t); obj.setze(r.p, r.q, r.skala);
 */
import * as THREE from 'three';

export const ZWEIHAND_STANDARD = {
  skalaTotzone: 0.08,     // ±8 % Abstandsänderung ändern die Größe NICHT (Zittern, unruhige Hände)
  drehTotzone: 6 * Math.PI / 180, // erst ab 6° Drehung der Hand-Achse wird gedreht
  skalaSpiel: 0.004,      // „Spiel“ (Totband) auf dem Hand-Abstand auch NACH dem Skalieren: ±4 mm Zittern ändern die Größe nicht
  drehSpiel: 2.5 * Math.PI / 180, // dasselbe für die Hand-Achse (±2,5°) → gehaltenes Objekt wackelt nicht mit dem Zittern
  skalaMin: 0.3,          // × Basisgröße
  skalaMax: 8,
  minAbstand: 0.03,       // Startabstand der Pinch-Punkte wird mindestens so groß angenommen (m)
  reissGeschw: 1.0,       // m/s Auseinander-Geschwindigkeit der Hände für „zerlegen“
  reissWeg: 0.12,         // … und mindestens 12 cm weiter auseinander als beim Start
  reissFensterMs: 100,    // Geschwindigkeit über dieses Fenster gemessen
  zurueckMs: 250,         // bei „zerlegen“: Skala von vor 250 ms wiederherstellen
  zusammenAnteil: 0.5,    // zusammensetzen: Abstand < 50 % des Startabstands …
  zusammenMax: 0.15,      // … und < 15 cm
  knuellAnteil: 0.4,      // knüllen: Abstand < 40 % des Startabstands …
  knuellMax: 0.06,        // … und < 6 cm
};

export function erstelleZweiHand(start, opt = {}) {
  const S = { ...ZWEIHAND_STANDARD, ...opt };
  const basis = start.basisSkala ?? start.skala;
  const d0 = Math.max(S.minAbstand, start.pL.distanceTo(start.pR));
  const dir0 = new THREE.Vector3().subVectors(start.pR, start.pL);
  if (dir0.lengthSq() < 1e-10) dir0.set(1, 0, 0); dir0.normalize();
  const mid0 = new THREE.Vector3().addVectors(start.pL, start.pR).multiplyScalar(0.5);
  const versatz0 = new THREE.Vector3().subVectors(start.objP, mid0); // Objektmitte relativ zur Hand-Mitte
  const q0 = start.objQ.clone();
  const s0 = start.skala;
  const zerlegt = !!start.zerlegt;
  const zerlegbar = start.zerlegbar !== false;
  let gesperrt = false, sperrSkala = s0;
  let sperrRot = new THREE.Quaternion();
  const verlauf = []; // {t, d, skala}
  const qR = new THREE.Quaternion(), dir = new THREE.Vector3(), achse = new THREE.Vector3(), mid = new THREE.Vector3();
  // Spiel-Filter: dEff/dirEff folgen dem echten Wert erst, wenn er mehr als das Spiel abweicht (dann um den Überschuss)
  let dEff = d0;
  const dirEff = dir0.clone(), qSpiel = new THREE.Quaternion();
  const erg = { p: new THREE.Vector3(), q: new THREE.Quaternion(), skala: s0, skaliert: false, gedreht: false, ereignis: null };

  const skalaAus = (d) => {
    const r = d / d0;
    let rEff = 1;
    if (r > 1 + S.skalaTotzone) rEff = r / (1 + S.skalaTotzone);
    else if (r < 1 - S.skalaTotzone) rEff = r / (1 - S.skalaTotzone);
    if (rEff === 1) return s0; // exakt unverändert in der Totzone
    return Math.min(S.skalaMax * basis, Math.max(S.skalaMin * basis, s0 * rEff));
  };
  const drehungAus = (out) => {
    const w = Math.acos(Math.max(-1, Math.min(1, dir0.dot(dirEff))));
    if (w <= S.drehTotzone) return out.identity();
    achse.crossVectors(dir0, dirEff);
    if (achse.lengthSq() < 1e-12) return out.identity();
    return out.setFromAxisAngle(achse.normalize(), w - S.drehTotzone);
  };
  const wertVor = (t, ms) => {
    let s = s0;
    for (const e of verlauf) { if (e.t <= t - ms) s = e.skala; else break; }
    return s;
  };

  return {
    get gesperrt() { return gesperrt; },
    get d0() { return d0; },
    update(pL, pR, t) {
      erg.ereignis = null;
      const d = pL.distanceTo(pR);
      mid.addVectors(pL, pR).multiplyScalar(0.5);
      dir.subVectors(pR, pL); if (dir.lengthSq() < 1e-10) dir.copy(dir0); dir.normalize();
      if (d > dEff + S.skalaSpiel) dEff = d - S.skalaSpiel; else if (d < dEff - S.skalaSpiel) dEff = d + S.skalaSpiel;
      const wSpiel = Math.acos(Math.max(-1, Math.min(1, dirEff.dot(dir))));
      if (wSpiel > S.drehSpiel) {
        achse.crossVectors(dirEff, dir);
        if (achse.lengthSq() > 1e-12) { qSpiel.setFromAxisAngle(achse.normalize(), wSpiel - S.drehSpiel); dirEff.applyQuaternion(qSpiel).normalize(); }
        else dirEff.copy(dir);
      }

      let skala = s0;
      if (gesperrt) { skala = sperrSkala; qR.copy(sperrRot); }
      else {
        skala = zerlegt ? s0 : skalaAus(dEff);
        drehungAus(qR);
      }

      // Ereignisse (nur einmal pro Sitzung)
      if (!gesperrt) {
        verlauf.push({ t, d, skala });
        while (verlauf.length && verlauf[0].t < t - 1000) verlauf.shift();
        let alt = null;
        for (const e of verlauf) if (e.t >= t - S.reissFensterMs) { alt = e; break; }
        const geschw = alt && t > alt.t ? (d - alt.d) / ((t - alt.t) / 1000) : 0;
        let typ = null, neueSkala = skala;
        if (!zerlegt && zerlegbar && geschw > S.reissGeschw && d - d0 > S.reissWeg) { typ = 'zerlegen'; neueSkala = wertVor(t, S.zurueckMs); }
        else if (zerlegt && d < S.zusammenAnteil * d0 && d < S.zusammenMax) { typ = 'zusammensetzen'; }
        else if (!zerlegt && d < S.knuellAnteil * d0 && d < S.knuellMax) { typ = 'knuellen'; neueSkala = s0; }
        if (typ) {
          gesperrt = true; sperrSkala = neueSkala; sperrRot = qR.clone(); skala = neueSkala;
          erg.ereignis = { typ, skala: neueSkala };
        }
      }

      erg.skala = skala;
      erg.skaliert = skala !== s0;
      erg.gedreht = !(qR.x === 0 && qR.y === 0 && qR.z === 0);
      erg.q.copy(qR).multiply(q0);
      erg.p.copy(versatz0).multiplyScalar(skala / s0).applyQuaternion(qR).add(mid);
      return erg;
    },
  };
}
