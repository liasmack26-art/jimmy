import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erstelleKlang } from '../src/look/klang.js';

function fakeCtx() {
  const ctx = { currentTime: 0, sampleRate: 8000, state: 'running', destination: {}, erzeugt: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const knoten = (extra = {}) => { ctx.erzeugt++; return { connect() {}, disconnect() {}, start() {}, stop() {}, ...extra }; };
  ctx.createGain = () => knoten({ gain: param() });
  ctx.createOscillator = () => knoten({ type: 'sine', frequency: param() });
  ctx.createBiquadFilter = () => knoten({ type: '', frequency: param(), Q: param() });
  ctx.createBufferSource = () => knoten({ buffer: null });
  ctx.createBuffer = (k, n) => ({ getChannelData: () => new Float32Array(n) });
  return ctx;
}

test('ohne WebAudio: stille No-ops', () => {
  const k = erstelleKlang({ kontext: () => null });
  assert.equal(k.kontakt(1), false); assert.equal(k.greifen(), false); assert.equal(k.treffer(), false);
  assert.equal(k.summen(true), false); assert.equal(k.stimmen, 0);
});

test('Kontakt: Schwelle, Ratenbegrenzung, Material', () => {
  const ctx = fakeCtx(); const k = erstelleKlang({ kontext: () => ctx });
  assert.equal(k.kontakt(0.001), false, 'zu leise');
  assert.equal(k.kontakt(0.3, 'massiv'), true);
  assert.equal(k.kontakt(0.3, 'massiv'), false, 'gleicher Takt');
  ctx.currentTime = 0.05;
  const vor = ctx.erzeugt;
  assert.equal(k.kontakt(0.3, 'holo'), true);
  assert.ok(ctx.erzeugt > vor);
});

test('Lautstärke 0 = still, Stimmen begrenzt', () => {
  const ctx = fakeCtx(); const k = erstelleKlang({ kontext: () => ctx });
  k.lautstaerke(0); assert.equal(k.menueKlick(), false);
  assert.equal(k.lautstaerke(), 0);
  k.lautstaerke(2); assert.equal(k.lautstaerke(), 1);
  let n = 0; for (let i = 0; i < 30; i++) if (k.treffer()) n++;
  assert.equal(n, 10); assert.equal(k.stimmen, 10);
  ctx.currentTime = 5;
  assert.equal(k.stimmen, 0);
  for (const f of ['greifen', 'loslassen', 'menueKlick', 'ringAn', 'ringAus']) assert.equal(k[f](), true, f);
  assert.equal(k.materialisieren('echt'), true); assert.equal(k.materialisieren('holo'), true);
  assert.equal(k.summen(true), true); assert.equal(k.summen(false), true);
});
