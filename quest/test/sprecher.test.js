import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erstelleSprecher } from '../src/sprecher.js';
import { fakeAudio, warteViel } from './fakes-gespraech.js';

// TTS-Attrappe: jeder Aufruf wartet, bis der Test ihn auflöst; Abbruch über signal
function fakeTTS() {
  const aufrufe = [];
  const tts = (text, signal) => new Promise((ok, nein) => {
    const a = { text, ok: () => ok(new TextEncoder().encode(text).buffer), abgebrochen: false };
    if (signal) signal.addEventListener('abort', () => { a.abgebrochen = true; const e = new Error('Abgebrochen'); e.name = 'AbortError'; nein(e); });
    aufrufe.push(a);
  });
  tts.aufrufe = aufrufe;
  tts.loese = (text) => aufrufe.find((a) => a.text === text && !a.erledigt && (a.erledigt = true)).ok();
  return tts;
}
const textVon = (p) => new TextDecoder().decode(p.dekodiert);

test('Sprecher: Sätze in Reihenfolge, nächster wird vorab geholt, erster Satz früh', async () => {
  const audio = fakeAudio(), tts = fakeTTS(), ev = [];
  const sp = erstelleSprecher({ audio, tts });
  sp.abonniere((e) => ev.push(e.typ));
  sp.neueAntwort();
  sp.text('Klar! ');                          // kurzer erster Satz geht sofort raus
  assert.deepEqual(tts.aufrufe.map((a) => a.text), ['Klar!']);
  sp.text('Ich baue dir ein Flugzeug. Es hat zwölf Teile. Und ');
  assert.deepEqual(tts.aufrufe.map((a) => a.text), ['Klar!', 'Ich baue dir ein Flugzeug.', 'Es hat zwölf Teile.']);
  // zweiter Satz ist zuerst fertig – trotzdem spielt erst Satz 1
  tts.loese('Ich baue dir ein Flugzeug.'); await warteViel();
  assert.equal(audio.gespielt.length, 0);
  tts.loese('Klar!'); await warteViel();
  assert.equal(textVon(audio.gespielt[0]), 'Klar!');
  assert.ok(sp.spricht);
  audio.fertigSpielen(); await warteViel();
  assert.equal(textVon(audio.gespielt[1]), 'Ich baue dir ein Flugzeug.');
  sp.text('fertig ist er gleich.');
  sp.ende();
  tts.loese('Es hat zwölf Teile.');
  audio.fertigSpielen(); await warteViel();
  tts.loese('Und fertig ist er gleich.');
  audio.fertigSpielen(); await warteViel();
  audio.fertigSpielen(); await warteViel();
  assert.deepEqual(audio.gespielt.map(textVon), ['Klar!', 'Ich baue dir ein Flugzeug.', 'Es hat zwölf Teile.', 'Und fertig ist er gleich.']);
  assert.deepEqual(ev, ['start', 'satz', 'satz', 'satz', 'satz', 'fertig']);
  assert.equal(sp.beschaeftigt, false);
});

test('Sprecher: stopp() bricht Wiedergabe, Warteschlange und laufende fetches ab', async () => {
  const audio = fakeAudio(), tts = fakeTTS(), ev = [];
  const sp = erstelleSprecher({ audio, tts });
  sp.abonniere((e) => ev.push(e.typ));
  sp.neueAntwort();
  sp.text('Erster Satz ist da. Zweiter Satz kommt. Dritter Satz auch. ');
  tts.loese('Erster Satz ist da.'); await warteViel();
  assert.equal(audio.gespielt.length, 1);
  assert.equal(sp.stopp(), true);
  await warteViel();
  assert.ok(audio.stopps >= 1);
  assert.ok(tts.aufrufe.filter((a) => a.text !== 'Erster Satz ist da.').every((a) => a.abgebrochen), 'fetches abgebrochen');
  assert.equal(sp.spricht, false);
  assert.equal(sp.beschaeftigt, false);
  assert.equal(audio.gespielt.length, 1, 'nichts mehr nachgespielt');
  assert.ok(ev.includes('gestoppt') && !ev.includes('fertig'));
  // neue Antwort danach läuft normal
  sp.neueAntwort(); sp.satz('Okay, neu.'); sp.ende();
  tts.loese('Okay, neu.'); await warteViel();
  assert.equal(textVon(audio.gespielt[1]), 'Okay, neu.');
  audio.fertigSpielen(); await warteViel();
  assert.equal(ev.at(-1), 'fertig');
});

