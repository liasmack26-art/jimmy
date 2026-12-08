/**
 * Hand-System: aus rohen WebXR-Handgelenken pro Frame gefilterte Punkte, Gesten-Zustände (mit Hysterese +
 * Haltezeit) und Ereignisse. Rein, ohne Browser, in node testbar. Alle Schwellen stehen in SCHWELLEN.
 *
 * Öffentliche API
 *   SCHWELLEN                    – alle Schwellen (Meter, ms, Skalarprodukte), kommentiert
 *   GELENKE                      – Liste der 25 WebXR-Gelenknamen
 *   handMerkmale(gelenke, seite) → null | { dI, dM, streckung:{zeige,mittel,ring,klein}, normale, flaecheP,
 *                                            pinchPunkt, zeige, daumen, mittel, handgelenk }   (roh, ungefiltert)
 *   erstelleHandSystem(opt?) → { update(haende, kopf, t) → {links:HandZustand, rechts:HandZustand, ereignisse:[]},
 *                                on(typ, cb), reset(), zustand:{links,rechts} }
 *     opt = { zielSuche?(ursprung:Vector3, richtung:Vector3, seite, handflaechenNormale:Vector3) → id|null  (für Force-Pull),
 *             uhrSeite?:'links', schwellen?:{…Teilüberschreibungen} }
 *     haende = { links: Hand|null, rechts: Hand|null }, Hand = { seite, t, gelenke: Map<name,{p:Vector3,q?:Quaternion,r?:number}> }
 *     kopf   = { p:Vector3, q:Quaternion } | null
 *
 *   HandZustand (pro Seite, immer vorhanden; bei Aussetzern werden die letzten Werte gehalten):
 *     getrackt, verloren (nur im Frame, in dem der Pinch wegen Tracking-Verlust endet),
 *     pinchPunkt, zeigespitze, daumenspitze, mittelspitze, griff:{p,q}, handflaeche:{p,normale}   (gefiltert, One-Euro)
 *     haltePunkt (= Pinch-Punkt; während des Pinch starr an der Griffpose, damit Finger-Öffnen nichts verschiebt)
 *     pinch, pinchStart, pinchEnde, pinchFortschritt (0..1 für Fingerringe),
 *     mittelPinch, mittelStart, mittelEnde, mittelFortschritt, faust, offen, handflaecheOben, handgelenkZumGesicht,
 *     streckung:{zeige,mittel,ring,klein}, abstaende:{dI,dM}, wurf:{v,w} (beim pinchEnde gesetzt), ueberSchulter,
 *     ziehZiel (id|null), ziehFortschritt (0..1), unterarm (s. uhr.js, nur uhrSeite), uhrNaehe (0..1, nur uhrSeite)
 *
 *   Ereignisse {typ, seite, t, …}: 'pinchStart' | 'pinchEnde' {v,w,ueberSchulter,verloren} | 'mittelStart' | 'mittelEnde'
 *     | 'faustStart' | 'faustEnde' | 'rufen' (Handfläche oben → Faust) | 'uhrTipp' (rechter Zeigefinger tippt
 *     aufs linke Handgelenk, während es zum Gesicht gedreht ist) | 'ziehen' {id, ursprung, richtung}
 *     (offene Hand ≥ 0,4 s auf ein Objekt gestreckt → Force-Pull) | 'ueberSchulter' {v} | 'handVerloren' | 'handGefunden'
 *
 * Nutzung im Zusammenbau (jedes XRFrame):
 *   const hs = erstelleHandSystem({ zielSuche: (o, r) => szene.trefferId(o, r) });
 *   const baue = (src) => { if (!src || !src.hand) return null; const g = new Map();
 *     for (const name of GELENKE) { const js = src.hand.get(name); const jp = js && frame.getJointPose(js, refSpace);
 *       if (jp) g.set(name, { p: new THREE.Vector3().copy(jp.transform.position), q: new THREE.Quaternion().copy(jp.transform.orientation), r: jp.radius }); }
 *     return g.size ? { seite: src.handedness === 'left' ? 'links' : 'rechts', t, gelenke: g } : null; };
 *   const vp = frame.getViewerPose(refSpace);
 *   const kopf = vp && { p: new THREE.Vector3().copy(vp.transform.position), q: new THREE.Quaternion().copy(vp.transform.orientation) };
 *   const r = hs.update({ links: baue(linkeQuelle), rechts: baue(rechteQuelle) }, kopf, t);
 *   greifen.update({ links: r.links, rechts: r.rechts }, t);   // greifen.js
 *   hs.on('mittelStart', () => gespraech.start()); hs.on('uhrTipp', () => uhrmenue.umschalten());
 */
