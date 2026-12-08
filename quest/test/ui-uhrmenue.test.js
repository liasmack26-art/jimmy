import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleUhrMenue, SEITEN } from '../src/ui/uhrmenue.js';

// Arm: Handgelenk im Ursprung, Ellbogen Richtung -x, Handrücken (+y des Handgelenks) nach oben
function menueOffen(werte) {
  const m = erstelleUhrMenue({ werte });
  m.setzeArm({ handgelenk: { p: new THREE.Vector3(0, 1, -0.4), q: new THREE.Quaternion() }, ellbogenRichtung: new THREE.Vector3(-1, 0, 0) });
  m.oeffne();
  for (let i = 0; i < 40; i++) m.update(1 / 60, i / 60);
  return m;
}
// lokaler Menüpunkt (x,y,z) → Welt
const welt = (m, x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(m.objekt.matrixWorld);
const mitteVon = (k) => [(k.x0 + k.x1) / 2, (k.y0 + k.y1) / 2];
function tippe(m, x, y, t0) {
  const ev = [];
  ev.push(m.beruehre(welt(m, x, y, 0.03), t0));        // nähern, noch kein Kontakt
  ev.push(m.beruehre(welt(m, x, y, 0.005), t0 + 30));  // Kontakt
  ev.push(m.beruehre(welt(m, x, y, -0.002), t0 + 80)); // drückt leicht
  ev.push(m.beruehre(welt(m, x, y, 0.04), t0 + 140));  // weg
  return ev;
}

test('Menü klappt auf, Frame liegt über dem Arm', () => {
  const m = menueOffen();
  assert.equal(m.offen, true); assert.ok(m.klapp >= 0.999); assert.equal(m.objekt.visible, true);
  // Menü-Mitte liegt Richtung Ellbogen (−x) und 5 cm über dem Handgelenk (+y)
  assert.ok(m.objekt.position.x < -0.1); assert.ok(Math.abs(m.objekt.position.y - 1.05) < 1e-6);
  m.schliesse(); for (let i = 0; i < 40; i++) m.update(1 / 60);
  assert.equal(m.objekt.visible, false);
});

test('Tippen auf Physik-Modus wählt ihn und meldet Auswahl', () => {
  const m = menueOffen();
  const auswahl = []; m.onAuswahl((a) => auswahl.push(a));
  m.zeigeSeite('physik');
  const mond = m.knoepfe.find((k) => k.id === 'modus' && k.wert === 'mond');
  const [x, y] = mitteVon(mond);
  const ev = tippe(m, x, y, 1000);
  assert.equal(ev[0], null);
  assert.equal(ev[1].typ, 'beruehrt');
  assert.equal(ev[3].typ, 'tipp');
  assert.deepEqual(auswahl, [{ seite: 'physik', id: 'modus', wert: 'mond' }]);
  assert.equal(m.werte.physik, 'mond');
  assert.ok(m.knoepfe.find((k) => k.wert === 'mond').aktiv, 'aktiver Modus markiert');
  assert.ok(!m.knoepfe.find((k) => k.wert === 'normal').aktiv);
});

test('Entprellung: zweites Tippen innerhalb 300 ms zählt nicht', () => {
  const m = menueOffen();
  const auswahl = []; m.onAuswahl((a) => auswahl.push(a));
  m.zeigeSeite('einstellungen');
  const [x, y] = mitteVon(m.knoepfe.find((k) => k.id === 'debug'));
  tippe(m, x, y, 1000);
  tippe(m, x, y, 1150); // zu schnell
  assert.equal(auswahl.length, 1);
  tippe(m, x, y, 1800);
  assert.equal(auswahl.length, 2);
  assert.deepEqual(auswahl.map((a) => a.wert), [true, false]);
});

test('Kein Tippen bei langem Halten, geschlossenem Menü oder Finger hinter dem Arm', () => {
  const m = menueOffen();
  const auswahl = []; m.onAuswahl((a) => auswahl.push(a));
  m.zeigeSeite('physik');
  const [x, y] = mitteVon(m.knoepfe.find((k) => k.wert === 'mars'));
  m.beruehre(welt(m, x, y, 0.005), 0); m.beruehre(welt(m, x, y, 0.005), 900); m.beruehre(welt(m, x, y, 0.05), 1000);
  assert.equal(auswahl.length, 0, 'zu lange gehalten');
  m.beruehre(welt(m, x, y, -0.2), 2000); // tief im Arm → kein Kontakt
  assert.equal(m.beruehre(welt(m, x, y, 0.05), 2100), null);
  m.schliesse();
  assert.equal(m.beruehre(welt(m, x, y, 0.005), 3000), null);
  assert.equal(auswahl.length, 0);
});

test('Wischen entlang des Arms wechselt die Seite, ohne zu tippen', () => {
  const m = menueOffen();
  const auswahl = []; m.onAuswahl((a) => auswahl.push(a));
  assert.equal(m.seite, SEITEN[0]);
  const t = 5000; const ev = [];
  for (let i = 0; i <= 8; i++) ev.push(m.beruehre(welt(m, 0.05 - i * 0.012, -0.01, 0.004), t + i * 20));
  ev.push(m.beruehre(welt(m, -0.05, -0.01, 0.05), t + 200));
  const wisch = ev.filter((e) => e && e.typ === 'wisch');
  assert.equal(wisch.length, 1, 'genau ein Seitenwechsel pro Wisch');
  assert.equal(m.seite, SEITEN[1]);
  assert.equal(auswahl.length, 0);
  // zurück
  for (let i = 0; i <= 8; i++) m.beruehre(welt(m, -0.05 + i * 0.012, -0.01, 0.004), t + 1000 + i * 20);
  m.beruehre(welt(m, 0.05, -0.01, 0.05), t + 1300);
  assert.equal(m.seite, SEITEN[0]);
});

test('Reiter antippen, Lautstärke, Regal-Daten, Raum-Info', () => {
  const m = menueOffen({ lautstaerke: 0.5 });
  const auswahl = []; m.onAuswahl((a) => auswahl.push(a));
  const tab = m.knoepfe.find((k) => k.id === 'tab:regal');
  tippe(m, ...mitteVon(tab), 100);
  assert.equal(m.seite, 'regal');
  m.setzeRegal([{ id: 7, name: 'Flugzeug', teile: 34 }, { id: 9, name: 'Atom' }]);
  const flug = m.knoepfe.find((k) => k.id === 'modell' && k.wert === 7);
  tippe(m, ...mitteVon(flug), 600);
  assert.deepEqual(auswahl.at(-1), { seite: 'regal', id: 'modell', wert: 7 });
  m.zeigeSeite('einstellungen');
  tippe(m, ...mitteVon(m.knoepfe.find((k) => k.id === 'lauter')), 1200);
  assert.deepEqual(auswahl.at(-1), { seite: 'einstellungen', id: 'lautstaerke', wert: 0.6 });
  assert.equal(m.werte.lautstaerke, 0.6);
  m.setzeRaum({ ebenen: 12, meshes: 3, labels: ['table', 'wall'] });
  m.zeigeSeite('raum');
  tippe(m, ...mitteVon(m.knoepfe.find((k) => k.id === 'scan')), 2000);
  assert.deepEqual(auswahl.at(-1), { seite: 'raum', id: 'scan', wert: true });
});

test('Menü dreht sich zum Kopf', () => {
  const m = erstelleUhrMenue();
  // Handrücken zeigt nach unten (+y gedreht um 180° um x), Kopf darüber → Normale muss trotzdem nach oben zeigen
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  m.setzeArm({ handgelenk: { p: new THREE.Vector3(0, 1, 0), q }, ellbogenRichtung: new THREE.Vector3(-1, 0, 0), kopf: { p: new THREE.Vector3(0, 1.6, 0.2) } });
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(m.objekt.quaternion);
  assert.ok(n.y > 0.9);
});
