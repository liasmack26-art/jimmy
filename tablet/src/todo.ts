// Seite „Todo + Mindmaps“: links Todos mit Kategorie-Filter (Kreis antippen = abhaken),
// rechts echte radiale Mindmap als SVG (Mitte + Äste rundherum, statisch, Antippen klappt auf).
import { api, AuthError } from './api'
import { D, Todo } from './data'
import { $, esc, setHTML, setText, today, dateOf, fmtShort, tcat, CATN, CATRGB, ICO, on } from './util'

// ---------- Todos ----------
let filter = 'alle'
const ticked = new Set<number>()
const FILTERS = [['alle', 'Alle'], ['schule', 'Schule'], ['projekte', 'Projekte'], ['privat', 'Privat'], ['sonst', 'Sonstiges']]

function renderTodos() {
  const t0 = today()
  const all = D.todos.filter(t => !t.done || ticked.has(t.id))
  const list = filter === 'alle' ? all : all.filter(t => tcat(t.category) === filter)
  setText($('#todoN'), String(all.filter(t => !ticked.has(t.id)).length))
  setHTML($('#todoF'), FILTERS.map(f => {
    const n = f[0] === 'alle' ? all.length : all.filter(t => tcat(t.category) === f[0]).length
    return '<button class="chip' + (f[0] === filter ? ' on' : '') + '" data-f="' + f[0] + '"' + (f[0] !== 'alle' ? ' data-cat="' + f[0] + '"' : '') + '>' + (f[0] !== 'alle' ? '<i class="cd"></i>' : '') + f[1] + (n ? '<small>' + n + '</small>' : '') + '</button>'
  }).join(''))
  setHTML($('#todoList'), list.length ? list.map((t: Todo) => {
    const due = t.due ? (t.due < t0 ? 'überfällig' : t.due === t0 ? 'heute' : t.due === addOne(t0) ? 'morgen' : fmtShort.format(dateOf(t.due))) : ''
    return '<li data-id="' + t.id + '" data-cat="' + tcat(t.category) + '" class="' + (ticked.has(t.id) ? 'done' : '') + (t.priority === 1 ? ' hi' : '') + '">' +
      '<button class="tchk" aria-label="Abhaken">' + ICO.ck + '</button><span class="ttx">' + esc(t.text) + '</span>' +
      (due ? '<span class="due' + (t.due && t.due < t0 ? ' hot' : t.due && t.due <= addOne(t0) ? ' soon' : '') + '">' + due + '</span>' : '') + '</li>'
  }).join('') : '<li class="empty">' + (filter === 'alle' ? 'Nichts offen. Stark.' : 'Nichts in ' + CATN[filter] + '.') + '</li>')
}
const addOne = (s: string) => { const d = dateOf(s); d.setDate(d.getDate() + 1); return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate() }

async function toggle(li: HTMLElement) {
  const id = +(li.getAttribute('data-id') || 0)
  const undo = ticked.has(id)
  if (undo) ticked.delete(id); else ticked.add(id)
  li.classList.toggle('done', !undo)
  try {
    await api('todos/' + id + (undo ? '/undone' : '/done'), { method: 'POST' })
    if (!undo) setTimeout(() => {
      if (!ticked.has(id)) return
      li.classList.add('gone')
      setTimeout(() => { if (ticked.has(id)) { ticked.delete(id); D.todos = D.todos.filter(t => t.id !== id); renderTodos() } }, 420)
    }, 2400)
  } catch (e) {
    if (e instanceof AuthError) return
    if (undo) ticked.add(id); else ticked.delete(id)
    li.classList.toggle('done', undo)
  }
}

// ---------- Mindmaps ----------
type Node = { id: string; text: string; kind?: string; path?: string; color?: string; children?: Node[] }
let about: Node | null = null
let groups: Record<string, string> = {}     // Pfad → Gruppe
let map: { title: string; tree: Node; cat: string; about: boolean } | null = null
const open = new Set<string>()
let sel: Node | null = null
let mmErr = ''
let mmAt = 0
const GCAT: Record<string, string> = { 'Projekte': 'projekte', 'Schule': 'schule', 'Über mich': 'privat', 'Ziele': 'gym' }
const gcat = (g: string) => GCAT[g] || 'ice'

async function loadMM() {
  if (Date.now() - mmAt < 10 * 60000 && about) return
  try {
    const r = await Promise.all([api<Node>('mindmaps/about-me'), api<any[]>('mindmaps')])
    about = r[0]; mmAt = Date.now(); mmErr = ''
    groups = {}; (r[1] || []).forEach(m => groups[m.path] = m.group)
    if (!map || map.about) { map = { title: 'Alles über mich', tree: about, cat: 'ice', about: true } }
  } catch (e: any) { if (!(e instanceof AuthError)) mmErr = 'Mindmaps gerade nicht erreichbar' }
  renderMap()
}
async function openNote(n: Node) {
  if (!n.path) return
  setText($('#mmTitle'), n.text + ' …')
  try {
    const r = await api<{ tree: Node }>('mindmaps/note?path=' + encodeURIComponent(n.path))
    map = { title: n.text, tree: r.tree, cat: gcat(groups[n.path] || ''), about: false }
    open.clear(); sel = null
  } catch (e) { mmErr = 'Notiz ließ sich nicht laden' }
  renderMap()
}

