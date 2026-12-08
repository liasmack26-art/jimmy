// Gespräch mit Jimmy wie mit einem Menschen (Stufe 2, Vollduplex).
// Mikro läuft dauerhaft als 16-kHz-PCM16 per WebSocket an den Pi (/api/stt/live → Deepgram live). Der Server meldet
// Zwischentext (teil), Satzenden (satz), Äußerungsende (ende) und Sprechbeginn (spricht). Der Gesprächsmodus bleibt
// offen, bis 20 s nach Jimmys letzter Antwort Stille ist oder Lias „danke Jimmy“ / „tschüss Jimmy“ / „das war's“ sagt.
// Barge-in: spricht Lias, während Jimmy spricht, wird Jimmy sofort still (sprecher.stopp() + beiUnterbrechung()).
// Echo-fest: Server-`spricht` allein reicht NICHT; nötig ist `teil` mit ≥ 2 Zeichen (der nicht nur Jimmys eigene
// Worte wiederholt) ODER lokaler VAD über einer Schwelle ≥ 250 ms, wobei die Schwelle mit Jimmys Ausgabepegel steigt.
// Geht der WebSocket nicht: Rückfall auf Push-to-talk wie Stufe 1 (MediaRecorder → POST /api/stt), Geste halten.
//
// ── API ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// const g = erstelleGespraech({
//   audio,          // aus audio.js: starteMikroStrom, stoppeMikroStrom, mikroHolen, aufnahmeStarten, aufnahmeStoppen, kontext?
//   api,            // { API (Basis-URL …/api/), holeToken(), stt(blob) }  → einfach `import * as net from './api.js'` übergeben
//   sprecher,       // optional, aus sprecher.js (empfohlen): Gespräch kennt dann selbst denkt→jimmy→zuhoeren und stoppt ihn beim Barge-in
//   log,            // log(level, msg, daten)
//   beiText(text),          // Lias hat eine Äußerung beendet → F schickt sie an den Chat (frage)
//   beiZustand(z, vorher),  // 'aus'|'zuhoeren'|'lias'|'denkt'|'jimmy'  → Ring-Modus
//   beiPegel(p, wer),       // 0..1 je Mikro-Frame (wer='lias'); Jimmys Pegel holt F per g.pegel() im Render-Takt
//   beiUnterbrechung(),     // Barge-in: F bricht den laufenden Chat-Stream ab (chatAbbruch.abort()); sprecher ist schon gestoppt
//   beiTeil(text),          // optional: Live-Untertitel während Lias spricht
//   beiEnde(grund),         // optional: 'stille'|'danke'|'stopp'|'verbindung'  (z. B. Ring ausblenden, „Gerne!“-Schnipsel)
//   wsUrl, WS, uhr, optionen  // optional (Tests): eigene URL, WebSocket-Klasse, Uhr {jetzt,setTimeout,clearTimeout}, Zahlen s. STANDARD
// })
// g.start()        Gesprächsmodus an (bzw. im Rückfall: Aufnahme starten)
// g.druecken()     Daumen+Mittelfinger beginnt: startet das Gespräch; spricht Jimmy gerade → unterbricht ihn
// g.loslassen()    Geste endet: im Live-Modus egal (bleibt offen), im Rückfall = Aufnahme senden
// g.stopp(grund?)  Gesprächsmodus aus (WS zu, Mikro-Strom aus, Jimmy still)
// g.zustand()      aktueller Zustand;  g.modus() → 'live'|'ptt';  g.pegel() → 0..1 (Lias oder Jimmy, je nach Zustand)
// g.jimmySprichtAn() / g.jimmySprichtAus() / g.antwortFertig()  – nur nötig OHNE sprecher (sonst automatisch)
//
// ── So stellt F main.js um (Zusammenbau) ──────────────────────────────────────────────────────────────────────────
// 1. import { erstelleSprecher } from './sprecher.js'; import { erstelleGespraech } from './gespraech.js';
//    const sprecher = erstelleSprecher({ audio, log, tts: (t, signal) => net.api('tts', { body: { text: t },
//      headers: { Accept: 'audio/mpeg' }, roh: true, signal }).then((r) => r.arrayBuffer()) });
//    const gespraech = erstelleGespraech({ audio, api: net, sprecher, log, beiText: (t) => frage(t),
//      beiZustand: (z) => ring.setzeModus(z), beiPegel: () => {}, beiUnterbrechung: () => { if (chatAbbruch) chatAbbruch.abort(); },
//      beiTeil: (t) => untertitel(t, 'lias'), beiEnde: () => {} });
//    Nach dem Koppeln/XR-Start einmal: sprecher.ladeSchnipsel({ mhm: 'Mhm.', okay: 'Okay.' }).
// 2. Geste: beiSprechen: (an) => (an ? gespraech.druecken() : gespraech.loslassen())  (statt hoerStart/hoerEnde).
//    Taste/Controller genauso. hoerStart/hoerEnde/sprecheKette/saetze/vorgeholt/ttsKette entfallen.
// 3. frage(text): statt saetze.push/sprecheKette → const m = sprecher.neueAntwort() am Anfang, im delta-Handler
//    sprecher.text(d.text, m), nach net.chat(...) (auch bei error/Abbruch) sprecher.ende(m) – die Marke m sorgt dafür,
//    dass eine per Barge-in abgebrochene Antwort die nächste nicht beendet. stoppeAntwort() → chatAbbruch.abort() + sprecher.stopp().
//    Untertitel 'Erledigt.' o. ä. nur, wenn m noch aktuell ist.
//    Bei client 'quest' + Gespräch: Chat-Stream sofort starten, nicht erst nach Untertitel/Logs (jede ms zählt).
// 4. Render-Takt: ring.setzePegel(gespraech.pegel()); zustand für Kugel/Ring aus gespraech.zustand() statt eigener Variable.
//    __jimmy.hoeren(an) → gespraech.druecken()/loslassen(); __jimmy.status() um gespraech.zustand()/modus() ergänzen.
// 5. Sprachbefehle zum Beenden erkennt das Modul selbst („danke Jimmy“ wird NICHT an den Chat geschickt).
// ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const STANDARD = {
  stilleMs: 20000,         // Gespräch endet nach so viel Stille im Zustand 'zuhoeren'
  vadSchwelle: 0.045,      // Mikro-RMS (Worklet, 0..1) ab dem lokal „Sprache“ gilt
  echoFaktor: 0.08,        // + so viel × Jimmys Ausgabepegel (0..1) → Schwelle steigt, während Jimmy spricht
  vadMinMs: 250,           // so lange über der Schwelle = Lias spricht (lokaler VAD)
  vadLueckeMs: 90,         // kurze Einbrüche unter der Schwelle werden überbrückt
  liasOhneTextMs: 3500,    // VAD-„lias“ ohne erkannten Text → zurück zu 'zuhoeren'
  denktMaxMs: 30000,       // keine Antwort nach so langer Zeit → zurück zu 'zuhoeren'
  verbindenMaxMs: 2500,    // bis dahin muss der Server 'bereit' melden, sonst Rückfall
  backoffMs: [500, 1000, 2000, 4000, 8000], // Wiederverbinden während des Gesprächs
  maxVersuche: 4,          // danach Rückfall auf Push-to-talk
  rueckfallMerkenMs: 60000, // so lange nach einem WS-Fehler direkt Push-to-talk nehmen
  pufferFrames: 75,        // Audio, das während des Verbindens gepuffert wird (≈ 3 s), damit das erste Wort nicht fehlt
  rueckmeldungMs: 1400,    // kommt nach Lias' Satz so lange nichts von Jimmy → „Mhm.“-Schnipsel (0 = aus)
};

