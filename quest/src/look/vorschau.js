/**
 * vorschau.js – Desktop-Vorschau des Hologramm-Looks ohne XR (nur Dev: `npx vite`, dann /look-vorschau.html).
 * Zeigt: Würfel 6 cm (Holo ↔ massiv per Knopf), schwebende Holo-Baugruppe, Kontaktschatten/Projektionsfleck,
 * Jarvis-Ring in allen Modi, Fingerringe an einer angedeuteten Hand, HUD-Labels, Funken.
 * Steuerung für Tests: window.__look = { ring(modus), pegel(x), materialisiere(), zustand() }  (?ring=jimmy&pegel=0.6&echt=1)
 */
import * as THREE from 'three';
import { macheHolo, aktualisiereHolo, blendeEin, istHolo } from './holo.js';
import { materialisiere } from './materialisieren.js';
import { erstelleRing } from './ring.js';
import { erstelleFingerringe } from './fingerringe.js';
import { erstellePartikel } from './partikel.js';
import { erstelleSchatten } from './schatten.js';
import { erstelleKlang } from './klang.js';
import { erstelleHudText } from './hudtext.js';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('welt');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.localClippingEnabled = true;
renderer.setClearColor(0x000000, 0);

const szene = new THREE.Scene();
const kamera = new THREE.PerspectiveCamera(70, 1, 0.01, 50);
kamera.position.set(0.02, 1.08, 0.02);
kamera.lookAt(0.0, 0.82, -0.42);
szene.add(kamera);

szene.add(new THREE.HemisphereLight(0xe8eef5, 0x2a2420, 1.3));
const sonne = new THREE.DirectionalLight(0xffffff, 2.2); sonne.position.set(-0.6, 1.8, 0.4); szene.add(sonne);

// Tisch (steht für die echte Fläche im Passthrough)
const tisch = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.03, 0.7), new THREE.MeshStandardMaterial({ color: 0x4a3a2e, roughness: 0.75 }));
tisch.position.set(0, 0.735, -0.45); szene.add(tisch);
const TISCH_Y = 0.75;

// Würfel 6 cm: massiv = gebürstetes Graphit, Holo = Eisblau
const wuerfel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0x9aa6b2, roughness: 0.38, metalness: 0.55 }));
wuerfel.position.set(-0.02, TISCH_Y + 0.03, -0.40);
wuerfel.rotation.y = 0.5;
szene.add(wuerfel);
macheHolo(wuerfel); blendeEin(wuerfel, 0.6);

// schwebende Baugruppe („Motor“) als Holo – zeigt GLB-artige Gruppe
const motor = new THREE.Group();
const stahl = new THREE.MeshStandardMaterial({ color: 0x8890a0, metalness: 0.6, roughness: 0.4 });
const gehaeuse = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.07, 24, 1, true), stahl); gehaeuse.rotation.z = Math.PI / 2;
const welle = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.12, 12), stahl); welle.rotation.z = Math.PI / 2;
const spule = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 10, 32), stahl); spule.rotation.y = Math.PI / 2;
const kappe1 = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.006, 24), stahl); kappe1.rotation.z = Math.PI / 2; kappe1.position.x = 0.037;
const kappe2 = kappe1.clone(); kappe2.position.x = -0.037;
motor.add(gehaeuse, welle, spule, kappe1, kappe2);
motor.position.set(0.17, 0.92, -0.48); motor.rotation.set(0.2, -0.6, 0.1);
szene.add(motor); macheHolo(motor); blendeEin(motor, 0.8);

const funken = erstellePartikel(); szene.add(funken.objekt);
const schatten = erstelleSchatten(); szene.add(schatten.objekt);
const schattenM = erstelleSchatten(); szene.add(schattenM.objekt);
const ring = erstelleRing(); kamera.add(ring.objekt);
const finger = erstelleFingerringe(); szene.add(finger.objekt);
const klang = erstelleKlang();

const label = erstelleHudText('Würfel', { unter: '60 mm · 216 g · Holo', ziel: wuerfel });
label.objekt.position.set(-0.16, 0.90, -0.40); szene.add(label.objekt);
const label2 = erstelleHudText('Elektromotor', { unter: '5 Teile · Zerlegbar', ziel: motor, hoehe: 0.011 });
label2.objekt.position.set(0.23, 1.0, -0.47); szene.add(label2.objekt);

