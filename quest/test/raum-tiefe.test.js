import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { sitzungsOptionen, starteSitzung, tiefeZuPunkten, erstelleTiefe, tiefeInfo, wendeAn2D, DEPTH_OPTIONEN } from '../src/tiefe.js';

test('sitzungsOptionen: Stufen voll → ohne Tiefe → minimal', () => {
  const v = sitzungsOptionen(0);
  assert.deepEqual(v.requiredFeatures, ['local-floor']);
  assert.ok(v.optionalFeatures.includes('depth-sensing') && v.optionalFeatures.includes('mesh-detection') && !v.optionalFeatures.includes('camera-access'));
  assert.deepEqual(v.depthSensing.usagePreference, ['cpu-optimized', 'gpu-optimized']);
  assert.deepEqual(v.depthSensing.dataFormatPreference, ['luminance-alpha', 'float32']);
  assert.ok(sitzungsOptionen(0, { mitKamera: true }).optionalFeatures.includes('camera-access'));
  const o = sitzungsOptionen(1);
  assert.ok(!o.optionalFeatures.includes('depth-sensing') && !o.depthSensing && o.optionalFeatures.includes('plane-detection'));
  assert.deepEqual(sitzungsOptionen(2).optionalFeatures, ['hand-tracking']);
  v.depthSensing.usagePreference.push('x');
  assert.equal(DEPTH_OPTIONEN.usagePreference.length, 2, 'Konstante unverändert');
});

const fakeXr = (fehlerBis, fehler) => {
  const versuche = [];
  return { versuche, requestSession: async (modus, opt) => { versuche.push(opt); if (versuche.length <= fehlerBis) throw fehler(); return { modus, opt }; } };
};
const speicher = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('starteSitzung: Fallback bei NotSupported, Stufe gemerkt', async () => {
  const sp = speicher();
  const xr = fakeXr(1, () => Object.assign(new Error('The requested session configuration is not supported'), { name: 'NotSupportedError' }));
  const r = await starteSitzung(xr, 'immersive-ar', { speicher: sp });
  assert.equal(r.stufe, 1); assert.equal(r.name, 'ohne-tiefe'); assert.equal(xr.versuche.length, 2);
  const xr2 = fakeXr(0);
  const r2 = await starteSitzung(xr2, 'immersive-ar', { speicher: sp });
  assert.equal(r2.stufe, 1, 'startet bei gemerkter Stufe');
  const xr3 = fakeXr(5, () => new TypeError('bad enum'));
  await assert.rejects(starteSitzung(xr3, 'immersive-ar', {}), TypeError);
  assert.equal(xr3.versuche.length, 3);
});

test('starteSitzung: „requires user activation“ → kein weiterer Versuch, brauchtKlick', async () => {
  const xr = fakeXr(5, () => Object.assign(new Error("Failed to execute 'requestSession' on 'XRSystem': The requested session requires user activation."), { name: 'SecurityError' }));
  await assert.rejects(starteSitzung(xr, 'immersive-ar', {}), (e) => e.brauchtKlick === true);
  assert.equal(xr.versuche.length, 1);
});

test('tiefeZuPunkten: Mitte mit 2 m Tiefe → (0,0,-2), Ansicht verschoben', () => {
  const proj = new THREE.PerspectiveCamera(90, 1, 0.1, 100).projectionMatrix.toArray();
  const ansicht = new THREE.Matrix4().makeTranslation(1, 1.6, 0).toArray();
  const p = tiefeZuPunkten({ tiefe: () => 2, projektion: proj, ansicht }, [1, 1]);
  assert.equal(p.length, 3);
  assert.ok(Math.abs(p[0] - 1) < 1e-5 && Math.abs(p[1] - 1.6) < 1e-5 && Math.abs(p[2] + 2) < 1e-5, p.join());
  // oben links (u,v klein) → links oben
  const q = tiefeZuPunkten({ tiefe: (u, v) => (u < 0.5 && v < 0.5 ? 1 : null), projektion: proj, ansicht: new THREE.Matrix4().toArray() }, [2, 2]);
  assert.equal(q.length, 3); assert.ok(q[0] < 0 && q[1] > 0 && Math.abs(q[2] + 1) < 1e-5);
  assert.deepEqual(wendeAn2D(null, 0.3, 0.4), [0.3, 0.4]);
});

test('erstelleTiefe: CPU-Weg sammelt gedrosselt, Voxel-Dedup, inaktiv = nichts', () => {
  const tiefe = erstelleTiefe({ intervall: 1000 });
  const proj = new THREE.PerspectiveCamera(90, 1, 0.1, 100).projectionMatrix.toArray();
  const view = { projectionMatrix: proj, transform: { matrix: new THREE.Matrix4().toArray() } };
  const frame = { getViewerPose: () => ({ views: [view] }), getDepthInformation: () => ({ getDepthInMeters: () => 2 }) };
  assert.equal(tiefe.update(frame, {}, 0), 0, 'nicht gestartet');
  const s = { enabledFeatures: ['depth-sensing'], depthUsage: 'cpu-optimized', depthDataFormat: 'float32' };
  assert.deepEqual(tiefeInfo(s), { aktiv: true, nutzung: 'cpu-optimized', format: 'float32' });
  tiefe.start(s);
  const n1 = tiefe.update(frame, {}, 0);
  assert.ok(n1 > 100, 'punkte ' + n1);
  assert.equal(tiefe.update(frame, {}, 500), 0, 'gedrosselt');
  assert.equal(tiefe.update(frame, {}, 1500), 0, 'gleiche Voxel → nichts Neues');
  assert.equal(tiefe.punkte().length, tiefe.anzahl * 3);
  // getDepthInformation wirft → abgeschaltet, kein Absturz
  const kaputt = { ...frame, getDepthInformation: () => { throw new Error('x'); } };
  const t2 = erstelleTiefe({ intervall: 0 }); t2.start(s);
  assert.equal(t2.update(kaputt, {}, 0), 0); assert.equal(t2.status().cpuKaputt, true);
  assert.equal(tiefeInfo({ enabledFeatures: [] }).aktiv, false);
});
