// G Gesten-Härtung: Unit-Tests für die in G gefundenen/behobenen Fehler (Hände, Greifen, Physik/Raum).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { erstelleHandSystem } from '../src/hand/gesten.js';
import { erstelleGreifen } from '../src/hand/greifen.js';
import { erstellePhysik, FEHLT_MAX } from '../src/physik.js';
import { erzeugeHand, simuliere, zufall, handgelenkFuer } from './handposen.js';
import { stumm, fakeEbene, fakeMesh, fakeFrame, laufe, wuerfel as physWuerfel } from './physik-hilfe.js';

function box(id, p, kante = 0.06, extra = {}) {
  const o = {
    id, p: p.clone(), q: new THREE.Quaternion(), skala: 1, basisSkala: 1, zerlegt: false, ...extra,
    pose: () => ({ p: o.p, q: o.q }),
    greifRadius(punkt) {
      const h = (kante / 2) * o.skala;
      const l = punkt.clone().sub(o.p).applyQuaternion(o.q.clone().invert());
      return new THREE.Vector3(Math.max(Math.abs(l.x) - h, 0), Math.max(Math.abs(l.y) - h, 0), Math.max(Math.abs(l.z) - h, 0)).length();
    },
  };
  return o;
}
const anwenden = (objs, g) => { if (!g) return; for (const z of g.ziele) { const o = objs.find((x) => x.id === z.id); if (o) { o.p.copy(z.p); o.q.copy(z.q); o.skala = z.skala; } } };
const anzahl = (ev, typ) => ev.filter((e) => e.typ === typ).length;

function zweiHand(objs, ziel, dauerMs, seed = 5) {
  const rnd = zufall(seed);
  const sys = erstelleHandSystem();
  const greifen = erstelleGreifen({ objekte: () => objs });
  const r = simuliere({
    sys, greifen, dauerMs,
    eingabe: (t) => {
      const z = ziel(t);
      return {
        rechts: erzeugeHand({ art: t < 100 || z.losR ? 'offen' : 'pinch', p: handgelenkFuer(z.r), jitter: 0.002, rnd }),
        links: erzeugeHand({ art: t < 300 || z.losL ? 'offen' : 'pinch', seite: 'links', p: handgelenkFuer(z.l, { seite: 'links' }), jitter: 0.002, rnd }),
      };
    },
    nachher: (res, t, i, g) => anwenden(objs, g),
  });
  return { greifen, ereignisse: r.ereignisse };
}

test('Würfel (nicht zerlegbar): schnelles Auseinanderziehen skaliert nur – kein „zerlegen“, keine Sperre, Skala springt nicht zurück', () => {
  const m = new THREE.Vector3(0, 1.15, -0.45);
  const w = box('w', m, 0.1, { zerlegbar: false });
  const seit = (h) => ({ l: m.clone().add(new THREE.Vector3(-h, 0, 0)), r: m.clone().add(new THREE.Vector3(h, 0, 0)) });
  const { ereignisse } = zweiHand([w], (t) => seit(t < 800 ? 0.065 : Math.min(0.2, 0.065 + (t - 800) / 1000 * 1.2)), 1600);
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 1);
  assert.equal(anzahl(ereignisse, 'zerlegen'), 0, 'kein zerlegen beim Würfel');
  const erwartet = (0.2 / 0.065) / 1.08;
  assert.ok(Math.abs(w.skala - erwartet) < 0.15, `Skala ${w.skala.toFixed(2)} ≈ ${erwartet.toFixed(2)}`);
});

test('Zwei-Hand nur wenn beide dasselbe Objekt pinchen: zweite Hand pincht in der Luft → kein Skalieren', () => {
  const m = new THREE.Vector3(0, 1.15, -0.45);
  const w = box('w', m, 0.06);
  const { ereignisse } = zweiHand([w], (t) => ({
    r: m.clone().add(new THREE.Vector3(0.035, 0, 0)),
    // linke Hand pincht 25 cm daneben und zieht dann weit weg
    l: m.clone().add(new THREE.Vector3(-0.25 - (t > 800 ? (t - 800) / 1000 * 0.3 : 0), 0, 0)),
  }), 1800);
  assert.equal(anzahl(ereignisse, 'greifen'), 1);
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 0);
  assert.equal(w.skala, 1);
});

