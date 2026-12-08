// Seite „Zimmer“: 3D-Raum aus GET /api/room (three.js r162, läuft auch mit WebGL1).
// Sparsam: kein Render-Loop. Gezeichnet wird nur nach Berührung, beim Ausrollen der Drehung und bei neuen Daten.
// Pixel-Ratio 1, Lambert-Materialien, zwei Lichter. Geräte antippen (im Raum oder in der Liste) → Glas-Kärtchen.
import {
  WebGLRenderer, Scene, PerspectiveCamera, AmbientLight, DirectionalLight, Group, Mesh, MeshLambertMaterial,
  BoxGeometry, CylinderGeometry, ConeGeometry, SphereGeometry, TorusGeometry, CapsuleGeometry, ExtrudeGeometry, Shape,
  BufferGeometry, Raycaster, Vector2, Vector3, Box3, Box3Helper, Color, Object3D, PlaneGeometry,
} from 'three'
import { api, AuthError } from './api'
import { $, esc, setHTML, ICO, on } from './util'

type Part = { name?: string; form: string; pos?: number[]; rot?: number[]; farbe?: string; material?: string; groesse?: number[]; radius?: number; radius_oben?: number; hoehe?: number; rohr?: number; punkte?: number[][]; tiefe?: number }
type Item = { id: string; name: string; typ: string; pos?: number[]; rot?: number[]; teile?: Part[]; geraet?: { art: string; ref: string } | null }
type Room = { name?: string; groesse: number[]; items: Item[] }
type Dev = { id: string; art: string; name: string; typ: string; online: boolean; zustand: any; aktionen: string[] }

// Rückfall, falls der Server (noch) keinen Raum liefert: gleiches Format
const FALLBACK: Room = { name: 'Zimmer (Platzhalter)', groesse: [4, 2.5, 3.5], items: [
  { id: 'bett', name: 'Bett', typ: 'moebel', pos: [0.55, 0, 2.4], teile: [{ form: 'box', groesse: [1, 0.45, 2], pos: [0, 0.22, 0], farbe: '#3a4150' }] },
  { id: 'tisch', name: 'Schreibtisch', typ: 'moebel', pos: [2.6, 0, 0.4], teile: [{ form: 'box', groesse: [1.6, 0.04, 0.7], pos: [0, 0.74, 0], farbe: '#8a7a66' }] },
  { id: 'licht_decke', name: 'Deckenlicht', typ: 'licht', pos: [2, 2.5, 1.75], teile: [{ form: 'zylinder', radius: 0.22, hoehe: 0.06, pos: [0, -0.03, 0], farbe: '#e8e4da' }], geraet: { art: 'hue', ref: 'Decke' } },
] }

let renderer: WebGLRenderer | null = null
let scene: Scene, cam: PerspectiveCamera, world: Group
let room: Room | null = null, devs: Dev[] = [], fromServer = false
const itemObj: Record<string, Object3D> = {}
const lightMats: Record<string, MeshLambertMaterial[]> = {}
let walls: { m: Mesh; n: Vector3 }[] = []
let target = new Vector3(), az = 0.85, el = 0.62, dist = 6, minD = 2, maxD = 12
let raf = 0, vAz = 0, vEl = 0, visible = false, sel = '', helper: Box3Helper | null = null
let devTimer = 0, roomAt = 0, failGL = false

const matCache: Record<string, MeshLambertMaterial> = {}
function mat(p: Part, own = false) {
  const key = (p.farbe || '#b0b4bc') + (p.material || '')
  if (!own && matCache[key]) return matCache[key]
  const m = new MeshLambertMaterial({ color: new Color(p.farbe || '#b0b4bc') })
  if (p.material === 'glas') { m.transparent = true; m.opacity = 0.35 }
  if (p.material === 'leuchtend') m.emissive = new Color(p.farbe || '#ffffff').multiplyScalar(0.6)
  if (!own) matCache[key] = m
  return m
}
function geo(p: Part): BufferGeometry | null {
  const r = p.radius || 0.05, h = p.hoehe || 0.1
  switch (p.form) {
    case 'box': { const g = p.groesse || [0.05, 0.05, 0.05]; return new BoxGeometry(g[0], g[1], g[2]) }
    case 'zylinder': return new CylinderGeometry(p.radius_oben != null ? p.radius_oben : r, r, h, 18)
    case 'kegel': return new ConeGeometry(r, h, 18)
    case 'kugel': return new SphereGeometry(r, 16, 12)
    case 'torus': return new TorusGeometry(r, p.rohr || r / 4, 8, 22)
    case 'kapsel': return new CapsuleGeometry(r, Math.max(0.001, h - 2 * r), 4, 12)
    case 'extrusion': {
      const pts = p.punkte || []; if (pts.length < 3) return null
      const s = new Shape(); s.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1])
      const t = p.tiefe || 0.02
      const g = new ExtrudeGeometry(s, { depth: t, bevelEnabled: false }); g.translate(0, 0, -t / 2); return g
    }
  }
  return null
}
const D2R = Math.PI / 180
function setRot(o: Object3D, r?: number[]) { if (r) o.rotation.set(r[0] * D2R, r[1] * D2R, r[2] * D2R) }

