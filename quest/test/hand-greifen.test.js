import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleHandSystem } from '../src/hand/gesten.js';
import { erstelleGreifen } from '../src/hand/greifen.js';
import { erstelleZweiHand } from '../src/hand/zweihand.js';
import { erzeugeHand, simuliere, zufall, handgelenkFuer } from './handposen.js';

/** Abstrakter Würfel wie ihn F später aus Three-Objekt + Physik-Körper baut. */
function wuerfel(id, p, kante = 0.06) {
  const o = {
    id, p: p.clone(), q: new THREE.Quaternion(), skala: 1, basisSkala: 1, zerlegt: false,
    pose: () => ({ p: o.p, q: o.q }),
    greifRadius(punkt) {
      const h = (kante / 2) * o.skala;
      const l = punkt.clone().sub(o.p).applyQuaternion(o.q.clone().invert());
      const d = new THREE.Vector3(Math.max(Math.abs(l.x) - h, 0), Math.max(Math.abs(l.y) - h, 0), Math.max(Math.abs(l.z) - h, 0));
      return d.length();
    },
  };
  return o;
}
const anwenden = (objs, g) => { if (!g) return; for (const z of g.ziele) { const o = objs.find((x) => x.id === z.id); o.p.copy(z.p); o.q.copy(z.q); o.skala = z.skala; } };
const anzahl = (ev, typ) => ev.filter((e) => e.typ === typ).length;

function aufbau(objs) {
  const sys = erstelleHandSystem();
  const greifen = erstelleGreifen({ objekte: () => objs });
  return { sys, greifen };
}

test('Gegriffener Würfel bleibt bei ruhiger, verrauschter Hand still: Drift < 2 mm, Skala exakt 1 über 5 s', () => {
  const rnd = zufall(21);
  const pinchZiel = new THREE.Vector3(0.12, 1.15, -0.45);
  const w = wuerfel('w', pinchZiel.clone().add(new THREE.Vector3(0, 0, -0.04)));
  const start = w.p.clone(), startQ = w.q.clone();
  const objs = [w];
  const { sys, greifen } = aufbau(objs);
  const p = handgelenkFuer(pinchZiel);
  let luecke = 0, maxDrift = 0, maxWinkel = 0, skalaOk = true, gegriffen = false;
  const { ereignisse } = simuliere({
    sys, greifen, dauerMs: 5500,
    eingabe: (t) => {
      if (luecke > 0) { luecke--; return {}; }
      if (t > 600 && rnd() < 0.01) { luecke = 1 + Math.floor(rnd() * 10); return {}; } // Aussetzer bis ~110 ms
      return { rechts: erzeugeHand({ art: t < 300 ? 'offen' : 'pinch', p, jitter: 0.003, winkelJitter: 1, rnd }) };
    },
    nachher: (r, t, i, g) => {
      anwenden(objs, g);
      if (greifen.gehaltenVon('rechts')) gegriffen = true;
      maxDrift = Math.max(maxDrift, w.p.distanceTo(start));
      maxWinkel = Math.max(maxWinkel, w.q.angleTo(startQ));
      if (w.skala !== 1) skalaOk = false;
    },
  });
  assert.ok(gegriffen, 'Würfel gegriffen');
  assert.equal(anzahl(ereignisse, 'greifen'), 1);
  assert.equal(anzahl(ereignisse, 'loslassen'), 0, 'kein Loslassen durch Aussetzer');
  assert.ok(maxDrift < 0.002, `Drift ${(maxDrift * 1000).toFixed(2)} mm`);
  assert.ok(maxWinkel < 1 * Math.PI / 180, `Drehung ${(maxWinkel * 180 / Math.PI).toFixed(2)}°`);
  assert.ok(skalaOk, 'Skala exakt 1');
});

