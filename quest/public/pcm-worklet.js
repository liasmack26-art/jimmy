// AudioWorklet: Mikrofon (z. B. 48 kHz float) → 16 kHz PCM16 mono, Frames à ~40 ms, plus RMS-Pegel.
// Wird von audio.js per audioWorklet.addModule('./pcm-worklet.js') geladen (liegt in public/, base './').
// Nachricht an den Hauptthread: { pcm: ArrayBuffer (Int16 little-endian), rms: 0..1, spitze: 0..1, n: Samples } (pcm wird übertragen, nicht kopiert)
// Steuerung per port: { typ: 'stop' } beendet den Prozessor.
//
// Resampling: erst Tiefpass (FIR, Blackman-gefensterter Sinc, Grenze ~7,2 kHz gegen Aliasing),
// dann lineare Interpolation auf dem gefilterten Signal an gebrochenen Positionen (beliebige Eingangsraten).

class Resampler {
  constructor(eingangsRate, zielRate = 16000, taps = 31) {
    this.schritt = eingangsRate / zielRate; // Eingangs-Samples pro Ausgangs-Sample
    this.filter = null;
    if (this.schritt > 1.001) {
      const fc = Math.min(0.45 * zielRate, 7200) / eingangsRate; // Grenzfrequenz in Zyklen/Sample
      const h = new Float32Array(taps), m = (taps - 1) / 2;
      let summe = 0;
      for (let i = 0; i < taps; i++) {
        const x = i - m;
        const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
        const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
        h[i] = sinc * w; summe += h[i];
      }
      for (let i = 0; i < taps; i++) h[i] /= summe; // Gleichanteil-Verstärkung 1
      this.filter = h;
      this.hist = new Float32Array(taps); // Ringpuffer der letzten Eingangs-Samples
      this.hPos = 0;
    }
    this.pos = 0;          // nächste Ausgangsposition, relativ zum ersten Sample von 'vorher'
    this.vorher = 0;       // letztes gefiltertes Sample des vorigen Blocks (für Interpolation über Blockgrenzen)
    this.hatVorher = false;
  }

  // nimmt Float32-Eingang, liefert Array mit Ausgangs-Samples (float -1..1)
  verarbeite(eingang) {
    let gef = eingang;
    if (this.filter) {
      const h = this.filter, n = h.length, hist = this.hist;
      gef = new Float32Array(eingang.length);
      for (let i = 0; i < eingang.length; i++) {
        hist[this.hPos] = eingang[i];
        this.hPos = (this.hPos + 1) % n;
        let s = 0, k = this.hPos; // ältestes Sample zuerst
        for (let j = 0; j < n; j++) { s += h[j] * hist[k]; k = k + 1 === n ? 0 : k + 1; }
        gef[i] = s;
      }
    }
    // Index 0 = 'vorher' (falls vorhanden), danach gef[0..]
    const off = this.hatVorher ? 1 : 0;
    const laenge = gef.length + off;
    const wert = (i) => (i < off ? this.vorher : gef[i - off]);
    const aus = [];
    let p = this.pos;
    while (p <= laenge - 1) {
      const i0 = Math.floor(p), f = p - i0;
      const a = wert(i0), b = i0 + 1 < laenge ? wert(i0 + 1) : a;
      if (i0 + 1 >= laenge && f > 0) break; // braucht nächsten Block
      aus.push(a + (b - a) * f);
      p += this.schritt;
    }
    // Position auf den nächsten Block umrechnen: dort ist Index 0 = letztes Sample dieses Blocks
    if (gef.length) {
      this.pos = p - (laenge - 1);
      this.vorher = gef[gef.length - 1];
      this.hatVorher = true;
    }
    return aus;
  }
}

function frameAusSamples(samples) {
  const pcm = new Int16Array(samples.length);
  let qs = 0, spitze = 0;
  for (let i = 0; i < samples.length; i++) {
    let v = samples[i];
    if (v > 1) v = 1; else if (v < -1) v = -1;
    qs += v * v; const a = v < 0 ? -v : v; if (a > spitze) spitze = a;
    pcm[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  return { pcm, rms: samples.length ? Math.sqrt(qs / samples.length) : 0, spitze };
}

// Im Worklet registrieren (in Node-Tests gibt es AudioWorkletProcessor nur als Attrappe)
if (typeof AudioWorkletProcessor !== 'undefined' && typeof registerProcessor === 'function') {
  class Pcm16Prozessor extends AudioWorkletProcessor {
    constructor(opt) {
      super();
      const po = (opt && opt.processorOptions) || {};
      const ziel = po.zielRate || 16000;
      this.frameLaenge = Math.round((ziel * (po.frameMs || 40)) / 1000); // 640 Samples = 40 ms
      this.rs = new Resampler(sampleRate, ziel);
      this.puffer = new Float32Array(this.frameLaenge);
      this.fuell = 0;
      this.aktiv = true;
      this.port.onmessage = (e) => { if (e.data && e.data.typ === 'stop') this.aktiv = false; };
    }
    process(inputs) {
      if (!this.aktiv) return false;
      const ein = inputs[0];
      if (!ein || !ein.length || !ein[0]) return true;
      // mono: Kanäle mitteln
      let mono = ein[0];
      if (ein.length > 1) {
        mono = new Float32Array(ein[0].length);
        for (let c = 0; c < ein.length; c++) for (let i = 0; i < mono.length; i++) mono[i] += ein[c][i] / ein.length;
      }
      const aus = this.rs.verarbeite(mono);
      for (let i = 0; i < aus.length; i++) {
        this.puffer[this.fuell++] = aus[i];
        if (this.fuell === this.frameLaenge) {
          const f = frameAusSamples(this.puffer);
          this.port.postMessage({ pcm: f.pcm.buffer, rms: f.rms, spitze: f.spitze, n: this.frameLaenge }, [f.pcm.buffer]);
          this.fuell = 0;
        }
      }
      return true;
    }
  }
  registerProcessor('pcm16-worklet', Pcm16Prozessor);
}

// Für Node-Tests (vm-Kontext): Klassen nach außen geben
if (typeof globalThis !== 'undefined' && globalThis.__pcmWorkletTest) {
  globalThis.__pcmWorkletTest.Resampler = Resampler;
  globalThis.__pcmWorkletTest.frameAusSamples = frameAusSamples;
}
