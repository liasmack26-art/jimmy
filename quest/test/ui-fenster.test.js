import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { passeRechteckEin, ebeneAusPunkten, ebeneAusPose, erstelleFenster, ausDaten, zeichneInhalt } from '../src/ui/fenster.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const nahe = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;
// Wand bei z = -2, Normale +z (zum Raum)
const WAND = { punkt: V(0, 1.5, -2), normal: V(0, 0, 1) };
function gezeichnet(x0, x1, y0, y1, rausch = 0.004) {
  const ps = []; let s = 1;
  const r = () => { s = (s * 16807) % 2147483647; return (s / 2147483647 - 0.5) * 2 * rausch; };
  for (let i = 0; i <= 20; i++) { const t = i / 20; ps.push(V(x0 + (x1 - x0) * t + r(), y0 + r(), -2 + r())); ps.push(V(x1 + r(), y0 + (y1 - y0) * t + r(), -2 + r())); ps.push(V(x1 - (x1 - x0) * t + r(), y1 + r(), -2 + r())); ps.push(V(x0 + r(), y1 - (y1 - y0) * t + r(), -2 + r())); }
  return ps;
}

test('Rechteck auf Wand einpassen (aufrecht, Mitte, Größe)', () => {
  const r = passeRechteckEin(gezeichnet(-0.3, 0.5, 1.2, 1.7), WAND, { betrachter: V(0, 1.6, 0) });
  assert.ok(nahe(r.breite, 0.8, 0.01), 'breite ' + r.breite);
  assert.ok(nahe(r.hoehe, 0.5, 0.01), 'hoehe ' + r.hoehe);
  assert.ok(nahe(r.mitte.x, 0.1, 0.01) && nahe(r.mitte.y, 1.45, 0.01) && nahe(r.mitte.z, -2 + 0.006, 0.002));
  assert.ok(nahe(r.oben.y, 1, 1e-6), 'oben = Welt-y');
  assert.ok(nahe(r.normal.z, 1, 1e-6));
  assert.ok(nahe(r.rechts.x, 1, 1e-6), 'rechts = +x vom Betrachter aus');
});

test('Normale zeigt zum Betrachter, auch wenn die Ebene andersrum kommt', () => {
  const r = passeRechteckEin(gezeichnet(0, 0.4, 1, 1.3), { punkt: V(0, 0, -2), normal: V(0, 0, -1) }, { betrachter: V(0, 1.6, 0) });
  assert.ok(r.normal.z > 0.99);
  assert.ok(r.rechts.x > 0.99);
});

test('Mindestgröße 20 × 15 cm, Ausreißer weit weg von der Wand ignoriert', () => {
  const ps = gezeichnet(0, 0.05, 1, 1.03, 0.001);
  ps.push(V(3, 3, -1)); // 1 m vor der Wand
  const r = passeRechteckEin(ps, WAND);
  assert.ok(nahe(r.breite, 0.2) && nahe(r.hoehe, 0.15));
  assert.ok(nahe(r.mitte.x, 0.025, 0.003) && nahe(r.mitte.y, 1.015, 0.003));
  assert.equal(passeRechteckEin([V(0, 1, -2), V(0.1, 1, -2)], WAND), null, 'zu wenige Punkte');
});

test('Ebene aus Punkten (PCA) und aus WebXR-Pose', () => {
  const e = ebeneAusPunkten(gezeichnet(-0.3, 0.5, 1.2, 1.7));
  assert.ok(Math.abs(e.normal.z) > 0.99);
  const r = passeRechteckEin(gezeichnet(-0.3, 0.5, 1.2, 1.7), undefined, { betrachter: V(0, 1.6, 0) });
  assert.ok(nahe(r.breite, 0.8, 0.015) && nahe(r.hoehe, 0.5, 0.015));
  // WebXR-Plane: Normale = +y der Pose; Wand gedreht um x um 90°
  const q = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), Math.PI / 2);
  const ep = ebeneAusPose({ p: [0, 1.5, -2], q: [q.x, q.y, q.z, q.w] });
  assert.ok(nahe(ep.normal.z, 1, 1e-6));
  // schräg gedrehtes Rechteck auf dem Tisch → Hauptachse folgt der Zeichnung
  const tisch = { punkt: V(0, 0.75, 0), normal: V(0, 1, 0) };
  const a = V(Math.cos(0.5), 0, Math.sin(0.5)), b = V(-Math.sin(0.5), 0, Math.cos(0.5));
  const ps = [];
  for (let i = 0; i <= 10; i++) for (const [u, w] of [[i / 10 * 0.6 - 0.3, -0.1], [i / 10 * 0.6 - 0.3, 0.1], [-0.3, i / 10 * 0.2 - 0.1], [0.3, i / 10 * 0.2 - 0.1]]) ps.push(V(0, 0.75, 0).addScaledVector(a, u).addScaledVector(b, w));
  const rt = passeRechteckEin(ps, tisch);
  assert.ok(nahe(rt.breite, 0.6, 0.01) && nahe(rt.hoehe, 0.2, 0.01), `${rt.breite} × ${rt.hoehe}`);
});