test('Kein Fern-Greifen: Pinch 30 cm neben dem Würfel greift nichts', () => {
  const pinchZiel = new THREE.Vector3(0.12, 1.15, -0.45);
  const w = wuerfel('w', pinchZiel.clone().add(new THREE.Vector3(-0.3, 0, 0)));
  const objs = [w]; const vorher = w.p.clone();
  const { sys, greifen } = aufbau(objs);
  const p = handgelenkFuer(pinchZiel);
  const { ereignisse } = simuliere({ sys, greifen, dauerMs: 1500, eingabe: (t) => ({ rechts: erzeugeHand({ art: t < 300 ? 'offen' : 'pinch', p: p.clone().add(new THREE.Vector3(0, 0, t / 5000)) }) }), nachher: (r, t, i, g) => anwenden(objs, g) });
  assert.equal(anzahl(ereignisse, 'pinchStart'), 1);
  assert.equal(anzahl(ereignisse, 'greifen'), 0);
  assert.ok(w.p.equals(vorher));
});

test('Keine Zwei-Hand-Aktion, wenn nur eine Hand nah am Objekt ist', () => {
  const rnd = zufall(22);
  const zR = new THREE.Vector3(0.12, 1.15, -0.45);
  const w = wuerfel('w', zR.clone().add(new THREE.Vector3(0, 0, -0.04)));
  const objs = [w];
  const { sys, greifen } = aufbau(objs);
  const pR = handgelenkFuer(zR);
  const zL = new THREE.Vector3(-0.15, 1.15, -0.45); // 27 cm weg
  const { ereignisse } = simuliere({
    sys, greifen, dauerMs: 2500,
    eingabe: (t) => {
      // linke Hand pincht und zieht dann weit weg (würde früher skalieren)
      const pL = handgelenkFuer(zL.clone().add(new THREE.Vector3(-Math.max(0, t - 800) / 4000, 0, 0)), { seite: 'links' });
      return {
        rechts: erzeugeHand({ art: t < 200 ? 'offen' : 'pinch', p: pR, jitter: 0.003, rnd }),
        links: erzeugeHand({ art: t < 500 ? 'offen' : 'pinch', seite: 'links', p: pL, jitter: 0.003, rnd }),
      };
    },
    nachher: (r, t, i, g) => anwenden(objs, g),
  });
  assert.equal(anzahl(ereignisse, 'greifen'), 1);
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 0);
  assert.equal(w.skala, 1);
  assert.equal(greifen.istGehalten('w'), 'rechts');
});

/** Zwei Hände pinchen einen 10-cm-Würfel an gegenüberliegenden Seiten; ziel(t) liefert {l, r} Pinch-Ziele. */
function zweiHandSzene({ ziel, dauerMs, zerlegt = false, jitter = 0.002, seed = 30, nachher = null }) {
  const rnd = zufall(seed);
  const mitte = new THREE.Vector3(0, 1.15, -0.45);
  const w = wuerfel('w', mitte, 0.1); w.zerlegt = zerlegt;
  const objs = [w];
  const { sys, greifen } = aufbau(objs);
  const r = simuliere({
    sys, greifen, dauerMs,
    eingabe: (t) => {
      const z = ziel(t, mitte);
      return {
        rechts: erzeugeHand({ art: t < 100 ? 'offen' : z.losR ? 'offen' : 'pinch', p: handgelenkFuer(z.r), jitter, rnd }),
        links: erzeugeHand({ art: t < 300 ? 'offen' : z.losL ? 'offen' : 'pinch', seite: 'links', p: handgelenkFuer(z.l, { seite: 'links' }), jitter, rnd }),
      };
    },
    nachher: (res, t, i, g) => { anwenden(objs, g); if (nachher) nachher(w, t, greifen); },
  });
  return { w, greifen, ereignisse: r.ereignisse };
}
const seitlich = (mitte, halb, winkel = 0) => {
  const d = new THREE.Vector3(Math.cos(winkel), 0, Math.sin(winkel)).multiplyScalar(halb);
  return { l: mitte.clone().sub(d), r: mitte.clone().add(d) };
};

