/**
 * Vorschau der Bedienteile ohne XR (Vite: `npx vite` → /ui-vorschau.html). Nur Entwicklung, nicht im Build.
 * Zeigt: Uhr-Menü an einem Dummy-Unterarm (mit tippendem Zeigefinger), je ein Wand-Fenster (Tag/Todos/Wetter)
 * mit Beispieldaten, Mülleimer mit Wurf + Treffer-Effekt, Knüll-Slider an einem Beispielmodell.
 * Steuerbar für Playwright: window.__vorschau = {bereit, kamera(name), knuell(f), seite(name), wurf(), zustand()}
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { erstelleUhrMenue } from './uhrmenue.js';
import { passeRechteckEin, erstelleFenster } from './fenster.js';
import { erstelleMuelleimer } from './muell.js';
import { erstelleKnueller } from './knuellen.js';
import { standardStil, FARBE } from './stil.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);
const szene = new THREE.Scene();
szene.background = new THREE.Color('#03070b');
szene.fog = new THREE.Fog('#03070b', 4, 9);
const kamera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.01, 50);
const steuerung = new OrbitControls(kamera, renderer.domElement);
steuerung.enableDamping = true;

// --- Raum: Boden, Wand, Tisch (dunkel, wie ein abgedunkeltes Zimmer im Passthrough) ---
szene.add(new THREE.HemisphereLight('#9fcfe8', '#0a0f14', 0.6));
const sonne = new THREE.DirectionalLight('#ffffff', 0.6); sonne.position.set(1, 3, 2); szene.add(sonne);
const boden = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: '#10161c', roughness: 0.95 }));
boden.rotation.x = -Math.PI / 2; szene.add(boden);
const raster = new THREE.GridHelper(8, 40, '#16364a', '#0c1d28'); raster.position.y = 0.001; szene.add(raster);
const wand = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), new THREE.MeshStandardMaterial({ color: '#1a2128', roughness: 1 }));
wand.position.set(0, 1.5, -2); szene.add(wand);
const tisch = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.04, 0.6), new THREE.MeshStandardMaterial({ color: '#2a2622', roughness: 0.8 }));
tisch.position.set(-0.7, 0.74, -1.1); szene.add(tisch);
for (const [x, z] of [[-0.55, -0.27], [0.55, -0.27], [-0.55, 0.27], [0.55, 0.27]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.72, 0.04), tisch.material); b.position.set(-0.7 + x, 0.36, -1.1 + z); szene.add(b); }

// --- Beispieldaten (Format wie API.md 3, 4, 18) ---
const heute = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const TAG = { date: iso(heute), weekday: 'mo', current_block_id: 44, current_progress: 0.42, minutes_left: 23, blocks: [
  { id: 41, start: '07:45', end: '13:05', title: 'Schule', category: 'schule', note: 'WBS-KA in Std. 4', done: true },
  { id: 42, start: '13:05', end: '14:00', title: 'Essen + Pause', category: 'essen', done: true },
  { id: 44, start: '14:00', end: '15:30', title: 'Jimmy Quest testen', category: 'projekte', note: 'Uhr-Menü + Mülleimer', done: false },
  { id: 45, start: '15:30', end: '16:30', title: 'Mathe lernen', category: 'lernen', note: 'Vektoren, S. 112', done: false },
  { id: 46, start: '17:00', end: '18:30', title: 'Gym', category: 'sport', done: false },
  { id: 47, start: '18:30', end: '19:00', title: 'Abendessen', category: 'essen', done: false },
  { id: 48, start: '22:30', end: '24:00', title: 'Schlafen', category: 'schlafen', done: false }] };
const TODOS = [
  { id: 12, text: 'Lebenslauf für Airbus-Praktikum schreiben', priority: 1, due: iso(heute), done: false },
  { id: 13, text: 'Physik-Protokoll abgeben', priority: 2, due: iso(new Date(Date.now() + 2 * 864e5)), done: false },
  { id: 14, text: 'Filament PETG bestellen', priority: 3, due: null, done: false },
  { id: 15, text: 'Paragliding-Kurs anfragen', priority: 2, due: iso(new Date(Date.now() + 6 * 864e5)), done: false },
  { id: 11, text: 'Quest-Akku laden', priority: 3, done: true }];
const WETTER = { ok: true, ort: 'Lörrach', veraltet: false,
  jetzt: { temp: 4, code: 3, text: 'Bedeckt', icon: 'wolke' },
  heute: { min: -1, max: 7, regen_prozent: 80, text: 'Leichter Regen', icon: 'regen' },
  morgen: { min: 0, max: 5, regen_prozent: 20, text: 'Teils bewölkt', icon: 'sonne_wolke' },
  stunden: Array.from({ length: 12 }, (_, i) => ({ zeit: `${String((heute.getHours() + i) % 24).padStart(2, '0')}:00`, temp: Math.round(4 + 3 * Math.sin(i / 3) - i * 0.3), regen_prozent: [10, 20, 35, 60, 80, 75, 50, 30, 20, 10, 5, 5][i], icon: 'wolke' })) };

// --- Wand-Fenster aus "gezeichneten" Punkten ---
function gezeichnet(x0, x1, y0, y1) {
  const ps = []; const r = () => (Math.random() - 0.5) * 0.02;
  for (let i = 0; i <= 16; i++) { const t = i / 16; ps.push(new THREE.Vector3(x0 + (x1 - x0) * t + r(), y0 + r(), -2 + r() * 0.3), new THREE.Vector3(x1 + r(), y0 + (y1 - y0) * t, -2), new THREE.Vector3(x1 - (x1 - x0) * t, y1 + r(), -2), new THREE.Vector3(x0 + r(), y1 - (y1 - y0) * t, -2)); }
  return ps;
}
const WAND = { punkt: new THREE.Vector3(0, 1.5, -2), normal: new THREE.Vector3(0, 0, 1) };
const fenster = [
  erstelleFenster({ inhalt: 'tag', daten: TAG, rechteck: passeRechteckEin(gezeichnet(-1.75, -0.65, 1.05, 1.95), WAND, { betrachter: new THREE.Vector3(0, 1.6, 0) }) }),
  erstelleFenster({ inhalt: 'todos', daten: TODOS, rechteck: passeRechteckEin(gezeichnet(-0.5, 0.45, 1.2, 1.9), WAND, { betrachter: new THREE.Vector3(0, 1.6, 0) }) }),
  erstelleFenster({ inhalt: 'wetter', daten: WETTER, rechteck: passeRechteckEin(gezeichnet(0.6, 1.55, 1.2, 1.85), WAND, { betrachter: new THREE.Vector3(0, 1.6, 0) }) }),
];
fenster.forEach((f) => szene.add(f.objekt));
fenster[1].setzeHover({ art: 'ecke', index: 2 });

// --- Mülleimer + Wurf ---
const eimer = erstelleMuelleimer({ position: new THREE.Vector3(0.75, 0, -0.9) });
szene.add(eimer.objekt);
let wurfKugel = null, wurfV = null, wurfVorher = null;
function wurf() {
  const { objekt } = erstelleKnueller(new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06)))).fertig();
  if (wurfKugel) szene.remove(wurfKugel);
  wurfKugel = objekt; szene.add(objekt);
  const start = new THREE.Vector3(-0.6, 1.3, 0.4);
  objekt.position.copy(start);
  const ziel = eimer.position.clone(); const dx = ziel.x - start.x, dz = ziel.z - start.z;
  const T = 0.95; const vy = (eimer.hoehe - 0.02 - start.y + 4.905 * T * T) / T;
  wurfV = new THREE.Vector3(dx / T, vy, dz / T); wurfVorher = start.clone();
  eimer.beginneWurf(start);
}

// --- Knüll-Modell (kleines Flugzeug im Holo-Look) ---
const modell = new THREE.Group();
const holo = standardStil.flaeche({ deckkraft: 0.1, rand: 0.8 });
const teile = [
  [new THREE.CylinderGeometry(0.025, 0.02, 0.32, 20, 6), [0, 0.06, 0], [0, 0, Math.PI / 2]],
  [new THREE.BoxGeometry(0.06, 0.006, 0.34, 4, 1, 12), [0.01, 0.06, 0], [0, 0, 0]],
  [new THREE.BoxGeometry(0.04, 0.005, 0.12, 2, 1, 6), [-0.14, 0.065, 0], [0, 0, 0]],
  [new THREE.BoxGeometry(0.04, 0.06, 0.005, 2, 4, 1), [-0.145, 0.095, 0], [0, 0, 0]],
  [new THREE.ConeGeometry(0.02, 0.04, 16), [0.18, 0.06, 0], [0, 0, -Math.PI / 2]],
];
for (const [g, p, r] of teile) {
  const m = new THREE.Mesh(g, holo); m.position.set(...p); m.rotation.set(...r); modell.add(m);
  const k = new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), standardStil.linie({ deckkraft: 0.8 })); k.position.copy(m.position); k.rotation.copy(m.rotation); modell.add(k);
}
modell.position.set(-0.7, 0.8, -1.05); modell.rotation.y = 0.5;
szene.add(modell);
let knueller = null;
function knuell(f) {
  if (!knueller) {
    // Kanten-Linien sind keine Meshes → für die Vorschau als eigene Gruppe mitschrumpfen lassen
    knueller = erstelleKnueller(modell);
  }
  knueller.setzeFortschritt(f);
  modell.children.forEach((o) => { if (o.isLineSegments) { o.visible = f < 0.02; } });
}

// --- Dummy-Unterarm + Uhr-Menü ---
const haut = new THREE.MeshStandardMaterial({ color: '#c9a58a', roughness: 0.7 });
const handgelenk = new THREE.Vector3(0.08, 1.22, 0.55), ellbogen = new THREE.Vector3(-0.2, 1.14, 0.64);
const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, handgelenk.distanceTo(ellbogen), 20), haut);
arm.position.copy(handgelenk).add(ellbogen).multiplyScalar(0.5);
arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ellbogen.clone().sub(handgelenk).normalize());
szene.add(arm);
const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.075), haut);
const armDir = handgelenk.clone().sub(ellbogen).normalize();
hand.position.copy(handgelenk).addScaledVector(armDir, 0.05);
hand.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), armDir);
szene.add(hand);
const uhr = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.038), new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.3, metalness: 0.6 }));
szene.add(uhr);
// rechter Zeigefinger (tippt)
const finger = new THREE.Group();
const fingerMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.07, 12), haut); fingerMesh.position.y = 0.035; finger.add(fingerMesh);
const spitze = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 12, 8), new THREE.MeshBasicMaterial({ color: FARBE.hell })); finger.add(spitze);
szene.add(finger);

const menue = erstelleUhrMenue({ werte: { physik: 'mond', anzeige: 'ring', lautstaerke: 0.7 } });
menue.setzeRegal([{ id: 7, name: 'Flugzeug', teile: 34 }, { id: 8, name: 'Atom', teile: 12 }, { id: 9, name: 'Elektromotor', teile: 22 }, { id: 10, name: 'Herz', lizenz: 'CC-BY' }, { id: 11, name: 'Saturn', lizenz: 'NASA' }]);
menue.setzeRaum({ erfasst: new Date().toISOString(), ebenen: 14, meshes: 9, labels: ['table', 'wall', 'floor', 'bed'] });
menue.onAuswahl((a) => console.log('Auswahl', JSON.stringify(a)));
szene.add(menue.objekt);
const blickZumKopf = new THREE.Vector3();
function armPose() {
  // Handrücken zeigt zur Kamera
  blickZumKopf.copy(kamera.position).sub(handgelenk).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), blickZumKopf);
  uhr.position.copy(handgelenk).addScaledVector(blickZumKopf, 0.033).addScaledVector(armDir, -0.01);
  uhr.quaternion.copy(q);
  return { handgelenk: { p: handgelenk, q }, ellbogenRichtung: ellbogen.clone().sub(handgelenk), kopf: { p: kamera.position } };
}
menue.setzeArm(armPose());
menue.oeffne();

// Finger-Demo: tippt auf einen Knopf oder wischt
let demoZeit = 0, demoZiel = null;
function fingerDemo(dt, t) {
  demoZeit += dt;
  const knopf = menue.knoepfe.find((k) => k.aktiv && !k.reiter) || menue.knoepfe.find((k) => !k.reiter && !k.anzeige);
  if (!knopf) return;
  demoZiel = demoZiel || knopf;
  const x = (demoZiel.x0 + demoZiel.x1) / 2, y = (demoZiel.y0 + demoZiel.y1) / 2;
  const phase = (demoZeit % 2.4) / 2.4;
  const z = phase < 0.4 ? 0.06 - phase / 0.4 * 0.058 : phase < 0.55 ? 0.002 : 0.002 + (phase - 0.55) / 0.45 * 0.06;
  const p = new THREE.Vector3(x, y, z).applyMatrix4(menue.objekt.matrixWorld);
  finger.position.copy(p);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(menue.objekt.quaternion);
  const zurKamera = kamera.position.clone().sub(p).normalize();
  finger.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone().add(zurKamera.multiplyScalar(0.4)).addScaledVector(armDir, 0.5).normalize());
  if (!fingerAktiv) return;
  menue.beruehre(p, t * 1000);
}
let fingerAktiv = false;

// --- Kamera-Presets ---
const KAMERAS = {
  gesamt: [[0.1, 1.65, 1.35], [0, 1.15, -1.1]],
  menue: [[0.02, 1.48, 0.88], [-0.06, 1.2, 0.58]],
  fenster: [[0, 1.5, 0.35], [0, 1.5, -2]],
  muell: [[0.15, 0.85, 0.05], [0.4, 0.45, -1.0]],
  knuell: [[-0.45, 1.0, -0.72], [-0.7, 0.82, -1.05]],
};
function setzeKamera(name) {
  const [p, z] = KAMERAS[name] || KAMERAS.gesamt;
  kamera.position.set(...p); steuerung.target.set(...z); steuerung.update();
  menue.setzeArm(armPose());
}
setzeKamera(new URLSearchParams(location.search).get('kamera') || 'gesamt');

// --- UI ---
const slider = document.getElementById('knuell');
let knuellAuto = true;
slider.addEventListener('input', () => { knuellAuto = false; knuell(Number(slider.value)); });
document.querySelectorAll('[data-kamera]').forEach((b) => b.addEventListener('click', () => setzeKamera(b.dataset.kamera)));
document.getElementById('seite').addEventListener('click', () => { menue.zeigeSeite((menue.seiten.indexOf(menue.seite) + 1) % menue.seiten.length); demoZiel = null; });
document.getElementById('wurf').addEventListener('click', wurf);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); kamera.aspect = innerWidth / innerHeight; kamera.updateProjectionMatrix(); });

// --- Loop ---
const uhrzeit = new THREE.Clock();
let zeit = 0, naechsterWurf = 1.2;
let letzterWurf = null;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, uhrzeit.getDelta()); zeit += dt;
  steuerung.update();
  menue.setzeArm(armPose());
  menue.update(dt, zeit);
  fingerDemo(dt, zeit);
  fenster.forEach((f) => f.update(dt, zeit));
  eimer.update(dt, zeit);
  if (knuellAuto) { const f = 0.5 - 0.5 * Math.cos(zeit * 0.9); slider.value = f.toFixed(2); knuell(f); }
  if (zeit > naechsterWurf) { naechsterWurf = zeit + 3.2; wurf(); }
  if (wurfKugel && wurfV) {
    wurfVorher.copy(wurfKugel.position);
    wurfV.y -= 9.81 * dt; wurfKugel.position.addScaledVector(wurfV, dt);
    wurfKugel.rotation.x += dt * 6; wurfKugel.rotation.z += dt * 4;
    const w = eimer.pruefeWurf(wurfKugel.position, wurfVorher);
    if (w) { letzterWurf = w; szene.remove(wurfKugel); wurfKugel = null; wurfV = null; }
    else if (wurfKugel.position.y < 0.04) { wurfV = null; }
  }
  standardStil.tick(zeit);
  renderer.render(szene, kamera);
});

window.__vorschau = {
  bereit: true,
  kamera: setzeKamera,
  knuell(f) { knuellAuto = false; slider.value = f; knuell(f); },
  seite(name) { menue.zeigeSeite(name); demoZiel = null; },
  finger(an) { fingerAktiv = an; },
  wurf,
  zustand: () => ({ seite: menue.seite, offen: menue.offen, klapp: menue.klapp, werte: { ...menue.werte }, highscore: eimer.highscore, gesamt: eimer.gesamt, letzterWurf, knuell: knueller ? knueller.fortschritt : 0 }),
};
