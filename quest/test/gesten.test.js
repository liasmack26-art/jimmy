import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erkenneGesten, flanken, erstelleDoppelPinch, abstand, SCHWELLE } from '../src/gesten.js';

const AUS = { pinch: false, mittel: false };

test('Zeigefinger-Pinch mit Hysterese', () => {
  let z = erkenneGesten(AUS, 0.01, 0.08);
  assert.deepEqual(z, { pinch: true, mittel: false });
  z = erkenneGesten(z, 0.03, 0.08); // zwischen an und aus → bleibt an
  assert.equal(z.pinch, true);
  z = erkenneGesten(z, 0.04, 0.08);
  assert.equal(z.pinch, false);
  assert.equal(erkenneGesten(AUS, 0.025, 0.08).pinch, false, 'über Schwelle an → kein Start');
});

test('Daumen+Mittel = Sprechen, nicht bei Faust', () => {
  let z = erkenneGesten(AUS, 0.06, 0.012);
  assert.deepEqual(z, { pinch: false, mittel: true });
  z = erkenneGesten(z, 0.06, 0.03);
  assert.equal(z.mittel, true, 'Hysterese');
  z = erkenneGesten(z, 0.06, 0.05);
  assert.equal(z.mittel, false);
  // Faust: beide nah → nur Pinch (kleinerer Abstand / Zeige nicht weit genug weg)
  const f = erkenneGesten(AUS, 0.012, 0.015);
  assert.deepEqual(f, { pinch: true, mittel: false });
});

test('laufende Geste gewinnt', () => {
  const z = erkenneGesten({ pinch: false, mittel: true }, 0.015, 0.015);
  assert.deepEqual(z, { pinch: false, mittel: true });
});

test('Flanken', () => {
  const f = flanken(AUS, { pinch: true, mittel: false });
  assert.equal(f.pinchStart, true); assert.equal(f.pinchEnde, false);
  const g = flanken({ pinch: false, mittel: true }, AUS);
  assert.equal(g.mittelEnde, true);
});

test('Doppel-Pinch', () => {
  const d = erstelleDoppelPinch(450, 350);
  const ziel = {};
  assert.equal(d.los(ziel, 1000, 120, false), false);
  assert.equal(d.los(ziel, 1300, 100, false), true);
  assert.equal(d.los(ziel, 1400, 100, false), false, 'danach zurückgesetzt');
  assert.equal(d.los(ziel, 2000, 100, false), false, 'zu spät');
  assert.equal(d.los(ziel, 2200, 600, false), false, 'zu lang gehalten');
  assert.equal(d.los(ziel, 2300, 100, true), false, 'bewegt');
});

test('abstand', () => {
  assert.equal(abstand({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }), 5);
  assert.ok(SCHWELLE.pinchAn < SCHWELLE.pinchAus);
});
