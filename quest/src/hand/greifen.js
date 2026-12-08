/**
 * Greif-Zustandsmaschine mit abstrakten Objekten. Hände greifen NUR NAH (Pinch-Punkt ≤ 4 cm von der
 * Oberfläche), Zwei-Hand nur, wenn BEIDE Pinch-Punkte nah am SELBEN Objekt sind. Das gehaltene Objekt
 * folgt starr der (gefilterten) Griffpose der Hand mit festem Greif-Offset → bei ruhiger Hand bewegt
 * und skaliert sich nichts. Rein, ohne Browser, in node testbar.
 *
 * Öffentliche API
 *   GREIF_STANDARD – Schwellen (s. unten)
 *   erstelleGreifen({ objekte: () => Objekt[], ...opt }) → {
 *     update(haende:{links:HandEingabe|null, rechts:HandEingabe|null}, t:ms) → { ziele: Ziel[], ereignisse: Ereignis[] },
 *     halte(seite, id, haende?) → boolean   // Objekt direkt in die Hand legen (z. B. Force-Pull angekommen)
 *     lasse(id)                             // Griff ohne Ereignis lösen (z. B. Objekt gelöscht)
 *     gehaltenVon(seite) → id|null, istGehalten(id) → 'links'|'rechts'|'beide'|null, on(typ, cb), reset() }
 *
 *   Objekt = { id, pose():{p:Vector3,q:Quaternion}, skala:number, basisSkala?:number, zerlegt?:boolean, zerlegbar?:boolean,
 *              gruppe?:string, greifRadius(punkt:Vector3) → Abstand (m) des Punkts zur Greif-Oberfläche (≤ 0 = innen) }
 *     zerlegbar === false → schnelles Auseinanderziehen skaliert nur (kein 'zerlegen', keine Sperre).
 *     gruppe = Id des Modells, wenn das Objekt ein Einzelteil eines zerlegten Modells ist: Teile werden einzeln mit
 *       EINER Hand gegriffen (kein Zwei-Hand-Skalieren). Halten beide Hände je ein Teil derselben Gruppe und führen
 *       die Hände zusammen → 'zusammensetzen' {id: gruppe}; beide Griffe enden dabei ohne 'loslassen'.
 *   HandEingabe = { pinch, pinchStart, pinchEnde, pinchPunkt:Vector3, haltePunkt?:Vector3, griff:{p:Vector3,q:Quaternion},
 *                   wurf?:{v:Vector3,w:Vector3}, ueberSchulter?:boolean }
 *     → genau so liefert es erstelleHandSystem().update(...)[seite] aus gesten.js. Controller: F baut die
 *       gleiche Struktur (pinch = Grip/Trigger, pinchPunkt = Griffpunkt vor dem Controller).
 *   Ziel = { id, p:Vector3, q:Quaternion, skala:number, haende:'links'|'rechts'|'beide' }
 *     → F setzt damit den kinematischen Körper (physik.setzeZiel) und die Skala.
 *   Ereignisse {typ, id, seite?, …}: 'greifen' | 'loslassen' {v,w,grund} | 'loeschen' (über die Schulter geworfen)
 *     | 'zweiHandStart' | 'zweiHandEnde' | 'zerlegen' | 'zusammensetzen' | 'knuellen' {skala}
 *
 * Nutzung im Zusammenbau (jedes XRFrame, nach handSystem.update):
 *   const greifen = erstelleGreifen({ objekte: () => alleGreifbaren });
 *   const { ziele } = greifen.update({ links: hs.links, rechts: hs.rechts }, t);
 *   for (const z of ziele) { const o = finde(z.id); physik.setzeZiel(o.koerper, z.p, z.q); o.setzeSkala(z.skala); }
 *   greifen.on('loslassen', (e) => physik.wirf(finde(e.id).koerper, e.v, e.w));
 */
import * as THREE from 'three';
import { erstelleZweiHand, ZWEIHAND_STANDARD } from './zweihand.js';

export const GREIF_STANDARD = {
  nahRadius: 0.04,       // Pinch-Punkt höchstens 4 cm von der Oberfläche → greift (kein Fern-Greifen per Hand!)
  zweiHandRadius: 0.05,  // für Zwei-Hand muss auch die schon haltende Hand ≤ 5 cm am Objekt sein
  verlorenMs: 300,       // Hand länger nicht getrackt → Objekt bleibt liegen (loslassen ohne Wurf)
};

const SEITEN = ['links', 'rechts'];
const ander = (s) => (s === 'links' ? 'rechts' : 'links');

