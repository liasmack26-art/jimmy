import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erstellePinch, erstelleSchalter, PINCH_STANDARD } from '../src/hand/pinch.js';
import { zufall } from './handposen.js';

const DT = 1000 / 90;
function lauf(p, werte, t0 = 0) {
  let start = 0, ende = 0, t = t0;
  for (const w of werte) { const z = p.update(w, t); if (z.start) start++; if (z.ende) ende++; t += DT; }
  return { start, ende, t };
}

test('Pinch: Start erst nach Haltezeit, Ende erst über „aus“ + Haltezeit', () => {
  const p = erstellePinch();
  let z = p.update(0.01, 0);
  assert.equal(z.aktiv, false, 'nicht sofort');
  z = p.update(0.01, 30); assert.equal(z.aktiv, false);
  z = p.update(0.01, 55); assert.equal(z.start, true);
  z = p.update(0.03, 70); assert.equal(z.aktiv, true, 'Hysterese: 3 cm hält');
  z = p.update(0.04, 80); assert.equal(z.aktiv, true, 'Ende braucht Haltezeit');
  assert.equal(z.endeSeit, 80);
  z = p.update(0.04, 135); assert.equal(z.ende, true);
  assert.equal(z.endeSeit, 80, 'endeSeit = Beginn des Loslassens (für den Wurf)');
});

test('Pinch: Einzelner Ausreißer startet nichts', () => {
  const p = erstellePinch();
  const r = lauf(p, [0.05, 0.05, 0.005, 0.05, 0.05, 0.006, 0.05, 0.05]);
  assert.equal(r.start, 0);
});

test('Pinch: Flackern an der An-Schwelle (±3 mm) → genau 1 Start, 0 Enden', () => {
  const rnd = zufall(5);
  const p = erstellePinch();
  const werte = Array.from({ length: 360 }, () => PINCH_STANDARD.an + (rnd() * 2 - 1) * 0.003);
  const r = lauf(p, werte);
  assert.equal(r.start, 1); assert.equal(r.ende, 0);
});

test('Pinch: Flackern an der Aus-Schwelle (±3 mm) → höchstens 1 Ende, kein Neustart', () => {
  const rnd = zufall(9);
  const p = erstellePinch();
  lauf(p, Array(10).fill(0.01));
  const werte = Array.from({ length: 360 }, () => PINCH_STANDARD.aus + (rnd() * 2 - 1) * 0.003);
  const r = lauf(p, werte, 1000);
  assert.ok(r.ende <= 1, `Enden ${r.ende}`); assert.equal(r.start, 0);
});

test('Pinch: Wechsel jedes Frame zwischen ganz zu und ganz auf → kein Gewitter', () => {
  const p = erstellePinch();
  const r = lauf(p, Array.from({ length: 300 }, (_, i) => (i % 2 ? 0.008 : 0.06)));
  assert.ok(r.start + r.ende <= 2, `Starts ${r.start}, Enden ${r.ende}`);
});

test('Pinch: Tracking-Aussetzer bis 200 ms werden überbrückt, längere beenden (verloren)', () => {
  const p = erstellePinch();
  let r = lauf(p, Array(10).fill(0.01));
  assert.equal(r.start, 1);
  r = lauf(p, Array(15).fill(null), r.t); // ~167 ms
  assert.equal(r.ende, 0);
  r = lauf(p, Array(5).fill(0.01), r.t);
  assert.equal(p.aktiv, true);
  let ende = null; let t = r.t;
  for (let i = 0; i < 30; i++) { const z = p.update(null, t); if (z.ende) ende = { ...z }; t += DT; }
  assert.ok(ende && ende.verloren, 'langer Verlust beendet mit verloren=true');
});

test('Pinch: niedrige Konfidenz zählt als Aussetzer', () => {
  const p = erstellePinch();
  let t = 0;
  for (let i = 0; i < 10; i++) { p.update(0.005, t, { konfidenz: 0.1 }); t += DT; }
  assert.equal(p.aktiv, false);
});

test('Schalter „ueber“ und erlaubt=false', () => {
  const s = erstelleSchalter({ richtung: 'ueber', an: 0.8, aus: 0.5, haltAn: 20, haltAus: 20 });
  let t = 0, start = false;
  for (let i = 0; i < 5; i++) { if (s.update(0.9, t, { erlaubt: false }).start) start = true; t += DT; }
  assert.equal(start, false);
  for (let i = 0; i < 5; i++) { if (s.update(0.9, t).start) start = true; t += DT; }
  assert.equal(start, true);
  assert.equal(s.update(0.6, t).aktiv, true);
});
