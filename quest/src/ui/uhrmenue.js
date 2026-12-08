/**
 * Uhr-Menü am linken Unterarm (D2, Auftrag Punkt 8 + 13). Das einzige Menü der App.
 * Hologramm-Streifen schwebt 5 cm über dem Handgelenk-Gelenk (ca. 2–3 cm über der Haut) (Uhrseite), vom Handgelenk Richtung Ellbogen,
 * klappt segmentweise auf/zu. Bedienung nur mit der rechten Zeigefingerspitze: Tippen + Wischen.
 *
 * Lokales Menü-Frame: +X = Richtung Hand (Lesefluss links→rechts = Ellbogen→Handgelenk),
 * +Z = Normale zum Betrachter, +Y = Z × X. Länge L = 0,22 m (X), Breite B = 0,085 m (Y).
 *
 * Öffentliche API: `erstelleUhrMenue(opt)` → menue
 *   opt: { stil?, werte?: {anzeige:'ring'|'kugel', lautstaerke:0..1, debug:bool, physik:'normal'|'mond'|'mars'|'jupiter'|'schwerelos', zeitlupe:bool},
 *          laenge?, breite?, abstand?=0.03 (m vom Handgelenk), hoehe?=0.05 (m über dem Handgelenk-Gelenk), normalLokal? [x,y,z] (Achse im Handgelenk-Frame, Std. [0,1,0]) }
 *   menue.objekt            THREE.Group (in die Szene hängen)
 *   menue.offen / .seite / .seiten / .werte / .klapp (0..1)
 *   menue.oeffne() / schliesse() / umschalten()
 *   menue.setzeArm({handgelenk:{p:Vector3,q:Quaternion}, ellbogenRichtung:Vector3, kopf?:{p:Vector3}})  jedes Frame
 *   menue.setzeRegal(liste [{id,name}])  menue.setzeRaum(info {ebenen, meshes, labels:[], erfasst, …})
 *   menue.setzeWerte(teil)   menue.zeigeSeite(index|'physik')
 *   menue.beruehre(punkt:Vector3|null, t:ms) → Ereignis|null
 *        {typ:'beruehrt', id} | {typ:'tipp', seite, id, wert} | {typ:'wisch', richtung:+1|-1, seite} | {typ:'los'}
 *   menue.onAuswahl(cb({seite,id,wert}))   menue.update(dt, zeit)   menue.lokal(punkt) → Vector3   menue.dispose()
 *   menue.drueckt (Finger hält gerade einen Knopf)   menue.knopfPunkt(id, wert?, tiefe=0) → Vector3|null (Welt, Testhaken)
 *   Auswahl-Werte: einstellungen: anzeige→'ring'|'kugel', lautstaerke→0..1, scan→true, debug→bool;
 *                  physik: modus→'normal'|…, zeitlupe→bool; regal: modell→id (oder weiter→offset); raum: scan→true
 *
 * Beispiel (F, im Frame-Loop):
 *   const menue = erstelleUhrMenue({ werte: { physik: 'normal' } }); szene.add(menue.objekt);
 *   menue.onAuswahl(({ seite, id, wert }) => { if (id === 'modus') physik.schwerkraft(wert); });
 *   if (ereignisse.uhrTipp) menue.umschalten();
 *   if (menue.offen && !links.handgelenkZumGesicht) menue.schliesse();
 *   menue.setzeArm({ handgelenk: links.gelenke.get('wrist'), ellbogenRichtung, kopf });
 *   const e = menue.beruehre(rechts?.zeigespitze ?? null, t); if (e?.typ === 'beruehrt') klang.tick();
 *   menue.update(dt, zeit);
 */
import * as THREE from 'three';
import { mitStil, FARBE, hudText, rundRechteck, scanlines, eckKlammern } from './stil.js';

export const SEITEN = ['einstellungen', 'physik', 'regal', 'raum'];
const SEITEN_TITEL = { einstellungen: 'SYSTEM', physik: 'PHYSIK', regal: 'REGAL', raum: 'RAUM' };
export const PHYSIK_MODI = [
  { id: 'normal', text: 'NORMAL', unter: '9,81 m/s²' },
  { id: 'mond', text: 'MOND', unter: '1,62 m/s²' },
  { id: 'mars', text: 'MARS', unter: '3,71 m/s²' },
  { id: 'jupiter', text: 'JUPITER', unter: '24,8 m/s²' },
  { id: 'schwerelos', text: 'SCHWERELOS', unter: '0 g' },
];

