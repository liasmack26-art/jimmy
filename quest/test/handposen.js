/**
 * Synthetische Handposen für die Hand-Tests (WebXR-Gelenknamen, Meter, local-floor, y oben).
 *
 * API
 *   zufall(seed) → () => 0..1                        reproduzierbarer Zufall (mulberry32)
 *   orientierung(fingerRichtung, flaechenRichtung) → Quaternion   (lokal −z → Finger, −y → aus der Handfläche)
 *   erzeugeHand({ art, seite, p, q, jitter, winkelJitter, rnd, pinchAbstand, mittelAbstand, t })
 *       → { seite, t, gelenke: Map<name,{p,q,r}> }
 *     art: 'offen' | 'locker' | 'pinch' | 'mittel' | 'faust' | 'zeigen'
 *     p: Position des Handgelenks (Vector3), q: Orientierung (Standard: Finger nach vorn −z, Handfläche nach unten)
 *     jitter: ± je Achse und Gelenk (Standard 0), winkelJitter: ± Grad am Handgelenk-Quaternion
 *   verschiebeAuf(hand, gelenk, ziel) → hand        (ganze Hand so verschieben, dass das Gelenk auf ziel liegt)
 *   KOPF() → { p:(0,1.6,0), q: Blick −z }
 *   OBEN, VORN, …: Richtungs-Konstanten
 */
import * as THREE from 'three';

export const OBEN = new THREE.Vector3(0, 1, 0), UNTEN = new THREE.Vector3(0, -1, 0);
export const VORN = new THREE.Vector3(0, 0, -1), HINTEN = new THREE.Vector3(0, 0, 1);
export const RECHTS = new THREE.Vector3(1, 0, 0), LINKS = new THREE.Vector3(-1, 0, 0);