export function erstelleGreifen(opt = {}) {
  const { objekte = () => [], ...rest } = opt;
  const S = { ...GREIF_STANDARD, ...rest };
  const griffe = { links: null, rechts: null };        // seite → id
  const gehalten = new Map();                          // id → Halt
  const zuletztGesehen = { links: -Infinity, rechts: -Infinity };
  let gruppenPaar = null;                              // {gruppe, d0} – beide Hände halten Teile desselben Modells
  const hoerer = new Map();
  const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), eins = new THREE.Vector3(1, 1, 1), tmpS = new THREE.Vector3();

  const finde = (id) => objekte().find((o) => o.id === id) || null;
  const sende = (liste, e) => { liste.push(e); const h = hoerer.get(e.typ); if (h) for (const cb of h) cb(e); };

  // Greif-Offset: Objektpose relativ zur Griffpose (ohne Skala)
  function offsetVon(griff, p, q) {
    m1.compose(griff.p, griff.q, eins).invert();
    m2.compose(p, q, eins);
    const o = new THREE.Matrix4().multiplyMatrices(m1, m2);
    const op = new THREE.Vector3(), oq = new THREE.Quaternion();
    o.decompose(op, oq, tmpS);
    return { p: op, q: oq };
  }
  function folge(griff, off, outP, outQ) {
    outQ.copy(griff.q).multiply(off.q);
    outP.copy(off.p).applyQuaternion(griff.q).add(griff.p);
  }

  function einHand(h, seite, hand) {
    h.seite = seite; h.zwei = null;
    h.offset = offsetVon(hand.griff, h.p, h.q);
  }

  function neuerHalt(obj, seite, hand) {
    const pose = obj.pose();
    const h = { id: obj.id, p: pose.p.clone(), q: pose.q.clone(), skala: obj.skala, basis: obj.basisSkala ?? obj.skala, seite: null, offset: null, zwei: null };
    einHand(h, seite, hand);
    gehalten.set(obj.id, h); griffe[seite] = obj.id;
    return h;
  }

  function loslassen(seite, hand, liste, grund, haende = null) {
    const id = griffe[seite]; if (!id) return;
    const h = gehalten.get(id); griffe[seite] = null;
    if (!h) return;
    if (h.zwei) {
      // zurück auf Ein-Hand mit der anderen Hand, Offset aus aktueller Pose → kein Sprung
      const andere = ander(seite);
      h.zwei = null;
      const ah = haende && haende[andere];
      if (ah && ah.griff) einHand(h, andere, ah);
      else { h.seite = andere; h.offset = null; } // Offset wird bestimmt, sobald die Hand wieder da ist
      sende(liste, { typ: 'zweiHandEnde', id, seite });
      return;
    }
    gehalten.delete(id);
    const v = hand && hand.wurf ? hand.wurf.v.clone() : new THREE.Vector3();
    const w = hand && hand.wurf ? hand.wurf.w.clone() : new THREE.Vector3();
    if (grund === 'verloren') { v.set(0, 0, 0); w.set(0, 0, 0); }
    sende(liste, { typ: 'loslassen', id, seite, v, w, grund, p: h.p.clone(), q: h.q.clone(), skala: h.skala });
    if (hand && hand.ueberSchulter && grund !== 'verloren') sende(liste, { typ: 'loeschen', id, seite, v });
  }

  function versucheGreifen(seite, hand, haende, liste) {
    let best = null, bestD = Infinity;
    for (const o of objekte()) {
      const d = o.greifRadius(hand.pinchPunkt);
      if (d <= S.nahRadius && d < bestD) { best = o; bestD = d; }
    }
    if (!best) return;
    const h = gehalten.get(best.id);
    const hp = (x) => x.haltePunkt || x.pinchPunkt;
    if (!h) {
      neuerHalt(best, seite, hand); sende(liste, { typ: 'greifen', id: best.id, seite });
      // zwei Teile desselben zerlegten Modells in zwei Händen → Zusammenführen beobachten
      const andere = ander(seite), aid = griffe[andere], ah = haende[andere];
      const ao = aid && finde(aid);
      if (best.gruppe && ao && ao.gruppe === best.gruppe && ah) {
        gruppenPaar = { gruppe: best.gruppe, d0: Math.max(ZWEIHAND_STANDARD.minAbstand, hp(hand).distanceTo(hp(ah))) };
      }
      return;
    }
    if (best.gruppe) return; // Einzelteile: kein Zwei-Hand-Skalieren
    // Objekt hält schon die andere Hand → Zwei-Hand nur, wenn auch deren Pinch-Punkt nah am Objekt ist
    const andere = ander(seite);
    const ah = haende[andere];
    if (h.zwei || h.seite !== andere || !ah || !ah.pinch) return;
    if (best.greifRadius(ah.pinchPunkt) > S.zweiHandRadius) return;
    const pL = seite === 'links' ? hp(hand) : hp(ah);
    const pR = seite === 'links' ? hp(ah) : hp(hand);
    h.zwei = erstelleZweiHand({ pL, pR, objP: h.p, objQ: h.q, skala: h.skala, basisSkala: h.basis, zerlegt: !!best.zerlegt, zerlegbar: best.zerlegbar !== false });
    griffe[seite] = best.id; h.seite = 'beide';
    sende(liste, { typ: 'zweiHandStart', id: best.id, seite });
  }

  return {
    on(typ, cb) { if (!hoerer.has(typ)) hoerer.set(typ, []); hoerer.get(typ).push(cb); },
    gehaltenVon: (seite) => griffe[seite],
    istGehalten(id) { const h = gehalten.get(id); return h ? h.seite : null; },
    reset() { griffe.links = griffe.rechts = null; gehalten.clear(); gruppenPaar = null; },
    lasse(id) { gehalten.delete(id); for (const s of SEITEN) if (griffe[s] === id) griffe[s] = null; },
    halte(seite, id, haende = null) {
      const obj = finde(id); const hand = haende && haende[seite];
      if (!obj || griffe[seite] || gehalten.has(id) || !hand || !hand.griff) return false;
      neuerHalt(obj, seite, hand); return true;
    },
    update(haende, t) {
      const liste = [];
      haende = { links: haende.links || null, rechts: haende.rechts || null };
      // verschwundene Objekte vergessen
      if (gehalten.size) {
        const da = new Set(objekte().map((o) => o.id));
        for (const id of [...gehalten.keys()]) if (!da.has(id)) this.lasse(id);
      }
      for (const s of SEITEN) {
        const hand = haende[s];
        if (hand) zuletztGesehen[s] = t;
        if (!hand) { if (griffe[s] && t - zuletztGesehen[s] > S.verlorenMs) loslassen(s, null, liste, 'verloren', haende); continue; }
        if (griffe[s] && (hand.pinchEnde || !hand.pinch)) loslassen(s, hand, liste, hand.verloren ? 'verloren' : 'los', haende);
      }
      for (const s of SEITEN) {
        const hand = haende[s];
        if (hand && hand.pinchStart && !griffe[s]) versucheGreifen(s, hand, haende, liste);
      }
      // gehaltene Objekte nachführen
      const ziele = [];
      for (const h of gehalten.values()) {
        if (h.zwei) {
          const hl = haende.links, hr = haende.rechts;
          if (hl && hr) {
            const r = h.zwei.update(hl.haltePunkt || hl.pinchPunkt, hr.haltePunkt || hr.pinchPunkt, t);
            h.p.copy(r.p); h.q.copy(r.q); h.skala = r.skala;
            if (r.ereignis) sende(liste, { typ: r.ereignis.typ, id: h.id, skala: r.ereignis.skala });
          }
          ziele.push({ id: h.id, p: h.p.clone(), q: h.q.clone(), skala: h.skala, haende: 'beide' });
        } else {
          const hand = haende[h.seite];
          if (hand && hand.griff && h.offset) folge(hand.griff, h.offset, h.p, h.q); // sonst: an Ort und Stelle halten
          ziele.push({ id: h.id, p: h.p.clone(), q: h.q.clone(), skala: h.skala, haende: h.seite });
        }
      }
      // Teile desselben Modells in beiden Händen zusammengeführt → zusammensetzen
      if (gruppenPaar) {
        const ol = griffe.links && finde(griffe.links), or = griffe.rechts && finde(griffe.rechts);
        const hl = haende.links, hr = haende.rechts;
        if (!ol || !or || ol.gruppe !== gruppenPaar.gruppe || or.gruppe !== gruppenPaar.gruppe || !hl || !hr) gruppenPaar = null;
        else {
          const d = (hl.haltePunkt || hl.pinchPunkt).distanceTo(hr.haltePunkt || hr.pinchPunkt);
          if (d < ZWEIHAND_STANDARD.zusammenAnteil * gruppenPaar.d0 && d < ZWEIHAND_STANDARD.zusammenMax) {
            const g = gruppenPaar.gruppe; gruppenPaar = null;
            this.lasse(ol.id); this.lasse(or.id);
            for (let i = ziele.length - 1; i >= 0; i--) if (ziele[i].id === ol.id || ziele[i].id === or.id) ziele.splice(i, 1);
            sende(liste, { typ: 'zusammensetzen', id: g });
          }
        }
      }
      // beim Wechsel Zwei→Ein-Hand den Offset neu bestimmen, falls die andere Hand gerade da ist
      for (const h of gehalten.values()) {
        if (!h.zwei && !h.offset && haende[h.seite]) einHand(h, h.seite, haende[h.seite]);
      }
      return { ziele, ereignisse: liste };
    },
  };
}
