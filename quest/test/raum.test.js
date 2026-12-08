import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leseRaumFrame, exportiereScan, scanZuSnapshot, erstelleRaum, erstelleBodenSchaetzer, f32ZuBase64, base64ZuF32, u32ZuBase64, base64ZuU32, SCAN_MERKER } from '../src/raum.js';
import { erstellePhysik } from '../src/physik.js';
import { stumm, fakeEbene, fakeMesh, fakeFrame, laufe, wuerfel } from './physik-hilfe.js';

const speicher = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

test('Base64 Float32/Uint32 hin und zurück', () => {
  const f = new Float32Array([1.5, -2.25, 3e-3, 1e6]), u = new Uint32Array([0, 1, 4294967295, 7]);
  assert.deepEqual([...base64ZuF32(f32ZuBase64(f))], [...f]);
  assert.deepEqual([...base64ZuU32(u32ZuBase64(u))], [...u]);
  const gross = new Float32Array(100000).map((_, i) => i * 0.5);
  assert.deepEqual(base64ZuF32(f32ZuBase64(gross)), gross);
});

test('leseRaumFrame: Ebenen + Meshes mit Labels, stabile IDs, fehlende Features', () => {
  const t = fakeEbene([0, 0.75, -0.5], 0.8), m = fakeMesh([1, 0.4, 0], { label: 'couch' });
  const a = leseRaumFrame(fakeFrame([t], [m]), {});
  const b = leseRaumFrame(fakeFrame([t], [m]), {});
  assert.equal(a.ebenen.length, 1); assert.equal(a.meshes.length, 1);
  assert.equal(a.ebenen[0].id, b.ebenen[0].id);
  assert.equal(a.ebenen[0].label, 'table'); assert.deepEqual(a.ebenen[0].p, [0, 0.75, -0.5]);
  assert.deepEqual(a.ebenen[0].polygon[1], [0.4, -0.4]);
  assert.equal(a.meshes[0].label, 'couch');
  const c = leseRaumFrame(fakeFrame(undefined, undefined), {});
  assert.equal(c.ebenen, undefined); assert.equal(c.meshes, undefined);
});

test('Export im Raum-Scan-Format (Spec) + Rückweg in die Physik', async () => {
  const snap = leseRaumFrame(fakeFrame([fakeEbene([0, 0.75, -0.5], 0.8), fakeEbene([0, 0, 0], 4, { label: 'floor' })], [fakeMesh([1, 0.4, 0])]), {});
  const tp = new Float32Array([0, 1, 2, 3, 4, 5]);
  const scan = exportiereScan(snap, { geraet: 'Quest 3', bodenY: 0, tiefenpunkte: tp, jetzt: new Date('2026-12-07T23:00:00Z') });
  assert.equal(scan.version, 1); assert.equal(scan.frame, 'local-floor'); assert.equal(scan.geraet, 'Quest 3');
  assert.equal(scan.erfasst, '2026-12-07T23:00:00.000Z');
  assert.equal(scan.ebenen.length, 2);
  const e = scan.ebenen[0];
  assert.deepEqual(Object.keys(e).sort(), ['id', 'label', 'orientierung', 'polygon', 'pose']);
  assert.equal(e.label, 'table'); assert.equal(e.orientierung, 'horizontal');
  assert.equal(e.pose.p.length, 3); assert.equal(e.pose.q.length, 4); assert.ok(Array.isArray(e.polygon[0]) && e.polygon[0].length === 2);
  const m = scan.meshes[0];
  assert.equal(m.label, 'couch'); assert.equal(typeof m.positionen, 'string'); assert.equal(typeof m.indizes, 'string');
  assert.equal(base64ZuF32(m.positionen).length, 12); assert.equal(base64ZuU32(m.indizes).length, 6);
  assert.equal(scan.anker.boden_y, 0); assert.equal(typeof scan.anker.hinweis, 'string');
  assert.equal(scan.tiefenpunkte.anzahl, 2);
  const json = JSON.parse(JSON.stringify(scan));
  // Rückweg: gespeicherter Scan → Physik-Kollider, Würfel liegt auf dem Tisch
  const ph = await erstellePhysik(stumm);
  const s2 = scanZuSnapshot(json);
  for (let i = 0; i < 3; i++) ph.raumAusDaten(s2);
  assert.equal(ph.zimmer.size, 3);
  assert.equal(ph.hatErsatzBoden(), false);
  const { obj } = wuerfel(ph, [0, 1, -0.5]);
  laufe(ph, 2);
  assert.ok(Math.abs(obj.position.y - 0.78) < 0.006, 'y=' + obj.position.y);
});

