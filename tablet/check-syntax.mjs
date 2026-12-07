// Prüft das gebaute JS: muss als ES2019 parsen (Chrome 84 kann zwar ?. und ??, aber sicher ist sicher)
// und darf keine Laufzeit-APIs nutzen, die Chrome 84 nicht hat.
import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'acorn'
const dir = new URL('./dist/assets/', import.meta.url)
let bad = 0
for (const f of readdirSync(dir).filter(f => f.endsWith('.js'))) {
  const src = readFileSync(new URL(f, dir), 'utf8')
  try { parse(src, { ecmaVersion: 2019, sourceType: 'module' }) } catch (e) { console.error(`${f}: nicht ES2019: ${e.message}`); bad++ }
  for (const api of ['.replaceAll(', '.at(', 'structuredClone', 'Promise.any', 'AbortSignal.timeout', 'Object.hasOwn', '.findLast(']) {
    if (src.includes(api)) { console.error(`${f}: nutzt ${api} (nicht in Chrome 84)`); bad++ }
  }
}
for (const f of readdirSync(dir).filter(f => f.endsWith('.css'))) {
  const src = readFileSync(new URL(f, dir), 'utf8')
  for (const [re, name] of [[/[;{]inset:/, 'inset'], [/:has\(/, ':has'], [/aspect-ratio/, 'aspect-ratio'], [/@container/, '@container'], [/overflow:clip/, 'overflow:clip'], [/backdrop-filter/, 'backdrop-filter'], [/:is\(|:where\(/, ':is/:where']]) {
    if (re.test(src)) { console.error(`${f}: nutzt ${name}`); bad++ }
  }
}
if (bad) { console.error(`Syntax-Check: ${bad} Problem(e)`); process.exit(1) }
console.log('Syntax-Check: ok (ES2019 / Chrome 84)')