function build() {
  if (!renderer || !room) return
  if (world) { scene.remove(world); world.traverse((o: any) => { if (o.geometry) o.geometry.dispose() }) }
  Object.keys(matCache).forEach(k => { matCache[k].dispose(); delete matCache[k] })
  world = new Group(); walls = []; helper = null
  Object.keys(itemObj).forEach(k => delete itemObj[k]); Object.keys(lightMats).forEach(k => delete lightMats[k])
  const [b, h, t] = room.groesse && room.groesse.length === 3 ? room.groesse : [4, 2.5, 3.5]
  // Boden + vier Wände (die zur Kamera zeigenden werden beim Zeichnen ausgeblendet)
  const floor = new Mesh(new PlaneGeometry(b, t), new MeshLambertMaterial({ color: 0x1b1f26 }))
  floor.rotation.x = -Math.PI / 2; floor.position.set(b / 2, 0, t / 2); world.add(floor)
  const wm = new MeshLambertMaterial({ color: 0x2a2f38 })
  const mk = (w: number, x: number, z: number, ry: number, n: Vector3) => {
    const m = new Mesh(new BoxGeometry(w, h, 0.06), wm); m.position.set(x, h / 2, z); m.rotation.y = ry; world.add(m); walls.push({ m, n })
  }
  mk(b, b / 2, -0.03, 0, new Vector3(0, 0, -1)); mk(b, b / 2, t + 0.03, 0, new Vector3(0, 0, 1))
  mk(t, -0.03, t / 2, Math.PI / 2, new Vector3(-1, 0, 0)); mk(t, b + 0.03, t / 2, Math.PI / 2, new Vector3(1, 0, 0))
  ;(room.items || []).forEach(it => {
    const g = new Group(); g.userData.item = it.id
    if (it.pos) g.position.set(it.pos[0], it.pos[1], it.pos[2]); setRot(g, it.rot)
    const isLight = it.typ === 'licht' && !!it.geraet
    ;(it.teile || []).forEach(p => {
      const gg = geo(p); if (!gg) return
      const m = mat(p, isLight)
      if (isLight) (lightMats[it.id] = lightMats[it.id] || []).push(m)
      const me = new Mesh(gg, m); if (p.pos) me.position.set(p.pos[0], p.pos[1], p.pos[2]); setRot(me, p.rot)
      me.userData.item = it.id; g.add(me)
    })
    world.add(g); itemObj[it.id] = g
  })
  scene.add(world)
  target.set(b / 2, h * 0.3, t / 2)
  const m = Math.max(b, t, h); dist = m * 1.75; minD = m * 0.5; maxD = m * 2.6
  applyLights()
  if (sel) highlight(sel)
  req()
}

function applyLights() {
  devs.forEach(d => {
    const ms = lightMats[d.id]; if (!ms) return
    const z = d.zustand || {}
    const onOff = d.online && z.an
    ms.forEach(m => { m.emissive = onOff ? new Color(z.farbe || '#ffd9a0').multiplyScalar(0.25 + 0.6 * ((z.helligkeit != null ? z.helligkeit : 100) / 100)) : new Color(0) })
  })
}

function highlight(id: string) {
  if (helper) { world.remove(helper); helper = null }
  const o = itemObj[id]; if (!o) return
  const bx = new Box3().setFromObject(o); bx.expandByScalar(0.04)
  helper = new Box3Helper(bx, new Color(0x9cdcff)); world.add(helper)
}

function frame() {
  raf = 0
  if (!renderer || !visible) return
  if (Math.abs(vAz) > 0.0004 || Math.abs(vEl) > 0.0004) { az += vAz; el = Math.max(0.12, Math.min(1.45, el + vEl)); vAz *= 0.9; vEl *= 0.9; req() }
  cam.position.set(target.x + dist * Math.cos(el) * Math.sin(az), target.y + dist * Math.sin(el), target.z + dist * Math.cos(el) * Math.cos(az))
  cam.lookAt(target)
  const dir = new Vector3().subVectors(cam.position, target)
  walls.forEach(w => { w.m.visible = w.n.dot(dir) < 0 })
  renderer.render(scene, cam)
}
function req() { if (!raf && visible) raf = requestAnimationFrame(frame) }

