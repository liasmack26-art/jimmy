/**
 * hudtext.js – Beschriftungen im Jarvis-HUD-Stil: GROSSBUCHSTABEN, gesperrt, dünn, leicht leuchtend,
 * links eine feine senkrechte Klammer, darunter eine auslaufende Linie mit Skalenstrichen,
 * optional eine Führungslinie mit Zielpunkt zu einem Objekt (Datenlabel wie in Starks Werkstatt).
 * Canvas-Textur (scharf in VR: ~5000 px/m bei 14 mm Schrifthöhe → ~30 px pro Buchstabe auf 0,5 m).
 *
 * Öffentliche API
 *   erstelleHudText(text, {unter?: string, hoehe=0.014 (Schrifthöhe m), farbe='#dff6ff', glanz='#7fd8ff',
 *                   ziel?: Vector3|Object3D, erzeugeCanvas?: (w,h)=>canvas, billboard=true}) → label
 *   label.objekt               THREE.Group; Ursprung = linke Unterkante des Labels (dort setzt die Führungslinie an)
 *   label.setzeText(text, unter?)
 *   label.setzeZiel(Vector3|Object3D|null)   Führungslinie + Punkt (Weltposition, wird jedes update gelesen)
 *   label.setzeSicht(0..1)                   Ein-/Ausblenden
 *   label.update(kamera?)                    Billboard + Führungslinie nachziehen
 *   label.text, label.unter, label.breite (m), label.hatTextur
 *   label.dispose()
 *   Ohne Canvas (Node ohne document und ohne erzeugeCanvas) entsteht kein Text-Quad, alles andere funktioniert.
 *
 * Zusammenbau (F):
 *   const l = erstelleHudText('Würfel', { unter: '6 cm · 0,2 kg', ziel: wuerfel });
 *   l.objekt.position.set(x + 0.08, y + 0.06, z); szene.add(l.objekt);   // pro Frame: l.update(kamera)
 */
import * as THREE from 'three';

const PX = 64;          // Schriftgröße Hauptzeile in Pixeln
const PX_UNTER = 40;
const SPERRUNG = 0.2;   // Zeichenabstand in em
const SCHRIFT = '"Roboto", "Segoe UI", "Helvetica Neue", system-ui, sans-serif'; // Quest: Roboto (Systemschrift, kein Webfont nötig)

function standardCanvas(w, h) {
  const d = globalThis.document;
  if (!d?.createElement) return null;
  const c = d.createElement('canvas'); c.width = w; c.height = h; return c;
}

function gesperrtBreite(c, t, px) {
  let b = 0; for (const z of t) b += c.measureText(z).width + px * SPERRUNG;
  return Math.max(0, b - px * SPERRUNG);
}
function gesperrt(c, t, x, y, px) {
  for (const z of t) { c.fillText(z, x, y); x += c.measureText(z).width + px * SPERRUNG; }
}

