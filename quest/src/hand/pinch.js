/**
 * Schalter mit Hysterese + Haltezeit + Konfidenz (gegen Flackern) und darauf aufbauend der Pinch.
 * Rein, ohne Browser, in node testbar.
 *
 * Öffentliche API
 *   erstelleSchalter(opt)  → { update(wert:number|null, t:ms, {konfidenz=1, erlaubt=true}?) → Zustand, reset(), aktiv }
 *     opt = { an, aus, richtung:'unter'|'ueber', haltAn:ms, haltAus:ms, aussetzerMax:ms, minKonfidenz, toleranz }
 *     'unter': an, wenn wert < an (z. B. Abstand); 'ueber': an, wenn wert > an (z. B. Skalarprodukt).
 *     Zustand = { aktiv, start, ende, fortschritt:0..1, kandidatSeit:ms|null, endeSeit:ms|null, verloren:boolean }
 *       start/ende sind nur im Frame des Wechsels true. endeSeit = Zeitpunkt, an dem das Loslassen
 *       begann (für die Wurfgeschwindigkeit ohne Verzögerung durch die Haltezeit).
 *     wert = null oder konfidenz < minKonfidenz → Aussetzer: Zustand wird gehalten; dauert er länger als
 *       aussetzerMax, endet ein aktiver Schalter (verloren = true).
 *     erlaubt = false → ein inaktiver Schalter kann nicht starten (laufender Kandidat wird verworfen).
 *   erstellePinch(opt?)    → Schalter mit den Pinch-Standardwerten PINCH_STANDARD (opt überschreibt einzelne Werte)
 *   PINCH_STANDARD, MITTEL_STANDARD – Standardwerte Daumen–Zeige bzw. Daumen–Mittel (Meter / ms)
 *
 * Nutzung im Zusammenbau:
 *   const p = erstellePinch();
 *   const d = daumenTip.distanceTo(zeigeTip);              // aus frame.getJointPose(...) je Gelenk
 *   const z = p.update(trackt ? d : null, performance.now());
 *   if (z.start) …greifen…; if (z.ende) …loslassen…; ring.fortschritt = z.fortschritt;
 */

/** Daumen–Zeigefinger (Abstand der Gelenkmittelpunkte 'thumb-tip'↔'index-finger-tip', Meter). */
export const PINCH_STANDARD = {
  richtung: 'unter',
  an: 0.015,          // Pinch beginnt unter 1,5 cm (Fingerkuppen berühren sich)
  aus: 0.035,         // endet erst über 3,5 cm → breite Hysterese gegen Flackern
  haltAn: 50,         // so lange muss der Abstand unter „an“ bleiben (ms)
  haltAus: 50,        // so lange über „aus“, bevor losgelassen wird (ms)
  toleranz: 0.003,    // Kandidat wird erst verworfen, wenn der Wert 3 mm über „an“ (bzw. unter „aus“) geht
  aussetzerMax: 200,  // Tracking-Aussetzer bis 200 ms überbrücken (Zustand halten)
  minKonfidenz: 0.5,
};

/** Daumen–Mittelfinger = mit Jimmy reden. Strenger + längere Haltezeit, damit kein Zeige-Pinch verwechselt wird. */
export const MITTEL_STANDARD = {
  richtung: 'unter',
  an: 0.014,
  aus: 0.035,
  haltAn: 150,
  haltAus: 120,
  toleranz: 0.002,
  aussetzerMax: 250,
  minKonfidenz: 0.5,
};

export function erstelleSchalter(opt) {
  const o = { haltAn: 0, haltAus: 0, aussetzerMax: 200, minKonfidenz: 0.5, toleranz: 0, richtung: 'unter', ...opt };
  const unter = o.richtung === 'unter';
  const istAn = (w) => (unter ? w < o.an : w > o.an);
  const istAus = (w) => (unter ? w > o.aus : w < o.aus);
  // Kandidat verwerfen erst mit etwas Abstand zur Schwelle (Rauschen an der Schwelle)
  const verwirftAn = (w) => (unter ? w > o.an + o.toleranz : w < o.an - o.toleranz);
  const verwirftAus = (w) => (unter ? w < o.aus - o.toleranz : w > o.aus + o.toleranz);
  const fortschrittVon = (w) => {
    const f = unter ? (o.aus - w) / (o.aus - o.an) : (w - o.aus) / (o.an - o.aus);
    return Math.max(0, Math.min(1, f));
  };

  let aktiv = false, kandidatSeit = null, endeSeit = null, letzteGueltig = null, fort = 0;
  const z = { aktiv: false, start: false, ende: false, fortschritt: 0, kandidatSeit: null, endeSeit: null, verloren: false };
  const fertig = (start, ende, verloren = false) => {
    z.aktiv = aktiv; z.start = start; z.ende = ende; z.fortschritt = fort;
    z.kandidatSeit = kandidatSeit; z.endeSeit = endeSeit; z.verloren = verloren;
    return z;
  };

  return {
    get aktiv() { return aktiv; },
    reset() { aktiv = false; kandidatSeit = null; endeSeit = null; letzteGueltig = null; fort = 0; },
    update(wert, t, { konfidenz = 1, erlaubt = true } = {}) {
      const gueltig = wert !== null && wert !== undefined && Number.isFinite(wert) && konfidenz >= o.minKonfidenz;
      if (!gueltig) {
        // Aussetzer: nichts ändern, nur bei langem Verlust beenden
        kandidatSeit = null;
        if (aktiv && letzteGueltig !== null && t - letzteGueltig > o.aussetzerMax) {
          aktiv = false; fort = 0; const e = endeSeit ?? letzteGueltig; endeSeit = e;
          const r = fertig(false, true, true); endeSeit = null; return r;
        }
        return fertig(false, false);
      }
      letzteGueltig = t;
      fort = fortschrittVon(wert);
      if (!aktiv) {
        endeSeit = null;
        if (!erlaubt) { kandidatSeit = null; return fertig(false, false); }
        if (istAn(wert)) { if (kandidatSeit === null) kandidatSeit = t; }
        else if (kandidatSeit !== null && verwirftAn(wert)) kandidatSeit = null;
        if (kandidatSeit !== null && t - kandidatSeit >= o.haltAn) {
          aktiv = true; kandidatSeit = null; return fertig(true, false);
        }
        return fertig(false, false);
      }
      kandidatSeit = null;
      if (istAus(wert)) { if (endeSeit === null) endeSeit = t; }
      else if (endeSeit !== null && verwirftAus(wert)) endeSeit = null;
      if (endeSeit !== null && t - endeSeit >= o.haltAus) {
        aktiv = false; const r = fertig(false, true); endeSeit = null; return r;
      }
      return fertig(false, false);
    },
  };
}

/** Pinch (Daumen–Zeige) mit Standardwerten; opt überschreibt einzelne Werte. */
export function erstellePinch(opt = {}) {
  return erstelleSchalter({ ...PINCH_STANDARD, ...opt });
}