function initGL(): boolean {
  if (renderer) return true
  if (failGL) return false
  const cv = $('#roomCv') as HTMLCanvasElement
  try {
    renderer = new WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'low-power' })
  } catch (e) { failGL = true; setHTML($('#roomMsg'), 'Kein WebGL auf diesem Gerät'); return false }
  renderer.setPixelRatio(1)
  renderer.setClearColor(0x000000, 0)
  scene = new Scene()
  cam = new PerspectiveCamera(45, 1, 0.05, 100)
  scene.add(new AmbientLight(0xbfd2ff, 1.1))
  const sun = new DirectionalLight(0xffffff, 1.6); sun.position.set(3, 6, 4); scene.add(sun)
  resize()
  touch(cv)
  return true
}
function resize() {
  if (!renderer) return
  const cv = renderer.domElement, w = cv.clientWidth || 800, h = cv.clientHeight || 600
  renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); req()
}

function touch(cv: HTMLCanvasElement) {
  let x0 = 0, y0 = 0, lx = 0, ly = 0, moved = 0, pinch = 0, d0 = 0, dist0 = 0, lastT = 0
  cv.addEventListener('touchstart', ev => {
    vAz = vEl = 0
    if (ev.touches.length === 2) { pinch = 1; d0 = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY); dist0 = dist; return }
    pinch = 0; moved = 0
    x0 = lx = ev.touches[0].clientX; y0 = ly = ev.touches[0].clientY; lastT = ev.timeStamp
  }, { passive: true })
  cv.addEventListener('touchmove', ev => {
    ev.preventDefault()
    if (pinch && ev.touches.length === 2) {
      const d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY)
      dist = Math.max(minD, Math.min(maxD, dist0 * d0 / Math.max(20, d))); req(); return
    }
    const t = ev.touches[0]
    const dx = t.clientX - lx, dy = t.clientY - ly, dt = Math.max(8, ev.timeStamp - lastT)
    lx = t.clientX; ly = t.clientY; lastT = ev.timeStamp
    moved = Math.max(moved, Math.abs(t.clientX - x0) + Math.abs(t.clientY - y0))
    az -= dx * 0.008; el = Math.max(0.12, Math.min(1.45, el + dy * 0.006))
    vAz = -dx * 0.008 * Math.min(1, 16 / dt); vEl = dy * 0.006 * Math.min(1, 16 / dt)
    req()
  }, { passive: false })
  cv.addEventListener('touchend', ev => {
    if (pinch) { if (ev.touches.length === 0) pinch = 0; vAz = vEl = 0; return }
    if (moved < 10) { vAz = vEl = 0; pick(lx, ly, cv) } else req()
  }, { passive: true })
  // Maus (zum Testen am PC)
  cv.addEventListener('wheel', ev => { dist = Math.max(minD, Math.min(maxD, dist * (ev.deltaY > 0 ? 1.1 : 0.9))); req() }, { passive: true })
}

function pick(x: number, y: number, cv: HTMLCanvasElement) {
  const r = cv.getBoundingClientRect()
  const v = new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1)
  const rc = new Raycaster(); rc.setFromCamera(v, cam)
  const hits = rc.intersectObjects(world.children, true)
  for (const h of hits) {
    if (!h.object.visible) continue
    const id = h.object.userData.item
    if (!id) { if (walls.some(w => w.m === h.object)) continue; break }
    const it = room && room.items.filter(i => i.id === id)[0]
    if (it && (it.geraet || devs.some(d => d.id === id))) { select(id); return }
    select(''); toastItem(it ? it.name : ''); return
  }
  select('')
}
function toastItem(name: string) { if (name) setHTML($('#roomHint'), esc(name)) }

function select(id: string) {
  sel = id
  if (renderer) { if (id) highlight(id); else if (helper) { world.remove(helper); helper = null } req() }
  renderCard(); renderList()
}

