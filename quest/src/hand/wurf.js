/**
 * Wurfgeschwindigkeit per linearer Regression (kleinste Quadrate) über die letzten ~100 ms.
 * Robuster als „letzte Position minus vorletzte“: einzelne Zitter-Samples verfälschen den Wurf nicht.
 * Rein, ohne Browser, in node testbar.
 *
 * Öffentliche API
 *   WURF_STANDARD = { fensterMs:100, minSamples:3, maxGeschw:15, maxWinkelGeschw:30, puffer:64 }
 *   erstelleWurfMesser(opt?) → {
 *     add(p:Vector3, t:ms, q?:Quaternion),                     // jedes Frame (gefilterte oder rohe Griffpose)
 *     geschwindigkeit(out?:Vector3, bisT?:ms) → Vector3 (m/s),   // Regression im Fenster [bisT-fenster, bisT]
 *     winkelGeschwindigkeit(out?:Vector3, bisT?:ms) → Vector3 (rad/s, Weltachsen),
 *     reset(), anzahl }
 *   bisT: z. B. der Zeitpunkt, an dem das Loslassen begann (pinch.endeSeit) – so zählt die Haltezeit
 *   des Loslassens (in der die Hand schon abbremst) nicht mit.
 *
 * Nutzung im Zusammenbau:
 *   const w = erstelleWurfMesser();  // pro Hand
 *   w.add(griffPunkt, t, griffQuat);  // jedes XRFrame
 *   if (pinch.ende) physik.wirf(koerper, w.geschwindigkeit(new THREE.Vector3(), pinch.endeSeit), w.winkelGeschwindigkeit());
 */
import * as THREE from 'three';

export const WURF_STANDARD = {
  fensterMs: 100,       // Regressionsfenster
  minSamples: 3,        // darunter → 0 (z. B. direkt nach Tracking-Verlust)
  maxGeschw: 15,        // m/s, Deckel gegen Tracking-Sprünge
  maxWinkelGeschw: 30,  // rad/s
  puffer: 64,           // max. gemerkte Samples
};

export function erstelleWurfMesser(opt = {}) {
  const o = { ...WURF_STANDARD, ...opt };
  const s = []; // {t, x, y, z, q}
  const fenster = (bisT) => {
    const ende = bisT ?? (s.length ? s[s.length - 1].t : 0);
    return s.filter((e) => e.t <= ende + 0.5 && e.t >= ende - o.fensterMs - 0.5);
  };
  return {
    get anzahl() { return s.length; },
    reset() { s.length = 0; },
    add(p, t, q) {
      if (s.length && t <= s[s.length - 1].t) return;
      // nach einer Lücke (Tracking weg) alte Samples verwerfen
      if (s.length && t - s[s.length - 1].t > o.fensterMs) s.length = 0;
      s.push({ t, x: p.x, y: p.y, z: p.z, q: q ? q.clone() : null });
      if (s.length > o.puffer) s.shift();
    },
    geschwindigkeit(out = new THREE.Vector3(), bisT) {
      const f = fenster(bisT);
      out.set(0, 0, 0);
      if (f.length < o.minSamples) return out;
      const n = f.length;
      let mt = 0; for (const e of f) mt += e.t; mt /= n;
      let stt = 0, sx = 0, sy = 0, sz = 0, mx = 0, my = 0, mz = 0;
      for (const e of f) { mx += e.x; my += e.y; mz += e.z; } mx /= n; my /= n; mz /= n;
      for (const e of f) {
        const dt = (e.t - mt) / 1000;
        stt += dt * dt; sx += dt * (e.x - mx); sy += dt * (e.y - my); sz += dt * (e.z - mz);
      }
      if (stt <= 0) return out;
      out.set(sx / stt, sy / stt, sz / stt);
      if (out.length() > o.maxGeschw) out.setLength(o.maxGeschw);
      return out;
    },
    winkelGeschwindigkeit(out = new THREE.Vector3(), bisT) {
      const f = fenster(bisT).filter((e) => e.q);
      out.set(0, 0, 0);
      if (f.length < 2) return out;
      const a = f[0], b = f[f.length - 1];
      const dtS = (b.t - a.t) / 1000;
      if (dtS <= 0) return out;
      // Δq = b * a⁻¹ (Drehung in Weltachsen)
      const dq = b.q.clone().multiply(a.q.clone().invert());
      if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
      const winkel = 2 * Math.acos(Math.min(1, dq.w));
      const sinH = Math.sqrt(Math.max(0, 1 - dq.w * dq.w));
      if (sinH < 1e-6) return out;
      out.set(dq.x / sinH, dq.y / sinH, dq.z / sinH).multiplyScalar(winkel / dtS);
      if (out.length() > o.maxWinkelGeschw) out.setLength(o.maxWinkelGeschw);
      return out;
    },
  };
}