// „danke Jimmy“, „tschüss Jimmy“, „das war's“ … (nur wenn kurz oder am Ende der Äußerung)
const ENDE_RE = /(?:^|\s)(?:(?:danke(?:sch(?:oe|ö)n)?|vielen dank|tsch(?:ü|ue)ss?|ciao|bis (?:dann|sp(?:ä|ae)ter)|gute nacht)(?: dir)?,? jimmy|das war(?:'?s| es)(?: jimmy)?|das wars(?: jimmy)?)$/;
export function istEndeSatz(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?…"“„]/g, '').replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
  if (!t) return false;
  if (!ENDE_RE.test(t)) return false;
  return t.split(' ').length <= 7; // „danke jimmy“ am Ende einer langen Anweisung beendet trotzdem nicht
}

// Nur Echo? (alle Wörter des Zwischentexts kommen in dem vor, was Jimmy gerade gesagt hat)
const woerter = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
export function istEcho(teil, jimmyText) {
  const w = woerter(teil);
  if (!w.length || !jimmyText) return false;
  const j = new Set(woerter(jimmyText));
  const treffer = w.filter((x) => j.has(x)).length;
  return treffer / w.length >= 0.75;
}

export function wsUrlAus(apiBasis) {
  const u = new URL('stt/live', apiBasis);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  return u.href;
}

export function erstelleGespraech({
  audio, api, sprecher = null, log = () => {},
  beiText = () => {}, beiZustand = () => {}, beiPegel = () => {}, beiUnterbrechung = () => {}, beiTeil = () => {}, beiEnde = () => {},
  wsUrl = null, WS = null, uhr = null, optionen = {},
} = {}) {
  const o = { ...STANDARD, ...optionen };
  const U = uhr || { jetzt: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (id) => clearTimeout(id) };
  const WSK = WS || (typeof WebSocket !== 'undefined' ? WebSocket : null);

  let z = 'aus';
  let modus = 'live';
  let ws = null, wsBereit = false, wsGen = 0, versuche = 0, warBereit = false;
  let rueckfallBis = 0;
  let puffer = [];
  let gedrueckt = false;
  let liasPegel = 0;
  let vadSeit = null, vadZuletzt = 0, vadAktiv = false;
  let saetze = [];          // erkannte Sätze der laufenden Äußerung
  let letzteFrage = '', jimmyHatGesagt = false; // für Unterbrechen während 'denkt' (Nachsatz anhängen)
  let praefix = '';         // abgebrochene Frage, die vor die nächste Äußerung gehängt wird
  const timer = { stille: null, lias: null, denkt: null, verbinden: null, wieder: null, rueck: null };
  let jimmyManuell = false;  // ohne sprecher: jimmySprichtAn()/Aus()

  const zeit = (name, ms, f) => { if (timer[name]) U.clearTimeout(timer[name]); timer[name] = U.setTimeout(() => { timer[name] = null; f(); }, ms); };
  const aus = (name) => { if (timer[name]) { U.clearTimeout(timer[name]); timer[name] = null; } };

  function setze(neu) {
    if (neu === z) return;
    const alt = z; z = neu;
    aus('stille'); aus('lias'); aus('denkt');
    if (neu === 'zuhoeren' && modus === 'live') zeit('stille', o.stilleMs, () => { log('info', 'Gespräch: Stille → Ende'); stopp('stille'); });
    if (neu === 'denkt') zeit('denkt', o.denktMaxMs, () => { if (z === 'denkt') { log('warn', 'Gespräch: keine Antwort, höre wieder zu'); setze(naechsterRuhezustand()); } });
    if (neu !== 'denkt') aus('rueck');
    try { beiZustand(neu, alt); } catch (e) { console.error('beiZustand', e); }
  }
  const naechsterRuhezustand = () => (modus === 'live' ? 'zuhoeren' : 'aus');

  const jimmySpricht = () => (sprecher ? sprecher.spricht : jimmyManuell);
  const ausgabePegel = () => (sprecher ? sprecher.pegel() : (audio && audio.sprechPegel ? audio.sprechPegel() : 0));

  // ── Sprecher-Ereignisse → Zustand ──
  const abbestellen = sprecher && sprecher.abonniere((e) => {
    if (z === 'aus') return;
    if (e.typ === 'start' && (z === 'denkt' || z === 'zuhoeren')) { jimmyHatGesagt = true; setze('jimmy'); }
    else if (e.typ === 'fertig' && (z === 'jimmy' || z === 'denkt')) setze(naechsterRuhezustand());
  });

  // ── Barge-in ──
  function unterbrechen(warum) {
    log('info', 'Barge-in', { warum, zustand: z });
    if (sprecher) sprecher.stopp(); else if (audio && audio.stoppe) audio.stoppe();
    jimmyManuell = false;
    try { beiUnterbrechung(); } catch (e) { console.error('beiUnterbrechung', e); }
    setze('lias');
    zeit('lias', o.liasOhneTextMs, liasOhneText);
  }
  // Lias-Zustand ohne (weiteren) Text: nichts gesagt → zurück; Sätze da, aber kein 'ende' vom Server → selbst abschließen
  function liasOhneText() {
    if (z !== 'lias') return;
    if (saetze.length) { const t = saetze.join(' '); saetze = []; uebergebe(t); }
    else { praefix = ''; setze(naechsterRuhezustand()); }
  }

  // Lias fängt (vermutlich) an zu reden
  function liasBeginnt(warum, mitText) {
    if (z === 'jimmy' || (z === 'denkt' && mitText)) {
      // während 'denkt' nur mit echtem Text: Lias hängt etwas an → alte Anfrage abbrechen, später zusammen schicken
      praefix = z === 'denkt' && !jimmyHatGesagt ? letzteFrage : '';
      unterbrechen(warum);
      if (mitText) zeit('lias', 8000, liasOhneText);
      return;
    }
    if (z === 'zuhoeren') { setze('lias'); zeit('lias', mitText ? 8000 : o.liasOhneTextMs, liasOhneText); }
    else if (z === 'lias' && mitText) zeit('lias', 8000, liasOhneText);
  }

  // ── Mikro-Frames ──
  function beiFrame(f) {
    if (!f) return;
    const t = U.jetzt();
    const rms = f.rms || 0;
    liasPegel = Math.min(1, rms * 6);
    try { beiPegel(liasPegel, 'lias'); } catch (e) { /* egal */ }
    // lokaler VAD, Schwelle steigt mit Jimmys Ausgabe (Rest-Echo trotz Echo-Unterdrückung)
    const schwelle = o.vadSchwelle + o.echoFaktor * (jimmySpricht() ? ausgabePegel() : 0);
    if (rms > schwelle) { if (vadSeit === null) vadSeit = t; vadZuletzt = t; }
    else if (vadSeit !== null && t - vadZuletzt > o.vadLueckeMs) { vadSeit = null; vadAktiv = false; }
    if (vadSeit !== null && !vadAktiv && t - vadSeit >= o.vadMinMs) {
      vadAktiv = true;
      if (z === 'jimmy' || z === 'zuhoeren') liasBeginnt('vad', false);
    }
    // senden / puffern
    if (!f.pcm) return;
    if (ws && wsBereit) { try { ws.send(f.pcm); } catch (e) { /* Verbindung weg → onclose kümmert sich */ } }
    else if (ws) { puffer.push(f.pcm); if (puffer.length > o.pufferFrames) puffer.shift(); }
  }

  // ── Server-Nachrichten ──
  function beiNachricht(d) {
    switch (d.typ) {
      case 'bereit':
        wsBereit = true; warBereit = true; versuche = 0; aus('verbinden');
        for (const p of puffer) { try { ws.send(p); } catch (e) { break; } }
        puffer = [];
        log('info', 'Live-Spracherkennung bereit');
        break;
      case 'spricht':
        // allein kein Barge-in (könnte Echo sein) – nur Stille-Timer anhalten
        if (z === 'zuhoeren') aus('stille');
        break;
      case 'teil': {
        const text = String(d.text || '').trim();
        if (text.length < 2) break;
        if (z === 'denkt' && woerter(text).length < 2) break; // ein „mhm“ soll keine laufende Anfrage abbrechen
        if ((z === 'jimmy' || jimmySpricht()) && istEcho(text, sprecher ? sprecher.aktuellerText() : '')) { log('debug', 'Echo ignoriert', { text }); break; }
        liasBeginnt('teil', true);
        try { beiTeil([...saetze, text].join(' ')); } catch (e) { /* egal */ }
        break;
      }
      case 'satz': {
        const text = String(d.text || '').trim();
        if (!text) break;
        if ((z === 'jimmy' || jimmySpricht()) && istEcho(text, sprecher ? sprecher.aktuellerText() : '')) break;
        if (z === 'denkt' && woerter(text).length < 2) break;
        if (z !== 'lias') liasBeginnt('satz', true);
        saetze.push(text);
        try { beiTeil(saetze.join(' ')); } catch (e) { /* egal */ }
        break;
      }
      case 'ende': {
        let text = String(d.text || '').trim();
        if (z === 'jimmy' || z === 'denkt') {
          const echo = (z === 'jimmy' || jimmySpricht()) && istEcho(text, sprecher ? sprecher.aktuellerText() : '');
          if (text.length < 2 || echo || (z === 'denkt' && woerter(text).length < 2)) { saetze = []; break; }
          praefix = z === 'denkt' && !jimmyHatGesagt ? letzteFrage : '';
          unterbrechen('ende');
        }
        // Server schickt im 'ende' den ganzen Text; falls leer, die gesammelten Sätze nehmen
        const bisher = saetze.join(' ');
        if (!text || bisher.length > text.length * 1.5) text = bisher || text;
        saetze = [];
        const ganz = (praefix ? praefix + ' ' : '') + text;
        praefix = '';
        uebergebe(ganz);
        break;
      }
      case 'fehler':
        log('warn', 'Live-STT meldet Fehler', { msg: d.msg });
        if (!warBereit) wsFehlgeschlagen('fehler: ' + d.msg);
        break;
      default: break;
    }
  }

  // fertige Äußerung → Chat (oder Gespräch beenden)
  function uebergebe(text) {
    text = String(text || '').trim();
    if (!text) { if (z === 'lias') setze(naechsterRuhezustand()); return; }
    if (istEndeSatz(text)) { log('info', 'Gespräch beendet per Sprache', { text }); stopp('danke'); return; }
    letzteFrage = text; jimmyHatGesagt = false;
    setze('denkt');
    if (sprecher && o.rueckmeldungMs > 0) zeit('rueck', o.rueckmeldungMs, () => { if (z === 'denkt') sprecher.schnipsel('mhm'); });
    try { beiText(text); } catch (e) { console.error('beiText', e); }
  }

  // ── WebSocket ──
  function verbinde() {
    if (!WSK) { wsFehlgeschlagen('kein WebSocket'); return; }
    const token = api && api.holeToken ? api.holeToken() : null;
    const url = wsUrl || wsUrlAus(api && (api.API || api.basis));
    const g = ++wsGen;
    wsBereit = false;
    let s;
    try { s = new WSK(url); } catch (e) { wsFehlgeschlagen('WS: ' + e.message); return; }
    ws = s;
    try { s.binaryType = 'arraybuffer'; } catch (e) { /* egal */ }
    zeit('verbinden', o.verbindenMaxMs, () => { if (g === wsGen && !wsBereit) { log('warn', 'Live-STT antwortet nicht'); schliesseWs(); naechsterVersuch(); } });
    s.onopen = () => { if (g !== wsGen) return; s.send(JSON.stringify({ typ: 'start', token, rate: 16000 })); };
    s.onmessage = (ev) => {
      if (g !== wsGen || typeof ev.data !== 'string') return;
      let d; try { d = JSON.parse(ev.data); } catch (e) { return; }
      beiNachricht(d);
    };
    s.onerror = () => { /* onclose folgt */ };
    s.onclose = (ev) => {
      if (g !== wsGen) return;
      log('warn', 'Live-STT getrennt', { code: ev && ev.code, grund: ev && ev.reason });
      ws = null; wsBereit = false;
      if (z !== 'aus') naechsterVersuch();
    };
  }
  function schliesseWs() {
    aus('verbinden'); aus('wieder');
    const s = ws; ws = null; wsBereit = false; wsGen++; puffer = [];
    if (s) { try { if (s.readyState === 1) s.send(JSON.stringify({ typ: 'stop' })); } catch (e) { /* egal */ } try { s.close(); } catch (e) { /* egal */ } }
  }
  function naechsterVersuch() {
    if (z === 'aus') return;
    if (!warBereit || versuche >= o.maxVersuche) { wsFehlgeschlagen(warBereit ? 'zu viele Abbrüche' : 'nie bereit'); return; }
    const ms = o.backoffMs[Math.min(versuche, o.backoffMs.length - 1)];
    versuche++;
    log('info', 'Live-STT: neuer Versuch', { versuch: versuche, ms });
    zeit('wieder', ms, () => { if (z !== 'aus' && !ws) verbinde(); });
  }

  // WS geht nicht → Push-to-talk
  function wsFehlgeschlagen(grund) {
    log('warn', 'Live-Spracherkennung nicht verfügbar → Push-to-talk', { grund });
    schliesseWs();
    try { audio.stoppeMikroStrom && audio.stoppeMikroStrom(); } catch (e) { /* egal */ }
    modus = 'ptt'; rueckfallBis = U.jetzt() + o.rueckfallMerkenMs;
    if (gedrueckt) pttAufnahme();
    else { setze('aus'); try { beiEnde('verbindung'); } catch (e) { /* egal */ } }
  }

  // ── Push-to-talk (Rückfall, wie Stufe 1) ──
  function pttAufnahme() {
    if (jimmySpricht() || z === 'denkt') unterbrechen('ptt');
    if (!audio.aufnahmeStarten || !audio.aufnahmeStarten()) { log('warn', 'Aufnahme startet nicht'); if (z === 'lias') setze('aus'); return; }
    setze('lias'); aus('lias');
  }
  async function pttEnde() {
    if (!audio.nimmtAuf && z !== 'lias') return;
    const { blob } = await audio.aufnahmeStoppen();
    if (!blob) { setze('aus'); log('info', 'Aufnahme zu kurz'); return; }
    setze('denkt');
    let text = '';
    try { const r = await api.stt(blob); text = (r && r.text || '').trim(); }
    catch (e) { log('error', 'STT-Fehler: ' + e.message, { status: e.status }); setze('aus'); return; }
    if (z !== 'denkt') return;
    if (!text) { setze('aus'); return; }
    if (istEndeSatz(text)) { setze('aus'); try { beiEnde('danke'); } catch (e) { /* egal */ } return; }
    letzteFrage = text; jimmyHatGesagt = false;
    try { beiText(text); } catch (e) { console.error('beiText', e); }
  }

  // ── öffentlich ──
  async function start() {
    if (z !== 'aus') return;
    if (modus === 'ptt' && U.jetzt() < rueckfallBis) { pttAufnahme(); return; }
    modus = 'live'; versuche = 0; warBereit = false; saetze = []; vadSeit = null; vadAktiv = false;
    setze('zuhoeren');
    verbinde(); // parallel zum Mikro-Start: spart die Verbindungszeit
    if (modus !== 'live') return;
    try { await audio.starteMikroStrom(beiFrame); }
    catch (e) { log('warn', 'Mikro-Strom geht nicht: ' + e.message); if (modus === 'live') wsFehlgeschlagen('mikro-strom'); }
    if (z === 'aus' || modus !== 'live') { try { audio.stoppeMikroStrom && audio.stoppeMikroStrom(); } catch (e) { /* egal */ } }
  }

  function stopp(grund = 'stopp') {
    if (z === 'aus' && !ws) return;
    schliesseWs();
    for (const k of Object.keys(timer)) aus(k);
    try { audio.stoppeMikroStrom && audio.stoppeMikroStrom(); } catch (e) { /* egal */ }
    if (grund === 'stopp' && sprecher) sprecher.stopp();
    saetze = []; praefix = ''; vadSeit = null; vadAktiv = false; liasPegel = 0;
    setze('aus');
    try { beiEnde(grund); } catch (e) { /* egal */ }
  }

  function druecken() {
    gedrueckt = true;
    if (z === 'aus') { start(); return; }
    if (modus === 'ptt') { pttAufnahme(); return; }
    if (z === 'jimmy' || z === 'denkt') unterbrechen('geste'); // Geste = „Moment, ich will was sagen“
  }
  function loslassen() {
    gedrueckt = false;
    if (modus === 'ptt' && z === 'lias') pttEnde();
  }

  return {
    start, stopp, druecken, loslassen,
    zustand: () => z,
    modus: () => modus,
    pegel: () => (z === 'jimmy' ? ausgabePegel() : z === 'lias' || z === 'zuhoeren' ? liasPegel : 0),
    jimmySprichtAn() { jimmyManuell = true; jimmyHatGesagt = true; if (z === 'denkt' || z === 'zuhoeren') setze('jimmy'); },
    jimmySprichtAus() { jimmyManuell = false; },
    antwortFertig() { jimmyManuell = false; if (z === 'jimmy' || z === 'denkt') setze(naechsterRuhezustand()); },
    entsorgen() { stopp('stopp'); if (abbestellen) abbestellen(); },
    // nur für Tests/Debug
    _frame: beiFrame,
  };
}
