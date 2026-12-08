import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erstelleGespraech, istEndeSatz, istEcho, wsUrlAus } from '../src/gespraech.js';
import { erstelleSprecher } from '../src/sprecher.js';
import { fakeUhr, fakeWSKlasse, fakeAudio, warteViel } from './fakes-gespraech.js';

const pcm = () => new Int16Array(640).buffer;

function aufbau(extra = {}) {
  const uhr = fakeUhr(), WS = fakeWSKlasse(), audio = fakeAudio();
  const tts = async (t) => new TextEncoder().encode(t).buffer;
  const sprecher = erstelleSprecher({ audio, tts });
  const p = { texte: [], zustaende: [], unterbrechungen: 0, enden: [], stt: 0 };
  const api = { API: 'https://pi.example/jimmy/api/', holeToken: () => 'tok123', stt: async () => { p.stt++; return { text: extra.sttText ?? 'Bau mir ein Flugzeug' }; } };
  const g = erstelleGespraech({
    audio, api, sprecher, uhr, WS, log: () => {},
    beiText: (t) => p.texte.push(t), beiZustand: (z) => p.zustaende.push(z),
    beiUnterbrechung: () => p.unterbrechungen++, beiEnde: (gr) => p.enden.push(gr),
    optionen: { rueckmeldungMs: 0, ...(extra.optionen || {}) },
  });
  // Frames: rms über die Zeit (40 ms Takt)
  const frames = async (n, rms) => { for (let i = 0; i < n; i++) { uhr.vor(40); audio.beiFrame({ pcm: pcm(), rms }); } await warteViel(); };
  return { uhr, WS, audio, sprecher, g, p, frames };
}

async function verbunden(t) {
  t.g.start(); await warteViel();
  const ws = t.WS.instanzen.at(-1);
  ws.oeffne(); ws.melde({ typ: 'bereit' });
  return ws;
}

// Jimmy antworten lassen: beiText → Sprecher spricht einen Satz
async function jimmyAntwortet(t, satz = 'Klar, ich baue dir ein Flugzeug.') {
  t.sprecher.neueAntwort(); t.sprecher.satz(satz); t.sprecher.ende();
  await warteViel();
}

test('Hilfen: URL, Ende-Sätze, Echo', () => {
  assert.equal(wsUrlAus('https://jarvis-pi.x.ts.net/jimmy/api/'), 'wss://jarvis-pi.x.ts.net/jimmy/api/stt/live');
  assert.equal(wsUrlAus('http://localhost:5173/api/'), 'ws://localhost:5173/api/stt/live');
  for (const s of ['Danke Jimmy!', 'danke, Jimmy.', 'Tschüss Jimmy', 'Okay, das war\'s.', 'das wars', 'Vielen Dank Jimmy']) assert.ok(istEndeSatz(s), s);
  for (const s of ['Danke', 'Jimmy, danke dass du das Flugzeug gebaut hast, jetzt mach es rot', 'Bau mir was', 'das war schön, mach weiter mit dem nächsten Modell bitte jetzt danke jimmy und dann']) assert.ok(!istEndeSatz(s), s);
  assert.ok(istEcho('ich baue dir', 'Klar, ich baue dir ein Flugzeug.'));
  assert.ok(!istEcho('stopp warte mal', 'Klar, ich baue dir ein Flugzeug.'));
});