test('Zerlegtes Modell: Einzelteile einzeln greifbar; zwei Teile zusammenführen → zusammensetzen (Griffe enden still)', () => {
  const m = new THREE.Vector3(0, 1.15, -0.45);
  const a = box('m1#0', m.clone().add(new THREE.Vector3(-0.1, 0, 0)), 0.04, { gruppe: 'm1', zerlegbar: false });
  const b = box('m1#1', m.clone().add(new THREE.Vector3(0.1, 0, 0)), 0.04, { gruppe: 'm1', zerlegbar: false });
  const objs = [a, b];
  const ziel = (t) => {
    const h = t < 900 ? 0.125 : Math.max(0.02, 0.125 - (t - 900) / 1000 * 0.2);
    return { l: m.clone().add(new THREE.Vector3(-h, 0, 0)), r: m.clone().add(new THREE.Vector3(h, 0, 0)) };
  };
  const { ereignisse, greifen } = zweiHand(objs, ziel, 1800);
  assert.equal(anzahl(ereignisse, 'greifen'), 2, 'beide Teile einzeln gegriffen');
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 0, 'kein Zwei-Hand-Skalieren an Teilen');
  const zs = ereignisse.filter((e) => e.typ === 'zusammensetzen');
  assert.equal(zs.length, 1); assert.equal(zs[0].id, 'm1');
  assert.equal(anzahl(ereignisse, 'loslassen'), 0);
  assert.equal(greifen.gehaltenVon('links'), null); assert.equal(greifen.gehaltenVon('rechts'), null);
});

test('Teil mit beiden Händen am selben Teil → kein Skalieren (Teile haben feste Größe)', () => {
  const m = new THREE.Vector3(0, 1.15, -0.45);
  const a = box('m1#0', m, 0.1, { gruppe: 'm1', zerlegbar: false });
  const seit = (h) => ({ l: m.clone().add(new THREE.Vector3(-h, 0, 0)), r: m.clone().add(new THREE.Vector3(h, 0, 0)) });
  const { ereignisse } = zweiHand([a], (t) => seit(t < 800 ? 0.065 : Math.min(0.1, 0.065 + (t - 800) / 1000 * 0.05)), 1800);
  assert.equal(anzahl(ereignisse, 'zweiHandStart'), 0);
  assert.equal(a.skala, 1);
});

test('Pinch-Flackern an der Schwelle (1,0 ↔ 2,2 cm, wechselnder Takt, ±3 mm) → höchstens ein Greifen, kein Loslassen', () => {
  const rnd = zufall(77);
  const ziel = new THREE.Vector3(0.1, 1.1, -0.45);
  const w = box('w', ziel.clone().add(new THREE.Vector3(0, 0, -0.035)));
  const sys = erstelleHandSystem(); const greifen = erstelleGreifen({ objekte: () => [w] });
  const p = handgelenkFuer(ziel);
  const { ereignisse } = simuliere({
    sys, greifen, dauerMs: 3000, fps: 50,
    // erst 20-ms-Flackern, ab 1,5 s „meist zu“ (3 Frames 1,0 cm, 1 Frame 2,2 cm)
    eingabe: (t, i) => ({ rechts: erzeugeHand({ art: t < 200 ? 'offen' : 'pinch', pinchAbstand: (t < 1500 ? i % 2 : i % 4 === 0) ? 0.022 : 0.010, p, jitter: 0.003, rnd }) }),
    nachher: (r, t, i, g) => anwenden([w], g),
  });
  assert.ok(anzahl(ereignisse, 'greifen') <= 1, 'greifen: ' + anzahl(ereignisse, 'greifen'));
  assert.equal(anzahl(ereignisse, 'loslassen'), 0);
});

test('Pinch-Flackern an der Loslass-Schwelle (3,0 ↔ 4,0 cm) → höchstens ein Loslassen, kein erneutes Greifen', () => {
  const rnd = zufall(78);
  const ziel = new THREE.Vector3(0.1, 1.1, -0.45);
  const w = box('w', ziel.clone().add(new THREE.Vector3(0, 0, -0.035)));
  const sys = erstelleHandSystem(); const greifen = erstelleGreifen({ objekte: () => [w] });
  const p = handgelenkFuer(ziel);
  const { ereignisse } = simuliere({
    sys, greifen, dauerMs: 3000, fps: 50,
    eingabe: (t, i) => ({ rechts: erzeugeHand({ art: t < 200 ? 'offen' : 'pinch', pinchAbstand: t < 1000 ? 0.008 : (i % 2 ? 0.030 : 0.040), p, jitter: 0.003, rnd }) }),
    nachher: (r, t, i, g) => anwenden([w], g),
  });
  assert.equal(anzahl(ereignisse, 'greifen'), 1);
  assert.ok(anzahl(ereignisse, 'loslassen') <= 1);
});

// ---------- Physik / Raum ----------
const ref = {};
async function aufTisch() {
  const ph = await erstellePhysik(stumm);
  const tisch = fakeEbene([0, 0.75, -0.5], 0.8);
  const boden = fakeEbene([0, 0, -0.5], 5, { label: 'floor' });
  for (let i = 0; i < 3; i++) ph.raumAusFrame(fakeFrame([tisch, boden]), ref);
  const w = physWuerfel(ph, [0.05, 1.1, -0.45]);
  laufe(ph, 2);
  return { ph, tisch, boden, ...w };
}
const liegt = (obj) => Math.abs(obj.position.y - 0.78) < 0.006;