const R0 = { mitte: V(0, 1.5, -1.994), normal: V(0, 0, 1), oben: V(0, 1, 0), breite: 0.6, hoehe: 0.4 };

test('Fenster: Treffer, verschieben auf der Ebene, Ecke ziehen mit Mindestgröße', () => {
  const f = erstelleFenster({ inhalt: 'todos', daten: [], rechteck: R0 });
  assert.deepEqual(f.treffer(V(0.3, 1.7, -1.99)), { art: 'ecke', index: 2 });
  assert.deepEqual(f.treffer(V(0.29, 1.5, -1.98)), { art: 'rahmen' });
  assert.deepEqual(f.treffer(V(0, 1.5, -1.98)), { art: 'innen' });
  assert.equal(f.treffer(V(0, 1.5, -1.5)), null, 'zu weit vor der Wand');
  // Rahmen ziehen: Hand bewegt sich auch etwas von der Wand weg → Fenster bleibt auf der Wand
  assert.equal(f.startZiehen(V(0.29, 1.5, -1.98)), true);
  f.ziehe(V(0.49, 1.4, -1.9)); f.ziehe(V(0.59, 1.3, -1.85));
  f.endeZiehen();
  assert.ok(nahe(f.rechteck.mitte.x, 0.3) && nahe(f.rechteck.mitte.y, 1.3) && nahe(f.rechteck.mitte.z, -1.994));
  // Ecke rechts-oben (index 2) nach außen ziehen, links-unten bleibt fest
  const lu = f.rechteck.mitte.clone().add(V(-0.3, -0.2, 0));
  f.startZiehen(V(0.6, 1.5, -1.99));
  f.ziehe(V(0.9, 1.7, -1.99)); f.endeZiehen();
  assert.ok(nahe(f.rechteck.breite, 0.9) && nahe(f.rechteck.hoehe, 0.6), `${f.rechteck.breite} ${f.rechteck.hoehe}`);
  const lu2 = f.rechteck.mitte.clone().add(V(-f.rechteck.breite / 2, -f.rechteck.hoehe / 2, 0));
  assert.ok(lu.distanceTo(lu2) < 1e-6);
  // über die feste Ecke hinaus → Mindestgröße
  f.startZiehen({ x: 0.75, y: 1.6, z: -1.99, clone() { return V(this.x, this.y, this.z); } }, { art: 'ecke', index: 2 });
  f.ziehe(V(-2, 0, -1.99)); f.endeZiehen();
  assert.ok(nahe(f.rechteck.breite, 0.2) && nahe(f.rechteck.hoehe, 0.15));
  for (let i = 0; i < 40; i++) f.update(1 / 60, i / 60);
  assert.equal(f.objekt.visible, true);
});

test('serialisiere → ausDaten ergibt dasselbe Fenster', () => {
  const f = erstelleFenster({ inhalt: 'wetter', rechteck: R0, anker: 'uuid-1' });
  const j = JSON.parse(JSON.stringify(f.serialisiere()));
  assert.equal(j.inhalt, 'wetter'); assert.equal(j.anker, 'uuid-1'); assert.equal(j.version, 1);
  const g = ausDaten(j);
  assert.equal(g.id, f.id); assert.equal(g.inhalt, 'wetter');
  assert.ok(g.rechteck.mitte.distanceTo(f.rechteck.mitte) < 1e-4);
  assert.equal(g.rechteck.breite, 0.6);
  assert.deepEqual(g.serialisiere(), j);
  assert.throws(() => ausDaten({ inhalt: 'tag' }));
});

