// Mikro (MediaRecorder webm/opus + Pegel) und Wiedergabe (WebAudio mit Analyser für die Kugel).
export function erstelleAudio(log) {
  let ac = null, mikro = null, mikroAn = null, ausAn = null, aufnahme = null, teile = [], aufnahmeStart = 0;
  const puf = new Uint8Array(1024);
  let quelle = null; // laufende Wiedergabe

  function kontext() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ac = new AC();
      ausAn = ac.createAnalyser(); ausAn.fftSize = 512; ausAn.smoothingTimeConstant = 0.55;
      ausAn.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  }

  // Mikro-Erlaubnis holen (vor dem XR-Start, in einer Nutzer-Geste)
  async function mikroHolen() {
    kontext();
    if (mikro) return true;
    try {
      mikro = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      const src = ac.createMediaStreamSource(mikro);
      mikroAn = ac.createAnalyser(); mikroAn.fftSize = 1024; mikroAn.smoothingTimeConstant = 0.3;
      src.connect(mikroAn);
      log('info', 'Mikro bereit', { spuren: mikro.getAudioTracks().map((t) => t.label) });
      return true;
    } catch (e) { log('error', 'Mikro verweigert/fehlt: ' + e.message, { name: e.name }); return false; }
  }

  function typ() {
    const kand = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    for (const t of kand) if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
    return '';
  }

  function aufnahmeStarten() {
    if (!mikro || aufnahme) return false;
    teile = [];
    const t = typ();
    try { aufnahme = new MediaRecorder(mikro, t ? { mimeType: t, audioBitsPerSecond: 32000 } : undefined); }
    catch (e) { log('error', 'MediaRecorder geht nicht: ' + e.message); return false; }
    aufnahme.ondataavailable = (ev) => { if (ev.data && ev.data.size) teile.push(ev.data); };
    aufnahme.start(250);
    aufnahmeStart = performance.now();
    return true;
  }

  // Stoppt und liefert {blob, dauer} (blob null, wenn zu kurz)
  function aufnahmeStoppen() {
    return new Promise((ok) => {
      const r = aufnahme; aufnahme = null;
      if (!r) { ok({ blob: null, dauer: 0 }); return; }
      const dauer = performance.now() - aufnahmeStart;
      r.onstop = () => {
        const blob = new Blob(teile, { type: (r.mimeType || 'audio/webm').split(';')[0] });
        teile = [];
        ok({ blob: dauer < 350 || blob.size < 800 ? null : blob, dauer });
      };
      try { r.stop(); } catch (e) { ok({ blob: null, dauer }); }
    });
  }

  function pegelAus(an) {
    if (!an) return 0;
    const n = an.fftSize;
    const b = puf.length >= n ? puf : new Uint8Array(n);
    an.getByteTimeDomainData(b);
    let s = 0; for (let i = 0; i < n; i++) { const v = (b[i] - 128) / 128; s += v * v; }
    return Math.sqrt(s / n);
  }
  const mikroPegel = () => Math.min(1, pegelAus(mikroAn) * 5);
  const sprechPegel = () => (quelle ? Math.min(1, pegelAus(ausAn) * 4.5) : 0);

  // MP3 abspielen; Promise endet, wenn fertig (oder gestoppt)
  async function spiele(arrayBuffer) {
    kontext();
    const buf = await ac.decodeAudioData(arrayBuffer.slice(0));
    return new Promise((ok) => {
      const q = ac.createBufferSource(); q.buffer = buf; q.connect(ausAn);
      q.onended = () => { if (quelle === q) quelle = null; ok(); };
      quelle = q; q.start();
    });
  }
  function stoppe() { if (quelle) { const q = quelle; quelle = null; try { q.stop(); } catch (e) { /* egal */ } } }

  return {
    kontext, mikroHolen, aufnahmeStarten, aufnahmeStoppen, mikroPegel, sprechPegel, spiele, stoppe,
    get nimmtAuf() { return !!aufnahme; },
    get spielt() { return !!quelle; },
    get hatMikro() { return !!mikro; },
  };
}
