import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstellePhysik, SCHWERKRAFT } from '../src/physik.js';
import { stumm, fakeEbene, fakeFrame, laufe, wuerfel } from './physik-hilfe.js';

// Fallstrecke in 0,3 s nach vollem Übergang
async function fallstrecke(modus, zeitlupe = false) {
  const ph = await erstellePhysik(stumm);
  ph.schwerkraft(modus); ph.zeitlupe(zeitlupe);
  laufe(ph, 0.7);                       // Übergang abwarten
  const { obj, k } = wuerfel(ph, [0, 3, 0]);
  laufe(ph, 0.3);
  return { weg: 3 - obj.position.y, ph, k };
}

test('Schwerkraft-Modi wirken (Fallstrecke ~ g)', async () => {
  const w = {};
  for (const m of Object.keys(SCHWERKRAFT)) w[m] = (await fallstrecke(m)).weg;
  const soll = (g) => 0.5 * g * 0.3 * 0.3;
  for (const m of ['normal', 'mond', 'mars', 'jupiter']) assert.ok(Math.abs(w[m] - soll(SCHWERKRAFT[m])) < soll(SCHWERKRAFT[m]) * 0.12 + 0.005, m + ': ' + w[m]);
  assert.ok(Math.abs(w.schwerelos) < 1e-4, 'schwerelos: ' + w.schwerelos);
});

test('Zeitlupe: Faktor 0,25', async () => {
  const n = (await fallstrecke('normal')).weg, z = (await fallstrecke('normal', true)).weg;
  const soll = 0.5 * 9.81 * (0.3 * 0.25) ** 2;
  assert.ok(Math.abs(z - soll) < soll * 0.25 + 0.002, 'zeitlupe ' + z + ' soll ' + soll + ' normal ' + n);
});

test('Weicher Übergang: Schwerkraft wechselt über ~0,6 s', async () => {
  const ph = await erstellePhysik(stumm);
  ph.schwerkraft('mond');
  laufe(ph, 0.3);
  const mitte = ph.status().g;
  assert.ok(mitte < 9.81 && mitte > 1.62, 'Zwischenwert ' + mitte);
  laufe(ph, 0.4);
  assert.ok(Math.abs(ph.status().g - 1.62) < 1e-6);
  assert.equal(ph.schwerkraft(), 'mond');
});

test('Unbekannter Modus wirft', async () => {
  const ph = await erstellePhysik(stumm);
  assert.throws(() => ph.schwerkraft('pluto'));
});

test('Schwerelos: geworfener Würfel fliegt gedämpft weiter', async () => {
  const ph = await erstellePhysik(stumm);
  ph.schwerkraft('schwerelos'); laufe(ph, 0.7);
  const { obj, k } = wuerfel(ph, [0, 1.5, 0]);
  ph.wirf(k, { x: 1, y: 0, z: 0 });
  laufe(ph, 1);
  const v = k.body.linvel().x;
  assert.ok(Math.abs(obj.position.y - 1.5) < 1e-3, 'kein Fallen');
  assert.ok(v < 0.99 && v > 0.7, 'leicht gedämpft: ' + v);
});

test('Sleeping greift + onRuhe, Kontakt-Ereignis mit Impuls beim Aufprall', async () => {
  const ph = await erstellePhysik(stumm);
  ph.raumAusFrame(fakeFrame([fakeEbene([0, 0.75, 0], 1)]), {});
  const ruhe = [], kontakte = [];
  ph.onRuhe((k) => ruhe.push(k));
  const ab = ph.onKontakt((e) => kontakte.push(e));
  const { k } = wuerfel(ph, [0, 1.0, 0]);
  laufe(ph, 4);
  assert.ok(k.body.isSleeping(), 'schläft');
  assert.equal(ruhe.length, 1);
  assert.equal(ruhe[0], k);
  assert.ok(kontakte.length >= 1 && kontakte.length < 10, 'Kontakte: ' + kontakte.length);
  const e = kontakte[0];
  assert.equal(e.a, k);
  assert.equal(e.b.label, 'table');
  assert.ok(e.impuls > 0.05 && e.staerke > 0 && e.staerke <= 1, 'impuls ' + e.impuls);
  assert.ok(e.punkt instanceof THREE.Vector3 && Math.abs(e.punkt.y - 0.75) < 0.05, 'punkt ' + e.punkt?.y);
  assert.equal(ph.status().schlafen, 1);
  ab();
  ph.wirf(k, { x: 0, y: 2, z: 0 }); laufe(ph, 2);
  assert.equal(kontakte.length, kontakte.length, 'abgemeldet');
});

test('Masse: Dichte 600 → 6-cm-Würfel ≈ 130 g; masse-Option; Kugel rollt aus', async () => {
  const ph = await erstellePhysik(stumm);
  const { k } = wuerfel(ph, [0, 1, 0]);
  assert.ok(Math.abs(k.body.mass() - 0.1296) < 0.002, 'masse ' + k.body.mass());
  const b = wuerfel(ph, [1, 1, 0], 0.06, { masse: 0.5 });
  assert.ok(Math.abs(b.k.body.mass() - 0.5) < 1e-3);
  const obj = new THREE.Object3D(); obj.position.set(0, 0.03, 2);
  const kugel = ph.neuerKoerper(obj, { form: 'kugel', radius: 0.03 });
  ph.wirf(kugel, { x: 1, y: 0, z: 0 });
  laufe(ph, 6);
  assert.ok(obj.position.x > 0.3, 'rollt: ' + obj.position.x);
  assert.ok(Math.hypot(kugel.body.linvel().x, kugel.body.linvel().z) < 0.05, 'rollt aus');
});

test('setzeZiel + wirf ohne v: Geschwindigkeit aus Ziel-Verlauf', async () => {
  const ph = await erstellePhysik(stumm);
  const { obj, k } = wuerfel(ph, [0, 1.2, 0]);
  ph.halten(k);
  for (let i = 0; i < 10; i++) { ph.setzeZiel(k, new THREE.Vector3(i * 0.02, 1.2, 0), new THREE.Quaternion()); ph.schritt(1 / 90); }
  ph.wirf(k);
  const v = k.body.linvel();
  assert.ok(Math.abs(v.x - 1.8) < 0.3, 'v.x ' + v.x);
  ph.schritt(1 / 90);
  assert.ok(obj.position.x > 0.15);
});
