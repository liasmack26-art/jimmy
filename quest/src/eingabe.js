/**
 * eingabe.js – XR-Eingabe pro Frame (Stufe 2): echte WebXR-Handgelenke für das Hand-System (hand/gesten.js)
 * und Controller im selben Format wie eine gegriffene Hand (für hand/greifen.js), plus Kopfpose.
 * Hände haben Vorrang: hat eine Seite eine XRHand, zählt sie als Hand (Controller-Daten dieser Seite = null).
 *
 * Öffentliche API
 *   erstelleEingabe() → e
 *   e.update(frame|null, refSpace|null, t:ms) → {
 *       haende:     {links: Hand|null, rechts: Hand|null}        Hand = {seite, t, gelenke: Map<name,{p,q,r}>}  (Format gesten.js)
 *       controller: {links: Ctl|null, rechts: Ctl|null}          Ctl  = HandEingabe für greifen.js + {strahl, knopf, knopfStart, sprechen, …}
 *       kopf:       {p:Vector3, q:Quaternion} | null             Viewer-Pose
 *       quellen:    {links: XRInputSource|null, rechts: …}       (für Haptik)
 *     }
 *   e.setzeTest(quelle|null)   Testhaken (Emulator/Playwright): simulierte Gelenkdaten statt XRHand
 *       quelle = (t) => ({links, rechts, kopf?}) | {links, rechts, kopf?} | {folge:[{links,rechts,kopf?}…], ms:11, schleife?:false}
 *       eine Hand = Map wie oben ODER JSON {gelenkname: [x,y,z, qx,qy,qz,qw, r?]} ; null = nicht getrackt
 *       kopf = {p:[x,y,z], q:[x,y,z,w]} (optional, sonst echte Kopfpose)
 *   e.testAktiv → bool
 */
import * as THREE from 'three';
import { GELENKE } from './hand/gesten.js';
import { erstelleWurfMesser } from './hand/wurf.js';

function neuerController(seite) {
  const V = () => new THREE.Vector3();
  return {
    seite, art: 'controller', getrackt: false,
    pinch: false, pinchStart: false, pinchEnde: false, verloren: false, ueberSchulter: false,
    pinchPunkt: V(), haltePunkt: V(), griff: { p: V(), q: new THREE.Quaternion() }, wurf: { v: V(), w: V() },
    strahl: { ursprung: V(), richtung: V(0, 0, -1), q: new THREE.Quaternion() },
    knopf: { a: false, b: false, stick: false }, knopfStart: { a: false, b: false, stick: false },
    sprechen: false, sprechStart: false, sprechEnde: false,
    zeigespitze: V(), messer: erstelleWurfMesser(), endeSeit: null,
  };
}

const SEITEN = ['links', 'rechts'];

/** JSON-Hand ({name:[x,y,z,qx,qy,qz,qw,r]}) oder Map → Map<name,{p,q,r}> */
export function gelenkeAus(daten) {
  if (!daten) return null;
  if (daten instanceof Map) return daten.size ? daten : null;
  const g = new Map();
  for (const [name, a] of Object.entries(daten)) {
    if (!Array.isArray(a) || a.length < 3) continue;
    const q = a.length >= 7 ? new THREE.Quaternion(a[3], a[4], a[5], a[6]) : undefined;
    g.set(name, { p: new THREE.Vector3(a[0], a[1], a[2]), q, r: a[7] ?? 0.008 });
  }
  return g.size ? g : null;
}

