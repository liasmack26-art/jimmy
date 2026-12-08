// Kleiner Ersatz-Server für Emulator-Tests: liefert quest/dist unter /jimmy/quest/ und täuscht /jimmy/api/* vor.
// Stufe 2: Modell-Bibliothek (GLB, selbst gebaut), Raum-Scan, Tag/Todos/Wetter, Chat-Events modell_glb/szene(physik, fenster)
// und ein Mini-WebSocket für /api/stt/live (Vollduplex-Gespräch): mock.liveText = 'Text' → nach ~0,6 s Audio kommt
// spricht/teil/satz/ende mit diesem Text.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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

// Mini-GLB: 3 Knoten (Sockel, Turm, Dach) mit derselben Würfel-Geometrie → zerlegbar in 3 Teile
export function testGlb() {
  const pos = new Float32Array([-0.05, -0.05, -0.05, 0.05, -0.05, -0.05, 0.05, 0.05, -0.05, -0.05, 0.05, -0.05, -0.05, -0.05, 0.05, 0.05, -0.05, 0.05, 0.05, 0.05, 0.05, -0.05, 0.05, 0.05]);
  const idx = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
  const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const json = {
    asset: { version: '2.0', generator: 'jimmy-mock' }, scene: 0, scenes: [{ nodes: [0, 1, 2] }],
    nodes: [{ name: 'Sockel', mesh: 0, scale: [2, 0.4, 2] }, { name: 'Turm', mesh: 0, translation: [0, 0.07, 0], scale: [0.8, 1, 0.8] }, { name: 'Dach', mesh: 0, translation: [0, 0.14, 0], scale: [1.4, 0.3, 1.4] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.8, 1, 1], metallicFactor: 0.3, roughnessFactor: 0.5 } }],
    buffers: [{ byteLength: binPad.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 }, { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength, target: 34963 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.05, -0.05, -0.05], max: [0.05, 0.05, 0.05] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
  };
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const kopf = Buffer.alloc(12); kopf.write('glTF', 0); kopf.writeUInt32LE(2, 4); kopf.writeUInt32LE(12 + 8 + js.length + 8 + binPad.length, 8);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(js.length, 0); c1.write('JSON', 4);
  const c2 = Buffer.alloc(8); c2.writeUInt32LE(binPad.length, 0); c2.write('BIN\0', 4);
  return Buffer.concat([kopf, c1, js, c2, binPad]);
}

export const WUERFEL_MODELL = { version: 1, name: 'Würfel', beschreibung: 'Ein Würfel', groesse: 0.12, teile: [
  { name: 'Würfel', form: 'box', pos: [0, 0.05, 0], groesse: [0.1, 0.1, 0.1], farbe: '#9cdcff', material: 'glanz' },
  { name: 'Deckel', form: 'box', pos: [0, 0.105, 0], groesse: [0.1, 0.01, 0.1], farbe: '#ffbf5e', material: 'metall' },
] };
export const BIBLIOTHEK = [{ id: 'testturm', name: 'Testturm', kategorie: 'Test', schlagworte_de: ['turm'], schlagworte_en: ['tower'], lizenz: 'CC BY 4.0', autor: 'Testautor', quelle_url: 'https://example.invalid', groesse: 0, teile: 3, skala_m: 0.3, datei: 'testturm.glb' }];

// ---------- Mini-WebSocket ----------
function wsSende(sock, obj) {
  const p = Buffer.from(JSON.stringify(obj));
  const k = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]);
  try { sock.write(Buffer.concat([k, p])); } catch (e) { /* egal */ }
}
function wsFrames(puffer, beiFrame) {
  let off = 0;
  for (;;) {
    if (puffer.length - off < 2) break;
    const b0 = puffer[off], b1 = puffer[off + 1];
    let len = b1 & 127, h = 2;
    if (len === 126) { if (puffer.length - off < 4) break; len = puffer.readUInt16BE(off + 2); h = 4; }
    else if (len === 127) { if (puffer.length - off < 10) break; len = Number(puffer.readBigUInt64BE(off + 2)); h = 10; }
    const maske = b1 & 128 ? 4 : 0;
    if (puffer.length - off < h + maske + len) break;
    const m = puffer.subarray(off + h, off + h + maske);
    const daten = Buffer.from(puffer.subarray(off + h + maske, off + h + maske + len));
    if (maske) for (let i = 0; i < daten.length; i++) daten[i] ^= m[i & 3];
    beiFrame(b0 & 15, daten);
    off += h + maske + len;
  }
  return puffer.subarray(off);
}

