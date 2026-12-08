/**
 * klang.js – dezente, synthetische Klänge (WebAudio, keine Dateien) für das Hologramm-Labor.
 * Alle Töne leise, kurz, mit weichen Hüllkurven; Master-Gain + Limiter; Stimmen begrenzt (max. 10 gleichzeitig).
 *
 * Öffentliche API
 *   erstelleKlang({kontext?: () => AudioContext, lautstaerke=0.7}) → klang
 *   klang.entsperren()                 AudioContext erzeugen/fortsetzen (in einer Nutzer-Geste / beim XR-Start aufrufen)
 *   klang.lautstaerke(x?) → x          global 0..1 (ohne Argument: lesen)
 *   klang.kontakt(impuls, material='massiv'|'holo')  Kollision; impuls in N·s (Rapier), < 0.004 → still; max. 1 pro 25 ms
 *   klang.greifen() / klang.loslassen()               kurzer Tick
 *   klang.materialisieren(zu='echt'|'holo')           Sweep ~0,7 s (echt: abwärts + sanfter Aufsetzer, holo: aufwärts + Schimmer)
 *   klang.menueKlick()                 leiser Glas-Klick
 *   klang.treffer()                    kleiner Jingle (Mülleimer-Treffer)
 *   klang.ringAn() / klang.ringAus()   Jarvis-Ring ein/aus
 *   klang.summen(an)                   sehr leises Hologramm-Summen (Standard aus)
 *   klang.stimmen                      Anzahl gerade klingender Stimmen (Debug/Test)
 *   Ohne AudioContext (Node, kein WebAudio) sind alle Aufrufe stille No-ops.
 *
 * Zusammenbau (F):
 *   const klang = erstelleKlang(); startKnopf.onclick = () => { klang.entsperren(); ... };
 *   physik.onKontakt(({ a, impuls }) => klang.kontakt(impuls, istHolo(a.obj) ? 'holo' : 'massiv'));
 *   uhrmenue Lautstärke → klang.lautstaerke(x)
 */