import * as THREE from 'three';
import { erstelleOneEuroVec3, erstelleOneEuroQuat, erstelleTotbandVec3, erstelleTotbandQuat, FILTER_STANDARD, FILTER_GRIFF, FILTER_GRIFF_QUAT } from './filter.js';
import { erstelleSchalter, PINCH_STANDARD, MITTEL_STANDARD } from './pinch.js';
import { erstelleWurfMesser } from './wurf.js';
import { handflaechenNormale, unterarmPose, zumGesichtWert, erstelleUhrTipp, UHR_STANDARD } from './uhr.js';

export const GELENKE = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

/** Alle Schwellen an einem Ort. Abstände in Metern (Gelenk-MITTELPUNKTE, nicht Hautoberfläche), Zeiten in ms. */
export const SCHWELLEN = {
  /** Daumen–Zeige-Pinch = greifen (s. pinch.js): an < 1,5 cm, aus > 3,5 cm, 50 ms Haltezeit. */
  pinch: { ...PINCH_STANDARD },
  /** Daumen–Mittel-Pinch = reden: strenger (1,4 cm) und 150 ms halten. */
  mittel: { ...MITTEL_STANDARD },
  /** Mittel-Pinch nur, wenn der Zeigefinger klar weiter weg ist als der Mittelfinger (keine Verwechslung). */
  mittelZeigeAbstand: 0.015,  // dI muss ≥ dM + 1,5 cm sein
  mittelZeigeMin: 0.035,      // und dI ≥ 3,5 cm
  /** Pinch wird nicht gestartet, wenn die Hand eine Faust ist (alle Finger stark gebeugt). */
  pinchFaustStreckung: 0.5,
  /** Streckung eines Fingers = Abstand Knöchel→Spitze / Summe der Knochenlängen (1 = gestreckt, ~0,3 = eingerollt). */
  faust: { richtung: 'unter', an: 0.55, aus: 0.68, haltAn: 80, haltAus: 80, aussetzerMax: 200, minKonfidenz: 0.5 }, // Wert = stärkste Streckung der 4 Finger
  offen: { richtung: 'ueber', an: 0.9, aus: 0.8, haltAn: 60, haltAus: 80, aussetzerMax: 200, minKonfidenz: 0.5 }, // Wert = schwächste Streckung
  /** Handfläche oben: Normale · Welt-oben. */
  oben: { richtung: 'ueber', an: 0.75, aus: 0.55, haltAn: 80, haltAus: 120, aussetzerMax: 200, minKonfidenz: 0.5 },
  /** Rufen: Handfläche oben + offen mindestens so lange, dann Faust innerhalb von rufenFenster. */
  rufenOffenMin: 200,
  rufenFenster: 900,
  /** Handgelenk (Zifferblatt) zum Gesicht, Werte aus uhr.js. */
  gesicht: { richtung: 'ueber', an: UHR_STANDARD.gesichtAn, aus: UHR_STANDARD.gesichtAus, haltAn: UHR_STANDARD.gesichtHaltAn, haltAus: UHR_STANDARD.gesichtHaltAus, aussetzerMax: 250, minKonfidenz: 0.5 },
  /** Uhr-Tipp nur mit gestrecktem Zeigefinger. */
  tippZeigeStreckung: 0.75,
  /** Force-Pull: offene Hand weit ausgestreckt, Handfläche nach vorn, Ziel ≥ 400 ms stabil. */
  ziehHaltMs: 400,
  ziehArmMin: 0.42,       // Handfläche ≥ 42 cm von der geschätzten Schulter
  ziehFlaecheVorn: 0.4,   // Handflächen-Normale · Arm-Richtung
  ziehWiederMs: 300,      // nach Auslösen erst wieder scharf, wenn die Geste so lange weg war
  ziehMinAbstand: 0.4,    // Ziel muss ≥ 40 cm von der Handfläche weg sein (beim normalen Hinlangen zieht nichts; szene.js)
  ziehNachLosMs: 1500,    // so lange nach dem Loslassen/Werfen zieht diese Hand nichts (offene Hand nach dem Wurf zeigt aufs Objekt!)
  ziehFlaecheKegel: 25 * Math.PI / 180, // … und die Handfläche selbst zeigt auf ±25° zum Objekt (Hand flach über dem Tisch zieht nicht)
  ziehKegel: 10 * Math.PI / 180, // Zielkegel ±10° um die Zeigerichtung (Hand zielt nicht genauer; szene.js → objekte.kegelTreffer)
  /** Über die Schulter werfen: Loslassen hinter/neben dem Kopf, Hand bewegt sich nach hinten. */
  schulterHinter: 0.05,   // Hand höchstens 5 cm vor der Kopf-Ebene (m, entlang Blickrichtung)
  schulterTiefe: -0.35,   // nicht tiefer als 35 cm unter Augenhöhe
  schulterGeschw: 1.0,    // ≥ 1 m/s nach hinten
  /** Totband hinter dem One-Euro-Filter für Griff + Pinch-Punkt (s. filter.js): ruhige Hand → exakt still. */
  totbandPos: 0.0025,               // 2,5 mm (größer als das gefilterte Rest-Zittern ~1,6 mm → Anker bleibt stehen)
  totbandWinkel: 0.8 * Math.PI / 180, // 0,8° (Rest-Zittern ~0,6°; 0,8° am 16-cm-Hebel ≈ 2 mm)
  /** Plausibilität: springt das Handgelenk weiter als das zwischen zwei Frames, gilt der Frame als Aussetzer. */
  sprungMax: 0.25,
};

