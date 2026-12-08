/**
 * wandfenster.js – Wand-Fenster (Auftrag Punkt 12) im Zusammenbau: nur auf Befehl (SSE `szene {aktion:'fenster', inhalt}`).
 * Ablauf: starteZeichnen(inhalt) → HUD-Hinweis → Lias zeichnet mit dem Zeigefinger ein Rechteck an die Wand
 * (Punkte zählen, solange die Fingerspitze ≤ 5 cm vor einer Wand-Ebene ist; ohne Wand-Ebenen: mit Pinch in die Luft zeichnen)
 * → passeRechteckEin → erstelleFenster. Ohne Zeichnung nach 25 s: Fenster automatisch an die nächste Wand / vor Lias.
 * Bedienung: Pinch auf Rahmen = verschieben, auf Ecke = Größe; zweite Hand pincht dasselbe Fenster + Hände zusammen = knüllen
 * → Papierkugel (ab in den Mülleimer). Position bleibt (localStorage `jimmy-quest-fenster`), Daten alle 5 min neu.
 *
 * API
 *   erstelleWandfenster({szene, log, api, speicher, objekte, klang, hinweis(titel, text, ms)}) → wf
 *   wf.starteZeichnen(inhalt)            wf.zeichnet → inhalt|null
 *   wf.erzeuge(inhalt, {rechteck}|{punkte, ebene?}, betrachter?) → fenster|null   (Testhaken)
 *   wf.laden()                           gespeicherte Fenster wiederherstellen (beim XR-Start)
 *   wf.update(dt, zeit, t, {eingaben:{links,rechts}, kopf, ebenen}) → Set der Seiten, deren pinchStart verbraucht wurde
 *   wf.status() → [{id, inhalt, mitte, breite, hoehe, daten}]      wf.liste
 */
import * as THREE from 'three';
import { erstelleFenster, ausDaten, passeRechteckEin, ebeneAusPose } from './ui/fenster.js';
import { erstelleKnueller } from './ui/knuellen.js';