export function erstelleKlang(opt = {}) {
  const fabrik = opt.kontext || (() => {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    return AC ? new AC() : null;
  });
  let ctx = null, master = null, laut = opt.lautstaerke ?? 0.7, rausch = null;
  let letzterKontakt = -1, summ = null;
  const enden = []; // Endzeiten laufender Stimmen
  const MAX_STIMMEN = 10;

  function init() {
    if (ctx) return ctx;
    try { ctx = fabrik(); } catch { ctx = null; }
    if (!ctx) return null;
    master = ctx.createGain(); master.gain.value = laut;
    if (ctx.createDynamicsCompressor) {
      const lim = ctx.createDynamicsCompressor();
      try { lim.threshold.value = -14; lim.knee.value = 8; lim.ratio.value = 6; lim.attack.value = 0.003; lim.release.value = 0.15; } catch { /* Fake */ }
      master.connect(lim); lim.connect(ctx.destination);
    } else master.connect(ctx.destination);
    return ctx;
  }

  function frei(dauer) {
    if (!init() || laut <= 0.001) return false;
    const jetzt = ctx.currentTime;
    for (let i = enden.length - 1; i >= 0; i--) if (enden[i] <= jetzt) enden.splice(i, 1);
    if (enden.length >= MAX_STIMMEN) return false;
    enden.push(jetzt + dauer);
    return true;
  }

  function rauschPuffer() {
    if (rausch) return rausch;
    const n = Math.floor(ctx.sampleRate * 0.5) || 22050;
    rausch = ctx.createBuffer(1, n, ctx.sampleRate || 44100);
    const d = rausch.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return rausch;
  }

  // Hüllkurve: schneller Anstieg, exponentielles Abklingen
  function huelle(g, t0, spitze, an, ab) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, spitze), t0 + an);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + an + ab);
  }

  function ton({ typ = 'sine', f, f2, t0, an = 0.004, ab = 0.15, pegel = 0.2, ziel = master, filter }) {
    const o = ctx.createOscillator(); o.type = typ;
    o.frequency.setValueAtTime(f, t0);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + an + ab);
    const g = ctx.createGain(); huelle(g, t0, pegel, an, ab);
    if (filter) { o.connect(filter); filter.connect(g); } else o.connect(g);
    g.connect(ziel);
    o.start(t0); o.stop(t0 + an + ab + 0.05);
    return o;
  }

  function rauschen({ t0, dauer = 0.05, pegel = 0.2, f = 1200, q = 1, typ = 'bandpass', f2 }) {
    const s = ctx.createBufferSource(); s.buffer = rauschPuffer();
    const bq = ctx.createBiquadFilter(); bq.type = typ; bq.frequency.setValueAtTime(f, t0); bq.Q.value = q;
    if (f2) bq.frequency.exponentialRampToValueAtTime(f2, t0 + dauer);
    const g = ctx.createGain(); huelle(g, t0, pegel, 0.002, dauer);
    s.connect(bq); bq.connect(g); g.connect(master);
    s.start(t0); s.stop(t0 + dauer + 0.05);
  }

  const k = {
    entsperren() { if (init() && ctx.state === 'suspended' && ctx.resume) ctx.resume().catch?.(() => {}); return !!ctx; },
    lautstaerke(x) {
      if (x !== undefined) { laut = Math.max(0, Math.min(1, Number(x) || 0)); if (master) master.gain.value = laut; }
      return laut;
    },
    get stimmen() { if (!ctx) return 0; const j = ctx.currentTime; return enden.filter((e) => e > j).length; },
    get kontext() { return ctx; },

    kontakt(impuls, material = 'massiv') {
      impuls = Math.abs(Number(impuls) || 0);
      if (impuls < 0.004 || !init()) return false;
      const t0 = ctx.currentTime;
      if (t0 - letzterKontakt < 0.025) return false;
      const st = Math.min(1, Math.log10(1 + impuls * 40) / 1.4); // 0..1
      if (!frei(0.3)) return false;
      letzterKontakt = t0;
      if (material === 'holo') {
        // gläsernes „Ting“, zwei unharmonische Teiltöne
        const f = 1700 + st * 900 + Math.random() * 80;
        ton({ f, t0, ab: 0.22, pegel: 0.05 + 0.10 * st });
        ton({ f: f * 2.76, t0, ab: 0.09, pegel: 0.03 + 0.05 * st });
      } else {
        // trockener Aufsetzer: Rauschklick + tiefer Körper
        rauschen({ t0, dauer: 0.018 + 0.03 * st, pegel: 0.07 + 0.22 * st, f: 900 + 1800 * st, q: 1.4 });
        ton({ f: 150 + 90 * st, f2: 90, t0, ab: 0.05 + 0.06 * st, pegel: 0.06 + 0.22 * st });
      }
      return true;
    },
    greifen() { if (!frei(0.08)) return false; const t0 = ctx.currentTime; ton({ typ: 'triangle', f: 2300, f2: 1900, t0, ab: 0.035, pegel: 0.05 }); ton({ f: 1150, t0: t0 + 0.012, ab: 0.05, pegel: 0.035 }); return true; },
    loslassen() { if (!frei(0.08)) return false; const t0 = ctx.currentTime; ton({ typ: 'triangle', f: 1500, f2: 1100, t0, ab: 0.05, pegel: 0.035 }); return true; },
    materialisieren(zu = 'echt') {
      if (!frei(0.9)) return false;
      const t0 = ctx.currentTime;
      if (zu === 'echt') {
        rauschen({ t0, dauer: 0.65, pegel: 0.05, f: 4200, f2: 500, q: 4 });
        ton({ f: 1400, f2: 260, t0, an: 0.05, ab: 0.6, pegel: 0.04 });
        ton({ f: 120, f2: 80, t0: t0 + 0.62, ab: 0.12, pegel: 0.09 });
      } else {
        rauschen({ t0, dauer: 0.5, pegel: 0.04, f: 500, f2: 5200, q: 4 });
        ton({ f: 330, f2: 1650, t0, an: 0.04, ab: 0.45, pegel: 0.035 });
        ton({ f: 2640, t0: t0 + 0.4, ab: 0.25, pegel: 0.02 });
      }
      return true;
    },
    menueKlick() { if (!frei(0.06)) return false; const t0 = ctx.currentTime; ton({ f: 1760, f2: 1320, t0, an: 0.002, ab: 0.04, pegel: 0.05 }); return true; },
    treffer() {
      if (!frei(0.8)) return false;
      const t0 = ctx.currentTime;
      [1318.5, 1661.2, 1975.5, 2637].forEach((f, i) => ton({ typ: 'triangle', f, t0: t0 + i * 0.07, ab: 0.3 - i * 0.03, pegel: 0.06 }));
      rauschen({ t0: t0 + 0.2, dauer: 0.4, pegel: 0.02, f: 7000, q: 2, typ: 'highpass' });
      return true;
    },
    ringAn() { if (!frei(0.5)) return false; const t0 = ctx.currentTime; ton({ f: 660, t0, an: 0.03, ab: 0.25, pegel: 0.04 }); ton({ f: 990, t0: t0 + 0.09, an: 0.03, ab: 0.3, pegel: 0.035 }); return true; },
    ringAus() { if (!frei(0.5)) return false; const t0 = ctx.currentTime; ton({ f: 990, t0, an: 0.02, ab: 0.2, pegel: 0.03 }); ton({ f: 660, t0: t0 + 0.08, an: 0.02, ab: 0.25, pegel: 0.03 }); return true; },
    summen(an) {
      if (!init()) return false;
      if (an && !summ) {
        const t0 = ctx.currentTime;
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.012, t0 + 0.8); g.connect(master);
        const o1 = ctx.createOscillator(); o1.frequency.value = 110; o1.connect(g); o1.start(t0);
        const o2 = ctx.createOscillator(); o2.frequency.value = 220.7; const g2 = ctx.createGain(); g2.gain.value = 0.4; o2.connect(g2); g2.connect(g); o2.start(t0);
        summ = { g, o: [o1, o2] };
      } else if (!an && summ) {
        const t0 = ctx.currentTime; summ.g.gain.setTargetAtTime(0.0001, t0, 0.15);
        for (const o of summ.o) o.stop(t0 + 0.8);
        summ = null;
      }
      return true;
    },
  };
  return k;
}