export function erstelleHudText(text, opt = {}) {
  const hoehe = opt.hoehe ?? 0.014;
  const pxProMeter = PX / hoehe;
  const farbe = opt.farbe ?? '#dff6ff', glanz = opt.glanz ?? '#7fd8ff';
  const erzeuge = opt.erzeugeCanvas || standardCanvas;
  const objekt = new THREE.Group(); objekt.name = 'hudtext';

  let canvas = null, tex = null, mesh = null;
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 1, toneMapped: false, side: THREE.DoubleSide });
  const quad = new THREE.PlaneGeometry(1, 1); quad.translate(0.5, 0.5, 0);
  mesh = new THREE.Mesh(quad, mat); mesh.renderOrder = 50; mesh.visible = false; mesh.raycast = () => {};
  objekt.add(mesh);

  // Führungslinie (lokal) + Zielpunkt
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  const lmat = new THREE.LineBasicMaterial({ color: glanz, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const linie = new THREE.Line(lg, lmat); linie.frustumCulled = false; linie.visible = false; linie.renderOrder = 49; linie.raycast = () => {};
  const punkt = new THREE.Mesh(new THREE.RingGeometry(0.0016, 0.0026, 20), new THREE.MeshBasicMaterial({ color: farbe, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  punkt.visible = false; punkt.renderOrder = 49; punkt.raycast = () => {};
  objekt.add(linie, punkt);

  let haupt = '', unter = '', ziel = opt.ziel ?? null, sicht = 1, breiteM = 0;

  function zeichne() {
    const H = String(haupt).toUpperCase(), U = String(unter).toUpperCase();
    // Maße mit einem Mess-Canvas bestimmen
    const mess = canvas || erzeuge(8, 8);
    if (!mess) { breiteM = (H.length * PX * 0.75) / pxProMeter; return; }
    const c0 = mess.getContext('2d');
    c0.font = `500 ${PX}px ${SCHRIFT}`; const bH = gesperrtBreite(c0, H, PX);
    c0.font = `500 ${PX_UNTER}px ${SCHRIFT}`; const bU = U ? gesperrtBreite(c0, U, PX_UNTER) : 0;
    const pad = 24, links = 30;
    const W = Math.ceil(links + Math.max(bH, bU) + pad * 2 + 60);
    const Hpx = Math.ceil(pad + PX * 1.1 + (U ? PX_UNTER * 1.35 : 0) + 34);
    if (!canvas || canvas.width < W || canvas.height !== Hpx || canvas.width > W * 1.6) {
      canvas = erzeuge(W, Hpx);
      if (canvas) { canvas.width = W; canvas.height = Hpx; }
      tex?.dispose();
      tex = canvas ? new THREE.CanvasTexture(canvas) : null;
      if (tex) { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; }
      mat.map = tex; mat.needsUpdate = true;
    }
    if (!canvas) return;
    const c = canvas.getContext('2d'), cw = canvas.width, ch = canvas.height;
    c.clearRect(0, 0, cw, ch);
    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    // Klammer links
    c.fillStyle = glanz; c.globalAlpha = 0.85;
    c.fillRect(4, pad - 4, 3, ch - pad - 22);
    c.fillRect(4, pad - 4, 14, 3);
    // Text mit leichtem Leuchten
    c.globalAlpha = 1;
    c.shadowColor = glanz; c.shadowBlur = 6; // Strich 500 + weniger Glow: bei 300 sah E wie F aus
    c.fillStyle = farbe; c.font = `500 ${PX}px ${SCHRIFT}`;
    const yH = pad + PX * 0.86;
    gesperrt(c, H, links, yH, PX);
    if (U) {
      c.shadowBlur = 8; c.globalAlpha = 0.62; c.fillStyle = glanz; c.font = `500 ${PX_UNTER}px ${SCHRIFT}`;
      gesperrt(c, U, links, yH + PX_UNTER * 1.35, PX_UNTER);
    }
    // Grundlinie: auslaufend, mit Strichen
    c.shadowBlur = 0; c.globalAlpha = 1;
    const yL = ch - 12;
    const g = c.createLinearGradient(0, 0, cw, 0);
    g.addColorStop(0, glanz); g.addColorStop(0.75, 'rgba(127,216,255,0.35)'); g.addColorStop(1, 'rgba(127,216,255,0)');
    c.fillStyle = g; c.fillRect(0, yL, cw, 2);
    for (let x = 0; x < cw * 0.7; x += 22) c.fillRect(x, yL - (x % 110 === 0 ? 8 : 4), 2, x % 110 === 0 ? 8 : 4);
    c.fillStyle = farbe; c.fillRect(0, yL - 3, 6, 8);
    tex.needsUpdate = true;
    breiteM = cw / pxProMeter;
    mesh.scale.set(cw / pxProMeter, ch / pxProMeter, 1);
    mesh.visible = sicht > 0.01;
  }

  const wp = new THREE.Vector3(), lokal = new THREE.Vector3(), q = new THREE.Quaternion(), qp = new THREE.Quaternion();
  function zielWelt() {
    if (!ziel) return null;
    if (ziel.isObject3D) return ziel.getWorldPosition(wp);
    return wp.copy(ziel);
  }

  const label = {
    objekt,
    get text() { return haupt; }, get unter() { return unter; }, get breite() { return breiteM; },
    get hatTextur() { return !!tex; },
    setzeText(t, u = unter) { t = String(t ?? ''); u = String(u ?? ''); if (t === haupt && u === unter) return; haupt = t; unter = u; zeichne(); },
    setzeZiel(z) { ziel = z || null; },
    setzeSicht(x) { sicht = Math.max(0, Math.min(1, x)); mat.opacity = sicht; lmat.opacity = 0.7 * sicht; punkt.material.opacity = 0.9 * sicht; mesh.visible = !!tex && sicht > 0.01; },
    update(kamera) {
      if (kamera && opt.billboard !== false) {
        kamera.getWorldQuaternion(q);
        if (objekt.parent) { objekt.parent.getWorldQuaternion(qp); q.premultiply(qp.invert()); }
        objekt.quaternion.copy(q);
      }
      const z = zielWelt();
      linie.visible = punkt.visible = !!z && sicht > 0.01;
      if (!z) return;
      objekt.updateWorldMatrix(true, false);
      lokal.copy(z); objekt.worldToLocal(lokal);
      // Ziel → Knick (auf Höhe des Labels-Ursprungs, Richtung Ziel) → Ursprung
      const a = lg.attributes.position;
      const knickX = lokal.x * 0.35;
      a.setXYZ(0, lokal.x, lokal.y, lokal.z); a.setXYZ(1, knickX, 0, lokal.z * 0.35); a.setXYZ(2, 0, 0, 0);
      a.needsUpdate = true;
      punkt.position.copy(lokal);
    },
    dispose() { tex?.dispose(); mat.dispose(); quad.dispose(); lg.dispose(); lmat.dispose(); punkt.geometry.dispose(); punkt.material.dispose(); },
  };
  haupt = String(text ?? ''); unter = String(opt.unter ?? '');
  zeichne();
  return label;
}