export function erstelleEingabe() {
  const ctl = { links: neuerController('links'), rechts: neuerController('rechts') };
  const handDaten = { links: { seite: 'links', t: 0, gelenke: new Map() }, rechts: { seite: 'rechts', t: 0, gelenke: new Map() } };
  const kopf = { p: new THREE.Vector3(0, 1.6, 0), q: new THREE.Quaternion() };
  let test = null, testStart = 0;
  const v1 = new THREE.Vector3();

  function setzePose(pose, vec, quat) {
    const t = pose.transform;
    vec.set(t.position.x, t.position.y, t.position.z);
    if (quat) quat.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
  }

  // XRHand → Map (Vektoren werden wiederverwendet)
  function leseHand(frame, ref, src, ziel) {
    const g = ziel.gelenke;
    let n = 0;
    for (const name of GELENKE) {
      const js = src.hand.get(name);
      const jp = js && frame.getJointPose ? frame.getJointPose(js, ref) : null;
      if (!jp) { g.delete(name); continue; }
      let e = g.get(name);
      if (!e) { e = { p: new THREE.Vector3(), q: new THREE.Quaternion(), r: 0.008 }; g.set(name, e); }
      setzePose(jp, e.p, e.q); e.r = jp.radius || 0.008; n++;
    }
    return n >= 20; // ohne die wichtigsten Gelenke lieber „nicht getrackt“ (Hand-System hält dann den Zustand)
  }

  function leseController(frame, ref, src, c, t) {
    const war = c.pinch, warSp = c.sprechen;
    const rp = frame.getPose(src.targetRaySpace, ref);
    if (!rp) { return false; }
    setzePose(rp, c.strahl.ursprung, c.strahl.q);
    c.strahl.richtung.set(0, 0, -1).applyQuaternion(c.strahl.q);
    const gp = src.gripSpace ? frame.getPose(src.gripSpace, ref) : null;
    if (gp) setzePose(gp, c.griff.p, c.griff.q); else { c.griff.p.copy(c.strahl.ursprung); c.griff.q.copy(c.strahl.q); }
    // Greifpunkt etwas vor den Griff (zwischen Zeigefinger und Daumen)
    c.pinchPunkt.copy(c.griff.p).add(v1.set(0, -0.01, -0.05).applyQuaternion(c.griff.q));
    c.haltePunkt.copy(c.pinchPunkt);
    c.zeigespitze.copy(c.strahl.ursprung).addScaledVector(c.strahl.richtung, 0.03);
    const b = (src.gamepad && src.gamepad.buttons) || [];
    const gedr = (i) => !!(b[i] && (b[i].pressed || b[i].value > 0.6));
    c.pinch = gedr(0) || gedr(1);
    const neu = { a: gedr(4), b: gedr(5), stick: gedr(3) };
    for (const k in neu) { c.knopfStart[k] = neu[k] && !c.knopf[k]; c.knopf[k] = neu[k]; }
    c.sprechen = neu.a; // A (rechts) bzw. X (links) halten = reden
    c.pinchStart = c.pinch && !war; c.pinchEnde = !c.pinch && war;
    c.sprechStart = c.sprechen && !warSp; c.sprechEnde = !c.sprechen && warSp;
    if (c.pinchStart) c.messer.reset();
    c.messer.add(c.griff.p, t, c.griff.q);
    if (c.pinchEnde) { c.messer.geschwindigkeit(c.wurf.v, t); c.messer.winkelGeschwindigkeit(c.wurf.w, t); }
    c.getrackt = true; c.verloren = false;
    return true;
  }

  function controllerWeg(c) {
    const war = c.pinch, sp = c.sprechen;
    c.getrackt = false; c.pinch = false; c.sprechen = false;
    c.pinchStart = false; c.pinchEnde = war; c.verloren = war; c.sprechStart = false; c.sprechEnde = sp;
    if (war) { c.wurf.v.set(0, 0, 0); c.wurf.w.set(0, 0, 0); }
    for (const k in c.knopf) { c.knopf[k] = false; c.knopfStart[k] = false; }
  }

  function testDaten(t) {
    let d = test;
    if (typeof d === 'function') d = d(t);
    else if (d && Array.isArray(d.folge)) {
      const i = Math.floor((t - testStart) / (d.ms || 11));
      d = d.schleife ? d.folge[i % d.folge.length] : d.folge[Math.min(i, d.folge.length - 1)];
    }
    return d || {};
  }

  const aus = { haende: { links: null, rechts: null }, controller: { links: null, rechts: null }, kopf: null, quellen: { links: null, rechts: null } };

  function update(frame, ref, t) {
    // Kopf
    let hatKopf = false;
    if (frame && ref) {
      const vp = frame.getViewerPose(ref);
      if (vp) { setzePose(vp, kopf.p, kopf.q); hatKopf = true; }
    }
    const gesehen = { links: false, rechts: false };
    aus.haende.links = aus.haende.rechts = null;
    aus.quellen.links = aus.quellen.rechts = null;

    if (test) {
      const d = testDaten(t);
      for (const s of SEITEN) {
        const g = gelenkeAus(d[s]);
        if (g) aus.haende[s] = { seite: s, t, gelenke: g };
      }
      if (d.kopf) { kopf.p.fromArray(d.kopf.p); kopf.q.fromArray(d.kopf.q || [0, 0, 0, 1]); hatKopf = true; }
    } else if (frame && frame.session) {
      for (const src of frame.session.inputSources) {
        const seite = src.handedness === 'left' ? 'links' : src.handedness === 'right' ? 'rechts' : null;
        if (!seite || gesehen[seite]) continue;
        if (src.hand) {
          const hd = handDaten[seite];
          if (leseHand(frame, ref, src, hd)) { hd.t = t; aus.haende[seite] = hd; gesehen[seite] = 'hand'; aus.quellen[seite] = src; }
        } else if (leseController(frame, ref, src, ctl[seite], t)) { gesehen[seite] = 'controller'; aus.quellen[seite] = src; }
      }
    }
    for (const s of SEITEN) {
      if (gesehen[s] === 'controller') aus.controller[s] = ctl[s];
      else {
        if (ctl[s].getrackt || ctl[s].pinch || ctl[s].pinchEnde || ctl[s].sprechen) { controllerWeg(ctl[s]); aus.controller[s] = ctl[s].pinchEnde || ctl[s].sprechEnde ? ctl[s] : null; }
        else aus.controller[s] = null;
      }
    }
    aus.kopf = hatKopf ? kopf : null;
    return aus;
  }

  return {
    update,
    setzeTest(q) { test = q || null; testStart = performance.now(); },
    get testAktiv() { return !!test; },
    controller: ctl,
  };
}