const SCHLUESSEL = 'jimmy-quest-fenster';
const PFAD = { tag: () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `day/${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }, todos: () => 'todos', wetter: () => 'weather' };
const SEITEN = ['links', 'rechts'];

export function erstelleWandfenster({ szene, log, api, speicher = null, objekte, klang = null, hinweis = () => {} }) {
  const liste = [];
  let zeichnen = null;        // {inhalt, punkte:[], seit, wegSeit, modus:'wand'|'luft', seite}
  const zuege = { links: null, rechts: null };  // seite → fenster
  let knuell = null;          // {f, kn, d0}
  const datenZeit = new Map();

  // Spur beim Zeichnen
  const MAXP = 600;
  const spurGeo = new THREE.BufferGeometry();
  spurGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
  spurGeo.setDrawRange(0, 0);
  const spur = new THREE.Line(spurGeo, new THREE.LineBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  spur.frustumCulled = false; spur.renderOrder = 40; spur.visible = false;
  szene.add(spur);

  function speichern() {
    try { speicher && speicher.setItem(SCHLUESSEL, JSON.stringify(liste.map((f) => f.serialisiere()))); } catch (e) { /* egal */ }
  }
  async function ladeDaten(f, erzwingen = false) {
    const jetzt = Date.now();
    if (!erzwingen && jetzt - (datenZeit.get(f) || 0) < 300000) return;
    datenZeit.set(f, jetzt);
    try { f.setzeDaten(await api(PFAD[f.inhalt]())); }
    catch (e) { log('warn', 'Fenster-Daten: ' + e.message, { inhalt: f.inhalt }); f.setzeDaten(f.inhalt === 'wetter' ? { ok: false, detail: e.message } : null); }
  }
  function neu(f) {
    liste.push(f); szene.add(f.objekt); speichern(); ladeDaten(f, true);
    if (klang) klang.materialisieren('holo');
    log('info', 'Wand-Fenster', { inhalt: f.inhalt, breite: +f.rechteck.breite.toFixed(2), hoehe: +f.rechteck.hoehe.toFixed(2) });
    return f;
  }
  function erzeuge(inhalt, quelle, betrachter) {
    let r = quelle && quelle.rechteck;
    if (!r && quelle && quelle.punkte) r = passeRechteckEin(quelle.punkte, quelle.ebene, { betrachter });
    if (!r) return null;
    return neu(erstelleFenster({ inhalt, rechteck: r }));
  }
  function laden() {
    let roh = [];
    try { roh = JSON.parse((speicher && speicher.getItem(SCHLUESSEL)) || '[]'); } catch (e) { roh = []; }
    for (const j of roh) {
      if (liste.some((f) => f.id === j.id)) continue;
      try { const f = ausDaten(j, {}); liste.push(f); szene.add(f.objekt); ladeDaten(f, true); } catch (e) { log('warn', 'Fenster laden: ' + e.message); }
    }
    if (roh.length) log('info', 'Wand-Fenster geladen', { anzahl: liste.length });
  }
  function weg(f) {
    const i = liste.indexOf(f); if (i >= 0) liste.splice(i, 1);
    f.objekt.removeFromParent(); f.dispose(); datenZeit.delete(f); speichern();
  }

  function starteZeichnen(inhalt) {
    if (!PFAD[inhalt]) { log('warn', 'Unbekannter Fenster-Inhalt', { inhalt }); return false; }
    zeichnen = { inhalt, punkte: [], seit: performance.now(), wegSeit: null, modus: null, seite: null };
    spurGeo.setDrawRange(0, 0); spur.visible = true;
    hinweis('FENSTER: ' + ({ tag: 'TAGESPLAN', todos: 'TODOS', wetter: 'WETTER' })[inhalt], 'Zeichne mit dem Zeigefinger ein Rechteck an die Wand (oder mit Pinch in die Luft).', 8000);
    return true;
  }
  function spurPunkt(p) {
    const n = zeichnen.punkte.length; if (n >= MAXP) return;
    zeichnen.punkte.push(p.clone());
    spurGeo.attributes.position.setXYZ(n, p.x, p.y, p.z); spurGeo.attributes.position.needsUpdate = true; spurGeo.setDrawRange(0, n + 1);
  }
  function zeichnenFertig(ebene, kopf) {
    const z = zeichnen; zeichnen = null; spur.visible = false;
    const f = erzeuge(z.inhalt, { punkte: z.punkte, ebene }, kopf && kopf.p);
    if (!f) { hinweis('FENSTER', 'Das war zu klein – sag es nochmal und zeichne größer.', 4000); return; }
    hinweis('FENSTER', 'Pinch auf den Rahmen = verschieben, Ecke = Größe, mit zwei Händen zusammenknüllen = weg.', 5000);
  }
  // Automatisch: nächste Wand in Blickrichtung, sonst 1,4 m vor Lias
  function automatisch(kopf, ebenen) {
    const z = zeichnen; zeichnen = null; spur.visible = false;
    const blick = new THREE.Vector3(0, 0, -1).applyQuaternion(kopf.q); blick.y = 0; blick.normalize();
    let r = null;
    for (const e of wandEbenen(ebenen)) {
      const d = e.punkt.clone().sub(kopf.p).dot(e.normal);
      const nenner = blick.dot(e.normal);
      if (Math.abs(nenner) < 0.3) continue;
      const s = d / nenner; if (s < 0.4 || s > 4) continue;
      const mitte = kopf.p.clone().addScaledVector(blick, s);
      const n = e.normal.clone(); if (n.dot(blick) > 0) n.negate();
      const oben = new THREE.Vector3(0, 1, 0);
      r = { mitte: mitte.addScaledVector(n, 0.006), normal: n, oben, rechts: new THREE.Vector3().crossVectors(oben, n).normalize(), breite: 0.7, hoehe: 0.45 };
      break;
    }
    if (!r) {
      const n = blick.clone().negate();
      r = { mitte: kopf.p.clone().addScaledVector(blick, 1.4), normal: n, oben: new THREE.Vector3(0, 1, 0), rechts: new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize(), breite: 0.7, hoehe: 0.45 };
    }
    neu(erstelleFenster({ inhalt: z.inhalt, rechteck: r }));
  }
  function wandEbenen(ebenen) {
    return (ebenen || []).filter((e) => e.orientierung === 'vertical' || e.label === 'wall').map((e) => ({ ...ebeneAusPose({ p: e.p, q: e.q }), label: e.label, pose: { p: e.p, q: e.q } }));
  }

  // ---------- pro Frame ----------
  function update(dt, zeit, t, { eingaben, kopf, ebenen }) {
    const verbraucht = new Set();
    // Zeichnen
    if (zeichnen) {
      const waende = wandEbenen(ebenen);
      for (const s of SEITEN) {
        const h = eingaben[s]; if (!h || (zeichnen.seite && zeichnen.seite !== s)) continue;
        const spitze = h.zeigespitze || h.pinchPunkt;
        // Wand-Modus: Fingerspitze nah an einer Wand
        let wand = null, abst = Infinity;
        for (const w of waende) { const d = Math.abs(spitze.clone().sub(w.punkt).dot(w.normal)); if (d < abst) { abst = d; wand = w; } }
        if (wand && abst < 0.05 && !h.pinch) {
          zeichnen.modus = 'wand'; zeichnen.seite = s; zeichnen.ebene = wand.pose ? { pose: wand.pose } : wand; zeichnen.wegSeit = null;
          if (!zeichnen.punkte.length || zeichnen.punkte[zeichnen.punkte.length - 1].distanceTo(spitze) > 0.005) spurPunkt(spitze);
        } else if (zeichnen.modus === 'wand' && zeichnen.seite === s) {
          if (zeichnen.wegSeit === null) zeichnen.wegSeit = t;
          if (t - zeichnen.wegSeit > 350 && zeichnen.punkte.length >= 12) { zeichnenFertig(zeichnen.ebene, kopf); break; }
        }
        // Luft-Modus: mit Pinch zeichnen
        if (zeichnen && zeichnen.modus !== 'wand') {
          if (h.pinchStart) { zeichnen.modus = 'luft'; zeichnen.seite = s; verbraucht.add(s); }
          if (zeichnen.modus === 'luft' && h.pinch) {
            verbraucht.add(s);
            const p = h.pinchPunkt;
            if (!zeichnen.punkte.length || zeichnen.punkte[zeichnen.punkte.length - 1].distanceTo(p) > 0.005) spurPunkt(p);
          }
          if (zeichnen.modus === 'luft' && h.pinchEnde) {
            if (zeichnen.punkte.length >= 8) { zeichnenFertig(null, kopf); break; }
            zeichnen.modus = null; zeichnen.seite = null; zeichnen.punkte = []; spurGeo.setDrawRange(0, 0);
          }
        }
      }
      if (zeichnen && performance.now() - zeichnen.seit > 25000 && !zeichnen.punkte.length && kopf) automatisch(kopf, ebenen);
    }

    // Knüllen mit zwei Händen
    if (knuell) {
      const a = eingaben.links, b = eingaben.rechts;
      if (!a || !b || !a.pinch || !b.pinch) { knuell.kn.zuruecksetzen(); knuell.f.objekt.visible = true; knuell = null; zuege.links = zuege.rechts = null; }
      else {
        verbraucht.add('links'); verbraucht.add('rechts');
        const d = a.pinchPunkt.distanceTo(b.pinchPunkt);
        const fo = THREE.MathUtils.clamp((1 - d / knuell.d0) * 1.6, 0, 1);
        knuell.kn.setzeFortschritt(fo);
        if (fo >= 0.97) {
          const { objekt, radius } = knuell.kn.fertig();
          const pos = objekt.position.clone(); objekt.removeFromParent();
          weg(knuell.f); knuell = null; zuege.links = zuege.rechts = null;
          const ball = objekte.papierkugel(pos, radius, objekt);
          log('info', 'Fenster zusammengeknüllt', { ball: ball.id });
          return verbraucht;
        }
      }
    }

    // Verschieben / Größe ziehen
    for (const s of SEITEN) {
      const h = eingaben[s]; if (!h) { if (zuege[s]) { zuege[s].endeZiehen(); zuege[s] = null; speichern(); } continue; }
      if (verbraucht.has(s)) continue;
      const p = h.haltePunkt || h.pinchPunkt;
      if (h.pinchStart) {
        for (const f of liste) {
          const tr = f.treffer(p); if (!tr) continue;
          const andere = s === 'links' ? 'rechts' : 'links';
          if (zuege[andere] === f && eingaben[andere]) {
            // zweite Hand am selben Fenster → knüllen
            f.endeZiehen();
            knuell = { f, kn: erstelleKnueller(f.objekt, { radius: 0.04 }), d0: Math.max(0.08, p.distanceTo(eingaben[andere].pinchPunkt)) };
            zuege[s] = f; verbraucht.add(s); break;
          }
          if (tr.art === 'innen') continue;
          if (f.startZiehen(p, tr)) { zuege[s] = f; verbraucht.add(s); if (klang) klang.greifen(); }
          break;
        }
      } else if (zuege[s] && !knuell) {
        if (h.pinch) { zuege[s].ziehe(p); verbraucht.add(s); }
        else { zuege[s].endeZiehen(); zuege[s] = null; speichern(); if (klang) klang.loslassen(); }
      }
    }
    for (const f of liste) { f.update(dt, zeit); ladeDaten(f); }
    return verbraucht;
  }

  return {
    liste, starteZeichnen, erzeuge, laden, update,
    get zeichnet() { return zeichnen ? zeichnen.inhalt : null; },
    abbrechen() { zeichnen = null; spur.visible = false; },
    status: () => liste.map((f) => ({ id: f.id, inhalt: f.inhalt, mitte: f.rechteck.mitte.toArray().map((x) => +x.toFixed(3)), breite: +f.rechteck.breite.toFixed(3), hoehe: +f.rechteck.hoehe.toFixed(3) })),
  };
}
