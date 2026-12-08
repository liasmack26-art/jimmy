// Screenshots der Bedienteile-Vorschau (startet Vite selbst). Aufruf: node e2e/ui-vorschau.mjs
// Bilder: e2e/bilder/ui-*.png. Chromium: Playwright oder JIMMY_CHROME.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const ziel = path.resolve('e2e/bilder'); fs.mkdirSync(ziel, { recursive: true });
const server = await createServer({ root: path.resolve('.'), logLevel: 'error', server: { port: 5231, strictPort: false } });
await server.listen();
const basis = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.JIMMY_CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const fehler = []; page.on('pageerror', (e) => fehler.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') fehler.push(m.text()); });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let code = 0;
try {
  await page.goto(basis + '/ui-vorschau.html');
  await page.waitForFunction(() => window.__vorschau && window.__vorschau.bereit, null, { timeout: 30000 });
  await warte(1500);
  const bild = async (name, fn, ms = 900) => { await page.evaluate(fn); await warte(ms); await page.screenshot({ path: path.join(ziel, name) }); console.log('Bild', name, JSON.stringify(await page.evaluate(() => window.__vorschau.zustand()))); };
  await bild('ui-gesamt.png', () => { window.__vorschau.kamera('gesamt'); window.__vorschau.knuell(0.55); });
  await bild('ui-menue.png', () => { window.__vorschau.kamera('menue'); window.__vorschau.seite('physik'); });
  await bild('ui-menue-einstellungen.png', () => { window.__vorschau.seite('einstellungen'); }, 600);
  await bild('ui-knuellen-0.png', () => { window.__vorschau.kamera('knuell'); window.__vorschau.knuell(0); }, 500);
  await bild('ui-knuellen-60.png', () => { window.__vorschau.knuell(0.6); }, 500);
  await bild('ui-fenster.png', () => { window.__vorschau.kamera('fenster'); });
  const vorher = await page.evaluate(() => { window.__vorschau.kamera('muell'); window.__vorschau.knuell(1); window.__vorschau.wurf(); return window.__vorschau.zustand().gesamt; });
  // auf den nächsten Treffer warten, dann kurz danach knipsen (Ring-Puls + Punkte schweben hoch)
  await page.waitForFunction((g) => window.__vorschau.zustand().gesamt > g, vorher, { timeout: 15000, polling: 16 });
  await warte(120);
  await page.screenshot({ path: path.join(ziel, 'ui-muell.png') }); console.log('Bild ui-muell.png', JSON.stringify(await page.evaluate(() => window.__vorschau.zustand())));
} catch (e) { console.error('FEHLER', e.message); code = 1; }
console.log(fehler.length ? 'Seitenfehler: ' + fehler.join(' | ') : 'keine Seitenfehler');
await browser.close(); await server.close();
process.exit(code || (fehler.length ? 1 : 0));
