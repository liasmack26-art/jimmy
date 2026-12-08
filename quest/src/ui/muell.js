/**
 * Hologramm-Mülleimer (D2, Auftrag Punkt 11): steht auf dem Boden, verschiebbar, Papierkugeln reinwerfen.
 * Treffer (Kugel fällt von oben durch die Öffnung) → Punkte nach Wurf-Entfernung + Bogen-Bonus,
 * Ring-Puls + schwebende Punktzahl, Highscore (Einzelwurf) dauerhaft im Speicher.
 *
 * Öffentliche API
 *   berechnePunkte({entfernung (m, waagrecht), scheitelUeberRand? (m), bogen?:bool}) → Ganzzahl
 *       < 1 m: 5..10 · 1–3 m: 10..100 linear · > 3 m: +15/m bis max 150 · Bogenwurf (Scheitel ≥ 0,4 m über Rand): ×1,25
 *   trifftOeffnung(pos, vorherPos, {mitte:[x,z], randY, radius, kugelRadius}) → bool (rein, testbar)
 *   erstelleMuelleimer(opt) → eimer
 *     opt: {stil?, position?:Vector3 (Boden-Mitte), hoehe=0.30, radius=0.13 (oben), kugelRadius=0.04,
 *           speicher? ({getItem,setItem}, Std. localStorage oder Speicher im RAM), schluessel='jimmy-muell-highscore'}
 *     eimer.objekt · .position (Boden-Mitte) · .highscore · .gesamt · .treffer (Anzahl)
 *     eimer.setzePosition(p) (y = Boden) · griffBei(punkt) → bool · ziehe(punkt) (x/z folgen, y bleibt)
 *     eimer.beginneWurf(abwurfPos) · verfolge(pos) (Scheitel merken)
 *     eimer.pruefeTreffer(pos, vorherPos) → bool   (nur Geometrie: kreuzt die Bahn die Öffnung von oben?)
 *     eimer.pruefeWurf(pos, vorherPos) → null | {punkte, gesamt, highscore, rekord, entfernung, bogen}  (Treffer + Wertung + Effekt)
 *     eimer.werteTreffer({abwurf?:Vector3, scheitelY?:number}) → wie oben (Wertung ohne Geometrie)
 *     eimer.update(dt, zeit) · eimer.dispose()
 *
 * Beispiel (F):
 *   const eimer = erstelleMuelleimer({ position: new THREE.Vector3(0.6, bodenY, -0.8) }); szene.add(eimer.objekt);
 *   beim Wurf der Papierkugel: eimer.beginneWurf(kugel.position);
 *   pro Physik-Schritt: eimer.verfolge(p); const w = eimer.pruefeWurf(p, pVorher);
 *   if (w) { klang.treffer(); physik.entferne(kugel); }   // Kugel wirklich löschen
 */
import * as THREE from 'three';
import { mitStil, FARBE } from './stil.js';

export function berechnePunkte({ entfernung = 0, scheitelUeberRand = 0, bogen } = {}) {
  const d = Math.max(0, entfernung);
  let p;
  if (d < 1) p = 5 + 5 * d;
  else if (d <= 3) p = 10 + 45 * (d - 1);
  else p = Math.min(150, 100 + 15 * (d - 3));
  const istBogen = bogen ?? scheitelUeberRand >= 0.4;
  if (istBogen && d >= 0.8) p *= 1.25;
  return Math.round(p);
}

/** Kreuzt die Strecke vorherPos→pos die Öffnungs-Ebene y=randY abwärts innerhalb des Radius (abzüglich halbem Kugelradius)? */
export function trifftOeffnung(pos, vorherPos, { mitte, randY, radius, kugelRadius = 0.04 }) {
  if (!pos || !vorherPos) return false;
  const y0 = vorherPos.y, y1 = pos.y;
  if (!(y0 >= randY && y1 < randY)) return false; // muss von oben durch die Ebene
  const t = (y0 - randY) / (y0 - y1);
  const x = vorherPos.x + (pos.x - vorherPos.x) * t, z = vorherPos.z + (pos.z - vorherPos.z) * t;
  const r = Math.hypot(x - mitte[0], z - mitte[1]);
  return r <= radius - kugelRadius * 0.5;
}

function speicherRAM() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; }