test('Zwei-Hand: ruhige Hände → keine Skalierung (Totzone), langsames Auseinanderziehen skaliert weich', () => {
  let skalaRuhe = null, maxDriftRuhe = 0; const start = new THREE.Vector3(0, 1.15, -0.45);
  const { w, ereignisse } = zweiHandSzene({
    dauerMs: 4000,
    ziel: (t, m) => {
      const halb = t < 2500 ? 0.065 : Math.min(0.0975, 0.065 + (t - 2500) / 1000 * 0.05); // 13 → 19,5 cm (×1,5)
      return seitlich(m, halb);
    },
    nachher: (w, t) => { if (t > 600 && t < 2500) { if (skalaRuhe === null) skalaRuhe = w.skala; if (w.skala !== 1) skalaRuhe = w.skala; maxDriftRuhe = Math.max(maxDriftRuhe, w.p.distanceTo(start)); } },
  });
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 1);
  assert.equal(skalaRuhe, 1, 'in Ruhe exakt 1');
  assert.ok(maxDriftRuhe < 0.002, `Drift ${(maxDriftRuhe * 1000).toFixed(2)} mm`);
  const erwartet = 1.5 / 1.08;
  assert.ok(Math.abs(w.skala - erwartet) < 0.06, `Skala ${w.skala.toFixed(3)} (erwartet ≈ ${erwartet.toFixed(3)})`);
  assert.equal(anzahl(ereignisse, 'zerlegen'), 0);
});

test('Zwei-Hand: Drehen der Hand-Achse dreht das Objekt (abzüglich 6° Totzone + 2,5° Spiel)', () => {
  const { w } = zweiHandSzene({
    dauerMs: 2500,
    ziel: (t, m) => seitlich(m, 0.065, t < 1000 ? 0 : Math.min(30, (t - 1000) / 1000 * 30) * Math.PI / 180),
  });
  const winkel = w.q.angleTo(new THREE.Quaternion()) * 180 / Math.PI;
  assert.ok(Math.abs(winkel - 21.5) < 3, `gedreht ${winkel.toFixed(1)}° (30° − 6° Totzone − 2,5° Spiel)`);
  assert.equal(w.skala, 1);
});

test('Zwei-Hand: schnell auseinanderreißen → zerlegen (Skala bleibt ~ wie vorher)', () => {
  const { w, ereignisse } = zweiHandSzene({
    dauerMs: 1500,
    ziel: (t, m) => seitlich(m, t < 800 ? 0.065 : Math.min(0.25, 0.065 + (t - 800) / 1000 * 1.2)),
  });
  assert.equal(anzahl(ereignisse, 'zerlegen'), 1);
  assert.ok(w.skala < 1.3, `Skala ${w.skala.toFixed(2)}`);
});

test('Zwei-Hand: zusammendrücken → knüllen; bei zerlegtem Objekt → zusammensetzen', () => {
  const druecken = (t, m) => seitlich(m, t < 800 ? 0.065 : Math.max(0.012, 0.065 - (t - 800) / 1000 * 0.1));
  const a = zweiHandSzene({ dauerMs: 1600, ziel: druecken });
  assert.equal(anzahl(a.ereignisse, 'knuellen'), 1);
  assert.equal(anzahl(a.ereignisse, 'zusammensetzen'), 0);
  assert.equal(a.w.skala, 1, 'Skala zurückgesetzt');
  const b = zweiHandSzene({ dauerMs: 1600, ziel: druecken, zerlegt: true });
  assert.equal(anzahl(b.ereignisse, 'zusammensetzen'), 1);
  assert.equal(anzahl(b.ereignisse, 'knuellen'), 0);
  assert.equal(b.w.skala, 1, 'zerlegtes Objekt wird nicht skaliert');
});

test('Zwei-Hand → eine Hand lässt los: zweiHandEnde, Objekt springt nicht', () => {
  let alt = null, maxSprung = 0;
  const { ereignisse, greifen } = zweiHandSzene({
    dauerMs: 2000, jitter: 0.001,
    ziel: (t, m) => ({ ...seitlich(m, 0.065), losL: t > 1200 }),
    nachher: (w) => { if (alt) maxSprung = Math.max(maxSprung, w.p.distanceTo(alt)); alt = w.p.clone(); },
  });
  assert.equal(anzahl(ereignisse, 'zweiHandEnde'), 1);
  assert.equal(anzahl(ereignisse, 'loslassen'), 0);
  assert.equal(greifen.istGehalten('w'), 'rechts');
  assert.ok(maxSprung < 0.003, `Sprung ${(maxSprung * 1000).toFixed(2)} mm`);
});