// Fake-2D-Kontext: zählt Aufrufe, sammelt Texte
function fakeKontext() {
  const texte = []; let aufrufe = 0;
  const ziel = { texte, measureText: (t) => ({ width: String(t).length * 10 }), createLinearGradient: () => ({ addColorStop() {} }), fillText: (t) => { texte.push(t); aufrufe++; } };
  return new Proxy(ziel, { get: (o, k) => (k in o ? o[k] : k === 'aufrufe' ? aufrufe : () => { aufrufe++; }), set: (o, k, v) => { o[k] = v; return true; } });
}
const text = (c) => c.texte.join('');

test('Inhalte zeichnen mit API-Daten (Tag, Todos, Wetter, Fehler)', () => {
  const jetzt = new Date('2026-12-07T15:20:00');
  const tag = { date: '2026-12-07', blocks: [
    { id: 1, start: '07:45', end: '13:05', title: 'Schule', category: 'schule', note: 'WBS-KA', done: true },
    { id: 2, start: '15:00', end: '16:00', title: 'Projekte', category: 'projekte', note: null, done: false },
    { id: 3, start: '16:00', end: '16:30', title: 'Essen', category: 'essen', done: false }],
    current_block_id: 2, current_progress: 0.33, minutes_left: 40 };
  let c = fakeKontext(); zeichneInhalt(c, 900, 600, 'tag', tag, jetzt);
  assert.ok(text(c).includes('PROJEKTE')); assert.ok(text(c).includes('NOCH 40 MIN')); assert.ok(text(c).includes('TAGESPLAN'));
  c = fakeKontext(); zeichneInhalt(c, 900, 600, 'todos', [{ id: 1, text: 'Lebenslauf', priority: 1, due: '2026-12-07', done: false }, { id: 2, text: 'Abgelehnt', status: 'abgelehnt' }, { id: 3, text: 'Alt', done: true }], jetzt);
  assert.ok(text(c).includes('LEBENSLAUF')); assert.ok(!text(c).includes('ABGELEHNT')); assert.ok(text(c).includes('1 OFFEN · 1 ERLEDIGT')); assert.ok(text(c).includes('HEUTE'));
  const wetter = { ok: true, ort: 'Lörrach', jetzt: { temp: 4, text: 'Bedeckt', icon: 'wolke' }, heute: { min: -1, max: 7, regen_prozent: 80 }, morgen: { min: 0, max: 5, regen_prozent: 10 },
    stunden: Array.from({ length: 12 }, (_, i) => ({ zeit: `${String((15 + i) % 24).padStart(2, '0')}:00`, temp: 4 - i * 0.5, regen_prozent: i * 8, icon: 'regen' })) };
  c = fakeKontext(); zeichneInhalt(c, 900, 600, 'wetter', wetter, jetzt);
  assert.ok(text(c).includes('4°')); assert.ok(text(c).includes('BEDECKT')); assert.ok(text(c).includes('-1° / 7°'));
  c = fakeKontext(); zeichneInhalt(c, 900, 600, 'wetter', { ok: false, detail: 'Open-Meteo weg' }, jetzt);
  assert.ok(text(c).includes('OPEN-METEO WEG'));
  c = fakeKontext(); zeichneInhalt(c, 900, 600, 'tag', null, jetzt);
  assert.ok(text(c).includes('LADE DATEN'));
  for (const icon of ['sonne', 'mond', 'sonne_wolke', 'mond_wolke', 'wolke', 'nebel', 'niesel', 'regen', 'schauer', 'schnee', 'gewitter']) { c = fakeKontext(); zeichneInhalt(c, 400, 300, 'wetter', { ...wetter, jetzt: { ...wetter.jetzt, icon } }, jetzt); }
});

test('Fenster mit injiziertem Canvas zeichnet in den Kontext', () => {
  const kontexte = [];
  const stil = { canvas: (b, h) => { const k = fakeKontext(); kontexte.push(k); return { width: b, height: h, getContext: () => k }; }, textur: () => ({ needsUpdate: false, dispose() {} }) };
  const f = erstelleFenster({ inhalt: 'todos', daten: [{ id: 1, text: 'Test-Todo' }], rechteck: R0, stil });
  f.update(1 / 60, 0);
  assert.equal(kontexte.length, 1);
  assert.ok(text(kontexte[0]).includes('TEST-TODO'));
  assert.equal(f.canvas.width, Math.round(0.6 * 900));
});
