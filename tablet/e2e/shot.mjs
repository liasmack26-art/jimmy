// Screenshot vom Panel bei 1280x800 (DPR 1.5, wie Fire HD 10). Aufruf: node e2e/shot.mjs [ausgabeordner]
// Optional JIMMY_TEST_TOKEN (Test-Geräte-Token, danach widerrufen) für die Panel-Ansicht, sonst nur Kopplung.
import { chromium } from 'playwright'
const URL = process.env.JIMMY_TABLET_URL || 'https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/'
const out = process.argv[2] || '.'
const tag = process.env.JIMMY_FAKE_TIME ? '-fake' : ''
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'msedge' })).catch(() => chromium.launch({ channel: 'chrome' }))
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, hasTouch: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' })
const page = await ctx.newPage()
// Optional andere Uhrzeit, z. B. JIMMY_FAKE_TIME=2026-12-08T10:20:00+01:00 (Schulzeit ansehen)
if (process.env.JIMMY_FAKE_TIME) await page.clock.install({ time: new Date(process.env.JIMMY_FAKE_TIME) })
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
await page.goto(URL, { waitUntil: 'networkidle' })
await page.screenshot({ path: `${out}/tablet-kopplung.png` })
for (const k of ['1', 'A', '3']) await page.click(`button[data-k="${k}"]`)
await page.screenshot({ path: `${out}/tablet-kopplung-eingabe.png` })
const tok = process.env.JIMMY_TEST_TOKEN
if (tok) {
  await page.evaluate(t => localStorage.setItem('jimmy-tablet-token', t), tok)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}/tablet-panel${tag}.png` })
  await page.evaluate(() => document.getElementById('pager').scrollTo({ left: 1280 }))
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${out}/tablet-zimmer.png` })
}
console.log(JSON.stringify({ errors }))
await browser.close()