const TIEFE_AN = 0.012, TIEFE_AUS = 0.022, TIEFE_HINTEN = -0.045;
const WISCH = 0.045, TIPP_MAX_MS = 700, ENTPRELL_MS = 300;
const PX = 4000; // Pixel pro Meter
const SEGMENTE = 6;

export function erstelleUhrMenue(opt = {}) {
  const stil = mitStil(opt.stil);
  const L = opt.laenge ?? 0.22, B = opt.breite ?? 0.085;
  const abstand = opt.abstand ?? 0.03, hoehe = opt.hoehe ?? 0.05;
  const normalLokal = new THREE.Vector3(...(opt.normalLokal || [0, 1, 0]));
  const werte = Object.assign({ anzeige: 'ring', lautstaerke: 0.8, debug: false, physik: 'normal', zeitlupe: false }, opt.werte || {});
  let regal = [], regalVersatz = 0, raum = null;
  let seiteIdx = 0;
  let offen = false, klapp = 0, dirty = true;
  const hoerer = [];

  // --- 3D-Aufbau ---
  const objekt = new THREE.Group(); objekt.name = 'uhrmenue'; objekt.visible = false;
  const inhalt = new THREE.Group(); objekt.add(inhalt);
  const W = Math.round(L * PX), H = Math.round(B * PX);
  const cv = stil.canvas(W, H);
  const c = cv ? cv.getContext('2d') : null;
  const tex = stil.textur(cv);
  const segL = L / SEGMENTE;
  const segmente = [];
  for (let i = 0; i < SEGMENTE; i++) {
    const xb = L / 2 - i * segL, xa = xb - segL;
    const geo = new THREE.PlaneGeometry(segL, B);
    const uv = geo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, ((uv.getX(k) < 0.5 ? xa : xb) + L / 2) / L);
    const mat = stil.bild({ map: tex });
    const m = new THREE.Mesh(geo, mat);
    m.position.set((xa + xb) / 2, 0, 0); m.renderOrder = 30; m.name = 'uhrmenue-segment';
    inhalt.add(m); segmente.push(m);
  }
  // Rahmen-Linie + Rücken entlang des Arms
  const rahmenGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-L / 2, -B / 2, 0), new THREE.Vector3(L / 2, -B / 2, 0), new THREE.Vector3(L / 2, B / 2, 0), new THREE.Vector3(-L / 2, B / 2, 0), new THREE.Vector3(-L / 2, -B / 2, 0)]);
  const rahmen = new THREE.Line(rahmenGeo, stil.linie({ deckkraft: 0.55 }));
  rahmen.renderOrder = 31; inhalt.add(rahmen);
  const ruecken = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(L / 2 + abstand, 0, -hoehe), new THREE.Vector3(L / 2, 0, 0)]), stil.linie({ deckkraft: 0.4 }));
  objekt.add(ruecken);
  // Uhr-Ring am Handgelenk
  const uhrRing = new THREE.Mesh(new THREE.RingGeometry(0.016, 0.018, 48), stil.bild({}));
  uhrRing.material.color = new THREE.Color(FARBE.haupt);
  uhrRing.position.set(L / 2 + abstand, 0, -hoehe + 0.004); objekt.add(uhrRing);
  // Druck-Puls an der Fingerspitze
  const puls = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.0075, 32), stil.bild({}));
  puls.material.color = new THREE.Color(FARBE.hell); puls.visible = false; puls.renderOrder = 32;
  inhalt.add(puls);
  let pulsZeit = 1;

  // --- Layout (lokale Meter) ---
  const KOPF = 0.019, RAND = 0.004, LUECKE = 0.004;
  function raster(spalten, zeilen) {
    const x0 = -L / 2 + RAND, x1 = L / 2 - RAND, y1 = B / 2 - KOPF - 0.002, y0 = -B / 2 + RAND;
    const bw = (x1 - x0 - (spalten - 1) * LUECKE) / spalten, bh = (y1 - y0 - (zeilen - 1) * LUECKE) / zeilen;
    const z = [];
    for (let r = 0; r < zeilen; r++) for (let s = 0; s < spalten; s++) {
      const xa = x0 + s * (bw + LUECKE), ya = y1 - (r + 1) * bh - r * LUECKE;
      z.push({ x0: xa, x1: xa + bw, y0: ya, y1: ya + bh });
    }
    return z;
  }
  function knoepfe() {
    const s = SEITEN[seiteIdx];
    const liste = [];
    // Reiter
    const tw = (L - 2 * RAND) / SEITEN.length;
    SEITEN.forEach((name, i) => liste.push({ id: 'tab:' + name, reiter: true, text: SEITEN_TITEL[name], aktiv: i === seiteIdx, x0: -L / 2 + RAND + i * tw, x1: -L / 2 + RAND + (i + 1) * tw, y0: B / 2 - KOPF, y1: B / 2 - 0.002 }));
    if (s === 'einstellungen') {
      const z = raster(3, 2);
      const proz = Math.round(werte.lautstaerke * 100);
      liste.push({ ...z[0], id: 'anzeige', text: werte.anzeige === 'kugel' ? 'KUGEL' : 'RING', unter: 'ANZEIGE', aktiv: true, wert: werte.anzeige === 'kugel' ? 'ring' : 'kugel' });
      liste.push({ ...z[1], id: 'leiser', text: '−', unter: 'LEISER', wert: Math.max(0, Math.round((werte.lautstaerke - 0.1) * 10) / 10) });
      liste.push({ ...z[2], id: 'lauter', text: '+', unter: 'LAUTER', wert: Math.min(1, Math.round((werte.lautstaerke + 0.1) * 10) / 10), balken: werte.lautstaerke, info: proz + ' %' });
      liste.push({ ...z[3], id: 'scan', text: 'SCANNEN', unter: 'RAUM' , wert: true });
      liste.push({ ...z[4], id: 'debug', text: werte.debug ? 'AN' : 'AUS', unter: 'DEBUG', aktiv: werte.debug, wert: !werte.debug });
      liste.push({ ...z[5], id: 'pegel', anzeige: true, text: proz + ' %', unter: 'LAUTSTÄRKE', balken: werte.lautstaerke });
    } else if (s === 'physik') {
      const z = raster(3, 2);
      PHYSIK_MODI.forEach((m, i) => liste.push({ ...z[i], id: 'modus', modus: m.id, text: m.text, unter: m.unter, aktiv: werte.physik === m.id, wert: m.id }));
      liste.push({ ...z[5], id: 'zeitlupe', text: 'ZEITLUPE', unter: werte.zeitlupe ? 'AN · ×0,25' : 'AUS', aktiv: werte.zeitlupe, wert: !werte.zeitlupe });
    } else if (s === 'regal') {
      const z = raster(3, 2);
      const mehr = regal.length > 6;
      const proSeite = mehr ? 5 : 6;
      const teil = regal.slice(regalVersatz, regalVersatz + proSeite);
      teil.forEach((m, i) => liste.push({ ...z[i], id: 'modell', text: m.name || ('#' + m.id), unter: m.teile ? m.teile + ' TEILE' : (m.lizenz || 'MODELL'), wert: m.id }));
      if (mehr) liste.push({ ...z[5], id: 'weiter', text: '›', unter: `${regalVersatz / proSeite + 1}/${Math.ceil(regal.length / proSeite)}`, wert: (regalVersatz + proSeite) % regal.length });
      if (!regal.length) liste.push({ ...z[0], x1: z[2].x1, id: 'leer', anzeige: true, text: 'REGAL LEER', unter: 'SAG: JIMMY, BAU MIR …' });
    } else if (s === 'raum') {
      const z = raster(3, 2);
      liste.push({ ...z[2], y0: z[5].y0, id: 'scan', text: 'NEU SCANNEN', unter: 'RAUM', wert: true });
    }
    return liste;
  }
  let aktuelleKnoepfe = knoepfe();
  const knopfBei = (x, y) => aktuelleKnoepfe.find((k) => !k.anzeige && x >= k.x0 && x <= k.x1 && y >= k.y0 && y <= k.y1) || null;

  // --- Zeichnen ---
  let gedrueckt = null;
  const zuPx = (x, y) => [(x + L / 2) * PX, (B / 2 - y) * PX];
  function zeichne() {
    aktuelleKnoepfe = knoepfe();
    dirty = false;
    if (!c) return;
    c.clearRect(0, 0, W, H);
    // Grund
    const g = c.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(26,111,160,.10)'); g.addColorStop(1, 'rgba(26,111,160,.30)');
    c.fillStyle = g; rundRechteck(c, 2, 2, W - 4, H - 4, 14); c.fill();
    scanlines(c, 0, 0, W, H, 5, 0.05);
    c.strokeStyle = 'rgba(127,216,255,.35)'; c.lineWidth = 2; rundRechteck(c, 2, 2, W - 4, H - 4, 14); c.stroke();
    eckKlammern(c, 6, 6, W - 12, H - 12, 26, FARBE.haupt, 3);
    for (const k of aktuelleKnoepfe) {
      const [xa, ya] = zuPx(k.x0, k.y1), [xb, yb] = zuPx(k.x1, k.y0);
      const b = xb - xa, h = yb - ya;
      if (k.reiter) {
        if (k.aktiv) { c.fillStyle = FARBE.haupt; c.shadowColor = FARBE.haupt; c.shadowBlur = 10; c.fillRect(xa + 10, yb - 5, b - 20, 3); c.shadowBlur = 0; }
        hudText(c, k.text, xa + b / 2, ya + h / 2, { px: 24, mitte: true, gewicht: k.aktiv ? 700 : 500, farbe: k.aktiv ? FARBE.hell : 'rgba(127,216,255,.55)', glow: k.aktiv ? 8 : 0, sperr: 0.28 });
        continue;
      }
      const gd = gedrueckt && gedrueckt.id === k.id && gedrueckt.wert === k.wert;
      if (!k.anzeige) {
        c.fillStyle = gd ? 'rgba(127,216,255,.45)' : k.aktiv ? 'rgba(127,216,255,.18)' : 'rgba(127,216,255,.06)';
        rundRechteck(c, xa, ya, b, h, 8); c.fill();
        c.strokeStyle = k.aktiv || gd ? FARBE.haupt : 'rgba(127,216,255,.35)'; c.lineWidth = k.aktiv ? 3 : 2;
        if (k.aktiv) { c.shadowColor = FARBE.haupt; c.shadowBlur = 12; }
        c.stroke(); c.shadowBlur = 0;
        if (k.aktiv) { c.fillStyle = FARBE.haupt; c.fillRect(xa + 8, ya + 8, 6, 6); }
      }
      const gross = k.text.length <= 2 ? 64 : k.text.length > 9 ? 26 : 34;
      hudText(c, k.text, xa + b / 2, ya + h * 0.42, { px: gross, mitte: true, gewicht: 600, farbe: k.anzeige ? FARBE.haupt : FARBE.hell, glow: 10, max: b - 16, sperr: 0.12 });
      if (k.unter) hudText(c, k.unter, xa + b / 2, ya + h * 0.78, { px: 18, mitte: true, farbe: 'rgba(127,216,255,.7)', sperr: 0.2, max: b - 12 });
      if (k.balken !== undefined && k.anzeige) {
        c.fillStyle = 'rgba(127,216,255,.18)'; c.fillRect(xa + 14, ya + h - 12, b - 28, 4);
        c.fillStyle = FARBE.haupt; c.fillRect(xa + 14, ya + h - 12, (b - 28) * k.balken, 4);
      }
    }
    if (SEITEN[seiteIdx] === 'raum') zeichneRaum();
    // Seiten-Punkte unten rechts
    SEITEN.forEach((_, i) => { c.fillStyle = i === seiteIdx ? FARBE.hell : 'rgba(127,216,255,.3)'; c.fillRect(W - 24 - (SEITEN.length - i) * 14, H - 12, 8, 3); });
    if (tex) tex.needsUpdate = true;
  }
  function zeichneRaum() {
    const [xa, ya] = zuPx(-L / 2 + RAND + 0.004, B / 2 - KOPF - 0.004);
    const zeilen = [];
    if (!raum) zeilen.push(['STATUS', 'KEIN SCAN']);
    else {
      if (raum.erfasst) zeilen.push(['ERFASST', String(raum.erfasst).slice(0, 16).replace('T', ' ')]);
      if (raum.ebenen !== undefined) zeilen.push(['EBENEN', String(raum.ebenen)]);
      if (raum.meshes !== undefined) zeilen.push(['MESHES', String(raum.meshes)]);
      if (raum.labels) zeilen.push(['ERKANNT', [].concat(raum.labels).slice(0, 4).join(' · ')]);
      for (const [k, v] of Object.entries(raum)) if (!['erfasst', 'ebenen', 'meshes', 'labels'].includes(k) && zeilen.length < 5 && (typeof v === 'string' || typeof v === 'number')) zeilen.push([k, String(v)]);
    }
    zeilen.slice(0, 5).forEach(([k, v], i) => {
      const y = ya + 22 + i * 46;
      hudText(c, k, xa, y, { px: 18, farbe: 'rgba(127,216,255,.65)', sperr: 0.25 });
      hudText(c, v, xa + 150, y, { px: 26, farbe: FARBE.hell, gewicht: 600, max: 400, glow: 6 });
    });
  }

  // --- Pose ---
  const xA = new THREE.Vector3(), yA = new THREE.Vector3(), zA = new THREE.Vector3(), hilf = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  function setzeArm({ handgelenk, ellbogenRichtung, kopf } = {}) {
    if (!handgelenk || !ellbogenRichtung) return;
    const ell = hilf.copy(ellbogenRichtung).normalize();
    xA.copy(ell).negate();
    zA.copy(normalLokal).applyQuaternion(handgelenk.q);
    zA.addScaledVector(xA, -zA.dot(xA));
    if (zA.lengthSq() < 1e-6) zA.set(0, 1, 0).addScaledVector(xA, -xA.y);
    zA.normalize();
    if (kopf && kopf.p) { const zumKopf = new THREE.Vector3().subVectors(kopf.p, handgelenk.p); if (zumKopf.dot(zA) < 0) zA.negate(); }
    yA.crossVectors(zA, xA).normalize();
    basis.makeBasis(xA, yA, zA);
    objekt.quaternion.setFromRotationMatrix(basis);
    objekt.position.copy(handgelenk.p).addScaledVector(ell, abstand + L / 2).addScaledVector(zA, hoehe);
    objekt.updateMatrixWorld(true);
  }
  const inv = new THREE.Matrix4();
  function lokal(punkt) {
    objekt.updateMatrixWorld(true);
    inv.copy(objekt.matrixWorld).invert();
    return new THREE.Vector3().copy(punkt).applyMatrix4(inv);
  }

  // --- Berührung ---
  let kontakt = null; // {x0,y0,t0,knopf,gewischt,x,y}
  let letzterTipp = -Infinity;
  function beruehre(punkt, t) {
    if (!offen || klapp < 0.9) { kontakt = null; return null; }
    if (dirty) zeichne();
    let p = null;
    if (punkt) {
      p = lokal(punkt);
      const imRahmen = Math.abs(p.x) <= L / 2 + 0.01 && Math.abs(p.y) <= B / 2 + 0.01;
      const grenze = kontakt ? TIEFE_AUS : TIEFE_AN;
      if (!imRahmen || p.z > grenze || p.z < TIEFE_HINTEN) p = null;
    }
    if (!kontakt) {
      if (!p) return null;
      const k = knopfBei(p.x, p.y);
      kontakt = { x0: p.x, y0: p.y, t0: t, knopf: k, gewischt: false, x: p.x, y: p.y };
      gedrueckt = k; dirty = true;
      puls.position.set(p.x, p.y, 0.001); puls.visible = true; pulsZeit = 0;
      inhalt.position.z = -0.003;
      return { typ: 'beruehrt', id: k ? k.id : null };
    }
    if (p) {
      kontakt.x = p.x; kontakt.y = p.y;
      const dx = p.x - kontakt.x0;
      if (!kontakt.gewischt && Math.abs(dx) > WISCH && Math.abs(dx) > 1.5 * Math.abs(p.y - kontakt.y0)) {
        kontakt.gewischt = true; gedrueckt = null;
        const richtung = dx < 0 ? 1 : -1;
        zeigeSeite((seiteIdx + richtung + SEITEN.length) % SEITEN.length);
        return { typ: 'wisch', richtung, seite: SEITEN[seiteIdx] };
      }
      return null;
    }
    // losgelassen
    const k = kontakt; kontakt = null; gedrueckt = null; dirty = true; inhalt.position.z = 0;
    if (k.gewischt || !k.knopf) return { typ: 'los' };
    if (t - k.t0 > TIPP_MAX_MS || t - letzterTipp < ENTPRELL_MS) return { typ: 'los' };
    const jetzt = knopfBei(k.x, k.y);
    if (!jetzt || jetzt.id !== k.knopf.id || jetzt.wert !== k.knopf.wert) return { typ: 'los' };
    letzterTipp = t;
    return tippe(k.knopf);
  }
  function tippe(k) {
    const seite = SEITEN[seiteIdx];
    if (k.reiter) { zeigeSeite(k.id.slice(4)); return { typ: 'tipp', seite: SEITEN[seiteIdx], id: 'seite', wert: SEITEN[seiteIdx], intern: true }; }
    let id = k.id, wert = k.wert;
    if (id === 'anzeige') werte.anzeige = wert;
    else if (id === 'leiser' || id === 'lauter') { werte.lautstaerke = wert; id = 'lautstaerke'; }
    else if (id === 'debug') werte.debug = wert;
    else if (id === 'modus') werte.physik = wert;
    else if (id === 'zeitlupe') werte.zeitlupe = wert;
    else if (id === 'weiter') { regalVersatz = wert; dirty = true; return { typ: 'tipp', seite, id, wert, intern: true }; }
    dirty = true;
    const ev = { seite, id, wert };
    for (const cb of hoerer) { try { cb(ev); } catch (e) { console.error(e); } }
    return { typ: 'tipp', ...ev };
  }
  function zeigeSeite(s) {
    const i = typeof s === 'number' ? s : SEITEN.indexOf(s);
    if (i < 0 || i >= SEITEN.length) return;
    seiteIdx = i; dirty = true;
  }

  // --- Animation ---
  const easeOutBack = (x) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  function update(dt, zeit = 0) {
    const ziel = offen ? 1 : 0;
    const tempo = offen ? 1 / 0.45 : 1 / 0.3;
    klapp = ziel > klapp ? Math.min(ziel, klapp + dt * tempo) : Math.max(ziel, klapp - dt * tempo);
    objekt.visible = klapp > 0.001;
    const v = 0.1;
    segmente.forEach((m, i) => {
      const s = Math.max(0, Math.min(1, (klapp - i * v) / (1 - (SEGMENTE - 1) * v)));
      m.scale.y = Math.max(0.001, easeOutBack(s));
      m.rotation.x = (1 - s) * Math.PI / 2;
      m.material.opacity = s;
      m.visible = s > 0.001;
    });
    rahmen.scale.set(Math.max(0.001, klapp), Math.max(0.001, klapp), 1);
    rahmen.material.opacity = 0.55 * klapp;
    ruecken.material.opacity = 0.4 * klapp;
    uhrRing.material.opacity = 0.3 + 0.5 * klapp + 0.1 * Math.sin(zeit * 3);
    if (puls.visible) { pulsZeit += dt; const s = 1 + pulsZeit * 6; puls.scale.set(s, s, 1); puls.material.opacity = Math.max(0, 1 - pulsZeit / 0.35); if (pulsZeit > 0.35) puls.visible = false; }
    if (stil.tick) stil.tick(zeit);
    if (dirty) zeichne();
  }

  const menue = {
    objekt,
    get offen() { return offen; },
    get klapp() { return klapp; },
    get seite() { return SEITEN[seiteIdx]; },
    seiten: SEITEN,
    werte,
    oeffne() { if (!offen) { offen = true; kontakt = null; dirty = true; } },
    schliesse() { offen = false; kontakt = null; gedrueckt = null; inhalt.position.z = 0; },
    umschalten() { offen ? menue.schliesse() : menue.oeffne(); return offen; },
    setzeArm, lokal, beruehre, zeigeSeite, update,
    /** true, solange die Fingerspitze einen Knopf gedrückt hält (dann zählt ein Uhr-Tipp nicht als „zu“) */
    get drueckt() { return !!(kontakt && kontakt.knopf); },
    /** Weltpunkt der Mitte eines Knopfs der aktuellen Seite (Testhaken), tiefe = Abstand vor der Fläche (m, +Z = zum Betrachter) */
    knopfPunkt(id, wert, tiefe = 0) {
      if (dirty) zeichne();
      const k = aktuelleKnoepfe.find((x) => x.id === id && (wert === undefined || x.wert === wert || x.modus === wert));
      if (!k) return null;
      objekt.updateMatrixWorld(true);
      return new THREE.Vector3((k.x0 + k.x1) / 2, (k.y0 + k.y1) / 2, tiefe).applyMatrix4(objekt.matrixWorld);
    },
    setzeRegal(liste) { regal = Array.isArray(liste) ? liste.slice() : []; regalVersatz = 0; dirty = true; },
    setzeRaum(info) { raum = info || null; dirty = true; },
    setzeWerte(teil) { Object.assign(werte, teil || {}); dirty = true; },
    onAuswahl(cb) { hoerer.push(cb); return () => { const i = hoerer.indexOf(cb); if (i >= 0) hoerer.splice(i, 1); }; },
    /** Knopf an lokaler Stelle (Meter) – für Tests/Debug. */
    knopfBei(x, y) { if (dirty) zeichne(); return knopfBei(x, y); },
    get knoepfe() { if (dirty) zeichne(); return aktuelleKnoepfe; },
    masse: { L, B },
    dispose() {
      objekt.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
      if (tex) tex.dispose();
    },
  };
  zeichne();
  return menue;
}
