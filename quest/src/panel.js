// Glas-Panels in 3D (Canvas-Textur): Knöpfe antippen (Fingerspitze) oder per Strahl + Pinch/Trigger.
import * as THREE from 'three';
import { rund } from './kugel.js';

const PX = 1600; // Pixel pro Meter

// opt: {breite, hoehe (Meter), titel}. Knöpfe: [{id, text, x, y, b, h (Pixel), aktiv?, klein?}]
export function erstellePanel(opt) {
  const W = Math.round(opt.breite * PX), H = Math.round(opt.hoehe * PX);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(opt.breite, opt.hoehe), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 20;
  mesh.name = 'panel:' + (opt.titel || '');
  const p = {
    mesh, knoepfe: [], titel: opt.titel || '', unter: '', hover: null, gedrueckt: null, beiKlick: null, sperreBis: 0,
    zeichne() {
      c.clearRect(0, 0, W, H);
      // Glas: dunkel, durchscheinend, Rand-Licht oben
      c.fillStyle = 'rgba(10,13,16,.78)'; rund(c, 4, 4, W - 8, H - 8, 44); c.fill();
      const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(220,243,255,.5)'); g.addColorStop(.25, 'rgba(220,243,255,.12)'); g.addColorStop(1, 'rgba(156,220,255,.18)');
      c.strokeStyle = g; c.lineWidth = 4; c.stroke();
      c.textBaseline = 'middle'; c.textAlign = 'left';
      if (p.titel) { c.fillStyle = '#f3f6f9'; c.font = '600 52px system-ui, "Segoe UI", sans-serif'; c.fillText(p.titel, 44, 62); }
      if (p.unter) { c.fillStyle = 'rgba(233,241,248,.55)'; c.font = '400 32px system-ui, "Segoe UI", sans-serif'; c.fillText(p.unter, 44, 112); }
      for (const k of p.knoepfe) {
        const an = p.hover === k.id, gd = p.gedrueckt === k.id;
        c.fillStyle = gd ? 'rgba(156,220,255,.42)' : an ? 'rgba(156,220,255,.22)' : k.aktiv ? 'rgba(156,220,255,.16)' : 'rgba(255,255,255,.07)';
        rund(c, k.x, k.y, k.b, k.h, Math.min(30, k.h / 2)); c.fill();
        c.strokeStyle = an || k.aktiv ? 'rgba(156,220,255,.75)' : 'rgba(255,255,255,.16)'; c.lineWidth = 3; c.stroke();
        c.fillStyle = k.aus ? 'rgba(233,241,248,.4)' : '#f3f6f9';
        c.font = (k.klein ? '400 34px' : '500 40px') + ' system-ui, "Segoe UI", sans-serif';
        c.textAlign = k.links ? 'left' : 'center';
        const t = kuerze(c, k.text, k.b - 40);
        c.fillText(t, k.links ? k.x + 28 : k.x + k.b / 2, k.y + k.h / 2 + 1);
        if (k.neben) { c.textAlign = 'right'; c.fillStyle = 'rgba(233,241,248,.5)'; c.font = '400 30px system-ui, sans-serif'; c.fillText(k.neben, k.x + k.b - 26, k.y + k.h / 2 + 1); }
        c.textAlign = 'left';
      }
      tex.needsUpdate = true;
    },
    // lokaler Punkt (Meter, Panel-Ebene) → Knopf
    knopfBei(lx, ly) {
      const px = (lx + opt.breite / 2) * PX, py = (opt.hoehe / 2 - ly) * PX;
      return p.knoepfe.find((k) => !k.aus && px >= k.x && px <= k.x + k.b && py >= k.y && py <= k.y + k.h) || null;
    },
    klick(k) {
      const jetzt = performance.now();
      if (!k || jetzt < p.sperreBis) return false;
      p.sperreBis = jetzt + 350;
      p.gedrueckt = k.id; p.zeichne();
      setTimeout(() => { p.gedrueckt = null; p.zeichne(); }, 160);
      if (p.beiKlick) p.beiKlick(k.id, k);
      return true;
    },
    setzeHover(id) { if (p.hover !== id) { p.hover = id; p.zeichne(); } },
    W, H, breite: opt.breite, hoehe: opt.hoehe,
  };
  return p;
}

function kuerze(c, t, max) {
  t = String(t);
  if (c.measureText(t).width <= max) return t;
  while (t.length > 1 && c.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

// Hilfen für Treffer: Weltpunkt → lokale Panel-Koordinaten
const inv = new THREE.Matrix4(), lp = new THREE.Vector3();
export function lokal(panel, welt) {
  inv.copy(panel.mesh.matrixWorld).invert();
  return lp.copy(welt).applyMatrix4(inv);
}