const short = (s: string, n: number) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + ' …' : s
const VW = 820, VH = 520, CX = VW / 2, CY = VH / 2 - 6
const RAD = [0, 150, 250, 320]
const MM_CSS = '.lk{fill:none;stroke-width:1.4;opacity:.85}.lk-g{fill:none;stroke-width:6;opacity:.12}.has circle{stroke:rgba(255,255,255,.35);stroke-width:1}.has .ring,.ring{fill:none;stroke-width:1.5;opacity:.8}.halo{fill:none;stroke-width:1;opacity:.35}.cnt{font:700 9px Roboto,Arial,sans-serif;fill:#0a0c10;text-anchor:middle}.lb{fill:#f3f6f9;font:500 15px Roboto,Arial,sans-serif;paint-order:stroke;stroke:#0a0c10;stroke-width:4px;stroke-linejoin:round}.l0{font-size:20px;font-weight:700}.l1{font-size:17px;font-weight:600}.l3{font-size:13px;fill:rgba(233,241,248,.7)}'

function leaves(n: Node, depth: number): number {
  const k = n.children || []
  if (!k.length || (depth > 0 && !open.has(n.id))) return 1
  return k.reduce((a, c) => a + leaves(c, depth + 1), 0)
}

function renderMap() {
  const svg = $('#mmSvg')
  setText($('#mmTitle'), map ? map.title : 'Mindmaps')
  $('#mmBack').hidden = !map || map.about
  if (!map) { setHTML(svg, '<text x="' + CX + '" y="' + CY + '" class="mm-msg">' + esc(mmErr || 'Lädt …') + '</text>'); ($('#mmImg') as HTMLImageElement).removeAttribute('src'); return }
  const root = map.tree
  let links = '', beads = '', labels = '', hits = ''
  const defs: Record<string, string> = {}
  const grad = (rgb: string) => {
    const id = 'g' + rgb.replace(/,/g, '_')
    if (!defs[id]) defs[id] = '<radialGradient id="' + id + '" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".92"/><stop offset=".45" stop-color="rgb(' + rgb + ')" stop-opacity=".62"/><stop offset="1" stop-color="rgb(' + rgb + ')" stop-opacity=".16"/></radialGradient>'
    return 'url(#' + id + ')'
  }
  const colOf = (n: Node, depth: number, parentRgb: string) => {
    if (map && map.about && depth === 1) return CATRGB[gcat(n.text)] || CATRGB.ice
    return parentRgb
  }
  const place = (n: Node, depth: number, a0: number, a1: number, px: number, py: number, rgb: string) => {
    const kids = n.children || []
    if (depth > 0 && (!open.has(n.id) || !kids.length)) return
    if (depth >= 3) return
    const total = kids.reduce((s, c) => s + leaves(c, depth + 1), 0) || 1
    // Unterebenen nicht zu breit auffächern
    let span = a1 - a0
    if (depth > 0) { const mid = (a0 + a1) / 2, max = Math.min(span, kids.length * 0.32); a0 = mid - max / 2; a1 = mid + max / 2; span = max }
    let a = a0
    kids.forEach(c => {
      const w = span * leaves(c, depth + 1) / total, ang = a + w / 2
      a += w
      const r = RAD[depth + 1]
      const x = CX + Math.cos(ang) * r * 1.12, y = CY + Math.sin(ang) * r * 0.8
      const crgb = colOf(c, depth + 1, rgb)
      const cr = RAD[depth] * 0.55 + 20, qx = CX + Math.cos(ang) * cr * 1.12, qy = CY + Math.sin(ang) * cr * 0.8
      const d = 'M' + px.toFixed(1) + ' ' + py.toFixed(1) + 'Q' + qx.toFixed(1) + ' ' + qy.toFixed(1) + ' ' + x.toFixed(1) + ' ' + y.toFixed(1)
      links += '<path class="lk-g" stroke="rgb(' + crgb + ')" d="' + d + '"/><path class="lk" stroke="rgb(' + crgb + ')" d="' + d + '"/>'
      const has = !!(c.children && c.children.length) || c.kind === 'note'
      const rb = depth === 0 ? 13 : 8.5
      const isOpen = open.has(c.id), isSel = sel && sel.id === c.id
      beads += '<g class="nd' + (has ? ' has' : '') + (isOpen ? ' op' : '') + (isSel ? ' sel' : '') + '" data-id="' + esc(c.id) + '">' +
        (isSel ? '<circle class="ring" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (rb + 5) + '" stroke="rgb(' + crgb + ')"/>' : '') +
        '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + rb + '" fill="' + grad(crgb) + '"/>' +
        (has && !isOpen && c.kind !== 'note' ? '<text class="cnt" x="' + x.toFixed(1) + '" y="' + (y + 3.5).toFixed(1) + '">' + (c.children || []).length + '</text>' : '') + '</g>'
      hits += '<circle class="hit" data-id="' + esc(c.id) + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="26"/>'
      const right = Math.cos(ang) >= -0.05
      const tx = x + (right ? rb + 8 : -rb - 8)
      labels += '<text class="lb l' + (depth + 1) + '" x="' + tx.toFixed(1) + '" y="' + (y + 4.5).toFixed(1) + '" text-anchor="' + (right ? 'start' : 'end') + '" data-id="' + esc(c.id) + '">' + esc(short(c.text, depth === 0 ? 22 : 20)) + '</text>'
      place(c, depth + 1, ang - w / 2, ang + w / 2, x, y, crgb)
    })
  }
  const rgb0 = CATRGB[map.cat] || CATRGB.ice
  place(root, 0, -Math.PI / 2, Math.PI * 1.5, CX, CY, rgb0)
  const center = '<g class="nd root"><circle cx="' + CX + '" cy="' + CY + '" r="34" fill="' + grad(rgb0) + '"/><circle cx="' + CX + '" cy="' + CY + '" r="44" class="halo" stroke="rgb(' + rgb0 + ')"/></g>' +
    '<text class="lb l0" x="' + CX + '" y="' + (CY + 62) + '" text-anchor="middle">' + esc(short(root.text, 24)) + '</text>'
  // Sichtbares Bild als SVG-<img> (Chromium rastert es einmal als Bitmap; als DOM-SVG kostete jedes
  // Hereinwischen der Seite am Fire ~150 ms Raster). Im DOM bleiben nur unsichtbare Trefferkreise.
  const art = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + VW + ' ' + VH + '" width="' + VW * 2 + '" height="' + VH * 2 + '"><style>' + MM_CSS + '</style><defs>' + Object.keys(defs).map(k => defs[k]).join('') + '</defs><g class="links">' + links + '</g>' + beads + center + labels + '</svg>'
  const img = $('#mmImg') as HTMLImageElement
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(art)
  if (img.getAttribute('src') !== url) img.setAttribute('src', url)
  setHTML(svg, hits)
  setHTML($('#mmSel'), sel ? '<b>' + esc(sel.text) + '</b>' + (sel.children && sel.children.length ? '<span>' + sel.children.length + ' Unterpunkte</span>' : '') : '<span>' + (map.about ? 'Ast antippen zum Aufklappen, Notiz antippen öffnet sie als Mindmap' : 'Ast antippen zum Aufklappen') + '</span>')
}

function find(n: Node, id: string, path: Node[]): Node[] | null {
  if (n.id === id) return path.concat(n)
  for (const c of n.children || []) { const r = find(c, id, path.concat(n)); if (r) return r }
  return null
}
function tapNode(id: string) {
  if (!map) return
  const p = find(map.tree, id, [])
  if (!p) return
  const n = p[p.length - 1], parent = p[p.length - 2]
  if (n.kind === 'note' && n.path) { openNote(n); return }
  sel = n
  if (n.children && n.children.length) {
    if (open.has(n.id)) { open.delete(n.id); (n.children || []).forEach(c => closeAll(c)) }
    else {
      // Akkordeon: Geschwister zuklappen, damit es lesbar bleibt
      if (parent) (parent.children || []).forEach(s => { if (s !== n) closeAll(s) })
      open.add(n.id)
    }
  }
  renderMap()
}
function closeAll(n: Node) { open.delete(n.id); (n.children || []).forEach(closeAll) }

export function initTodo() {
  $('#todoF').addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('button[data-f]')
    if (b) { filter = b.getAttribute('data-f') || 'alle'; renderTodos() }
  })
  $('#todoList').addEventListener('click', ev => {
    const li = (ev.target as HTMLElement).closest('li[data-id]') as HTMLElement | null
    if (li) toggle(li)
  })
  $('#mmSvg').addEventListener('click', ev => {
    const g = (ev.target as Element).closest('[data-id]')
    if (g) tapNode(g.getAttribute('data-id') || '')
  })
  $('#mmBack').addEventListener('click', () => { if (about) { map = { title: 'Alles über mich', tree: about, cat: 'ice', about: true }; open.clear(); sel = null; renderMap() } })
  on('data', renderTodos)
  on('page', (i: number) => { if (i === 2) loadMM() })
  on('pageStart', (i: number) => { if (i === 2) loadMM() })
  renderTodos()
}
