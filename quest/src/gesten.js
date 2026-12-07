// Hand-Gesten aus Fingerspitzen-Abständen (Meter), mit Hysterese. Rein, in node testbar.
// Zeigefinger-Pinch (Daumen+Zeige) = greifen / drücken.
// Mittelfinger-Pinch (Daumen+Mittel) halten = Jimmy hört zu.
export const SCHWELLE = {
  pinchAn: 0.018, pinchAus: 0.035,     // Daumen–Zeige
  mittelAn: 0.02, mittelAus: 0.038,    // Daumen–Mittel
  abstand: 0.012,                      // Mittel-Pinch nur, wenn Zeige deutlich weiter weg ist (keine Faust)
};

export function abstand(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// alt = {pinch, mittel}; dI = Daumen–Zeige, dM = Daumen–Mittel. Gibt neuen Zustand zurück.
export function erkenneGesten(alt, dI, dM, S = SCHWELLE) {
  let pinch = alt.pinch ? dI < S.pinchAus : dI < S.pinchAn;
  let mittel;
  if (alt.mittel) mittel = dM < S.mittelAus;
  else mittel = dM < S.mittelAn && dI > dM + S.abstand && !pinch;
  // Beides gleichzeitig: wer schon läuft, gewinnt; sonst der kleinere Abstand
  if (pinch && mittel) {
    if (alt.mittel && !alt.pinch) pinch = false;
    else if (alt.pinch && !alt.mittel) mittel = false;
    else if (dI <= dM) mittel = false; else pinch = false;
  }
  return { pinch, mittel };
}

// Flanken: aus altem und neuem Zustand Start/Ende ableiten
export function flanken(alt, neu) {
  return {
    pinchStart: neu.pinch && !alt.pinch, pinchEnde: !neu.pinch && alt.pinch,
    mittelStart: neu.mittel && !alt.mittel, mittelEnde: !neu.mittel && alt.mittel,
  };
}

// Doppel-Pinch: zwei kurze Pinches innerhalb fenster ms auf dasselbe Ziel
export function erstelleDoppelPinch(fenster = 450, maxDauer = 350) {
  let letzt = null; // {ziel, ende}
  return {
    // beim Loslassen eines Pinches: dauer = wie lange gehalten, bewegt = ob das Ziel deutlich bewegt wurde
    los(ziel, jetzt, dauer, bewegt) {
      if (dauer > maxDauer || bewegt) { letzt = null; return false; }
      if (letzt && letzt.ziel === ziel && jetzt - letzt.ende < fenster) { letzt = null; return true; }
      letzt = { ziel, ende: jetzt };
      return false;
    },
    reset() { letzt = null; },
  };
}
