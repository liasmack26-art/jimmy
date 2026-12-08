// Sprecher: satzweise TTS-Warteschlange für Jimmys Antworten (Stufe 2, Vollduplex).
// Text kommt gestreamt aus dem Chat-SSE (delta), wird mit teileSaetze() in Sätze zerlegt; jeder Satz wird sofort
// per TTS geholt (bis zu `vorab` Sätze parallel im Voraus) und vorab dekodiert, damit er ohne Lücke abspielbar ist.
// stopp() (Barge-in) bricht alles ab: Wiedergabe, laufende TTS-fetches (AbortController) und die Warteschlange.
//
// API:
//   const sp = erstelleSprecher({ audio, tts, log, vorab = 2, uhr })
//     audio: { spiele(ArrayBuffer|AudioBuffer) → Promise, stoppe(), sprechPegel() → 0..1, dekodiere?(ArrayBuffer) → Promise<AudioBuffer> }
//     tts(text, signal) → Promise<ArrayBuffer | {daten: ArrayBuffer}>   (signal = AbortSignal, bitte an fetch weitergeben)
//   const m = sp.neueAntwort()  neue Antwort beginnen (bricht eine laufende ab), liefert Marke m
//   sp.text(delta, m?)      gestreamten Antworttext anhängen (zerlegt in Sätze, erster Satz schon ab 4 Zeichen)
//   sp.satz(text, m?)       ganzen Satz direkt einreihen
//   sp.ende(m?)             Antwort-Stream ist fertig (Rest wird gesprochen) → danach Ereignis 'fertig'
//                           Mit Marke m werden Nachzügler einer abgebrochenen Antwort (Barge-in) ignoriert – bitte immer mitgeben.
//   sp.stopp()              sofort alles abbrechen (Barge-in) → Ereignis 'gestoppt'
//   sp.ladeSchnipsel({mhm:'Mhm.', okay:'Okay.'}) → Promise   kurze Rückmeldungen vorab holen + dekodieren
//   sp.schnipsel(name) → bool   Rückmeldung sofort abspielen (nur wenn gerade nichts spricht)
//   sp.pegel() → 0..1       Ausgabepegel (HUD-Ring, Echo-Schwelle im Gespräch)
//   sp.spricht / sp.beschaeftigt / sp.aktuellerText()   Zustand; aktuellerText = zuletzt gesprochene Sätze (Echo-Erkennung)
//   sp.abonniere(cb({typ:'start'|'satz'|'fertig'|'gestoppt'|'fehler', text?})) → abbestellen-Funktion
//     'start' = erster Ton einer Antwort, 'satz' = Satz beginnt, 'fertig' = Antwort komplett gesprochen (auch wenn leer)
//
// Latenz: erster Satz geht schon ab 4 Zeichen raus („Klar!“), lange erste Sätze ohne Punkt werden ab ~70 Zeichen am
// Komma geteilt. Was noch Zeit kostet: TTS-Server-Latenz pro Satz (ElevenLabs flash ~300 ms, Edge ~500–900 ms bis zum
// ganzen MP3; /api/tts liefert zwar gestreamt, wir warten aber auf das ganze MP3, weil decodeAudioData ganze Dateien
// braucht – nächster Schritt wäre MediaSource/Streaming-PCM vom Server).
import { teileSaetze, fuerSprache } from './sse.js';

