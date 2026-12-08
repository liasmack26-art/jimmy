import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../public/pcm-worklet.js', import.meta.url), 'utf8');

function lade(rate) {
  const reg = {};
  const ctx = {
    sampleRate: rate, __pcmWorkletTest: {}, Math, Float32Array, Int16Array,
    AudioWorkletProcessor: class { constructor() { this.port = { gesendet: [], postMessage(m) { this.gesendet.push(m); } }; } },
    registerProcessor: (name, k) => { reg[name] = k; },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  return { ...ctx.__pcmWorkletTest, reg };
}
const sinus = (f, rate, n, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / rate));
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

function inBloecken(rs, sig, block = 128) {
  const aus = [];
  for (let i = 0; i < sig.length; i += block) aus.push(...rs.verarbeite(sig.subarray(i, i + block)));
  return aus;
}

test('Worklet: 48 kHz → 16 kHz, richtige Länge, Frequenz und Pegel bleiben', () => {
  const { Resampler } = lade(48000);
  const aus = inBloecken(new Resampler(48000, 16000), sinus(1000, 48000, 48000));
  assert.ok(Math.abs(aus.length - 16000) <= 2, 'Länge ' + aus.length);
  const mitte = aus.slice(200);
  let nulldurchgaenge = 0;
  for (let i = 1; i < mitte.length; i++) if ((mitte[i - 1] < 0) !== (mitte[i] < 0)) nulldurchgaenge++;
  const f = nulldurchgaenge / 2 / (mitte.length / 16000);
  assert.ok(Math.abs(f - 1000) < 10, 'Frequenz ' + f);
  assert.ok(Math.abs(rms(mitte) - 0.5 / Math.SQRT2) < 0.02, 'Pegel ' + rms(mitte));
});

test('Worklet: Tiefpass gegen Aliasing (12 kHz bei 48 kHz wird stark gedämpft)', () => {
  const { Resampler } = lade(48000);
  const aus = inBloecken(new Resampler(48000, 16000), sinus(12000, 48000, 48000));
  assert.ok(rms(aus.slice(200)) < 0.01, 'Rest ' + rms(aus.slice(200)));
});

test('Worklet: Blockgrenzen sind nahtlos (krumme Rate 44,1 kHz, Blöcke 128 vs. 1000)', () => {
  const { Resampler } = lade(44100);
  const sig = sinus(440, 44100, 44100);
  const a = inBloecken(new Resampler(44100, 16000), sig, 128);
  const b = inBloecken(new Resampler(44100, 16000), sig, 1000);
  assert.ok(Math.abs(a.length - b.length) <= 1);
  for (let i = 0; i < Math.min(a.length, b.length); i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-5, 'Index ' + i);
  assert.ok(Math.abs(a.length - 16000) <= 2);
});

test('Worklet-Prozessor: schickt 40-ms-Frames (640 Samples PCM16) mit RMS', () => {
  const { reg } = lade(48000);
  const P = reg['pcm16-worklet'];
  assert.ok(P, 'registriert');
  const p = new P({ processorOptions: { zielRate: 16000, frameMs: 40 } });
  const sig = sinus(500, 48000, 48000 * 0.2, 0.25);
  for (let i = 0; i < sig.length; i += 128) assert.equal(p.process([[sig.subarray(i, i + 128)]]), true);
  const m = p.port.gesendet;
  assert.equal(m.length, 5); // 200 ms → 5 Frames
  assert.equal(new Int16Array(m[1].pcm).length, 640);
  assert.ok(Math.abs(m[2].rms - 0.25 / Math.SQRT2) < 0.02, 'rms ' + m[2].rms);
  p.port.onmessage({ data: { typ: 'stop' } });
  assert.equal(p.process([[sig.subarray(0, 128)]]), false);
});