export function zufall(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const KOPF = () => ({ p: new THREE.Vector3(0, 1.6, 0), q: new THREE.Quaternion() });

/** Quaternion: lokal −z zeigt in fingerRichtung, lokal −y in flaechenRichtung (aus der Handfläche heraus). */
export function orientierung(finger, flaeche) {
  const z = finger.clone().normalize().negate();
  const y = flaeche.clone().normalize().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

// Rechte Hand lokal: Handgelenk im Ursprung, Finger −z, Handfläche −y, Daumen −x.
const BASIS = {
  'index-finger': { mc: [-0.012, 0, -0.015], kn: [-0.025, 0, -0.085], l: [0.040, 0.024, 0.020] },
  'middle-finger': { mc: [-0.002, 0, -0.015], kn: [-0.005, 0, -0.090], l: [0.045, 0.028, 0.022] },
  'ring-finger': { mc: [0.009, 0, -0.015], kn: [0.015, 0, -0.085], l: [0.042, 0.026, 0.021] },
  'pinky-finger': { mc: [0.018, 0, -0.013], kn: [0.032, 0, -0.075], l: [0.032, 0.019, 0.019] },
};
const BEUGUNG = {
  offen: [0.05, 0.05, 0.03],
  locker: [0.5, 0.8, 0.35],
  pinch: [0.7, 1.0, 0.5],
  faust: [1.5, 1.7, 1.2],
};
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

function finger(g, name, winkel) {
  const b = BASIS[name];
  g.set(`${name}-metacarpal`, v3(b.mc));
  let pos = v3(b.kn); g.set(`${name}-phalanx-proximal`, pos.clone());
  const teile = ['phalanx-intermediate', 'phalanx-distal', 'tip'];
  let phi = 0;
  for (let i = 0; i < 3; i++) {
    phi += winkel[i];
    pos = pos.clone().add(new THREE.Vector3(0, -Math.sin(phi), -Math.cos(phi)).multiplyScalar(b.l[i]));
    g.set(`${name}-${teile[i]}`, pos);
  }
}

function daumen(g, spitze) {
  const mc = new THREE.Vector3(-0.02, -0.01, -0.02), pp = new THREE.Vector3(-0.045, -0.015, -0.045);
  g.set('thumb-metacarpal', mc); g.set('thumb-phalanx-proximal', pp);
  g.set('thumb-phalanx-distal', new THREE.Vector3().lerpVectors(pp, spitze, 0.55));
  g.set('thumb-tip', spitze.clone());
}

/** Lokale Gelenkpositionen (rechte Hand). */
export function lokaleHand(art, { pinchAbstand = 0.008, mittelAbstand = 0.008 } = {}) {
  const g = new Map();
  g.set('wrist', new THREE.Vector3());
  const w = (n) => {
    if (art === 'faust') return BEUGUNG.faust;
    if (art === 'locker') return BEUGUNG.locker;
    if (art === 'pinch') return n === 'index-finger' ? BEUGUNG.pinch : BEUGUNG.locker;
    if (art === 'mittel') return n === 'middle-finger' ? BEUGUNG.pinch : n === 'index-finger' ? BEUGUNG.offen : BEUGUNG.locker;
    if (art === 'zeigen') return n === 'index-finger' ? BEUGUNG.offen : BEUGUNG.faust;
    return BEUGUNG.offen;
  };
  for (const n of Object.keys(BASIS)) finger(g, n, w(n));
  let spitze;
  if (art === 'pinch') spitze = g.get('index-finger-tip').clone().add(new THREE.Vector3(-pinchAbstand, 0, 0));
  else if (art === 'mittel') spitze = g.get('middle-finger-tip').clone().add(new THREE.Vector3(-mittelAbstand, 0, 0));
  else if (art === 'faust' || art === 'zeigen') spitze = g.get('middle-finger-phalanx-intermediate').clone().add(new THREE.Vector3(-0.012, -0.022, 0.004));
  else if (art === 'locker') spitze = new THREE.Vector3(-0.07, -0.03, -0.095);
  else spitze = new THREE.Vector3(-0.085, -0.012, -0.085);
  daumen(g, spitze);
  return g;
}

export function erzeugeHand({ art = 'offen', seite = 'rechts', p = null, q = null, jitter = 0, winkelJitter = 0, rnd = Math.random, pinchAbstand, mittelAbstand, t = 0 } = {}) {
  const pos = p ? p.clone() : new THREE.Vector3(seite === 'links' ? -0.15 : 0.15, 1.2, -0.35);
  const rot = q ? q.clone() : new THREE.Quaternion();
  const lokal = lokaleHand(art, { pinchAbstand, mittelAbstand });
  const gelenke = new Map();
  const j = () => (rnd() * 2 - 1) * jitter;
  for (const [name, lp] of lokal) {
    const v = lp.clone();
    if (seite === 'links') v.x = -v.x; // Spiegelung
    v.applyQuaternion(rot).add(pos);
    v.x += j(); v.y += j(); v.z += j();
    let qq = rot.clone();
    if (name === 'wrist' && winkelJitter) {
      const e = new THREE.Euler(...[0, 0, 0].map(() => (rnd() * 2 - 1) * winkelJitter * Math.PI / 180));
      qq = rot.clone().multiply(new THREE.Quaternion().setFromEuler(e));
    }
    gelenke.set(name, { p: v, q: qq, r: name.endsWith('tip') ? 0.008 : 0.01 });
  }
  return { seite, t, gelenke };
}

export function verschiebeAuf(hand, gelenk, ziel) {
  const d = ziel.clone().sub(hand.gelenke.get(gelenk).p);
  for (const j of hand.gelenke.values()) j.p.add(d);
  return hand;
}

/** Handgelenk-Position, bei der der Pinch-Punkt (Mitte Daumen/Zeige) der Pose `art` genau auf `ziel` liegt. */
export function handgelenkFuer(ziel, { art = 'pinch', seite = 'rechts', q = null, gelenk = null } = {}) {
  const h = erzeugeHand({ art, seite, p: new THREE.Vector3(), q });
  const pp = gelenk ? h.gelenke.get(gelenk).p.clone()
    : new THREE.Vector3().lerpVectors(h.gelenke.get('thumb-tip').p, h.gelenke.get('index-finger-tip').p, 0.5);
  return ziel.clone().sub(pp);
}

/**
 * Simulation mit festem Takt. eingabe(t, i) → { links, rechts, kopf? }; nach jedem Frame nachher(r, t, i).
 * Liefert alle Ereignisse des Hand-Systems (und von greifen, falls übergeben).
 */
export function simuliere({ sys, greifen = null, dauerMs, fps = 90, startT = 0, eingabe, nachher = null, kopf = KOPF() }) {
  const ereignisse = [];
  const dt = 1000 / fps;
  const n = Math.round(dauerMs / dt);
  let t = startT;
  for (let i = 0; i < n; i++) {
    t = startT + i * dt;
    const e = eingabe(t, i) || {};
    const r = sys.update({ links: e.links || null, rechts: e.rechts || null }, e.kopf || kopf, t);
    ereignisse.push(...r.ereignisse);
    let g = null;
    if (greifen) { g = greifen.update({ links: r.links, rechts: r.rechts }, t); ereignisse.push(...g.ereignisse); }
    if (nachher) nachher(r, t, i, g);
  }
  return { ereignisse, t: t + dt };
}
