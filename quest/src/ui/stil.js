/**
 * Leichter Hologramm-Stil für die Bedienteile (D2). Austauschbar: Jedes UI-Modul nimmt `opt.stil`
 * entgegen und mischt es mit `standardStil` (`mitStil(stil)`), so kann der Zusammenbau (F) später
 * D1s Look (`src/look/holo.js`, `hudtext.js`) einstecken, ohne die Module zu ändern.
 *
 * Öffentliche API
 * - `FARBE` {haupt:'#7fd8ff', hell:'#dff6ff', tief:'#1a6fa0', warn:'#ffb347'}
 * - `SCHRIFT` CSS-Font-Familie für HUD-Text
 * - `standardStil` = {
 *     flaeche(opt?) → THREE.Material   (Fresnel-Rand + Scanlines, additiv; opt {farbe, deckkraft, rand})
 *     linie(opt?)   → THREE.LineBasicMaterial (additiv; opt {farbe, deckkraft})
 *     bild(opt?)    → THREE.MeshBasicMaterial für Canvas-Texturen (opt {map})
 *     canvas(b,h)   → HTMLCanvasElement | OffscreenCanvas | null (null in Node → Module zeichnen nichts)
 *     textur(cv)    → THREE.CanvasTexture | null
 *     textSprite(text, opt?) → THREE.Object3D mit `.setzeText(text)`; opt {hoehe (m), farbe, groesse(px), gewicht}
 *     tick(zeit)    → Zeit-Uniform aller Flächen-Materialien setzen (Sekunden), einmal pro Frame
 *   }
 * - `mitStil(teil)` → vollständiger Stil (fehlende Funktionen aus `standardStil`)
 * - `hudText(c, text, x, y, opt)` gesperrten Großbuchstaben-Text auf einen 2D-Kontext zeichnen
 * - `eckKlammern(c, x, y, b, h, laenge, farbe, breite)` Iron-Man-Eck-Klammern zeichnen
 * - `rundRechteck(c, x, y, b, h, r)` Pfad
 *
 * Beispiel (F):
 *   import { erstelleUhrMenue } from './ui/uhrmenue.js';
 *   import { holoMaterial } from './look/holo.js';
 *   const menue = erstelleUhrMenue({ stil: { flaeche: (o) => holoMaterial(o) } });
 */
import * as THREE from 'three';

export const FARBE = { haupt: '#7fd8ff', hell: '#dff6ff', tief: '#1a6fa0', warn: '#ffb347' };
export const SCHRIFT = '"Rajdhani", "Orbitron", "Roboto", "Segoe UI", system-ui, sans-serif'; // Rajdhani/Orbitron gibt es auf der Quest nicht → Roboto

const flaechen = new Set();

const VERT = /* glsl */`
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
  vec4 w = modelMatrix * vec4(position,1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = /* glsl */`