// angedeutete Hand (in der Quest sieht man die echte)
const haut = new THREE.MeshStandardMaterial({ color: 0x8a7a70, roughness: 0.8, transparent: true, opacity: 0.55 });
const spitzen = { daumen: new THREE.Vector3(), zeige: new THREE.Vector3(), mittel: new THREE.Vector3() };
const kugeln = Object.fromEntries(Object.keys(spitzen).map((k) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.006, 16, 12), haut); szene.add(m); return [k, m]; }));

let uebergang = null, pinchFest = null;
function materialisiereWuerfel() {
  const zu = istHolo(wuerfel) ? 'echt' : 'holo';
  uebergang = materialisiere(wuerfel, { zu, partikel: funken, klang, beiFertig: () => { label.setzeText('Würfel', zu === 'echt' ? '60 mm · 216 g · Massiv' : '60 mm · 216 g · Holo'); } });
}
document.getElementById('mat').onclick = () => { klang.entsperren(); materialisiereWuerfel(); };
document.querySelectorAll('[data-ring]').forEach((b) => b.onclick = () => {
  klang.entsperren();
  const alt = ring.modus; ring.setzeModus(b.dataset.ring);
  if (alt === 'aus' && ring.modus !== 'aus') klang.ringAn(); if (alt !== 'aus' && ring.modus === 'aus') klang.ringAus();
  document.querySelectorAll('[data-ring]').forEach((x) => x.classList.toggle('an', x === b));
});
document.getElementById('ton').onclick = (e) => { klang.entsperren(); klang.menueKlick(); e.target.textContent = 'Ton ✓'; };

let pegelFest = q.has('pegel') ? Number(q.get('pegel')) : null;
window.__look = {
  ring: (m) => ring.setzeModus(m), pegel: (x) => { pegelFest = x; },
  materialisiere: materialisiereWuerfel, pinch: (x) => { pinchFest = x; },
  zustand: () => ({ ring: ring.modus, sicht: ring.sichtbarkeit, holo: istHolo(wuerfel), partikel: funken.aktive }),
};
if (q.get('ring')) ring.setzeModus(q.get('ring'));
if (q.has('pinch')) pinchFest = Number(q.get('pinch'));

function groesse() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); kamera.aspect = w / h; kamera.updateProjectionMatrix();
  ring.passeAnProjektion(kamera.projectionMatrix, 0.9);
  funken.setzeAufloesung(h * renderer.getPixelRatio());
}
addEventListener('resize', groesse); groesse();

const uhr = new THREE.Clock(); let zeit = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(uhr.getDelta(), 0.05); zeit += dt;
  aktualisiereHolo(zeit, dt);
  if (uebergang && !uebergang.update(dt)) uebergang = null;
  motor.rotation.y += dt * 0.25;
  motor.position.y = 0.92 + Math.sin(zeit * 1.2) * 0.004;
  // Ring-Pegel: Sprechsimulation
  const sprechen = Math.max(0, Math.sin(zeit * 7.3) * 0.5 + Math.sin(zeit * 3.1) * 0.4 + 0.25);
  ring.setzePegel(pegelFest ?? (ring.modus === 'lias' || ring.modus === 'jimmy' ? sprechen : 0));
  ring.update(dt);
  // Hand: Pinch geht langsam auf und zu
  const pinch = pinchFest ?? Math.max(0, Math.min(1, Math.sin(zeit * 0.9) * 0.7 + 0.45));
  const basis = new THREE.Vector3(-0.15, 0.83, -0.33);
  const off = 0.032 * (1 - pinch) + 0.004;
  spitzen.daumen.set(basis.x, basis.y - off * 0.5, basis.z + 0.01);
  spitzen.zeige.set(basis.x + 0.008, basis.y + off * 0.5, basis.z);
  spitzen.mittel.set(basis.x + 0.03, basis.y + off * 0.5 + 0.004, basis.z - 0.012);
  for (const k in spitzen) kugeln[k].position.copy(spitzen[k]);
  finger.update(dt, { ...spitzen, kopf: kamera.position, pinch, zustand: pinch > 0.92 ? 'greift' : 'bereit', mittelPinch: 0 });
  funken.update(dt);
  schatten.update(dt, { p: wuerfel.position, flaecheY: TISCH_Y, radius: 0.03, unterkante: wuerfel.position.y - 0.03, holo: istHolo(wuerfel) ? 1 : 0 });
  schattenM.update(dt, { p: motor.position, flaecheY: TISCH_Y, radius: 0.04, holo: 1 });
  label.update(kamera); label2.update(kamera);
  renderer.render(szene, kamera);
});
