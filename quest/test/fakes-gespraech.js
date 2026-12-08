// Attrappen für gespraech/sprecher-Tests (kein Browser): Uhr, WebSocket, Audio, TTS.
export function fakeUhr() {
  let t = 0, id = 0;
  const timer = new Map();
  return {
    jetzt: () => t,
    setTimeout: (f, ms) => { const i = ++id; timer.set(i, { f, bis: t + ms }); return i; },
    clearTimeout: (i) => { timer.delete(i); },
    // Zeit vorspulen und fällige Timer der Reihe nach auslösen
    vor(ms) {
      const ziel = t + ms;
      for (;;) {
        let naechster = null;
        for (const [i, x] of timer) if (x.bis <= ziel && (!naechster || x.bis < naechster[1].bis)) naechster = [i, x];
        if (!naechster) break;
        timer.delete(naechster[0]); t = naechster[1].bis; naechster[1].f();
      }
      t = ziel;
    },
  };
}

export function fakeWSKlasse() {
  const instanzen = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.gesendet = []; this.zu = false; instanzen.push(this); }
    send(x) { this.gesendet.push(x); }
    close() { this.zu = true; this.readyState = 3; }
    // Test-Helfer
    oeffne() { this.readyState = 1; this.onopen && this.onopen(); }
    melde(obj) { this.onmessage && this.onmessage({ data: JSON.stringify(obj) }); }
    trenne(code = 1006) { this.readyState = 3; this.onclose && this.onclose({ code, reason: '' }); }
  }
  FakeWS.instanzen = instanzen;
  return FakeWS;
}

// Audio-Attrappe: spiele() endet erst, wenn der Test es will (oder bei stoppe())
export function fakeAudio() {
  const a = {
    gespielt: [], stopps: 0, laufend: null, beiFrame: null, stromAn: false, aufnahme: false, pegelWert: 0.5,
    async starteMikroStrom(f) { a.beiFrame = f; a.stromAn = true; return a.stoppeMikroStrom; },
    stoppeMikroStrom() { a.stromAn = false; },
    async mikroHolen() { return true; },
    aufnahmeStarten() { a.aufnahme = true; return true; },
    async aufnahmeStoppen() { a.aufnahme = false; return { blob: { size: 2000, type: 'audio/webm' }, dauer: 1200 }; },
    get nimmtAuf() { return a.aufnahme; },
    spiele(puffer) {
      a.gespielt.push(puffer);
      return new Promise((ok) => { a.laufend = { puffer, ok }; });
    },
    fertigSpielen() { const l = a.laufend; a.laufend = null; if (l) l.ok(); },
    stoppe() { a.stopps++; a.fertigSpielen(); },
    sprechPegel() { return a.laufend ? a.pegelWert : 0; },
    async dekodiere(ab) { return { dekodiert: ab }; },
  };
  return a;
}

export const warte = () => new Promise((r) => setImmediate(r));
export async function warteViel(n = 5) { for (let i = 0; i < n; i++) await warte(); }
