import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erstelleSSEParser, teileSaetze, fuerSprache } from '../src/sse.js';

test('SSE: Ereignisse über Stück-Grenzen, Kommentare, CRLF', () => {
  const ev = [];
  const p = erstelleSSEParser((n, d) => ev.push([n, d]));
  p.push('event: start\ndata: {"conversation_id": 2}\n\n: ping\n\nevent: del');
  p.push('ta\ndata: {"text": "Hal');
  p.push('lo"}\r\n\r\nevent: modell\ndata: {"id": 7, "name": "Flugzeug", "teile": 12}\n\n');
  p.push('event: szene\ndata: {"aktion":"zerlegen"}\n\nevent: done\ndata: {}\n\n');
  assert.deepEqual(ev, [
    ['start', { conversation_id: 2 }],
    ['delta', { text: 'Hallo' }],
    ['modell', { id: 7, name: 'Flugzeug', teile: 12 }],
    ['szene', { aktion: 'zerlegen' }],
    ['done', {}],
  ]);
});

test('SSE: mehrzeiliges data und Rest am Ende', () => {
  const ev = [];
  const p = erstelleSSEParser((n, d) => ev.push([n, d]));
  p.push('data: a\ndata: b\n\nevent: error\ndata: {"detail":"x"}');
  p.ende();
  assert.deepEqual(ev, [['message', 'a\nb'], ['error', { detail: 'x' }]]);
});

test('Sätze teilen', () => {
  const r = teileSaetze('Klar, ich baue dir ein Flugzeug. Es hat zwölf Teile! Und');
  assert.deepEqual(r.saetze, ['Klar, ich baue dir ein Flugzeug.', 'Es hat zwölf Teile!']);
  assert.equal(r.rest, 'Und');
  const k = teileSaetze('Ja. Gut so.');
  assert.deepEqual(k.saetze, [], 'zu kurze Sätze warten');
  assert.equal(fuerSprache('**Fett** und `code`'), 'Fett und code');
});