export function erstelleSprecher({ audio, tts, log = () => {}, vorab = 2 } = {}) {
  let gen = 0;
  let offen = '';            // noch nicht zerlegter Antworttext
  let saetzeDieserAntwort = 0;
  let endeGemeldet = false;
  let gestartet = false;     // 'start' dieser Antwort schon gemeldet
  let laeuftGen = -1;        // Generation der aktiven Abspiel-Schleife (alte Schleifen laufen nach stopp() still aus)
  let spricht = false;
  const schlange = [];       // [{text, ac, p}] in Reihenfolge
  const zuletzt = [];        // zuletzt gesprochene Sätze (Echo-Erkennung)
  const abos = new Set();
  const schnipsel = new Map(); // name → {text, puffer}
  let schnipselSpielt = false;

  const melde = (typ, text) => { for (const f of [...abos]) { try { f({ typ, text }); } catch (e) { console.error('Sprecher-Abo', e); } } };

  async function hole(text, signal) {
    const r = await tts(text, signal);
    const daten = r && r.daten ? r.daten : r;
    if (!daten) throw new Error('TTS leer');
    if (audio.dekodiere) { try { return await audio.dekodiere(daten); } catch (e) { log('warn', 'Vorab-Dekodieren fehlgeschlagen', { msg: e.message }); } }
    return daten;
  }

  // so viele Sätze vorab holen wie erlaubt (der gerade spielende zählt nicht mit)
  function holeVorab() {
    let aktiv = 0;
    for (const e of schlange) {
      if (!e.p) {
        if (aktiv > vorab) break;
        e.ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
        e.p = hole(e.text, e.ac && e.ac.signal);
        e.p.catch(() => {});
      }
      aktiv++;
    }
  }

  function einreihen(text) {
    const s = fuerSprache(text);
    if (!s) return;
    saetzeDieserAntwort++;
    schlange.push({ text: s, ac: null, p: null });
    holeVorab();
    if (laeuftGen !== gen) schleife(gen);
  }

  async function schleife(g) {
    laeuftGen = g;
    try {
      while (schlange.length && g === gen) {
        const e = schlange[0];
        if (!e.p) holeVorab();
        let puffer;
        try { puffer = await e.p; }
        catch (err) {
          if (g !== gen) break;
          log('error', 'TTS-Fehler: ' + (err && err.message), { status: err && err.status });
          melde('fehler', e.text);
          schlange.shift(); holeVorab();
          continue;
        }
        if (g !== gen) break;
        schlange.shift();
        holeVorab(); // nächsten schon holen, während dieser spielt
        if (!gestartet) { gestartet = true; melde('start', e.text); }
        spricht = true;
        zuletzt.push(e.text); if (zuletzt.length > 3) zuletzt.shift();
        melde('satz', e.text);
        try { await audio.spiele(puffer); } catch (err) { log('error', 'Abspielen fehlgeschlagen: ' + (err && err.message)); }
        if (g === gen) spricht = false;
      }
    } finally {
      if (laeuftGen === g) { laeuftGen = -1; spricht = false; }
      if (g === gen) pruefeFertig();
    }
  }

  function pruefeFertig() {
    if (endeGemeldet && !schlange.length && laeuftGen !== gen) {
      endeGemeldet = false;
      melde('fertig');
    }
  }

  function abbrechenIntern() {
    gen++;
    for (const e of schlange) { try { e.ac && e.ac.abort(); } catch (err) { /* egal */ } }
    schlange.length = 0;
    offen = ''; endeGemeldet = false; gestartet = false; saetzeDieserAntwort = 0;
    const warAktiv = laeuftGen === gen || spricht || schnipselSpielt;
    spricht = false; schnipselSpielt = false;
    try { audio.stoppe(); } catch (e) { /* egal */ }
    return warAktiv;
  }

  return {
    neueAntwort() { abbrechenIntern(); return gen; },

    text(delta, marke) {
      if (!delta || (marke !== undefined && marke !== gen)) return;
      offen += delta;
      const erster = saetzeDieserAntwort === 0;
      let { saetze, rest } = teileSaetze(offen, erster ? 4 : 12);
      // langer erster Satz ohne Satzende: am Komma teilen, damit Jimmy früher loslegt
      if (erster && !saetze.length && rest.length > 70) {
        const k = rest.lastIndexOf(', ');
        if (k > 25) { saetze = [rest.slice(0, k + 1)]; rest = rest.slice(k + 2); }
      }
      offen = rest;
      saetze.forEach(einreihen);
    },

    satz(text, marke) { if (marke === undefined || marke === gen) einreihen(text); },

    ende(marke) {
      if (marke !== undefined && marke !== gen) return; // Nachzügler einer abgebrochenen Antwort
      if (offen.trim()) { const r = offen; offen = ''; einreihen(r); }
      endeGemeldet = true;
      pruefeFertig();
    },

    stopp() {
      const war = abbrechenIntern();
      melde('gestoppt');
      return war;
    },

    async ladeSchnipsel(liste) {
      await Promise.all(Object.entries(liste).map(async ([name, text]) => {
        try { schnipsel.set(name, { text, puffer: await hole(text, null) }); }
        catch (e) { log('warn', 'Schnipsel nicht geladen', { name, msg: e.message }); }
      }));
      return [...schnipsel.keys()];
    },

    schnipsel(name) {
      const s = schnipsel.get(name);
      if (!s || spricht || schnipselSpielt || laeuftGen === gen) return false;
      schnipselSpielt = true;
      zuletzt.push(s.text); if (zuletzt.length > 3) zuletzt.shift();
      Promise.resolve(audio.spiele(s.puffer)).catch(() => {}).finally(() => { schnipselSpielt = false; });
      return true;
    },

    pegel() { return spricht || schnipselSpielt ? Math.max(0, Math.min(1, audio.sprechPegel ? audio.sprechPegel() : 0)) : 0; },
    get spricht() { return spricht || schnipselSpielt; },
    get beschaeftigt() { return laeuftGen === gen || schlange.length > 0 || spricht || schnipselSpielt; },
    aktuellerText() { return zuletzt.join(' '); },
    abonniere(f) { abos.add(f); return () => abos.delete(f); },
  };
}