test('Keine Raumdaten → initiateRoomCapture genau einmal (Merker in localStorage)', async () => {
  const sp = speicher(), logs = [];
  let aufrufe = 0;
  const session = { initiateRoomCapture: () => { aufrufe++; return Promise.resolve(); } };
  const raum = erstelleRaum({ log: (l, m) => logs.push(m), speicher: sp });
  const leer = fakeFrame([], []);
  raum.update(leer, {}, 0, session);
  assert.equal(raum.zustand, 'warte');
  raum.update(leer, {}, 1000, session);
  assert.equal(aufrufe, 0, 'erst nach 3 s');
  raum.update(leer, {}, 3500, session);
  assert.equal(aufrufe, 1); assert.equal(raum.zustand, 'scan'); assert.ok(sp.getItem(SCAN_MERKER));
  assert.equal(raum.hinweis().anzeigen, true);
  raum.update(leer, {}, 9000, session);
  assert.equal(aufrufe, 1);
  // Scan fertig → Daten da
  raum.update(fakeFrame([fakeEbene([0, 0, 0], 4, { label: 'floor' })], []), {}, 20000, session);
  assert.equal(raum.zustand, 'ok'); assert.equal(raum.hinweis().anzeigen, false);
  // Neue Sitzung auf demselben Gerät: kein automatischer Scan mehr, Hinweis „leer“
  raum.sitzungEnde();
  raum.update(leer, {}, 0, session); raum.update(leer, {}, 4000, session);
  assert.equal(aufrufe, 1); assert.equal(raum.zustand, 'leer');
  // Manuell (Uhr-Menü) geht einmal pro Sitzung
  assert.equal(await raum.scanNeu(session), true); assert.equal(aufrufe, 2);
  assert.equal(await raum.scanNeu(session), false); assert.equal(aufrufe, 2);
});

test('Ohne initiateRoomCapture / ohne Features → nicht-moeglich; Fehler beim Scan abgefangen', async () => {
  const r1 = erstelleRaum({ speicher: speicher() });
  r1.update(fakeFrame([], []), {}, 0, {}); r1.update(fakeFrame([], []), {}, 4000, {});
  assert.equal(r1.zustand, 'nicht-moeglich'); assert.match(r1.hinweis().text, /Raumeinrichtung/);
  const r2 = erstelleRaum({ speicher: speicher() });
  r2.update(fakeFrame(), {}, 0, {}); r2.update(fakeFrame(), {}, 4000, {});
  assert.equal(r2.zustand, 'nicht-moeglich');
  const r3 = erstelleRaum({ speicher: speicher() });
  const s3 = { initiateRoomCapture: () => { throw new Error('kaputt'); } };
  r3.update(fakeFrame([], []), {}, 0, s3); r3.update(fakeFrame([], []), {}, 4000, s3);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(r3.zustand, 'nicht-moeglich');
});

test('sendeScan: PUT room/scan, gedrosselt (60 s) und nur bei wesentlicher Änderung', async () => {
  const raum = erstelleRaum({ speicher: speicher() });
  const aufrufe = [];
  const api = async (pfad, opt) => { aufrufe.push({ pfad, opt }); return { ok: true, groesse: 123, ebenen: 1, meshes: 0 }; };
  const tisch = fakeEbene([0, 0.75, -0.5], 0.8);
  assert.equal(await raum.sendeScan(api, { jetzt: 0 }), null, 'ohne Daten nichts');
  raum.update(fakeFrame([tisch], []), {}, 0, {});
  const a = await raum.sendeScan(api, { jetzt: 100000 });
  assert.equal(a.ok, true); assert.equal(aufrufe.length, 1);
  assert.equal(aufrufe[0].pfad, 'room/scan'); assert.equal(aufrufe[0].opt.method, 'PUT'); assert.equal(aufrufe[0].opt.body.version, 1);
  // gleich danach: gedrosselt
  raum.update(fakeFrame([tisch, fakeEbene([0, 0, 0], 4, { label: 'floor' })], []), {}, 0, {});
  assert.equal(await raum.sendeScan(api, { jetzt: 130000 }), null);
  // nach 60 s mit Änderung → senden
  assert.ok(await raum.sendeScan(api, { jetzt: 170000 })); assert.equal(aufrufe.length, 2);
  // nach weiteren 60 s ohne wesentliche Änderung (2 mm Jitter) → nicht
  tisch.planeSpace.pose.transform.position = { x: 0.002, y: 0.751, z: -0.5 };
  raum.update(fakeFrame([tisch, fakeEbene([0, 0, 0], 4, { label: 'floor' })], []), {}, 0, {});
  assert.equal(await raum.sendeScan(api, { jetzt: 300000 }), null); assert.equal(aufrufe.length, 2);
  assert.ok(await raum.sendeScan(api, { jetzt: 300001, erzwingen: true }));
  // Fehler beim Senden → null, kein Wurf
  const r2 = erstelleRaum({}); r2.update(fakeFrame([tisch], []), {}, 0, {});
  assert.equal(await r2.sendeScan(async () => { throw new Error('offline'); }, { jetzt: 1e6 }), null);
});

test('Boden-Schätzung ohne Raum', () => {
  const b = erstelleBodenSchaetzer();
  assert.equal(b.update(1.7, [1.0, 1.1]), 0, 'local-floor gilt');
  assert.equal(b.update(1.7, [null, -0.5]), 0, 'einzelner Tracking-Ausreißer senkt den Boden nicht');
  let y = 0; for (let i = 0; i < 15; i++) y = b.update(1.7, [null, i === 3 ? -0.4 : -0.12]);
  assert.equal(y.toFixed(2), '-0.13', 'Hand länger unter dem Boden (höchster Wert der Strecke zählt)');
  const c = erstelleBodenSchaetzer();
  assert.ok(Math.abs(c.update(2.6, []) - 0.95) < 1e-9, 'Kopf unplausibel hoch');
  assert.equal(c.kalibriere(0.2).toFixed(2), '0.19');
  assert.equal(c.update(2.6, [-1]).toFixed(2), '0.19', 'kalibriert bleibt');
});