const V = () => new THREE.Vector3();
const p = (g, n) => { const j = g.get(n); return j && j.p ? j.p : null; };
const FINGER = { zeige: 'index-finger', mittel: 'middle-finger', ring: 'ring-finger', klein: 'pinky-finger' };

function streckungVon(g, f) {
  const a = p(g, `${f}-phalanx-proximal`), b = p(g, `${f}-phalanx-intermediate`), c = p(g, `${f}-phalanx-distal`), d = p(g, `${f}-tip`);
  if (!a || !b || !c || !d) return null;
  const laenge = a.distanceTo(b) + b.distanceTo(c) + c.distanceTo(d);
  return laenge > 1e-6 ? a.distanceTo(d) / laenge : null;
}

/** Rohe Merkmale einer Hand (ungefiltert). null, wenn wichtige Gelenke fehlen. */
export function handMerkmale(gelenke, seite) {
  const w = p(gelenke, 'wrist'), dau = p(gelenke, 'thumb-tip'), zei = p(gelenke, 'index-finger-tip'), mit = p(gelenke, 'middle-finger-tip');
  if (!w || !dau || !zei || !mit) return null;
  const normale = handflaechenNormale(gelenke, seite);
  if (!normale) return null;
  const streckung = {};
  for (const [k, f] of Object.entries(FINGER)) { const s = streckungVon(gelenke, f); if (s === null) return null; streckung[k] = s; }
  const mm = p(gelenke, 'middle-finger-metacarpal'), mp = p(gelenke, 'middle-finger-phalanx-proximal');
  const flaecheP = mm && mp ? V().lerpVectors(mm, mp, 0.5) : w.clone();
  return {
    dI: dau.distanceTo(zei), dM: dau.distanceTo(mit), streckung, normale, flaecheP,
    pinchPunkt: V().lerpVectors(dau, zei, 0.5), zeige: zei, daumen: dau, mittel: mit, handgelenk: w,
  };
}