test('Pinch-Flackern an der Schwelle erzeugt kein Greifen/Loslassen-Gewitter', () => {
  const rnd = zufall(23);
  const pinchZiel = new THREE.Vector3(0.12, 1.15, -0.45);
  const w = wuerfel('w', pinchZiel.clone().add(new THREE.Vector3(0, 0, -0.04)));
  const objs = [w];
  const { sys, greifen } = aufbau(objs);
  const p = handgelenkFuer(pinchZiel);
  const { ereignisse } = simuliere({
    sys, greifen, dauerMs: 6000,
    eingabe: (t) => {
      // 0–3 s: Fingerabstand zappelt um „an“ (1,5 cm ± 3 mm), 3–6 s: um „aus“ (3,5 cm ± 3 mm)
      const basis = t < 3000 ? 0.015 : 0.035;
      return { rechts: erzeugeHand({ art: 'pinch', p, pinchAbstand: basis + (rnd() * 2 - 1) * 0.003, jitter: 0.001, rnd }) };
    },
    nachher: (r, t, i, g) => anwenden(objs, g),
  });
  assert.ok(anzahl(ereignisse, 'greifen') <= 1, `greifen ${anzahl(ereignisse, 'greifen')}`);
  assert.ok(anzahl(ereignisse, 'loslassen') <= 1, `loslassen ${anzahl(ereignisse, 'loslassen')}`);
});

test('Loslassen mit Schwung liefert Wurfgeschwindigkeit; über die Schulter → loeschen', () => {
  const lauf = (v, start) => {
    const rnd = zufall(24);
    const w = wuerfel('w', new THREE.Vector3());
    const objs = [w];
    const { sys, greifen } = aufbau(objs);
    const p0 = handgelenkFuer(start);
    // Würfel an den Pinch-Punkt legen
    w.p.copy(start).add(new THREE.Vector3(0, 0, -0.04));
    const { ereignisse } = simuliere({
      sys, greifen, dauerMs: 900,
      eingabe: (t) => {
        const tb = Math.max(0, t - 400) / 1000;
        return { rechts: erzeugeHand({ art: t < 100 ? 'offen' : t < 650 ? 'pinch' : 'offen', p: p0.clone().addScaledVector(v, tb), jitter: 0.002, rnd }) };
      },
      nachher: (r, t, i, g) => anwenden(objs, g),
    });
    return ereignisse;
  };
  const v = new THREE.Vector3(0.5, 1.5, -2.5);
  const ev = lauf(v, new THREE.Vector3(0.15, 1.1, -0.35));
  const los = ev.find((e) => e.typ === 'loslassen');
  assert.ok(los, 'losgelassen');
  assert.ok(los.v.distanceTo(v) / v.length() < 0.2, `v=${los.v.toArray().map((x) => x.toFixed(2))}`);
  assert.equal(anzahl(ev, 'loeschen'), 0);
  const ev2 = lauf(new THREE.Vector3(0, 0.6, 3), new THREE.Vector3(0.2, 1.45, -0.6));
  assert.equal(anzahl(ev2, 'loeschen'), 1);
});

test('ZweiHand-Modul direkt: Totzone exakt, Grenzen 0,3–8', () => {
  const pL = new THREE.Vector3(-0.05, 0, 0), pR = new THREE.Vector3(0.05, 0, 0);
  const zh = erstelleZweiHand({ pL, pR, objP: new THREE.Vector3(0, 0, 0), objQ: new THREE.Quaternion(), skala: 1 });
  assert.equal(zh.update(new THREE.Vector3(-0.053, 0, 0), new THREE.Vector3(0.053, 0, 0), 10).skala, 1, '+6 % → 1');
  assert.equal(zh.update(new THREE.Vector3(-0.047, 0.003, 0), new THREE.Vector3(0.047, 0, 0), 20).skala, 1, '−6 % → 1');
  const zh2 = erstelleZweiHand({ pL, pR, objP: new THREE.Vector3(), objQ: new THREE.Quaternion(), skala: 1 });
  let r;
  for (let i = 1; i <= 100; i++) r = zh2.update(new THREE.Vector3(-0.05 - i * 0.01, 0, 0), new THREE.Vector3(0.05 + i * 0.01, 0, 0), i * 100);
  assert.equal(r.skala, 8);
});
