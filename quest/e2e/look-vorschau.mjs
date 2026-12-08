// Screenshots der Look-Vorschau (Dev-Server muss laufen: npx vite --port 5199). Aufruf: node e2e/look-vorschau.mjs [basis-url]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
const basis = process.argv[2] || 'http://localhost:5199';
const ziel = path.resolve('e2e/bilder'); fs.mkdirSync(ziel, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.JIMMY_CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const fehler = []; page.on('pageerror', (e) => fehler.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
async function bild(name, url, vorher) {
  await page.goto(basis + '/look-vorschau.html' + url); await page.waitForFunction(() => window.__look);
  await warte(1800); if (vorher) { await page.evaluate(vorher.fn); await warte(vorher.ms); }
  await page.screenshot({ path: path.join(ziel, name) }); console.log('Bild', name, await page.evaluate(() => window.__look.zustand()));
}
await bild('look-holo-ring-jimmy.png', '?ring=jimmy&pegel=0.7&pinch=0.6');
await bild('look-materialisieren.png', '?ring=lias&pegel=0.8&pinch=1', { fn: () => window.__look.materialisiere(), ms: 380 });
await bild('look-massiv-denkt.png', '?ring=denkt&pinch=0.2', { fn: () => window.__look.materialisiere(), ms: 1500 });
console.log(fehler.length ? 'FEHLER: ' + fehler.join(' | ') : 'keine Fehler');
await browser.close();