test('Leerer Raum-Snapshot über 2 s (Quest liefert kurz keine Ebenen) → Tisch bleibt, Würfel fällt nicht, Boden-Hysterese unverändert', async () => {
  const { ph, obj } = await aufTisch();
  for (let i = 0; i < 180; i++) { ph.raumAusFrame(fakeFrame([]), ref); ph.schritt(1 / 90); }
  assert.equal(ph.zimmer.size, 2, 'Kollider bleiben');
  assert.ok(liegt(obj), 'liegt noch: ' + obj.position.y);
  assert.equal(ph.hatErsatzBoden(), false);
});

test('Nur Meshes, Ebenen-Liste leer → Ebenen-Kollider bleiben; Teil-Wegfall wird nach FEHLT_MAX entfernt', async () => {
  const { ph, tisch, boden, obj } = await aufTisch();
  const couch = fakeMesh([2, 0.4, 0]);
  for (let i = 0; i < 120; i++) { ph.raumAusFrame(fakeFrame([], [couch]), ref); ph.schritt(1 / 90); }
  assert.ok(ph.zimmer.has(tisch) && ph.zimmer.has(boden), 'Ebenen bleiben');
  assert.ok(liegt(obj));
  for (let i = 0; i < FEHLT_MAX; i++) ph.raumAusFrame(fakeFrame([boden], [couch]), ref);
  assert.ok(!ph.zimmer.has(tisch), 'wirklich verschwundener Tisch wird entfernt');
});

test('Ruhender Würfel: 300 verrauschte Raum-Updates (±3 mm, neue lastChangedTime, gleiche XRPlane-Objekte) → 0 Bewegung', async () => {
  const { ph, tisch, obj } = await aufTisch();
  const rnd = zufall(9); const p0 = obj.position.clone(); const body = ph.zimmer.get(tisch).body;
  const basis = tisch.planeSpace.pose.transform.position.y;
  for (let i = 0; i < 300; i++) {
    tisch.planeSpace.pose.transform.position.y = basis + (rnd() * 2 - 1) * 0.003;
    tisch.lastChangedTime = 10 + i;
    for (const v of tisch.polygon) { v.x += (rnd() * 2 - 1) * 0.0005; }
    ph.raumAusFrame(fakeFrame([tisch]), ref); ph.schritt(1 / 90);
  }
  assert.equal(ph.zimmer.get(tisch).body, body, 'nicht neu gebaut');
  assert.ok(obj.position.distanceTo(p0) < 0.001, 'Bewegung ' + (obj.position.distanceTo(p0) * 1000).toFixed(2) + ' mm');
});

test('Nach dem Skalieren/Drehen: ruhige, zitternde Hände (±3 mm) → Skala exakt, Drehung < 0,3° (Spiel-Filter)', () => {
  const m = new THREE.Vector3(0, 1.15, -0.45);
  const w = box('w', m, 0.1, { zerlegbar: false });
  let skala = null, q = null, wackeln = false, dS = 0, dW = 0;
  const ziel = (t) => {
    const h = t < 800 ? 0.065 : Math.min(0.11, 0.065 + (t - 800) / 1000 * 0.05);
    const a = t < 1800 ? 0 : Math.min(1, (t - 1800) / 1000) * 30 * Math.PI / 180;
    const d = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(h);
    return { l: m.clone().sub(d), r: m.clone().add(d) };
  };
  const rnd = zufall(12);
  const sys = erstelleHandSystem(); const greifen = erstelleGreifen({ objekte: () => [w] });
  simuliere({
    sys, greifen, dauerMs: 5500,
    eingabe: (t) => { const z = ziel(t); return {
      rechts: erzeugeHand({ art: t < 100 ? 'offen' : 'pinch', p: handgelenkFuer(z.r), jitter: 0.003, winkelJitter: 1, rnd }),
      links: erzeugeHand({ art: t < 300 ? 'offen' : 'pinch', seite: 'links', p: handgelenkFuer(z.l, { seite: 'links' }), jitter: 0.003, winkelJitter: 1, rnd }) }; },
    nachher: (r, t, i, g) => {
      anwenden([w], g);
      if (t > 4000) { if (skala === null) { skala = w.skala; q = w.q.clone(); } else { dS = Math.max(dS, Math.abs(w.skala - skala)); dW = Math.max(dW, w.q.angleTo(q)); if (w.skala !== skala || w.q.angleTo(q) > 1e-6) wackeln = true; } }
    },
  });
  assert.ok(skala > 1.3, 'skaliert: ' + skala);
  assert.ok(dS === 0 && dW < 0.3 * Math.PI / 180, `Skala/Drehung wackeln beim Halten: ΔSkala ${dS.toFixed(4)}, Δ° ${(dW * 180 / Math.PI).toFixed(2)}`);
});