test('Zustandsmaschine: Start → zuhoeren → lias → ende → denkt → jimmy → Barge-in → lias', async () => {
  const t = aufbau();
  const ws = await verbunden(t);
  assert.equal(ws.url, 'wss://pi.example/jimmy/api/stt/live');
  assert.deepEqual(JSON.parse(ws.gesendet[0]), { typ: 'start', token: 'tok123', rate: 16000 });
  assert.equal(t.g.zustand(), 'zuhoeren');
  await t.frames(3, 0.01);
  assert.ok(ws.gesendet.filter((x) => x instanceof ArrayBuffer).length >= 3, 'Audio geht raus');

  ws.melde({ typ: 'spricht' });
  assert.equal(t.g.zustand(), 'zuhoeren', 'spricht allein ändert nichts');
  ws.melde({ typ: 'teil', text: 'Bau mir' });
  assert.equal(t.g.zustand(), 'lias');
  ws.melde({ typ: 'satz', text: 'Bau mir ein Flugzeug.' });
  ws.melde({ typ: 'ende', text: 'Bau mir ein Flugzeug.' });
  assert.equal(t.g.zustand(), 'denkt');
  assert.deepEqual(t.p.texte, ['Bau mir ein Flugzeug.']);

  await jimmyAntwortet(t);
  assert.equal(t.g.zustand(), 'jimmy');
  assert.equal(t.audio.gespielt.length, 1);

  ws.melde({ typ: 'spricht' });
  assert.equal(t.g.zustand(), 'jimmy');
  ws.melde({ typ: 'teil', text: 'Warte mal' });
  assert.equal(t.g.zustand(), 'lias');
  assert.equal(t.p.unterbrechungen, 1);
  assert.ok(t.audio.stopps >= 1, 'Jimmys Audio gestoppt');
  assert.equal(t.sprecher.spricht, false);
  ws.melde({ typ: 'ende', text: 'Warte mal, mach es rot.' });
  assert.equal(t.g.zustand(), 'denkt');
  assert.deepEqual(t.p.texte.at(-1), 'Warte mal, mach es rot.');
  assert.deepEqual(t.p.zustaende, ['zuhoeren', 'lias', 'denkt', 'jimmy', 'lias', 'denkt']);
});

test('Echo ohne Text löst KEIN Barge-in aus (spricht + leere/Echo-Teile + Pegel unter Echo-Schwelle)', async () => {
  const t = aufbau();
  const ws = await verbunden(t);
  ws.melde({ typ: 'ende', text: 'Erzähl mir was' });
  await jimmyAntwortet(t, 'Klar, ich baue dir ein Flugzeug.');
  assert.equal(t.g.zustand(), 'jimmy');
  const stoppsVorher = t.audio.stopps;
  ws.melde({ typ: 'spricht' });
  ws.melde({ typ: 'teil', text: '' });
  ws.melde({ typ: 'teil', text: 'a' });
  ws.melde({ typ: 'teil', text: 'ich baue dir' });      // Jimmys eigene Worte (Rest-Echo)
  ws.melde({ typ: 'ende', text: 'ein Flugzeug' });
  // Mikro hört Jimmy leise mit: 0.07 liegt über der Grundschwelle, aber unter Grundschwelle + Echo-Anteil
  await t.frames(20, 0.07);
  assert.equal(t.g.zustand(), 'jimmy');
  assert.equal(t.p.unterbrechungen, 0);
  assert.equal(t.audio.stopps, stoppsVorher, 'Jimmy spricht weiter');
  assert.equal(t.audio.laufend !== null, true);
  // echtes lautes Reinreden (lokaler VAD ≥ 250 ms) unterbricht dagegen
  await t.frames(4, 0.3);
  assert.equal(t.g.zustand(), 'jimmy', 'nach 160 ms noch nicht');
  await t.frames(4, 0.3);
  assert.equal(t.g.zustand(), 'lias');
  assert.equal(t.p.unterbrechungen, 1);
});

test('Stille-Timeout beendet das Gespräch 20 s nach Jimmys Antwort', async () => {
  const t = aufbau();
  const ws = await verbunden(t);
  ws.melde({ typ: 'ende', text: 'Wie spät ist es' });
  await jimmyAntwortet(t, 'Es ist halb zwölf.');
  t.audio.fertigSpielen(); await warteViel();
  assert.equal(t.g.zustand(), 'zuhoeren', 'Gespräch bleibt offen');
  t.uhr.vor(19000);
  assert.equal(t.g.zustand(), 'zuhoeren');
  t.uhr.vor(1500);
  assert.equal(t.g.zustand(), 'aus');
  assert.deepEqual(t.p.enden, ['stille']);
  assert.ok(ws.zu, 'WS geschlossen');
  assert.ok(ws.gesendet.some((x) => typeof x === 'string' && JSON.parse(x).typ === 'stop'));
  assert.equal(t.audio.stromAn, false);
});

test('„danke Jimmy“ beendet, ohne an den Chat zu gehen', async () => {
  const t = aufbau();
  const ws = await verbunden(t);
  ws.melde({ typ: 'teil', text: 'Danke' });
  ws.melde({ typ: 'ende', text: 'Danke Jimmy!' });
  assert.equal(t.g.zustand(), 'aus');
  assert.deepEqual(t.p.texte, []);
  assert.deepEqual(t.p.enden, ['danke']);
});