/** Griff-Orientierung: Gelenk-Quaternion des Handgelenks, sonst aus Geometrie (−z zu den Fingern, −y aus der Handfläche). */
function griffQuat(gelenke, m, out) {
  const j = gelenke.get('wrist');
  if (j && j.q) return out.copy(j.q);
  const mp = p(gelenke, 'middle-finger-phalanx-proximal');
  const z = V().subVectors(m.handgelenk, mp).normalize();
  const y = m.normale.clone().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = V().crossVectors(y, z);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

function neuerZustand(seite) {
  return {
    seite, getrackt: false, verloren: false, t: 0,
    pinchPunkt: V(), haltePunkt: V(), zeigespitze: V(), daumenspitze: V(), mittelspitze: V(),
    griff: { p: V(), q: new THREE.Quaternion() }, handflaeche: { p: V(), normale: V(0, 1, 0) },
    pinch: false, pinchStart: false, pinchEnde: false, pinchFortschritt: 0,
    mittelPinch: false, mittelStart: false, mittelEnde: false, mittelFortschritt: 0,
    faust: false, offen: false, handflaecheOben: false, handgelenkZumGesicht: false,
    streckung: { zeige: 1, mittel: 1, ring: 1, klein: 1 }, abstaende: { dI: Infinity, dM: Infinity },
    wurf: { v: V(), w: V() }, ueberSchulter: false, ziehZiel: null, ziehFortschritt: 0,
    unterarm: null, uhrNaehe: 0,
  };
}

export function erstelleHandSystem(opt = {}) {
  const S = { ...SCHWELLEN, ...(opt.schwellen || {}) };
  const uhrSeite = opt.uhrSeite || 'links';
  const zielSuche = opt.zielSuche || null;
  const hoerer = new Map();
  const uhrTipp = erstelleUhrTipp();
  let intern, zustand;

  function neuIntern(seite) {
    return {
      seite,
      f: { pinch: erstelleOneEuroVec3(FILTER_GRIFF), zeige: erstelleOneEuroVec3(), daumen: erstelleOneEuroVec3(), mittel: erstelleOneEuroVec3(),
        griffP: erstelleOneEuroVec3(FILTER_GRIFF), griffQ: erstelleOneEuroQuat(FILTER_GRIFF_QUAT), flaecheP: erstelleOneEuroVec3(), normale: erstelleOneEuroVec3({ beta: 2 }) },
      // Totband hinter dem Filter für alles, woran Objekte hängen → ruhige Hand = Objekt steht still
      tb: { pinch: erstelleTotbandVec3(S.totbandPos), griffP: erstelleTotbandVec3(S.totbandPos), griffQ: erstelleTotbandQuat(S.totbandWinkel) },
      zuletztDaten: -Infinity,
      pinch: erstelleSchalter(S.pinch), mittel: erstelleSchalter(S.mittel), faust: erstelleSchalter(S.faust),
      offen: erstelleSchalter(S.offen), oben: erstelleSchalter(S.oben), gesicht: erstelleSchalter(S.gesicht),
      wurf: erstelleWurfMesser(),
      letztesHandgelenk: null, letzteT: -Infinity, warGetrackt: false,
      obenOffenSeit: null, obenOffenZuletzt: -Infinity,
      zieh: { id: null, seit: 0, ausgeloest: false, wegSeit: null }, letztesLos: -Infinity,
    };
  }
  function reset() {
    intern = { links: neuIntern('links'), rechts: neuIntern('rechts') };
    zustand = { links: neuerZustand('links'), rechts: neuerZustand('rechts') };
    uhrTipp.reset();
  }
  reset();

  const kq = new THREE.Quaternion(), tmpQ = new THREE.Quaternion(), tmp = V(), tmp2 = V(), tmpA = V();
  const vorwaerts = (kopf, out) => { out.set(0, 0, -1).applyQuaternion(kopf.q); out.y = 0; if (out.lengthSq() < 1e-6) out.set(0, 0, -1); return out.normalize(); };
  const schulterVon = (kopf, seite, out) => {
    const r = tmp2.set(1, 0, 0).applyQuaternion(kopf.q); r.y = 0; if (r.lengthSq() < 1e-6) r.set(1, 0, 0); r.normalize();
    return out.copy(kopf.p).add(tmp.set(0, -0.24, 0)).addScaledVector(r, seite === 'links' ? -0.17 : 0.17);
  };

  function eineHand(seite, hand, kopf, t, ev) {
    const I = intern[seite], Z = zustand[seite];
    Z.t = t; Z.pinchStart = Z.pinchEnde = Z.mittelStart = Z.mittelEnde = false; Z.verloren = false; Z.ueberSchulter = false;
    let m = hand && hand.gelenke ? handMerkmale(hand.gelenke, seite) : null;
    // Plausibilität: Sprung des Handgelenks → Frame verwerfen
    let konfidenz = m ? 1 : 0;
    if (m && I.letztesHandgelenk && t - I.letzteT < 100 && m.handgelenk.distanceTo(I.letztesHandgelenk) > S.sprungMax) konfidenz = 0;
    if (m && konfidenz) { I.letztesHandgelenk = m.handgelenk.clone(); I.letzteT = t; }
    if (!konfidenz) m = null;

    Z.getrackt = !!m;
    if (Z.getrackt !== I.warGetrackt) ev.push({ typ: Z.getrackt ? 'handGefunden' : 'handVerloren', seite, t });
    I.warGetrackt = Z.getrackt;

    if (m) {
      if (t - I.zuletztDaten > FILTER_STANDARD.lueckeMs) { I.tb.pinch.reset(); I.tb.griffP.reset(); I.tb.griffQ.reset(); }
      I.zuletztDaten = t;
      I.tb.pinch.filter(I.f.pinch.filter(m.pinchPunkt, t, tmpA), t, Z.pinchPunkt);
      I.f.zeige.filter(m.zeige, t, Z.zeigespitze);
      I.f.daumen.filter(m.daumen, t, Z.daumenspitze);
      I.f.mittel.filter(m.mittel, t, Z.mittelspitze);
      I.tb.griffP.filter(I.f.griffP.filter(m.handgelenk, t, tmpA), t, Z.griff.p);
      I.tb.griffQ.filter(I.f.griffQ.filter(griffQuat(hand.gelenke, m, kq), t, tmpQ), t, Z.griff.q);
      I.f.flaecheP.filter(m.flaecheP, t, Z.handflaeche.p);
      I.f.normale.filter(m.normale, t, Z.handflaeche.normale); Z.handflaeche.normale.normalize();
      Z.streckung = m.streckung; Z.abstaende = { dI: m.dI, dM: m.dM };
      I.wurf.add(Z.griff.p, t, Z.griff.q);
    }

    // --- Zeige-Pinch / Mittel-Pinch (gegenseitig ausschließend) ---
    const s = m ? m.streckung : null;
    const faustartig = s && s.zeige < S.pinchFaustStreckung && Math.max(s.mittel, s.ring, s.klein) < S.pinchFaustStreckung;
    const zp = I.pinch.update(m ? m.dI : null, t, { erlaubt: !I.mittel.aktiv && !faustartig });
    const mittelOk = m && !I.pinch.aktiv && m.dI >= m.dM + S.mittelZeigeAbstand && m.dI >= S.mittelZeigeMin;
    const mp = I.mittel.update(m ? m.dM : null, t, { erlaubt: !!mittelOk });
    Z.pinch = zp.aktiv; Z.pinchFortschritt = zp.fortschritt; Z.mittelPinch = mp.aktiv; Z.mittelFortschritt = mp.fortschritt;
    // Haltepunkt: Pinch-Punkt beim Start, danach starr an der Griffpose → Öffnen der Finger beim Loslassen verschiebt nichts
    if (zp.start) I.halteOffset = V().subVectors(Z.pinchPunkt, Z.griff.p).applyQuaternion(kq.copy(Z.griff.q).invert());
    if (Z.pinch && I.halteOffset) Z.haltePunkt.copy(I.halteOffset).applyQuaternion(Z.griff.q).add(Z.griff.p);
    else Z.haltePunkt.copy(Z.pinchPunkt);
    if (zp.start) { Z.pinchStart = true; I.wurf.reset(); I.wurf.add(Z.griff.p, t, Z.griff.q); ev.push({ typ: 'pinchStart', seite, t }); }
    if (zp.ende) {
      Z.pinchEnde = true; Z.verloren = zp.verloren; I.letztesLos = t;
      const bis = zp.endeSeit ?? t;
      I.wurf.geschwindigkeit(Z.wurf.v, bis); I.wurf.winkelGeschwindigkeit(Z.wurf.w, bis);
      if (zp.verloren) { Z.wurf.v.set(0, 0, 0); Z.wurf.w.set(0, 0, 0); }
      // über die Schulter?
      if (kopf && !zp.verloren) {
        const f = vorwaerts(kopf, V());
        const rel = V().subVectors(Z.griff.p, kopf.p);
        if (rel.dot(f) < S.schulterHinter && rel.y > S.schulterTiefe && Z.wurf.v.dot(f) < -S.schulterGeschw) Z.ueberSchulter = true;
      }
      ev.push({ typ: 'pinchEnde', seite, t, v: Z.wurf.v.clone(), w: Z.wurf.w.clone(), ueberSchulter: Z.ueberSchulter, verloren: Z.verloren });
      if (Z.ueberSchulter) ev.push({ typ: 'ueberSchulter', seite, t, v: Z.wurf.v.clone() });
    }
    if (mp.start) { Z.mittelStart = true; ev.push({ typ: 'mittelStart', seite, t }); }
    if (mp.ende) { Z.mittelEnde = true; ev.push({ typ: 'mittelEnde', seite, t }); }

    // --- Faust, offen, Handfläche oben ---
    const fa = I.faust.update(s ? Math.max(s.zeige, s.mittel, s.ring, s.klein) : null, t, { erlaubt: !I.pinch.aktiv && !I.mittel.aktiv });
    const of = I.offen.update(s ? Math.min(s.zeige, s.mittel, s.ring, s.klein) : null, t, { erlaubt: !I.pinch.aktiv });
    const ob = I.oben.update(m ? m.normale.y : null, t);
    Z.faust = fa.aktiv; Z.offen = of.aktiv; Z.handflaecheOben = ob.aktiv;
    if (Z.offen && Z.handflaecheOben) {
      if (I.obenOffenSeit === null) I.obenOffenSeit = t;
      if (t - I.obenOffenSeit >= S.rufenOffenMin) I.obenOffenZuletzt = t;
    } else I.obenOffenSeit = null;
    if (fa.start) {
      ev.push({ typ: 'faustStart', seite, t });
      if (Z.handflaecheOben && t - I.obenOffenZuletzt <= S.rufenFenster) { ev.push({ typ: 'rufen', seite, t }); I.obenOffenZuletzt = -Infinity; }
    }
    if (fa.ende) ev.push({ typ: 'faustEnde', seite, t });

    // --- Handgelenk zum Gesicht (Uhr) ---
    if (seite === uhrSeite) {
      const arm = m && hand ? unterarmPose(hand.gelenke, seite, kopf, Z.unterarm || undefined) : null;
      if (arm) Z.unterarm = arm;
      const gw = arm && kopf ? zumGesichtWert(arm, kopf) : null;
      Z.handgelenkZumGesicht = I.gesicht.update(gw, t).aktiv;
    }

    // --- Force-Pull (offene Hand ausstrecken, auf Objekt zielen) ---
    const zi = I.zieh;
    let zielId = null;
    if (zielSuche && kopf && m && Z.offen && !Z.pinch && t - I.letztesLos >= S.ziehNachLosMs) {
      const schulter = schulterVon(kopf, seite, V());
      const arm = V().subVectors(Z.handflaeche.p, schulter);
      const laenge = arm.length();
      if (laenge >= S.ziehArmMin) {
        arm.divideScalar(laenge);
        if (Z.handflaeche.normale.dot(arm) >= S.ziehFlaecheVorn) {
          const richtung = V().addVectors(Z.handflaeche.normale, arm).normalize();
          zielId = zielSuche(Z.handflaeche.p.clone(), richtung, seite, Z.handflaeche.normale.clone()) ?? null;
          if (zielId !== null) zi.richtung = richtung;
        }
      }
    }
    if (zielId === null) {
      if (zi.wegSeit === null) zi.wegSeit = t;
      if (t - zi.wegSeit >= S.ziehWiederMs) zi.ausgeloest = false;
      zi.id = null; Z.ziehZiel = null; Z.ziehFortschritt = 0;
    } else {
      zi.wegSeit = null;
      if (zi.id !== zielId) { zi.id = zielId; zi.seit = t; }
      Z.ziehZiel = zielId;
      Z.ziehFortschritt = zi.ausgeloest ? 1 : Math.min(1, (t - zi.seit) / S.ziehHaltMs);
      if (!zi.ausgeloest && t - zi.seit >= S.ziehHaltMs) {
        zi.ausgeloest = true;
        ev.push({ typ: 'ziehen', seite, t, id: zielId, ursprung: Z.handflaeche.p.clone(), richtung: zi.richtung.clone() });
      }
    }
  }

  return {
    get zustand() { return zustand; },
    reset,
    on(typ, cb) { if (!hoerer.has(typ)) hoerer.set(typ, []); hoerer.get(typ).push(cb); },
    update(haende, kopf, t) {
      const ev = [];
      eineHand('links', haende && haende.links, kopf, t, ev);
      eineHand('rechts', haende && haende.rechts, kopf, t, ev);
      // Uhr-Tipp: Zeigefinger der anderen Hand aufs Zifferblatt, während das Handgelenk zum Gesicht zeigt
      const uz = zustand[uhrSeite], fz = zustand[uhrSeite === 'links' ? 'rechts' : 'links'];
      const fingerOk = fz.getrackt && !fz.pinch && fz.streckung.zeige >= S.tippZeigeStreckung;
      const ut = uhrTipp.update({ bereit: uz.handgelenkZumGesicht && uz.getrackt, uhrPunkt: uz.getrackt && uz.unterarm ? uz.unterarm.uhrPunkt : null, finger: fingerOk ? fz.zeigespitze : null }, t);
      uz.uhrNaehe = ut.naehe;
      if (ut.tipp) ev.push({ typ: 'uhrTipp', seite: uhrSeite, t });
      for (const e of ev) { const h = hoerer.get(e.typ); if (h) for (const cb of h) cb(e); }
      return { links: zustand.links, rechts: zustand.rechts, ereignisse: ev };
    },
  };
}