test('Sprecher: leere Antwort meldet sofort fertig; TTS-Fehler überspringt Satz', async () => {
  const audio = fakeAudio(), ev = [];
  let n = 0;
  const tts = async (t) => { if (n++ === 0) throw new Error('503'); return new TextEncoder().encode(t).buffer; };
  const sp = erstelleSprecher({ audio, tts, log: () => {} });
  sp.abonniere((e) => ev.push(e.typ));
  sp.neueAntwort(); sp.ende();
  assert.deepEqual(ev, ['fertig']);
  sp.neueAntwort(); sp.satz('Kaputter Satz hier.'); sp.satz('Guter Satz hier.'); sp.ende();
  await warteViel();
  assert.equal(audio.gespielt.length, 1);
  assert.equal(textVon(audio.gespielt[0]), 'Guter Satz hier.');
  audio.fertigSpielen(); await warteViel();
  assert.deepEqual(ev, ['fertig', 'fehler', 'start', 'satz', 'fertig']);
});

test('Sprecher: langer erster Satz ohne Punkt wird am Komma geteilt; Pegel nur beim Sprechen', async () => {
  const audio = fakeAudio(), tts = fakeTTS();
  const sp = erstelleSprecher({ audio, tts });
  sp.neueAntwort();
  sp.text('Also das ist eine ziemlich lange Einleitung, die einfach immer weiter geht und weiter');
  assert.deepEqual(tts.aufrufe.map((a) => a.text), ['Also das ist eine ziemlich lange Einleitung,']);
  assert.equal(sp.pegel(), 0);
  tts.loese('Also das ist eine ziemlich lange Einleitung,'); await warteViel();
  assert.equal(sp.pegel(), 0.5);
});

test('Sprecher: Schnipsel vorab laden und nur abspielen, wenn Ruhe ist', async () => {
  const audio = fakeAudio();
  const tts = async (t) => new TextEncoder().encode(t).buffer;
  const sp = erstelleSprecher({ audio, tts });
  assert.deepEqual(await sp.ladeSchnipsel({ mhm: 'Mhm.' }), ['mhm']);
  assert.equal(sp.schnipsel('mhm'), true);
  assert.equal(sp.schnipsel('mhm'), false, 'nicht doppelt');
  assert.equal(textVon(audio.gespielt[0]), 'Mhm.');
  assert.match(sp.aktuellerText(), /Mhm/);
  audio.fertigSpielen(); await warteViel();
  assert.equal(sp.spricht, false);
  assert.equal(sp.schnipsel('gibtsnicht'), false);
});

test('Sprecher: Nachzügler einer abgebrochenen Antwort (alte Marke) beenden die neue nicht', async () => {
  const audio = fakeAudio(), ev = [];
  const tts = async (t) => new TextEncoder().encode(t).buffer;
  const sp = erstelleSprecher({ audio, tts });
  sp.abonniere((e) => ev.push(e.typ));
  const alt = sp.neueAntwort();
  sp.text('Alte Antwort läuft. ', alt);
  sp.stopp();
  const neu = sp.neueAntwort();
  sp.ende(alt); sp.text('Spätes Delta. ', alt);
  assert.ok(!ev.includes('fertig'));
  sp.text('Neue Antwort hier. ', neu); sp.ende(neu);
  await warteViel();
  assert.deepEqual(audio.gespielt.map(textVon), ['Neue Antwort hier.']);
  audio.fertigSpielen(); await warteViel();
  assert.equal(ev.at(-1), 'fertig');
});