uniform vec3 uFarbe; uniform float uDeck; uniform float uRand; uniform float uZeit;
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
  float f = 1.0 - abs(dot(normalize(vN), vV));
  f = pow(f, 2.2);
  float scan = 0.82 + 0.18 * sin(vW.y * 420.0 - uZeit * 6.0);
  float flack = 0.94 + 0.06 * sin(uZeit * 37.0 + vW.x * 9.0);
  float a = (uDeck + uRand * f) * scan * flack;
  gl_FragColor = vec4(uFarbe * (0.6 + f * 0.9), clamp(a, 0.0, 1.0));
}`;

export const standardStil = {
  flaeche(opt = {}) {
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uFarbe: { value: new THREE.Color(opt.farbe || FARBE.haupt) },
        uDeck: { value: opt.deckkraft ?? 0.08 },
        uRand: { value: opt.rand ?? 0.7 },
        uZeit: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    flaechen.add(m);
    m.addEventListener('dispose', () => flaechen.delete(m));
    return m;
  },
  linie(opt = {}) {
    return new THREE.LineBasicMaterial({ color: opt.farbe || FARBE.haupt, transparent: true, opacity: opt.deckkraft ?? 0.75, blending: THREE.AdditiveBlending, depthWrite: false });
  },
  bild(opt = {}) {
    return new THREE.MeshBasicMaterial({ map: opt.map || null, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false });
  },
  canvas(b, h) {
    if (typeof document !== 'undefined' && document.createElement) {
      const cv = document.createElement('canvas'); cv.width = b; cv.height = h; return cv;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(b, h);
    return null;
  },
  textur(cv) {
    if (!cv) return null;
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  },
  textSprite(text, opt = {}) {
    const hoehe = opt.hoehe ?? 0.04, px = opt.groesse ?? 64;
    const stil = this && this.canvas ? this : standardStil;
    const W = 1024, H = Math.round(px * 1.6);
    const cv = stil.canvas(W, H);
    const g = new THREE.Group(); g.name = 'textSprite';
    g.text = '';
    if (!cv) { g.setzeText = (t) => { g.text = String(t); }; g.setzeText(text); return g; }
    const c = cv.getContext('2d');
    const tex = stil.textur(cv);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(hoehe * W / H, hoehe, 1);
    g.add(sp);
    g.setzeText = (t) => {
      t = String(t ?? '');
      if (t === g.text && g.text !== '') return;
      g.text = t;
      c.clearRect(0, 0, W, H);
      // zu breit → Schrift verkleinern statt abschneiden
      c.font = `${opt.gewicht || 600} ${px}px ${SCHRIFT}`;
      const roh = c.measureText(t.toUpperCase()).width * 1.14 + t.length * px * 0.14;
      const passend = roh > W - 48 ? Math.max(12, Math.floor(px * (W - 48) / roh)) : px;
      hudText(c, t, W / 2, H / 2, { px: passend, farbe: opt.farbe || FARBE.hell, gewicht: opt.gewicht || 600, mitte: true, glow: 18 });
      tex.needsUpdate = true;
    };
    g.setzeText(text);
    g.material = mat;
    return g;
  },
  tick(zeit) { for (const m of flaechen) m.uniforms.uZeit.value = zeit; },
};

export function mitStil(teil) {
  const s = Object.assign({}, standardStil, teil || {});
  return s;
}

/** Gesperrter HUD-Text (Großbuchstaben). opt {px, farbe, gewicht, mitte|rechts, sperr (em), glow, max (px Breite)} */
export function hudText(c, text, x, y, opt = {}) {
  const px = opt.px || 32;
  const t = String(text ?? '').toUpperCase();
  c.save();
  c.font = `${opt.gewicht || 500} ${px}px ${SCHRIFT}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const sperr = (opt.sperr ?? 0.14) * px;
  // Breite mit Sperrung messen
  let zeichen = [...t];
  const breiteVon = (z) => z.reduce((s, ch) => s + c.measureText(ch).width + sperr, 0) - sperr;
  if (opt.max) { while (zeichen.length > 1 && breiteVon(zeichen) > opt.max) zeichen = zeichen.slice(0, -2).concat('…'); }
  const b = Math.max(0, breiteVon(zeichen));
  let px0 = opt.mitte ? x - b / 2 : opt.rechts ? x - b : x;
  c.fillStyle = opt.farbe || FARBE.hell;
  if (opt.glow) { c.shadowColor = FARBE.haupt; c.shadowBlur = opt.glow; }
  for (const ch of zeichen) { c.fillText(ch, px0, y); px0 += c.measureText(ch).width + sperr; }
  c.restore();
  return b;
}

export function rundRechteck(c, x, y, b, h, r) {
  r = Math.min(r, b / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + b, y, x + b, y + h, r); c.arcTo(x + b, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + b, y, r); c.closePath();
}

/** Eck-Klammern (Iron-Man-HUD). */
export function eckKlammern(c, x, y, b, h, l, farbe = FARBE.haupt, breite = 3) {
  c.save(); c.strokeStyle = farbe; c.lineWidth = breite; c.shadowColor = FARBE.haupt; c.shadowBlur = 10;
  c.beginPath();
  c.moveTo(x, y + l); c.lineTo(x, y); c.lineTo(x + l, y);
  c.moveTo(x + b - l, y); c.lineTo(x + b, y); c.lineTo(x + b, y + l);
  c.moveTo(x + b, y + h - l); c.lineTo(x + b, y + h); c.lineTo(x + b - l, y + h);
  c.moveTo(x + l, y + h); c.lineTo(x, y + h); c.lineTo(x, y + h - l);
  c.stroke(); c.restore();
}

/** Feine horizontale Scanlines über einen Bereich. */
export function scanlines(c, x, y, b, h, abstand = 4, deck = 0.05) {
  c.save(); c.fillStyle = `rgba(127,216,255,${deck})`;
  for (let yy = y; yy < y + h; yy += abstand) c.fillRect(x, yy, b, 1);
  c.restore();
}