test('Nachsatz während „denkt“ wird an die Frage gehängt; einzelnes „mhm“ bricht nicht ab', async () => {
  const t = aufbau();
  const ws = await verbunden(t);
  ws.melde({ typ: 'ende', text: 'Bau mir ein Flugzeug' });
  ws.melde({ typ: 'teil', text: 'mhm' });
  assert.equal(t.g.zustand(), 'denkt');
  ws.melde({ typ: 'teil', text: 'und zwar in rot' });
  assert.equal(t.g.zustand(), 'lias');
  assert.equal(t.p.unterbrechungen, 1);
  ws.melde({ typ: 'ende', text: 'und zwar in rot' });
  assert.deepEqual(t.p.texte, ['Bau mir ein Flugzeug', 'Bau mir ein Flugzeug und zwar in rot']);
});

test('Wiederverbinden mit Backoff, Audio wird während des Verbindens gepuffert', async () => {
  const t = aufbau();
  const ws1 = await verbunden(t);
  ws1.trenne();
  assert.equal(t.g.zustand(), 'zuhoeren');
  await t.frames(5, 0.01);              // 200 ms → 500-ms-Backoff noch nicht um
  assert.equal(t.WS.instanzen.length, 1);
  await t.frames(10, 0.01);
  assert.equal(t.WS.instanzen.length, 2);
  const ws2 = t.WS.instanzen[1];
  await t.frames(3, 0.01);
  ws2.oeffne(); ws2.melde({ typ: 'bereit' });
  assert.ok(ws2.gesendet.filter((x) => x instanceof ArrayBuffer).length >= 3, 'Puffer nachgeschickt');
  assert.equal(t.g.modus(), 'live');
});

test('Fallback auf Push-to-talk, wenn der WebSocket nicht geht', async () => {
  const t = aufbau();
  t.g.druecken(); await warteViel();          // Geste gehalten
  const ws = t.WS.instanzen[0];
  ws.trenne(1006);                             // nie bereit → sofort Rückfall
  await warteViel();
  assert.equal(t.g.modus(), 'ptt');
  assert.equal(t.g.zustand(), 'lias');
  assert.equal(t.audio.aufnahme, true, 'Aufnahme läuft wie in Stufe 1');
  assert.equal(t.audio.stromAn, false);
  t.g.loslassen(); await warteViel();
  assert.equal(t.p.stt, 1);
  assert.deepEqual(t.p.texte, ['Bau mir ein Flugzeug']);
  assert.equal(t.g.zustand(), 'denkt');
  await jimmyAntwortet(t);
  assert.equal(t.g.zustand(), 'jimmy');
  // Geste während Jimmy spricht = unterbrechen + neue Aufnahme
  t.g.druecken(); await warteViel();
  assert.equal(t.p.unterbrechungen, 1);
  assert.equal(t.g.zustand(), 'lias');
  t.g.loslassen(); await warteViel();
  // nach dem Rückfall: nächster Start geht direkt in Push-to-talk (kein neuer WS-Versuch)
  await jimmyAntwortet(t); t.audio.fertigSpielen(); await warteViel();
  assert.equal(t.g.zustand(), 'aus');
  t.g.druecken(); await warteViel();
  assert.equal(t.WS.instanzen.length, 1);
  assert.equal(t.g.zustand(), 'lias');
});

test('Fallback auch bei Zeitüberschreitung ohne „bereit“ (Geste nicht gehalten → aus)', async () => {
  const t = aufbau();
  t.g.start(); await warteViel();
  t.WS.instanzen[0].oeffne();
  t.uhr.vor(3000);
  assert.equal(t.g.modus(), 'ptt');
  assert.equal(t.g.zustand(), 'aus');
  assert.deepEqual(t.p.enden, ['verbindung']);
});

test('lokaler VAD ohne Text kehrt nach kurzer Zeit zu „zuhoeren“ zurück', async () => {
  const t = aufbau();
  await verbunden(t);
  await t.frames(8, 0.2);
  assert.equal(t.g.zustand(), 'lias');
  await t.frames(100, 0.0);
  assert.equal(t.g.zustand(), 'zuhoeren');
  assert.deepEqual(t.p.texte, []);
});