export function erstelleMuelleimer(opt = {}) {
  const stil = mitStil(opt.stil);
  const H = opt.hoehe ?? 0.3, R = opt.radius ?? 0.13, Ru = R * 0.78;
  const kugelRadius = opt.kugelRadius ?? 0.04;
  const speicher = opt.speicher || (typeof localStorage !== 'undefined' ? localStorage : speicherRAM());
  const schluessel = opt.schluessel || 'jimmy-muell-highscore';
  let highscore = Number(speicher.getItem(schluessel)) || 0;
  let gesamt = 0, anzahl = 0;

  const objekt = new THREE.Group(); objekt.name = 'muelleimer';
  if (opt.position) objekt.position.copy(opt.position);
  // Mantel (Fresnel-Hülle)
  const mantel = new THREE.Mesh(new THREE.CylinderGeometry(R, Ru, H, 48, 1, true), stil.flaeche({ deckkraft: 0.05, rand: 0.55 }));
  mantel.position.y = H / 2; mantel.renderOrder = 10; objekt.add(mantel);
  // Gitter: Längslinien + Ringe
  const linien = [];
  const N = 20;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2;
    linien.push(new THREE.Vector3(Math.cos(a) * Ru, 0.004, Math.sin(a) * Ru), new THREE.Vector3(Math.cos(a) * R, H, Math.sin(a) * R));
  }
  const RINGE = 6;
  for (let r = 0; r <= RINGE; r++) {
    const y = r / RINGE * H, rr = Ru + (R - Ru) * (r / RINGE);
    for (let i = 0; i < 64; i++) {
      const a0 = i / 64 * Math.PI * 2, a1 = (i + 1) / 64 * Math.PI * 2;
      linien.push(new THREE.Vector3(Math.cos(a0) * rr, y + 0.002, Math.sin(a0) * rr), new THREE.Vector3(Math.cos(a1) * rr, y + 0.002, Math.sin(a1) * rr));
    }
  }
  const gitter = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(linien), stil.linie({ deckkraft: 0.42 }));
  gitter.renderOrder = 11; objekt.add(gitter);
  // Rand oben (hell, doppelt)
  const randMat = stil.bild({}); randMat.color = new THREE.Color(FARBE.hell); randMat.opacity = 0.9;
  const rand = new THREE.Mesh(new THREE.RingGeometry(R - 0.004, R + 0.003, 96), randMat);
  rand.rotation.x = -Math.PI / 2; rand.position.y = H; objekt.add(rand);
  // Boden-Glühen
  // weicher radialer Schein (Canvas-Verlauf; ohne Canvas schwacher Ring)
  const bodenCv = stil.canvas(128, 128);
  let bodenTex = null;
  if (bodenCv) {
    const bc = bodenCv.getContext('2d');
    const gr = bc.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(127,216,255,0.0)'); gr.addColorStop(0.55, 'rgba(127,216,255,0.35)'); gr.addColorStop(0.72, 'rgba(127,216,255,0.12)'); gr.addColorStop(1, 'rgba(127,216,255,0)');
    bc.fillStyle = gr; bc.fillRect(0, 0, 128, 128);
    bodenTex = stil.textur(bodenCv);
  }
  const bodenMat = stil.bild({ map: bodenTex }); bodenMat.opacity = bodenTex ? 0.9 : 0.15;
  const boden = new THREE.Mesh(new THREE.PlaneGeometry(Ru * 3, Ru * 3), bodenMat);
  boden.rotation.x = -Math.PI / 2; boden.position.y = 0.003; objekt.add(boden);
  // Scan-Ring, der langsam hochläuft
  const scanMat = stil.bild({}); scanMat.color = new THREE.Color(FARBE.haupt); scanMat.opacity = 0.5;
  const scan = new THREE.Mesh(new THREE.RingGeometry(0.97, 1.0, 64), scanMat);
  scan.rotation.x = -Math.PI / 2; objekt.add(scan);
  // Treffer-Puls
  const pulsMat = stil.bild({}); pulsMat.color = new THREE.Color(FARBE.hell);
  const puls = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 96), pulsMat);
  puls.rotation.x = -Math.PI / 2; puls.position.y = H; puls.visible = false; objekt.add(puls);
  let pulsZeit = 9;
  // Anzeige über dem Eimer
  const anzeige = stil.textSprite(highscore ? `REKORD ${highscore}` : 'MÜLL', { hoehe: 0.035, groesse: 56 });
  anzeige.position.set(0, H + 0.07, 0); objekt.add(anzeige);
  const plus = stil.textSprite('', { hoehe: 0.06, groesse: 80, gewicht: 700 });
  plus.position.set(0, H + 0.16, 0); plus.visible = false; objekt.add(plus);
  let plusZeit = 9;

  let wurf = null; // {abwurf:Vector3, scheitelY}
  const randY = () => objekt.position.y + H;
  const mitte = () => [objekt.position.x, objekt.position.z];

  function pruefeTreffer(pos, vorherPos) {
    return trifftOeffnung(pos, vorherPos, { mitte: mitte(), randY: randY(), radius: R, kugelRadius });
  }
  function werteTreffer({ abwurf, scheitelY } = {}) {
    const a = abwurf || (wurf && wurf.abwurf);
    const s = scheitelY ?? (wurf ? wurf.scheitelY : undefined);
    const entfernung = a ? Math.hypot(a.x - objekt.position.x, a.z - objekt.position.z) : 0;
    const scheitelUeberRand = s !== undefined && a ? s - Math.max(randY(), a.y) : 0;
    const bogen = scheitelUeberRand >= 0.4;
    const punkte = berechnePunkte({ entfernung, scheitelUeberRand, bogen });
    gesamt += punkte; anzahl++;
    const rekord = punkte > highscore;
    if (rekord) { highscore = punkte; try { speicher.setItem(schluessel, String(highscore)); } catch { /* voll/privat */ } }
    wurf = null;
    // Effekt
    pulsZeit = 0; puls.visible = true;
    plusZeit = 0; plus.visible = true; plus.setzeText(`+${punkte}${bogen ? ' BOGEN' : ''}`);
    anzeige.setzeText(rekord ? `NEUER REKORD ${highscore}` : `${gesamt} · REKORD ${highscore}`);
    return { punkte, gesamt, highscore, rekord, entfernung, bogen };
  }

  const eimer = {
    objekt, hoehe: H, radius: R,
    get position() { return objekt.position; },
    get highscore() { return highscore; }, get gesamt() { return gesamt; }, get treffer() { return anzahl; },
    setzePosition(p) { objekt.position.copy(p); },
    griffBei(p) {
      const r = Math.hypot(p.x - objekt.position.x, p.z - objekt.position.z);
      const y = p.y - objekt.position.y;
      return r <= R + 0.04 && y >= -0.02 && y <= H + 0.05;
    },
    ziehe(p) { objekt.position.x = p.x; objekt.position.z = p.z; },
    beginneWurf(abwurf) { wurf = { abwurf: abwurf.clone ? abwurf.clone() : new THREE.Vector3(...abwurf), scheitelY: abwurf.y ?? abwurf[1] }; },
    verfolge(pos) { if (wurf && pos.y > wurf.scheitelY) wurf.scheitelY = pos.y; },
    pruefeTreffer,
    pruefeWurf(pos, vorherPos) {
      eimer.verfolge(pos);
      if (!pruefeTreffer(pos, vorherPos)) return null;
      return werteTreffer({});
    },
    werteTreffer,
    update(dt, zeit = 0) {
      const s = (zeit * 0.35) % 1;
      scan.position.y = 0.01 + s * H;
      const rr = Ru + (R - Ru) * s; scan.scale.set(rr, rr, 1);
      scan.material.opacity = 0.45 * Math.sin(s * Math.PI);
      rand.material.opacity = 0.75 + 0.15 * Math.sin(zeit * 2.3);
      if (puls.visible) {
        pulsZeit += dt; const k = pulsZeit / 0.7;
        const r = R * (1 + k * 1.8); puls.scale.set(r, r, 1);
        puls.material.opacity = Math.max(0, 1 - k);
        mantel.material.uniforms && (mantel.material.uniforms.uDeck.value = 0.05 + 0.25 * Math.max(0, 1 - k * 2));
        if (k >= 1) puls.visible = false;
      }
      if (plus.visible) {
        plusZeit += dt; const k = plusZeit / 1.4;
        plus.position.y = H + 0.16 + k * 0.25;
        if (plus.material) plus.material.opacity = Math.max(0, 1 - k * k);
        if (k >= 1) plus.visible = false;
      }
      if (stil.tick) stil.tick(zeit);
    },
    dispose() { objekt.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } }); },
  };
  return eimer;
}
