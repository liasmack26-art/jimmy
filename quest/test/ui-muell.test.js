import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleMuelleimer, berechnePunkte, trifftOeffnung } from '../src/ui/muell.js';

const speicher = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
const V = (x, y, z) => new THREE.Vector3(x, y, z);

test('Treffer nur von oben durch die Öffnung', () => {
  const e = erstelleMuelleimer({ position: V(1, 0, -1), speicher: speicher() });
  assert.equal(e.pruefeTreffer(V(1.02, 0.28, -1), V(1.0, 0.33, -1)), true, 'fällt mittig rein');
  assert.equal(e.pruefeTreffer(V(1.3, 0.28, -1), V(1.3, 0.33, -1)), false, 'daneben');
  assert.equal(e.pruefeTreffer(V(1.0, 0.33, -1), V(1.0, 0.28, -1)), false, 'von unten nach oben');
  assert.equal(e.pruefeTreffer(V(1.0, 0.2, -1), V(1.0, 0.25, -1)), false, 'schon drin, kreuzt Rand nicht');
  assert.equal(e.pruefeTreffer(V(1.125, 0.28, -1), V(1.125, 0.33, -1)), false, 'Kugel auf dem Rand');
  // schnelle schräge Bahn: kreuzt die Ebene innerhalb, obwohl beide Punkte außerhalb liegen
  assert.equal(trifftOeffnung(V(0.2, 0.2, 0), V(-0.2, 0.4, 0), { mitte: [0, 0], randY: 0.3, radius: 0.13 }), true);
  assert.equal(trifftOeffnung(V(0.4, 0.2, 0), V(0.2, 0.4, 0), { mitte: [0, 0], randY: 0.3, radius: 0.13 }), false);
});

test('Punkte nach Entfernung und Bogen', () => {
  assert.equal(berechnePunkte({ entfernung: 1 }), 10);
  assert.equal(berechnePunkte({ entfernung: 2 }), 55);
  assert.equal(berechnePunkte({ entfernung: 3 }), 100);
  assert.ok(berechnePunkte({ entfernung: 0.5 }) < 10);
  assert.equal(berechnePunkte({ entfernung: 10 }), 150);
  assert.equal(berechnePunkte({ entfernung: 2, scheitelUeberRand: 0.6 }), Math.round(55 * 1.25));
  assert.equal(berechnePunkte({ entfernung: 2, scheitelUeberRand: 0.1 }), 55);
  for (let d = 0; d < 5; d += 0.25) assert.ok(berechnePunkte({ entfernung: d + 0.25 }) >= berechnePunkte({ entfernung: d }), 'monoton');
});

test('Wurf verfolgen: Wertung, Highscore gespeichert', () => {
  const sp = speicher();
  const e = erstelleMuelleimer({ position: V(0, 0, 0), speicher: sp });
  // Bogenwurf aus 2 m Entfernung, Abwurf 1,2 m hoch
  const abwurf = V(2, 1.2, 0); e.beginneWurf(abwurf);
  const v = V(-2.19, 3.5, 0), g = -9.81; let p = abwurf.clone(), vorher, w = null;
  for (let i = 0; i < 400 && !w; i++) { vorher = p.clone(); const dt = 1 / 90; v.y += g * dt; p.addScaledVector(v, dt); w = e.pruefeWurf(p, vorher); }
  assert.ok(w, 'Treffer erkannt');
  assert.equal(w.bogen, true);
  assert.ok(w.entfernung > 1.9 && w.entfernung < 2.1);
  assert.equal(w.punkte, berechnePunkte({ entfernung: w.entfernung, bogen: true }));
  assert.equal(w.rekord, true);
  assert.equal(sp.getItem('jimmy-muell-highscore'), String(w.punkte));
  // neuer Eimer liest Highscore
  const e2 = erstelleMuelleimer({ speicher: sp });
  assert.equal(e2.highscore, w.punkte);
  const w2 = e2.werteTreffer({ abwurf: V(1, 1, 0), scheitelY: 1.05 });
  assert.equal(w2.rekord, false); assert.equal(e2.highscore, w.punkte); assert.equal(w2.punkte, 10);
});

test('Verschieben bleibt am Boden, Griff erkennt Hand am Eimer', () => {
  const e = erstelleMuelleimer({ position: V(0, 0.01, 0), speicher: speicher() });
  assert.equal(e.griffBei(V(0.1, 0.2, 0)), true);
  assert.equal(e.griffBei(V(0.5, 0.2, 0)), false);
  e.ziehe(V(0.7, 0.9, -0.3));
  assert.deepEqual(e.position.toArray(), [0.7, 0.01, -0.3]);
  for (let i = 0; i < 100; i++) e.update(1 / 60, i / 60);
});