function devIcon(d: Dev) { return d.typ === 'licht' ? ICO.light : ICO.power }
function stateTxt(d: Dev) {
  if (!d.online) return 'nicht verbunden'
  const z = d.zustand || {}
  if (z.erreichbar === false) return 'nicht erreichbar'
  return z.an ? 'an' + (z.helligkeit != null ? ' · ' + z.helligkeit + ' %' : '') : 'aus'
}
function renderList() {
  setHTML($('#devList'), devs.length ? devs.map(d => '<button class="dev' + (d.id === sel ? ' on' : '') + (d.online ? '' : ' off') + (d.online && d.zustand && d.zustand.an ? ' lit' : '') + '" data-dev="' + esc(d.id) + '">' +
    '<span class="di">' + devIcon(d) + '</span><span class="dn">' + esc(d.name) + '<small>' + stateTxt(d) + '</small></span></button>').join('')
    : '<div class="quiet">' + (fromServer ? 'Keine Geräte im Raum' : 'Geräte laden …') + '</div>')
}
function renderCard() {
  const el = $('#devCard')
  const d = devs.filter(x => x.id === sel)[0]
  if (!d) { el.hidden = true; return }
  el.hidden = false
  const z = d.zustand || {}, a = d.aktionen || []
  const can = d.online && z.erreichbar !== false
  let h = '<div class="dc-h"><span class="di' + (can && z.an ? ' lit' : '') + '">' + devIcon(d) + '</span><div><b>' + esc(d.name) + '</b><small>' + stateTxt(d) + '</small></div><button class="dc-x" data-act="close" aria-label="Schließen">' + ICO.close + '</button></div>'
  if (!d.online) h += '<p class="dc-off">' + (d.art === 'hue' ? 'Hue-Bridge ist noch nicht gekoppelt.' : 'Noch nicht verbunden.') + '</p>'
  else {
    h += '<div class="dc-b">'
    if (a.indexOf('umschalten') >= 0) h += '<button class="btn' + (z.an ? ' btn-ice' : ' ig') + '" data-act="umschalten"' + (can ? '' : ' disabled') + '>' + (z.an ? 'Ausschalten' : 'Einschalten') + '</button>'
    else if (a.indexOf('aus') >= 0) h += '<button class="btn ig" data-act="aus"' + (can ? '' : ' disabled') + '>Aus</button>'
    h += '</div>'
    if (a.indexOf('helligkeit') >= 0) h += '<label class="dc-s"><span>Helligkeit</span><input type="range" min="1" max="100" step="1" value="' + (z.helligkeit != null ? z.helligkeit : 100) + '" data-act="helligkeit"' + (can ? '' : ' disabled') + '></label>'
  }
  el.innerHTML = h
}

async function act(aktion: string, wert?: number) {
  const d = devs.filter(x => x.id === sel)[0]; if (!d) return
  try {
    const r = await api<{ ok: boolean; zustand?: any; detail?: string }>('room/devices/' + encodeURIComponent(d.id) + '/action', { body: wert != null ? { aktion, wert } : { aktion } })
    if (r.ok && r.zustand) d.zustand = r.zustand
    else if (!r.ok) { d.online = false }
  } catch (e) { if (e instanceof AuthError) return }
  applyLights(); req(); renderCard(); renderList()
}

async function loadRoom() {
  if (Date.now() - roomAt < 10 * 60000 && room) return
  try { room = await api<Room>('room'); fromServer = true; roomAt = Date.now(); setHTML($('#roomMsg'), '') }
  catch (e) {
    if (e instanceof AuthError) return
    if (!room) { room = FALLBACK; setHTML($('#roomMsg'), 'Platzhalter-Raum (Server liefert noch keinen)') }
    roomAt = Date.now() - 9 * 60000
  }
  setHTML($('#roomName'), esc(room && room.name || 'Zimmer'))
  build()
}
async function loadDevs() {
  clearTimeout(devTimer)
  if (!visible) return
  devTimer = window.setTimeout(loadDevs, 20000)
  try { devs = await api<Dev[]>('room/devices') || []; fromServer = true } catch (e) { /* bleibt */ }
  applyLights(); req(); renderList(); renderCard()
}

function show(v: boolean) {
  visible = v
  if (!v) { clearTimeout(devTimer); return }
  if (!initGL()) { renderList(); return }
  resize()
  loadRoom(); loadDevs()
}

export function initRoom() {
  $('#devList').addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('[data-dev]')
    if (b) select(b.getAttribute('data-dev') === sel ? '' : b.getAttribute('data-dev') || '')
  })
  const card = $('#devCard')
  card.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest('button[data-act]')
    if (!b) return
    const a = b.getAttribute('data-act') || ''
    if (a === 'close') select(''); else act(a)
  })
  card.addEventListener('change', ev => {
    const i = ev.target as HTMLInputElement
    if (i.getAttribute('data-act') === 'helligkeit') act('helligkeit', +i.value)
  })
  $('#roomReset').addEventListener('click', () => { az = 0.85; el = 0.62; if (room) { const g = room.groesse || [4, 2.5, 3.5]; dist = Math.max(g[0], g[1], g[2]) * 1.75 } req() })
  $('#roomReset').innerHTML = ICO.reset
  on('page', (i: number) => show(i === 3))
  on('standby', (s: boolean) => { if (s) show(false) })
}