export function starteMock(port = 8765, modelle = {}) {
  const log = [];
  const aufrufe = [];
  const scans = [];
  const mock = { log, aufrufe, scans, TOKEN, liveText: null, ws: { verbindungen: 0, bytes: 0 } };
  const models = { 1: { id: 1, name: 'Würfel', beschreibung: 'Ein Würfel', created: '2026-12-07', updated: '2026-12-07', modell: WUERFEL_MODELL }, ...modelle };
  const glb = testGlb();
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
      if (a === 'models/library') return json(200, BIBLIOTHEK);
      if (a === 'models/library/testturm.glb') { res.writeHead(200, { 'Content-Type': 'model/gltf-binary' }); return res.end(glb); }
      if (a === 'models') return json(200, Object.values(models).map((m) => ({ id: m.id, name: m.name, beschreibung: m.beschreibung, teile: m.modell.teile.length, created: m.created, updated: m.updated })));
      if (a.startsWith('models/')) { const m = models[a.slice(7)]; return m ? json(200, m) : json(404, { detail: 'nicht da' }); }
      if (a === 'room/scan' && req.method === 'PUT') { let d = null; try { d = JSON.parse(body.toString()); } catch (e) { return json(400, { detail: 'kein JSON' }); } scans.push(d); return json(200, { ok: true, groesse: body.length, ebenen: (d.ebenen || []).length, meshes: (d.meshes || []).length }); }
      if (a.startsWith('day/')) return json(200, { date: a.slice(4), blocks: [{ id: 1, start: '07:45', end: '13:05', title: 'Schule', category: 'schule', done: true }, { id: 2, start: '15:00', end: '16:00', title: 'Projekte', category: 'projekte', done: false }], current_block_id: 2, current_progress: 0.4, minutes_left: 35 });
      if (a === 'todos') return json(200, [{ id: 1, text: 'Lebenslauf schicken', priority: 1, due: null, done: false }, { id: 2, text: 'Quest testen', priority: 2, done: false }]);
      if (a === 'weather') return json(200, { ok: true, ort: 'Lörrach', jetzt: { temp: 4, text: 'Bedeckt', icon: 'wolke' }, heute: { min: -1, max: 7, regen_prozent: 80, icon: 'regen' }, morgen: { min: 0, max: 5, regen_prozent: 10, icon: 'sonne' }, stunden: Array.from({ length: 12 }, (_, i) => ({ zeit: `${String((15 + i) % 24).padStart(2, '0')}:00`, temp: 4 - i * 0.5, regen_prozent: i * 8, icon: 'regen' })) });
      if (a === 'chat') {
        const d = JSON.parse(body.toString() || '{}');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const ev = (n, x) => res.write(`event: ${n}\ndata: ${JSON.stringify(x)}\n\n`);
        ev('start', { conversation_id: 1 });
        if (d.client !== 'quest' || d.mode !== 'sprache') { ev('error', { detail: 'falscher client/mode' }); return res.end(); }
        const m = String(d.message || '');
        if (/würfel/i.test(m)) {
          ev('tool', { name: 'modell_laden', status: 'start', label: 'Holt den Würfel' });
          ev('delta', { text: 'Hier ist dein Würfel. ' });
          ev('modell', { id: 1, name: 'Würfel', teile: 2 });
          ev('delta', { text: 'Viel Spaß damit!' });
        } else if (/turm|bibliothek/i.test(m)) {
          ev('delta', { text: 'Mhm, hab einen Turm gefunden. ' });
          ev('modell_glb', { id: 'testturm', name: 'Testturm', url: 'models/library/testturm.glb', lizenz: 'CC BY 4.0', autor: 'Testautor', skala_m: 0.3, teile: 3 });
        } else if (/mond/i.test(m)) {
          ev('delta', { text: 'Okay, Mondschwerkraft. ' });
          ev('szene', { aktion: 'physik', modus: 'mond' });
        } else if (/wand|tagesplan/i.test(m)) {
          ev('delta', { text: 'Klar, zeichne mir das Fenster an die Wand. ' });
          ev('szene', { aktion: 'fenster', inhalt: 'tag' });
        } else if (/zerleg/i.test(m)) {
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

  // WS /jimmy/api/stt/live
  srv.on('upgrade', (req, sock) => {
    if (!req.url.startsWith('/jimmy/api/stt/live')) { sock.destroy(); return; }
    aufrufe.push('WS stt/live');
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    mock.ws.verbindungen++;
    let puffer = Buffer.alloc(0), angemeldet = false, bytes = 0;
    sock.on('data', (d) => {
      puffer = wsFrames(Buffer.concat([puffer, d]), (op, daten) => {
        if (op === 8) { try { sock.end(Buffer.from([0x88, 0])); } catch (e) { /* egal */ } return; }
        if (op === 1) {
          let m = null; try { m = JSON.parse(daten.toString()); } catch (e) { return; }
          if (m.typ === 'start') { if (m.token !== TOKEN) { sock.end(Buffer.from([0x88, 2, 0x11, 0x31])); return; } angemeldet = true; wsSende(sock, { typ: 'bereit' }); }
          return;
        }
        if (op === 2 && angemeldet) {
          bytes += daten.length; mock.ws.bytes += daten.length;
          if (mock.liveText && bytes > 16000 * 2 * 0.6) {
            const t = mock.liveText; mock.liveText = null; bytes = 0;
            wsSende(sock, { typ: 'spricht' });
            wsSende(sock, { typ: 'teil', text: t.split(' ')[0], gesamt: t.split(' ')[0] });
            setTimeout(() => { wsSende(sock, { typ: 'satz', text: t, gesamt: t }); wsSende(sock, { typ: 'ende', text: t }); }, 150);
          }
        }
      });
    });
    sock.on('error', () => {});
  });
  return new Promise((ok) => srv.listen(port, '127.0.0.1', () => ok({ ...mock, srv, url: `http://127.0.0.1:${port}/jimmy`, get liveText() { return mock.liveText; }, set liveText(v) { mock.liveText = v; } })));
}
