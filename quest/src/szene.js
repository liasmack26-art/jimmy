/**
 * szene.js – 3D-Welt der Quest (Stufe 2): Renderer, XR-Sitzung, Raum/Physik, Hände/Controller, Greifen, Gesten,
 * Hologramm-Look, Jarvis-Ring/Kugel, Uhr-Menü, Mülleimer, Wand-Fenster.
 *
 * Grundregeln (Lias): 1. Nichts bewegt oder skaliert sich ohne Absicht (Hände greifen nur nah, Pinch mit Hysterese,
 * gefilterte Griffpose mit Totband, Raum-Kollider nur bei echter Änderung). 2. XR-Start klappt beim ersten Klick
 * (starteXR ruft requestSession synchron im Klick auf, nichts wird davor awaitet).
 *
 * API: erstelleSzene({canvas, log, physik, klang, api, debug, einstellungen, speichereEinstellungen, sprache, beiSprechen, beiRegal})
 *   → { starteXR(modus) (SYNCHRON im Klick aufrufen!), starteDesktop(), status(), objekte, ladeModell, ladeGlb, zerlegen,
 *       zusammensetzen, wegraeumen, allesWeg, neuerWuerfel, rufeWuerfel, setzePhysik(modus), fenster(inhalt), untertitel(text, art),
 *       setzeAnzeige('ring'|'kugel'), hinweis(titel, text, ms), debugZeile(e), eingabe (Testhaken), raumTest(daten), sitzung, beiEnde }
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { erstelleKugel, rund } from './kugel.js';
import { erstelleEingabe } from './eingabe.js';
import { erstelleHandSystem, SCHWELLEN } from './hand/gesten.js';
import { erstelleGreifen } from './hand/greifen.js';
import { erstelleObjekte } from './objekte.js';
import { erstelleWandfenster } from './wandfenster.js';
import { aktualisiereHolo } from './look/holo.js';
import { erstelleRing } from './look/ring.js';
import { erstelleFingerringe } from './look/fingerringe.js';
import { erstellePartikel } from './look/partikel.js';
import { erstelleHudText } from './look/hudtext.js';
import { erstelleUhrMenue, PHYSIK_MODI } from './ui/uhrmenue.js';
import { erstelleMuelleimer } from './ui/muell.js';
import { erstelleRaum, erstelleBodenSchaetzer } from './raum.js';
import { starteSitzung, erstelleTiefe } from './tiefe.js';

const SEITEN = ['links', 'rechts'];
const PHYSIK_TEXT = {
  normal: ['NORMALE SCHWERKRAFT', '9,81 m/s²'], mond: ['MONDSCHWERKRAFT', '1,62 m/s²'], mars: ['MARS-SCHWERKRAFT', '3,71 m/s²'],
  jupiter: ['JUPITER-SCHWERKRAFT', '24,8 m/s²'], schwerelos: ['SCHWERELOS', '0 g'], zeitlupe: ['ZEITLUPE', '× 0,25'],
};

export function erstelleSzene({ canvas, log, physik, klang, api, debug = false, einstellungen = {}, speichereEinstellungen = () => {}, sprache = () => ({ zustand: 'aus', pegel: 0 }), beiSprechen = () => {}, beiRegal = null }) {
  const E = { anzeige: 'ring', lautstaerke: 0.7, debug: !!debug, ...einstellungen };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.localClippingEnabled = true;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');

  const szene = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.02, 60);
  kamera.position.set(0, 1.6, 0);
  szene.add(kamera);
  const pm = new THREE.PMREMGenerator(renderer);
  szene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  szene.add(new THREE.HemisphereLight(0xdcf3ff, 0x202428, 0.8));
  const sonne = new THREE.DirectionalLight(0xffffff, 1.2); sonne.position.set(-1, 3, 2); szene.add(sonne);

  const desktopDeko = new THREE.Group();
  desktopDeko.add(new THREE.GridHelper(10, 40, 0x2a3a46, 0x161c22));
  szene.add(desktopDeko);
  const HG = new THREE.Color(0x060708);
  szene.background = HG;

  // ---------- Look ----------
  const partikel = erstellePartikel(); szene.add(partikel.objekt);
  const ring = erstelleRing(); kamera.add(ring.objekt);
  const kugel = erstelleKugel(); szene.add(kugel.objekt); kugel.objekt.position.set(0.35, 1.5, -1);
  const fingerringe = { links: erstelleFingerringe(), rechts: erstelleFingerringe() };
  for (const s of SEITEN) szene.add(fingerringe[s].objekt);

  // Untertitel (Ring-Modus, kopffest unten) – bei der Kugel steht er unter der Kugel
  const ut = (() => {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 192;
    const c = cv.getContext('2d'); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.075), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
    mesh.position.set(0, -0.2, -0.72); mesh.renderOrder = 60; mesh.visible = false; kamera.add(mesh);
    let text = '', art = 'jimmy', bis = 0;
    function zeichne() {
      c.clearRect(0, 0, 1024, 192);
      if (!text) { tex.needsUpdate = true; return; }
      c.font = '500 44px Roboto, "Segoe UI", system-ui, sans-serif';
      const woerter = text.split(/\s+/); const zeilen = []; let z = '';
      for (const w of woerter) { const t = z ? z + ' ' + w : w; if (c.measureText(t).width > 940 && z) { zeilen.push(z); z = w; } else z = t; }
      if (z) zeilen.push(z);
      const sicht = zeilen.slice(-2); const h = sicht.length * 54 + 30, y0 = (192 - h) / 2;
      const b = Math.min(1000, Math.max(...sicht.map((s) => c.measureText(s).width)) + 60), x0 = (1024 - b) / 2;
      c.fillStyle = 'rgba(4,14,22,.55)'; rund(c, x0, y0, b, h, 24); c.fill();
      c.strokeStyle = 'rgba(127,216,255,.45)'; c.lineWidth = 2; c.stroke();
      c.fillStyle = art === 'lias' ? 'rgba(223,246,255,.75)' : art === 'status' ? '#7fd8ff' : '#f3f6f9';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      sicht.forEach((s, i) => c.fillText(s, 512, y0 + 15 + 27 + i * 54));
      tex.needsUpdate = true;
    }
    return {
      setze(t, a) { t = String(t || '').trim(); if (t === text && a === art) return; text = t; art = a; bis = performance.now() + (a === 'lias' ? 6000 : 9000); zeichne(); },
      update(anzeigeRing) { mesh.visible = anzeigeRing && !!text && performance.now() < bis; },
      get text() { return text; },
    };
  })();
  function untertitel(text, art = 'jimmy') { kugel.untertitel(text, art); ut.setze(text, art); }

  // HUD-Hinweis (kopffest, oben)
  const hud = erstelleHudText('', { hoehe: 0.012, billboard: false });
  hud.objekt.position.set(-0.16, 0.13, -0.75); hud.setzeSicht(0); kamera.add(hud.objekt);
  let hudBis = 0, hudSchluessel = '';
  function hinweis(titel, text = '', ms = 3500) {
    hud.setzeText(titel, text); hud.setzeSicht(1); hudBis = performance.now() + ms; hudSchluessel = titel + text;
    log('debug', 'HUD: ' + titel, text ? { text } : undefined);
  }

  // Debug-Tafel in XR
  const dbg = (() => {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 640;
    const c = cv.getContext('2d'); const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.3), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    mesh.visible = false; mesh.renderOrder = 55; szene.add(mesh);
    const zeilen = []; let dirty = false;
    return {
      mesh,
      zeile(e) { zeilen.push(`${new Date(e.t).toLocaleTimeString('de-DE')} ${e.lvl[0].toUpperCase()} ${e.msg}`); if (zeilen.length > 14) zeilen.shift(); dirty = true; },
      zeichne() {
        if (!dirty) return; dirty = false;
        c.clearRect(0, 0, 1024, 640); c.fillStyle = 'rgba(4,10,16,.78)'; rund(c, 4, 4, 1016, 632, 24); c.fill();
        c.strokeStyle = 'rgba(127,216,255,.5)'; c.lineWidth = 3; c.stroke();
        c.font = '500 30px Roboto, monospace'; c.fillStyle = '#dff6ff'; c.textBaseline = 'top';
        zeilen.forEach((z, i) => c.fillText(z.slice(0, 70), 24, 20 + i * 43));
        tex.needsUpdate = true;
      },
    };
  })();

  // ---------- Raum + Objekte ----------
  const kopf = new THREE.Vector3(0, 1.6, 0), blick = new THREE.Vector3(0, 0, -1), rechts = new THREE.Vector3(1, 0, 0);
  const kopfPose = { p: kopf, q: new THREE.Quaternion() };
  const kopfInfo = () => ({ kopf, blick, rechts });
  const raum = erstelleRaum({ log, speicher: localStorage });
  const boden = erstelleBodenSchaetzer();
  const tiefe = erstelleTiefe({ log });
  const objekte = erstelleObjekte({ szene, physik, log, partikel, klang, kopfInfo });
  const eingabe = erstelleEingabe();
  const handSystem = erstelleHandSystem({
    // Force-Pull nur für Objekte, die wirklich weiter weg sind (sonst würde die Hand beim normalen Hinlangen ziehen)
    zielSuche: (u, r, seite, n) => {
      const o = objekte.kegelTreffer(u, r, SCHWELLEN.ziehKegel, 5, SCHWELLEN.ziehMinAbstand);
      if (!o || !n) return o ? o.id : null;
      const zu = o.obj.position.clone().sub(u).normalize();
      return n.angleTo(zu) <= SCHWELLEN.ziehFlaecheKegel ? o.id : null; // Handfläche muss zum Objekt zeigen
    },
  });
  const greifen = erstelleGreifen({ objekte: () => objekte.greifbare() });
  const wand = erstelleWandfenster({ szene, log, api, speicher: localStorage, objekte, klang, hinweis });

  // Mülleimer (steht auf dem Boden, rechts vor Lias – wird beim XR-Start hingestellt)
  const eimer = erstelleMuelleimer({ position: new THREE.Vector3(0.7, 0, -1.0), speicher: localStorage });
  szene.add(eimer.objekt);
  let eimerZug = null;

  // Uhr-Menü
  const menue = erstelleUhrMenue({ werte: { anzeige: E.anzeige, lautstaerke: E.lautstaerke, debug: E.debug, physik: 'normal', zeitlupe: false } });
  szene.add(menue.objekt);
  let menueWegSeit = null, regalZeit = 0, menueQuelle = null;

  // Klang + Haptik bei Kontakt
  const letzteHand = new Map(); // k → {seite, t, controller}
  physik.onKontakt(({ a, impuls, staerke }) => {
    const o = objekte.liste.find((x) => x.k === a);
    klang.kontakt(impuls, o && o.zustand === 'holo' ? 'holo' : 'massiv');
    const h = letzteHand.get(a);
    if (h && h.controller && performance.now() - h.t < 4000) haptik(h.seite, Math.min(1, staerke * 0.8), 25);
  });
  let quellen = { links: null, rechts: null };
  function haptik(seite, staerke, ms) {
    const src = quellen[seite]; const ha = src && src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0];
    if (ha && ha.pulse) ha.pulse(staerke, ms).catch(() => {});
  }

  // ---------- Physik-Modi ----------
  function setzePhysik(modus) {
    if (!PHYSIK_TEXT[modus]) { log('warn', 'Unbekannter Physik-Modus', { modus }); return false; }
    if (modus === 'zeitlupe') physik.zeitlupe(true);
    else { physik.schwerkraft(modus); if (modus === 'normal') physik.zeitlupe(false); }
    menue.setzeWerte({ physik: physik.schwerkraft(), zeitlupe: physik.zeitlupe() });
    hinweis(PHYSIK_TEXT[modus][0], PHYSIK_TEXT[modus][1], 2600);
    klang.materialisieren('holo');
    for (const o of objekte.liste) if (!o.gehalten && o.zustand === 'echt' && modus === 'schwerelos') objekte.zuHolo(o);
    return true;
  }

  // ---------- Anzeige Ring / Kugel ----------
  function setzeAnzeige(a) {
    E.anzeige = a === 'kugel' ? 'kugel' : 'ring';
    menue.setzeWerte({ anzeige: E.anzeige });
    speichereEinstellungen({ anzeige: E.anzeige });
    log('info', 'Anzeige: ' + E.anzeige);
  }

  // ---------- Uhr-Menü-Auswahl ----------
  menue.onAuswahl(({ seite, id, wert }) => {
    klang.menueKlick();
    log('info', 'Uhr-Menü', { seite, id, wert });
    if (id === 'anzeige') setzeAnzeige(wert);
    else if (id === 'lautstaerke') { klang.lautstaerke(wert); E.lautstaerke = wert; speichereEinstellungen({ lautstaerke: wert }); }
    else if (id === 'debug') { E.debug = !!wert; speichereEinstellungen({ debug: E.debug }); }
    else if (id === 'scan') { if (sitzung) raum.scanNeu(sitzung).then((ok) => hinweis('RAUM-SCAN', ok ? 'Schau dich langsam im Zimmer um.' : 'Geht hier nicht – Quest-Einstellungen → Raumeinrichtung.', 5000)); }
    else if (id === 'modus') setzePhysik(wert);
    else if (id === 'zeitlupe') { physik.zeitlupe(!!wert); hinweis(wert ? 'ZEITLUPE' : 'ECHTZEIT', wert ? '× 0,25' : '', 2200); menue.setzeWerte({ zeitlupe: physik.zeitlupe() }); }
    else if (id === 'modell' && beiRegal) { beiRegal.laden(wert); menue.schliesse(); }
  });
  async function regalLaden() {
    if (!beiRegal || performance.now() - regalZeit < 30000) return;
    regalZeit = performance.now();
    try { menue.setzeRegal(await beiRegal.liste()); } catch (e) { log('warn', 'Regal: ' + e.message); regalZeit = 0; }
  }

  // ---------- Würfel/Modell rufen, Force-Pull ----------
  function rufe(seite) {
    const H = handSystem.zustand[seite];
    const ziel = H.handflaeche.p.clone().add(new THREE.Vector3(0, 0.12, 0));
    let o = objekte.letztes();
    if (!o) o = objekte.neuerWuerfel(ziel.clone());
    if (o.gehalten) return;
    if (objekte.fliege(o, 'rufen', seite)) { o.flug.ziel = ziel; klang.ringAn(); log('info', 'Rufen', { id: o.id, seite }); }
  }
  function rufeWuerfel() {
    let o = [...objekte.liste].reverse().find((x) => x.art === 'wuerfel');
    const ziel = kopf.clone().addScaledVector(blick, 0.4); ziel.y = kopf.y - 0.3;
    if (!o) { o = objekte.neuerWuerfel(); return o; }
    if (o.gehalten) return o;
    if (objekte.fliege(o, 'rufen', null)) o.flug.ziel = ziel;
    return o;
  }
  function fluege(dt, eingaben, eing) {
    for (const o of objekte.liste) {
      const f = o.flug; if (!f) continue;
      let ziel;
      if (f.art === 'zieh') {
        const H = handSystem.zustand[f.seite];
        // angekommen (schwebt vor der Handfläche) + Pinch → liegt in der Hand (greifen.js hält es mit festem Offset, kein Sprung)
        if (eingaben[f.seite] && H.getrackt && H.pinch && !greifen.gehaltenVon(f.seite) && (f.phase === 'schwebt' || o.obj.position.distanceTo(H.handflaeche.p) < 0.2)) {
          if (greifen.halte(f.seite, o.id, eing)) { objekte.haltStart(o); klang.greifen(); letzteHand.set(o.k, { seite: f.seite, t: performance.now(), controller: false }); log('info', 'Force-Pull: in der Hand', { id: o.id, seite: f.seite }); continue; }
        }
        if (!eingaben[f.seite] || !H.getrackt || !H.offen) f.ohneHand += dt; else f.ohneHand = 0;
        if (f.ohneHand > 0.6) { objekte.flugEnde(o); continue; }
        ziel = H.handflaeche.p.clone().addScaledVector(H.handflaeche.normale, 0.09);
      } else {
        ziel = f.ziel; f.t += dt;
        if (f.phase === 'schwebt' && f.t > 6) { objekte.flugEnde(o); continue; }
      }
      objekte.flugZiel(o, ziel, dt);
    }
  }

  // ---------- Hauptschleife ----------
  const uhr = new THREE.Clock();
  let frames = 0, sitzung = null, xrModus = null, sitzungsStart = 0, wuerfelPlan = null, binding = null, raumTestFrame = null;
  let letzteEbenen = [], tastaturSprechen = false;
  const sprechSeiten = new Set();
  const merkmale = { stufe: null, aktiv: [], modus: null, blend: null, tiefe: null };
  const strahlen = {};
  for (const s of SEITEN) {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    strahlen[s] = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    strahlen[s].visible = false; strahlen[s].frustumCulled = false; szene.add(strahlen[s]);
  }
  let letzteEreignisse = [];
  const tmp = new THREE.Vector3();

  function kopfUpdate(cam, pose) {
    if (pose) { kopf.copy(pose.p); kopfPose.q.copy(pose.q); }
    else { cam.getWorldPosition(kopf); cam.getWorldQuaternion(kopfPose.q); }
    tmp.set(0, 0, -1).applyQuaternion(kopfPose.q); tmp.y = 0;
    if (tmp.lengthSq() > 1e-4) blick.copy(tmp.normalize());
    rechts.set(-blick.z, 0, blick.x);
  }
  const kugelZiel = new THREE.Vector3();
  function kugelFolgen(dt, sofort) {
    kugelZiel.copy(kopf).addScaledVector(blick, 1.0).addScaledVector(rechts, 0.32); kugelZiel.y = kopf.y - 0.08;
    kugel.objekt.position.lerp(kugelZiel, sofort ? 1 : 1 - Math.exp(-dt * 2.2));
    kugel.objekt.lookAt(kopf.x, kugel.objekt.position.y, kopf.z);
  }

  function interaktion(dt, zeit, t, frame, ref) {
    const inp = eingabe.update(frame, ref, t);
    quellen = inp.quellen;
    if (inp.kopf) kopfUpdate(null, inp.kopf);
    const hs = handSystem.update(inp.haende, inp.kopf ? kopfPose : (frame ? null : kopfPose), t);
    const eing = {};
    for (const s of SEITEN) eing[s] = inp.haende[s] ? hs[s] : inp.controller[s];

    // Wand-Fenster zuerst (verbraucht ggf. den Pinch)
    const verbraucht = wand.update(dt, zeit, t, { eingaben: eing, kopf: kopfPose, ebenen: letzteEbenen });
    // Mülleimer verschieben
    for (const s of SEITEN) {
      const h = eing[s]; if (!h || verbraucht.has(s)) continue;
      const p = h.haltePunkt || h.pinchPunkt;
      if (h.pinchStart && !greifen.gehaltenVon(s) && eimer.griffBei(p) && !objekte.greifbare().some((g) => g.greifRadius(p) < 0.04)) { eimerZug = s; verbraucht.add(s); }
      if (eimerZug === s) { if (h.pinch) { eimer.ziehe(p); verbraucht.add(s); } else eimerZug = null; }
    }
    const fuerGreifen = {};
    for (const s of SEITEN) fuerGreifen[s] = eing[s] && verbraucht.has(s) && eing[s].pinchStart ? { ...eing[s], pinchStart: false } : eing[s];
    const gr = greifen.update(fuerGreifen, t);

    // Controller: Strahl-Greifen (Hände greifen nur nah!)
    for (const s of SEITEN) {
      const c = inp.controller[s];
      strahlen[s].visible = !!(c && c.getrackt);
      if (!c || !c.getrackt) continue;
      strahlen[s].position.copy(c.strahl.ursprung); strahlen[s].quaternion.copy(c.strahl.q); strahlen[s].scale.setScalar(1.5);
      if (c.pinchStart && !verbraucht.has(s) && !greifen.gehaltenVon(s)) {
        const o = objekte.strahlTreffer(c.strahl.ursprung, c.strahl.richtung, 5);
        if (o && greifen.halte(s, o.id, fuerGreifen)) { objekte.haltStart(o); klang.greifen(); haptik(s, 0.4, 20); letzteHand.set(o.k, { seite: s, t: performance.now(), controller: true }); }
      }
      if (c.knopfStart.b) { const o = objekte.findeModell(); if (o) objekte.zerlegen(o, o.modell.ziel !== 1); }
      if (c.knopfStart.stick && s === 'links') { menueQuelle = 'controller'; menue.umschalten(); if (menue.offen) regalLaden(); }
      if (c.sprechStart) { sprechSeiten.add(s); if (sprechSeiten.size === 1 && !tastaturSprechen) beiSprechen(true, 'controller'); }
      if (c.sprechEnde) { sprechSeiten.delete(s); if (!sprechSeiten.size && !tastaturSprechen) beiSprechen(false, 'controller'); }
    }

    // Greif-Ereignisse
    for (const e of gr.ereignisse) {
      const o = objekte.finde(e.id);
      if (e.typ === 'greifen' && o) {
        objekte.haltStart(o); klang.greifen();
        const ctl = !!inp.controller[e.seite];
        letzteHand.set(o.k, { seite: e.seite, t: performance.now(), controller: ctl });
        if (ctl) haptik(e.seite, 0.4, 20);
        log('debug', 'Greifen', { id: e.id, seite: e.seite, art: ctl ? 'controller' : 'hand' });
      } else if (e.typ === 'loslassen' && o) {
        objekte.haltEnde(o, e.v, e.w); klang.loslassen();
        letzteHand.set(o.k, { seite: e.seite, t: performance.now(), controller: !!inp.controller[e.seite] });
        if (o.art === 'papier') { eimer.beginneWurf(o.obj.position); o.wurf = { vorher: o.obj.position.clone() }; }
        log('debug', 'Loslassen', { id: e.id, v: +e.v.length().toFixed(2), grund: e.grund });
      } else if (e.typ === 'loeschen' && o && o.art !== 'teil') { objekte.entferne(o, { effekt: true }); hinweis('GELÖSCHT', o.name, 1800); }
      else if (e.typ === 'zerlegen' && o && o.modell) objekte.zerlegen(o, true);
      else if (e.typ === 'zusammensetzen' && o && o.modell) objekte.zerlegen(o, false);
      else if (e.typ === 'knuellen' && o) {
        greifen.lasse(o.id); // sonst blockiert der alte Griff die Hand für die Papierkugel
        objekte.knuellen(o, (ball) => {
          // Papierkugel in die Hand, die noch pincht (rechts bevorzugt)
          const s = ['rechts', 'links'].find((x) => eing[x] && eing[x].pinch);
          if (s && greifen.halte(s, ball.id, eing)) objekte.haltStart(ball);
        });
      } else if (e.typ === 'zweiHandStart') log('debug', 'Zwei Hände', { id: e.id });
    }
    for (const z of gr.ziele) { const o = objekte.finde(z.id); if (o) objekte.haltZiel(o, z.p, z.q, z.skala); }

    // Hand-Ereignisse (Gesten)
    for (const e of hs.ereignisse) {
      if (e.typ === 'mittelStart') { sprechSeiten.add(e.seite); if (sprechSeiten.size === 1 && !tastaturSprechen) beiSprechen(true, 'hand'); }
      else if (e.typ === 'mittelEnde') { sprechSeiten.delete(e.seite); if (!sprechSeiten.size && !tastaturSprechen) beiSprechen(false, 'hand'); }
      else if (e.typ === 'rufen') rufe(e.seite);
      else if (e.typ === 'uhrTipp' && menue.offen && menue.drueckt) { /* Finger drückt gerade einen Menü-Knopf und rutscht bis zur Uhr durch → kein Zu-Klappen */ }
      else if (e.typ === 'uhrTipp') { menueQuelle = 'hand'; menue.umschalten(); klang.menueKlick(); if (menue.offen) regalLaden(); log('info', 'Uhr-Menü ' + (menue.offen ? 'auf' : 'zu')); }
      else if (e.typ === 'ziehen') {
        const o = objekte.finde(e.id);
        if (o && !o.gehalten && !greifen.gehaltenVon(e.seite) && objekte.fliege(o, 'zieh', e.seite)) { klang.ringAn(); log('info', 'Force-Pull', { id: o.id, seite: e.seite }); }
      }
    }
    if (hs.ereignisse.length || gr.ereignisse.length) letzteEreignisse = [...hs.ereignisse.map((e) => e.typ + ':' + e.seite), ...gr.ereignisse.map((e) => e.typ + ':' + e.id)].slice(-12);
    fluege(dt, inp.haende, eing);

    // Uhr-Menü: Arm-Pose + Berührung
    const L = hs.links;
    if (inp.haende.links && L.unterarm) {
      menue.setzeArm({ handgelenk: { p: L.unterarm.handgelenk, q: L.griff.q }, ellbogenRichtung: tmp.copy(L.unterarm.richtung).negate(), kopf: { p: kopf } });
      if (menue.offen && menueQuelle === 'hand') {
        if (!L.handgelenkZumGesicht) { if (menueWegSeit === null) menueWegSeit = t; if (t - menueWegSeit > 600) menue.schliesse(); } else menueWegSeit = null;
      }
    } else if (inp.controller.links && inp.controller.links.getrackt) {
      const c = inp.controller.links;
      menue.setzeArm({ handgelenk: { p: c.griff.p, q: c.griff.q }, ellbogenRichtung: tmp.set(0, 0, 1).applyQuaternion(c.griff.q), kopf: { p: kopf } });
    } else if (menue.offen && !eingabe.testAktiv) { if (menueWegSeit === null) menueWegSeit = t; if (t - menueWegSeit > 1000) menue.schliesse(); }
    const R = eing.rechts;
    const finger = R && (inp.haende.rechts ? hs.rechts.zeigespitze : R.zeigespitze);
    const mb = menue.beruehre(menue.offen && finger ? finger : null, t);
    if (mb && mb.typ === 'tipp' && mb.intern) klang.menueKlick();
    if (menue.offen && menue.seite === 'raum') menue.setzeRaum({ ...raum.info(), zustand: raum.zustand, erfasst: raum.zustand === 'ok' ? 'ja' : 'nein' });

    // Fingerringe
    for (const s of SEITEN) {
      const H = hs[s], da = !!inp.haende[s] && H.getrackt;
      fingerringe[s].update(dt, {
        daumen: da ? H.daumenspitze : null, zeige: da ? H.zeigespitze : null, mittel: da ? H.mittelspitze : null, kopf,
        pinch: da ? H.pinchFortschritt : 0, mittelPinch: da ? H.mittelFortschritt : 0,
        zustand: !da ? 'aus' : H.mittelPinch ? 'spricht' : greifen.gehaltenVon(s) ? 'greift' : 'bereit',
      });
    }
    return { inp, hs };
  }

  function schleife(zeit, frame) {
    const dt = Math.min(uhr.getDelta(), 0.1);
    const t = performance.now();
    frames++;
    const imXR = renderer.xr.isPresenting;
    const cam = imXR ? renderer.xr.getCamera() : kamera;
    if (!imXR) kopfUpdate(kamera, null);
    let ref = null;
    if (imXR && frame) {
      ref = renderer.xr.getReferenceSpace();
      try {
        const snap = raum.update(raumTestFrame || frame, ref, t, sitzung);
        letzteEbenen = snap.ebenen || [];
        physik.raumAusDaten(snap);
      } catch (err) { if (!schleife.rf) { schleife.rf = 1; log('error', 'Raum/Physik: ' + err.message); } }
      try { tiefe.update(frame, ref, t, { gl: renderer.getContext(), binding }); } catch (err) { if (!schleife.tf) { schleife.tf = 1; log('warn', 'Tiefe: ' + err.message); } }
      if (frames % 240 === 0 && api) raum.sendeScan(api, { tiefenpunkte: tiefe.punkte(), bodenY: physik.bodenHoehe() }).catch(() => {});
    }
    let inp = null;
    if (imXR || eingabe.testAktiv) {
      try { inp = interaktion(dt, zeit / 1000, t, imXR ? frame : null, ref).inp; }
      catch (err) { if (!schleife.ie || t - schleife.ie > 5000) { schleife.ie = t; log('error', 'Interaktion: ' + err.message, { stack: String(err.stack).slice(0, 800) }); } }
    }
    if (imXR) {
      if (raum.zustand !== 'ok' && !raumTestFrame) {
        const hy = []; if (inp) for (const s of SEITEN) { const H = handSystem.zustand[s]; if (inp.haende[s] && H.getrackt) hy.push(H.zeigespitze.y, H.griff.p.y); }
        physik.setzeErsatzBoden(boden.update(kopf.y, hy));
      }
      // Raum-Hinweis
      const rh = raum.hinweis();
      if (rh.anzeigen && hudSchluessel !== rh.titel + rh.text && t > hudBis) hinweis(rh.titel, rh.text, 7000);
      // Würfel erst, wenn der Raum da ist (oder nach 4 s) → direkt auf den Tisch, nichts fällt durch
      if (wuerfelPlan && (raum.zustand === 'ok' || t - wuerfelPlan > 4000)) {
        wuerfelPlan = null;
        if (!objekte.liste.some((o) => o.art === 'wuerfel')) objekte.neuerWuerfel();
        eimer.setzePosition(new THREE.Vector3().copy(kopf).addScaledVector(blick, 1.1).addScaledVector(rechts, 0.7).setY(physik.bodenHoehe()));
        kugelFolgen(dt, true);
      }
    }
    physik.schritt(dt);
    // Papierkugeln im Flug → Mülleimer?
    for (const o of [...objekte.liste]) {
      if (o.art !== 'papier' || !o.wurf || o.gehalten) continue;
      const p = o.obj.position;
      eimer.verfolge(p);
      const w = eimer.pruefeWurf(p, o.wurf.vorher);
      o.wurf.vorher.copy(p);
      if (w) { klang.treffer(); partikel.emit(p, 30, { art: 'funke', geschw: 0.5 }); hinweis(w.rekord ? 'NEUER REKORD' : 'TREFFER', `+${w.punkte} PUNKTE · ${w.gesamt} GESAMT`, 2500); objekte.entferne(o, { effekt: true }); log('info', 'Mülleimer-Treffer', w); }
      else if (o.k.body.isSleeping()) o.wurf = null; // daneben → bleibt liegen
    }
    objekte.update(dt, zeit / 1000, cam);
    eimer.update(dt, zeit / 1000);
    menue.update(dt, zeit / 1000);
    partikel.update(dt);
    aktualisiereHolo(zeit / 1000, dt);

    // Ring / Kugel / Untertitel aus dem Gesprächszustand
    const sp = sprache();
    const istRing = E.anzeige === 'ring';
    ring.setzeModus(istRing && (imXR || eingabe.testAktiv || sp.zustand !== 'aus') ? sp.zustand : 'aus');
    ring.setzePegel(sp.pegel);
    ring.update(dt);
    kugel.objekt.visible = !istRing;
    kugel.setzePegel(sp.pegel);
    kugel.setzeGluehen(sp.zustand === 'lias' ? 0.95 : sp.zustand === 'denkt' ? 0.75 + 0.2 * Math.sin(t / 220) : sp.zustand === 'jimmy' ? 0.9 : 0.55);
    ut.update(istRing);
    kugelFolgen(dt, frames < 3);
    kugel.update(dt, zeit / 1000, cam);
    if (t > hudBis) hud.setzeSicht(Math.max(0, 1 - (t - hudBis) / 400)); else hud.setzeSicht(1);
    hud.update();
    // Debug
    dbg.mesh.visible = imXR && E.debug;
    if (dbg.mesh.visible) {
      dbg.mesh.position.copy(kopf).addScaledVector(blick, 1.1).addScaledVector(rechts, -0.62); dbg.mesh.position.y = kopf.y + 0.05;
      dbg.mesh.lookAt(kopf); dbg.zeichne();
    }
    if (!imXR && wuerfelPlan && t - wuerfelPlan > 300) { wuerfelPlan = null; if (!objekte.liste.some((o) => o.art === 'wuerfel')) objekte.neuerWuerfel(); }
    renderer.render(szene, kamera);
  }
  renderer.setAnimationLoop(schleife);

  // ---------- Desktop (ohne XR): Maus schaut, Leertaste spricht ----------
  let maus = null, yaw = 0, pitch = -0.25;
  canvas.addEventListener('pointerdown', (e) => { maus = { x: e.clientX, y: e.clientY }; });
  addEventListener('pointerup', () => { maus = null; });
  addEventListener('pointermove', (e) => {
    if (!maus || renderer.xr.isPresenting) return;
    yaw -= (e.clientX - maus.x) * 0.004; pitch = Math.max(-1.2, Math.min(1.2, pitch - (e.clientY - maus.y) * 0.004)); maus = { x: e.clientX, y: e.clientY };
    kamera.rotation.set(pitch, yaw, 0, 'YXZ');
  });
  kamera.rotation.set(pitch, yaw, 0, 'YXZ');
  addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat || (e.target && /INPUT|TEXTAREA|BUTTON/.test(e.target.tagName))) return;
    e.preventDefault();
    if (!tastaturSprechen) { tastaturSprechen = true; if (!sprechSeiten.size) beiSprechen(true, 'tastatur'); }
  });
  addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !tastaturSprechen) return;
    tastaturSprechen = false; if (!sprechSeiten.size) beiSprechen(false, 'tastatur');
  });
  addEventListener('resize', () => {
    if (renderer.xr.isPresenting) return;
    kamera.aspect = innerWidth / innerHeight; kamera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight, false);
  });

  // ---------- XR-Sitzung ----------
  // WICHTIG: synchron im Klick-Handler aufrufen – requestSession läuft sofort (starteSitzung awaitet nichts davor).
  function starteXR(modus) {
    if (!navigator.xr) return Promise.reject(new Error('WebXR fehlt (kein navigator.xr)'));
    const p = starteSitzung(navigator.xr, modus, { log, speicher: localStorage });
    return p.then(async ({ session, stufe, name }) => {
      sitzung = session; xrModus = modus; frames = 0; sitzungsStart = performance.now();
      merkmale.stufe = name; merkmale.modus = modus;
      merkmale.aktiv = session.enabledFeatures ? [...session.enabledFeatures] : ['(enabledFeatures unbekannt)'];
      merkmale.blend = session.environmentBlendMode || null;
      szene.background = null; desktopDeko.visible = false;
      renderer.setClearColor(0x000000, 0);
      await renderer.xr.setSession(session);
      raum.sitzungStart(performance.now());
      tiefe.start(session);
      merkmale.tiefe = tiefe.status();
      try { binding = merkmale.tiefe && merkmale.tiefe.aktiv && typeof XRWebGLBinding !== 'undefined' ? new XRWebGLBinding(session, renderer.getContext()) : null; } catch (e) { binding = null; }
      partikel.setzeAufloesung(1800);
      // Würfel aus der Vorschau weg, kommt neu auf den Tisch, sobald der Raum da ist
      for (const o of [...objekte.liste]) if (o.art === 'wuerfel') objekte.entferne(o);
      wuerfelPlan = performance.now();
      wand.laden();
      log('info', 'XR-Sitzung gestartet', { modus, stufe: name, features: merkmale.aktiv, blend: merkmale.blend, tiefe: merkmale.tiefe, eingaben: [...session.inputSources].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness) });
      if (modus !== 'immersive-ar') log('warn', 'Kein immersive-ar, Fallback immersive-vr (kein Passthrough)');
      session.addEventListener('inputsourceschange', (ev) => log('debug', 'Eingaben geändert', { neu: [...ev.added].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness), weg: [...ev.removed].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness) }));
      session.addEventListener('end', () => {
        log('info', 'XR-Sitzung beendet', { dauer_s: Math.round((performance.now() - sitzungsStart) / 1000) });
        sitzung = null; xrModus = null; szene.background = HG; desktopDeko.visible = true;
        raum.sitzungEnde(); binding = null; menue.schliesse(); greifen.reset(); handSystem.reset();
        for (const o of objekte.liste) if (o.gehalten || o.flug) { o.gehalten = false; objekte.flugEnde(o); physik.wirf(o.k); }
        sprechSeiten.clear(); beiSprechen(false, 'ende');
        if (api_.beiEnde) api_.beiEnde();
      });
      return modus;
    });
  }
  function starteDesktop() { wuerfelPlan = performance.now(); }

  // Testhaken: simulierte Raumdaten (Ebenen) statt XRFrame-Raum.
  // Wie auf der Quest bleiben die XRPlane-Objekte erhalten: ein erneuter Aufruf mit gleich vielen Ebenen ändert die
  // vorhandenen Objekte (Pose, Polygon, lastChangedTime+1) – mit {neu:true} entstehen neue Objekte, {leer:true} = kurz keine Ebenen.
  let raumTestEbenen = [], raumTestZeit = 1;
  function raumTest(daten) {
    if (!daten) { raumTestFrame = null; raumTestEbenen = []; return; }
    const xrPose = (p, q = [0, 0, 0, 1]) => ({ transform: { position: { x: p[0], y: p[1], z: p[2] }, orientation: { x: q[0], y: q[1], z: q[2], w: q[3] } } });
    const liste = daten.ebenen || [];
    const wiederverwenden = !daten.neu && raumTestEbenen.length === liste.length && liste.length > 0;
    const ebenen = liste.map((e, i) => {
      const b = (e.breite ?? e.groesse ?? 1) / 2, h = (e.tiefe ?? e.groesse ?? 1) / 2;
      const polygon = [{ x: -b, y: 0, z: -h }, { x: b, y: 0, z: -h }, { x: b, y: 0, z: h }, { x: -b, y: 0, z: h }];
      if (wiederverwenden) { const alt = raumTestEbenen[i]; alt.planeSpace.pose = xrPose(e.p, e.q); alt.polygon = polygon; alt.lastChangedTime = ++raumTestZeit; return alt; }
      return { planeSpace: { pose: xrPose(e.p, e.q) }, orientation: e.orientierung || 'horizontal', semanticLabel: e.label || 'table', lastChangedTime: ++raumTestZeit, polygon };
    });
    raumTestEbenen = ebenen;
    raumTestFrame = { detectedPlanes: new Set(daten.leer ? [] : ebenen), detectedMeshes: new Set(), getPose: (space) => space.pose || null };
  }

  const r3 = (v) => v.toArray().map((x) => +x.toFixed(3));
  function status() {
    const hz = (s) => { const H = handSystem.zustand[s]; return { getrackt: H.getrackt, pinch: H.pinch, mittel: H.mittelPinch, faust: H.faust, offen: H.offen, oben: H.handflaecheOben, gesicht: H.handgelenkZumGesicht, pinchPunkt: r3(H.pinchPunkt), griff: r3(H.griff.p), haelt: greifen.gehaltenVon(s) }; };
    return {
      xr: renderer.xr.isPresenting, modus: xrModus, merkmale: { ...merkmale }, frames,
      kopf: r3(kopf),
      anzeige: E.anzeige,
      ring: { modus: ring.modus, sichtbar: +ring.sichtbarkeit.toFixed(2), anKamera: ring.objekt.parent === kamera },
      kugel: { sichtbar: kugel.objekt.visible, pos: r3(kugel.objekt.position), pegel: +kugel.pegel.toFixed(3), untertitel: kugel.untertitelText },
      untertitel: ut.text,
      hud: { text: hud.text, unter: hud.unter, sichtbar: t_hudSichtbar() },
      physik: physik.status(),
      raum: { zustand: raum.zustand, ...raum.info() },
      haende: { links: hz('links'), rechts: hz('rechts'), test: eingabe.testAktiv, ereignisse: letzteEreignisse },
      objekte: objekte.status(),
      menue: { offen: menue.offen, seite: menue.seite },
      fenster: wand.status(), zeichnet: wand.zeichnet,
      eimer: { pos: r3(eimer.position), highscore: eimer.highscore, gesamt: eimer.gesamt, treffer: eimer.treffer },
    };
  }
  const t_hudSichtbar = () => performance.now() < hudBis;

  const api_ = {
    renderer, szene, kamera, kugel, ring, physik, eingabe, handSystem, greifen, objekte, menue, eimer, wand, raum,
    starteXR, starteDesktop, status, untertitel, hinweis, setzePhysik, setzeAnzeige, raumTest,
    ladeModell: (json, info) => objekte.ladeModell(json, info),
    ladeGlb: (buf, info) => objekte.ladeGlb(buf, info),
    zerlegen: (id) => objekte.zerlegen(id, true),
    zusammensetzen: (id) => objekte.zerlegen(id, false),
    wegraeumen: (id) => { const o = id === undefined || id === null ? objekte.letztes() : objekte.findeModell(id) || objekte.finde(id); if (o) { objekte.entferne(o, { effekt: true }); return true; } return false; },
    allesWeg: () => { objekte.allesWeg(); },
    neuerWuerfel: () => objekte.neuerWuerfel(),
    rufeWuerfel,
    fenster: (inhalt, quelle) => (quelle ? wand.erzeuge(inhalt, quelle, kopf) : wand.starteZeichnen(inhalt)),
    debugZeile: (e) => dbg.zeile(e),
    get sitzung() { return sitzung; },
    beiEnde: null,
  };
  return api_;
}
