// XR-Eingabe: Hände und Controller → einfacher Zustand pro Seite (links/rechts), jedes Frame aktualisiert.
import * as THREE from 'three';
import { erkenneGesten, flanken } from './gesten.js';

function neueSeite(seite) {
  const V = () => new THREE.Vector3();
  return {
    seite, art: '', aktiv: false,
    greifPunkt: V(), greifQuat: new THREE.Quaternion(),
    strahl: { ursprung: V(), richtung: V(), quat: new THREE.Quaternion() },
    zeige: V(), hatZeige: false,
    flaeche: { pos: V(), normale: V() }, hatFlaeche: false,
    gesten: { pinch: false, mittel: false }, fl: {},
    greifen: false, greifStart: false, greifEnde: false,
    sprechen: false, sprechStart: false, sprechEnde: false,
    knopf: { a: false, b: false, stick: false }, knopfStart: { a: false, b: false, stick: false },
    pinchWert: 0,
  };
}

export function erstelleEingabe() {
  const s = { links: neueSeite('links'), rechts: neueSeite('rechts') };
  const m = new THREE.Matrix4(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q = new THREE.Quaternion();
  const setzePose = (pose, vec, quat) => {
    const t = pose.transform;
    vec.set(t.position.x, t.position.y, t.position.z);
    if (quat) quat.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
  };

  function leeren(e) {
    const war = e.greifen, sp = e.sprechen;
    e.aktiv = false; e.greifen = false; e.sprechen = false;
    e.greifStart = false; e.greifEnde = war; e.sprechStart = false; e.sprechEnde = sp;
    e.gesten = { pinch: false, mittel: false };
    for (const k in e.knopf) { e.knopfStart[k] = false; e.knopf[k] = false; }
  }

  function update(frame, ref) {
    const gesehen = { links: false, rechts: false };
    if (frame && frame.session) for (const src of frame.session.inputSources) {
      const seite = src.handedness === 'left' ? 'links' : src.handedness === 'right' ? 'rechts' : null;
      if (!seite || gesehen[seite]) continue;
      const e = s[seite];
      const rp = frame.getPose(src.targetRaySpace, ref);
      if (!rp) continue;
      gesehen[seite] = true;
      e.aktiv = true;
      setzePose(rp, e.strahl.ursprung, e.strahl.quat);
      e.strahl.richtung.set(0, 0, -1).applyQuaternion(e.strahl.quat);
      const warGreifen = e.greifen, warSprechen = e.sprechen;
      e.hatZeige = false; e.hatFlaeche = false;
      if (src.hand) {
        e.art = 'hand';
        const j = (n) => { const js = src.hand.get(n); return js ? frame.getJointPose(js, ref) : null; };
        const dau = j('thumb-tip'), zei = j('index-finger-tip'), mit = j('middle-finger-tip'), wr = j('wrist');
        const imc = j('index-finger-metacarpal'), pmc = j('pinky-finger-metacarpal'), mmc = j('middle-finger-metacarpal');
        if (dau && zei && mit && wr) {
          setzePose(zei, e.zeige); e.hatZeige = true;
          setzePose(dau, v1);
          const dI = v1.distanceTo(e.zeige);
          setzePose(mit, v2);
          const dM = v1.distanceTo(v2);
          const neu = erkenneGesten(e.gesten, dI, dM);
          e.fl = flanken(e.gesten, neu); e.gesten = neu;
          e.pinchWert = dI;
          e.greifPunkt.lerpVectors(v1, e.zeige, 0.5);
          setzePose(wr, v2, e.greifQuat);
          if (imc && pmc && mmc) {
            const w = v2.clone(), im = new THREE.Vector3(), pm = new THREE.Vector3(), mm = new THREE.Vector3();
            setzePose(imc, im); setzePose(pmc, pm); setzePose(mmc, mm);
            e.flaeche.pos.lerpVectors(w, mm, 0.6);
            e.flaeche.normale.crossVectors(im.sub(w), pm.sub(w)).normalize();
            if (seite === 'links') e.flaeche.normale.negate();
            e.hatFlaeche = true;
          }
        } else { e.gesten = { pinch: false, mittel: false }; }
        e.greifen = e.gesten.pinch;
        e.sprechen = e.gesten.mittel;
        for (const k in e.knopf) { e.knopfStart[k] = false; e.knopf[k] = false; }
      } else {
        e.art = 'controller';
        const gp = frame.getPose(src.gripSpace || src.targetRaySpace, ref);
        if (gp) setzePose(gp, e.greifPunkt, e.greifQuat);
        // Greifpunkt etwas vor den Griff
        e.greifPunkt.add(v1.set(0, 0, -0.04).applyQuaternion(e.greifQuat));
        const b = (src.gamepad && src.gamepad.buttons) || [];
        const gedr = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.6));
        e.greifen = gedr(0) || gedr(1);
        const neu = { a: gedr(4), b: gedr(5), stick: gedr(3) };
        for (const k in neu) { e.knopfStart[k] = neu[k] && !e.knopf[k]; e.knopf[k] = neu[k]; }
        e.sprechen = neu.a; // A (rechts) bzw. X (links) halten = zuhören
        e.zeige.copy(e.greifPunkt);
      }
      e.greifStart = e.greifen && !warGreifen; e.greifEnde = !e.greifen && warGreifen;
      e.sprechStart = e.sprechen && !warSprechen; e.sprechEnde = !e.sprechen && warSprechen;
    }
    for (const k of ['links', 'rechts']) if (!gesehen[k]) { if (s[k].aktiv || s[k].greifen || s[k].sprechen) leeren(s[k]); else { s[k].greifEnde = s[k].sprechEnde = false; } }
    return s;
  }
  return { seiten: s, update, liste: () => [s.links, s.rechts].filter((e) => e.aktiv || e.greifEnde || e.sprechEnde) };
}
