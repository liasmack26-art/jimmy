// Kleiner Ersatz-Server für Emulator-Tests: liefert quest/dist unter /jimmy/quest/ und täuscht /jimmy/api/* vor.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYP = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm' };
const TOKEN = 'test-token-123';

// 0,6 s Ton als WAV (decodeAudioData kann das)
function wav() {
  const rate = 16000, n = Math.round(rate * 0.6), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 220) * 12000 * Math.sin(i / n * Math.PI)), 44 + i * 2);
  return b;
}

export const WUERFEL_MODELL = { version: 1, name: 'Würfel', beschreibung: 'Ein Würfel', groesse: 0.12, teile: [
  { name: 'Würfel', form: 'box', pos: [0, 0.05, 0], groesse: [0.1, 0.1, 0.1], farbe: '#9cdcff', material: 'glanz' },
  { name: 'Deckel', form: 'box', pos: [0, 0.105, 0], groesse: [0.1, 0.01, 0.1], farbe: '#ffbf5e', material: 'metall' },
] };

export function starteMock(port = 8765, modelle = {}) {
  const log = [];
  const aufrufe = [];
  const models = { 1: { id: 1, name: 'Würfel', beschreibung: 'Ein Würfel', created: '2026-12-07', updated: '2026-12-07', modell: WUERFEL_MODELL }, ...modelle };
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    let body = Buffer.alloc(0);
    for await (const c of req) body = Buffer.concat([body, c]);
    const json = (code, d) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    const auth = req.headers.authorization === 'Bearer ' + TOKEN;
    if (p.startsWith('/jimmy/api/')) {
      const a = p.slice('/jimmy/api/'.length);
      aufrufe.push(req.method + ' ' + a);
      if (a === 'quest/log' && req.method === 'POST') { try { const d = JSON.parse(body.toString()); for (const e of d.entries || []) log.push({ ...e, auth }); } catch (e) { return json(400, { detail: 'kaputt' }); } return json(200, { ok: true }); }
      if (a === 'pair') { const d = JSON.parse(body.toString() || '{}'); if (d.code === 'TEST-CODE' && d.platform === 'quest' && d.device_name === 'Quest 3') return json(200, { token: TOKEN, device_id: 99 }); return json(403, { detail: 'falsch' }); }
      if (!auth) return json(401, { detail: 'Nicht angemeldet' });
      if (a === 'stt/status') return json(200, { available: true });
      if (a === 'stt') return json(200, { text: 'Zerleg das Modell', dauer_ms: 120, bytes: body.length, typ: req.headers['content-type'] });
      if (a === 'tts') { res.writeHead(200, { 'Content-Type': 'audio/wav', 'X-Jimmy-Voice': 'edge' }); return res.end(wav()); }
      if (a === 'models') return json(200, Object.values(models).map((m) => ({ id: m.id, name: m.name, beschreibung: m.beschreibung, teile: m.modell.teile.length, created: m.created, updated: m.updated })));
      if (a.startsWith('models/')) { const m = models[a.slice(7)]; return m ? json(200, m) : json(404, { detail: 'nicht da' }); }
      if (a === 'chat') {
        const d = JSON.parse(body.toString() || '{}');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const ev = (n, x) => res.write(`event: ${n}\ndata: ${JSON.stringify(x)}\n\n`);
        ev('start', { conversation_id: 1 });
        if (d.client !== 'quest' || d.mode !== 'sprache') { ev('error', { detail: 'falscher client/mode' }); return res.end(); }
        if (/würfel/i.test(d.message)) {
          ev('tool', { name: 'modell_laden', status: 'start', label: 'Holt den Würfel' });
          ev('delta', { text: 'Hier ist dein Würfel. ' });
          ev('modell', { id: 1, name: 'Würfel', teile: 2 });
          ev('delta', { text: 'Viel Spaß damit!' });
        } else if (/zerleg/i.test(d.message)) {
          ev('delta', { text: 'Ich zerlege es für dich. ' });
          ev('szene', { aktion: 'zerlegen' });
        } else ev('delta', { text: 'Okay.' });
        ev('done', {});
        return res.end();
      }
      return json(404, { detail: 'unbekannt' });
    }
    if (p === '/jimmy/quest') { res.writeHead(302, { Location: 'quest/' }); return res.end(); }
    if (p.startsWith('/jimmy/quest/')) {
      let f = path.join(DIST, decodeURIComponent(p.slice('/jimmy/quest/'.length)) || 'index.html');
      if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
      res.writeHead(200, { 'Content-Type': TYP[path.extname(f)] || 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
    res.writeHead(404); res.end();
  });
  return new Promise((ok) => srv.listen(port, '127.0.0.1', () => ok({ srv, log, aufrufe, TOKEN, url: `http://127.0.0.1:${port}/jimmy` })));
}
