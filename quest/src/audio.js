// Mikro (MediaRecorder webm/opus + Pegel), Live-PCM für das Vollduplex-Gespräch (AudioWorklet → 16 kHz PCM16)
// und Wiedergabe (WebAudio mit Analyser für Kugel/Ring).
// Alles läuft über EINEN AudioContext: Jimmys Stimme geht über denselben Kontext raus, in dem auch das Mikro hängt,
// und getUserMedia hat echoCancellation/noiseSuppression/autoGainControl an → Chromium (Quest-Browser) nimmt die
// Ausgabe als Echo-Referenz. Ohne das würde Jimmy sich selbst hören und „unterbrechen“.
//
// API (Stufe 1, bleibt): kontext(), mikroHolen(), aufnahmeStarten(), aufnahmeStoppen() → {blob,dauer},
//   mikroPegel(), sprechPegel(), spiele(ArrayBuffer|AudioBuffer) → Promise (Ende), stoppe(), nimmtAuf, spielt, hatMikro
// Neu (Stufe 2): starteMikroStrom(beiFrame({pcm:ArrayBuffer Int16 16 kHz, rms, spitze, n})) → Promise<stoppFn>,
//   stoppeMikroStrom(), dekodiere(ArrayBuffer) → Promise<AudioBuffer>, streamtMikro
export function erstelleAudio(log) {
  let ac = null, mikro = null, mikroAn = null, mikroSrc = null, ausAn = null, aufnahme = null, teile = [], aufnahmeStart = 0;
  let worklet = null, workletGeladen = null, stummAus = null, stopps = 0;
  const puf = new Uint8Array(1024);
  let quelle = null; // laufende Wiedergabe

  function kontext() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { ac = new AC({ latencyHint: 'interactive' }); } catch (e) { ac = new AC(); }
      ausAn = ac.createAnalyser(); ausAn.fftSize = 512; ausAn.smoothingTimeConstant = 0.55;
      ausAn.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  }

  // Mikro-Erlaubnis holen (vor dem XR-Start, in einer Nutzer-Geste)
  // Gleichzeitige Anfragen (XR-Klick + erste Sprech-Geste) teilen sich EINE getUserMedia-Abfrage.
  let mikroAnfrage = null;
  function mikroHolen() {
    kontext();
    if (mikro) return Promise.resolve(true);
    if (!mikroAnfrage) mikroAnfrage = mikroHolenEcht().finally(() => { mikroAnfrage = null; });
    return mikroAnfrage;
  }
  async function mikroHolenEcht() {
    try {
      mikro = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      const src = ac.createMediaStreamSource(mikro);
      mikroSrc = src;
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

  // Live-Mikro als 16-kHz-PCM16 (für /api/stt/live). Lädt das Worklet einmal (Pfad relativ zur Seite, base './').
  async function starteMikroStrom(beiFrame) {
    kontext();
    if (!mikro && !(await mikroHolen())) throw new Error('Kein Mikro');
    if (!ac.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('AudioWorklet fehlt');
    if (!workletGeladen) {
      const url = new URL('./pcm-worklet.js', document.baseURI).href;
      workletGeladen = ac.audioWorklet.addModule(url).catch((e) => { workletGeladen = null; throw e; });
    }
    await workletGeladen;
    stoppeMikroStrom();
    const node = new AudioWorkletNode(ac, 'pcm16-worklet', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
      processorOptions: { zielRate: 16000, frameMs: 40 },
    });
    node.port.onmessage = (e) => { if (worklet === node) { try { beiFrame(e.data); } catch (err) { console.error('Mikro-Frame', err); } } };
    // Worklet muss am Graphen hängen, damit er sicher läuft → stumm an die Ausgabe
    if (!stummAus) { stummAus = ac.createGain(); stummAus.gain.value = 0; stummAus.connect(ac.destination); }
    mikroSrc.connect(node); node.connect(stummAus);
    worklet = node;
    log('info', 'Mikro-Strom an', { rate: ac.sampleRate });
    return stoppeMikroStrom;
  }
  function stoppeMikroStrom() {
    const n = worklet; worklet = null;
    if (!n) return;
    try { n.port.postMessage({ typ: 'stop' }); } catch (e) { /* egal */ }
    try { mikroSrc && mikroSrc.disconnect(n); } catch (e) { /* egal */ }
    try { n.disconnect(); } catch (e) { /* egal */ }
  }

  // MP3 → AudioBuffer (für vorab dekodierte Sätze: spart beim Abspielen Zeit)
  async function dekodiere(arrayBuffer) { kontext(); return ac.decodeAudioData(arrayBuffer.slice(0)); }

  // MP3 (ArrayBuffer) oder fertigen AudioBuffer abspielen; Promise endet, wenn fertig (oder gestoppt)
  async function spiele(daten) {
    kontext();
    const stand = stopps; // wurde während des Dekodierens gestoppt (Barge-in) → nicht mehr abspielen
    const buf = typeof AudioBuffer !== 'undefined' && daten instanceof AudioBuffer ? daten : await ac.decodeAudioData(daten.slice(0));
    if (stand !== stopps) return;
    return new Promise((ok) => {
      const q = ac.createBufferSource(); q.buffer = buf; q.connect(ausAn);
      q.onended = () => { if (quelle === q) quelle = null; ok(); };
      quelle = q; q.start();
    });
  }
  function stoppe() { stopps++; if (quelle) { const q = quelle; quelle = null; try { q.stop(); } catch (e) { /* egal */ } } }

  return {
    kontext, mikroHolen, aufnahmeStarten, aufnahmeStoppen, mikroPegel, sprechPegel, spiele, stoppe,
    starteMikroStrom, stoppeMikroStrom, dekodiere,
    get streamtMikro() { return !!worklet; },
    get nimmtAuf() { return !!aufnahme; },
    get spielt() { return !!quelle; },
    get hatMikro() { return !!mikro; },
  };
}
