// 3D-Welt: Renderer, XR-Sitzung, Kugel, Würfel, Modelle, Greifen, Zerlegen, Menüs.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { erstelleKugel } from './kugel.js';
import { erstellePanel, lokal } from './panel.js';
import { erstelleEingabe } from './eingabe.js';
import { erstelleDoppelPinch } from './gesten.js';
import { pruefeModell, baueModell, berechneExplosion } from './modell.js';

const OPTIONAL = ['hand-tracking', 'plane-detection', 'mesh-detection', 'anchors', 'hit-test'];

export function erstelleSzene({ canvas, log, physik, beiSprechen, beiRegal, debug }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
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

  // Desktop-Ansicht (ohne XR): dunkler Hintergrund + Gitter-Boden
  const desktopDeko = new THREE.Group();
  desktopDeko.add(new THREE.GridHelper(10, 40, 0x2a3a46, 0x161c22));
  szene.add(desktopDeko);
  const HG = new THREE.Color(0x060708);
  szene.background = HG;

  const kugel = erstelleKugel();
  szene.add(kugel.objekt);
  kugel.objekt.position.set(0.35, 1.5, -1);

  const eingabe = erstelleEingabe();
  const doppel = erstelleDoppelPinch();
  const objekte = [];          // {id, art, obj, k, halbBasis, skala, modell?}
  let naechsteId = 1, aktuellesModell = null;
  const kopf = new THREE.Vector3(0, 1.6, 0), blick = new THREE.Vector3(0, 0, -1), rechts = new THREE.Vector3(1, 0, 0);
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tq = new THREE.Quaternion(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();
  let xrModus = null, sitzung = null, frames = 0, wuerfelGesetzt = true, sitzungsStart = 0;
  const merkmale = { angefragt: [], aktiv: [], modus: null, blend: null };

  // ---------- Würfel ----------
  function neuerWuerfel(pos) {
    const kante = 0.1;
    const mat = new THREE.MeshPhysicalMaterial({ color: 0x9cdcff, roughness: 0.15, metalness: 0.05, clearcoat: 1, transmission: 0.35, thickness: 0.05, transparent: true, opacity: 0.92 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(kante, kante, kante), mat);
    const kanten = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0xdcf3ff, transparent: true, opacity: 0.7 }));
    mesh.add(kanten);
    const obj = new THREE.Group(); obj.add(mesh); obj.name = 'wuerfel';
    obj.position.copy(pos);
    szene.add(obj);
    const halb = new THREE.Vector3(kante / 2, kante / 2, kante / 2);
    const k = physik.neuerKoerper(obj, halb, { dichte: 300, abprall: 0.3 });
    const o = { id: 'w' + naechsteId++, art: 'wuerfel', obj, k, halbBasis: halb.clone(), skala: 1 };
    objekte.push(o);
    log('info', 'Würfel erstellt', { pos: pos.toArray().map((x) => +x.toFixed(2)) });
    return o;
  }

  // Punkt vor Lias (nur Blickrichtung waagrecht), optional auf einer Fläche abgestellt
  function vorLias(abstand, halbY, aufFlaeche = true) {
    const p = kopf.clone().addScaledVector(blick, abstand);
    if (aufFlaeche) {
      const hit = physik.strahl(new THREE.Vector3(p.x, kopf.y - 0.05, p.z), new THREE.Vector3(0, -1, 0), 3);
      if (hit) { p.y = hit.punkt.y + halbY + 0.004; return { pos: p, flaeche: hit.punkt.y }; }
    }
    p.y = Math.max(kopf.y - 0.45, halbY);
    return { pos: p, flaeche: null };
  }

  // Vor Lias, aber nicht in einem anderen Objekt: Mitte, dann rechts/links daneben
  function freiePosition(abstand, halb) {
    const r = Math.max(halb.x, halb.z);
    let erster = null;
    for (const seit of [0, 1, -1, 2, -2]) {
      const versatz = seit * (r + 0.12);
      const kopfAlt = kopf.clone();
      kopf.addScaledVector(rechts, versatz);
      const v = vorLias(abstand + r * 0.5, halb.y);
      kopf.copy(kopfAlt);
      if (!erster) erster = v;
      const frei = objekte.every((o) => {
        bx.setFromObject(o.obj).expandByScalar(0.03);
        return bx.max.x < v.pos.x - halb.x || bx.min.x > v.pos.x + halb.x || bx.max.z < v.pos.z - halb.z || bx.min.z > v.pos.z + halb.z;
      });
      if (frei) return v;
    }
    return erster;
  }

  // ---------- Modelle ----------
  function ladeModell(json, info = {}) {
    const pr = pruefeModell(json);
    if (!pr.ok) { log('error', 'Modell ungültig', { fehler: pr.fehler }); return { ok: false, fehler: pr.fehler }; }
    if (pr.fehler.length) log('warn', 'Modell geklemmt', { fehler: pr.fehler });
    // Schon da? (gleiche Server-ID) → ersetzen
    if (info.id !== undefined && info.id !== null) { const alt = objekte.find((o) => o.modell && String(o.modell.serverId) === String(info.id)); if (alt) entferne(alt); }
    const bau = baueModell(pr.modell);
    const obj = new THREE.Group(); obj.name = 'modell';
    bau.gruppe.position.y = -bau.halb.y;
    obj.add(bau.gruppe);
    const { pos, flaeche } = freiePosition(0.5, bau.halb);
    obj.position.copy(pos);
    // zu Lias drehen (Vorderseite = +Z des Modells)
    obj.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-blick.x, -blick.z));
    szene.add(obj);
    const k = physik.neuerKoerper(obj, bau.halb, { dichte: 250 });
    const ausd = bau.groesse / bau.skala; // größte Ausdehnung im Modell-Raum (unskaliert)
    const offs = berechneExplosion(bau.teile.map((t) => ({ mitte: t.mitte.toArray(), gruppe: t.daten.gruppe, explosion: t.daten.explosion })), bau.mitteModell.toArray(), ausd);
    bau.teile.forEach((t, i) => { t.versatz = new THREE.Vector3().fromArray(offs[i]); t.verschoben = false; });
    const o = {
      id: 'm' + naechsteId++, art: 'modell', obj, k, halbBasis: bau.halb.clone(), skala: 1,
      modell: { serverId: info.id ?? null, name: pr.modell.name, daten: pr.modell, bau, zerlegt: 0, ziel: 0, anim: null, schilder: null },
    };
    objekte.push(o);
    aktuellesModell = o;
    log('info', 'Modell geladen', { name: pr.modell.name, id: info.id, teile: bau.teile.length, skala: +bau.skala.toFixed(3), auf: flaeche === null ? 'frei' : flaeche > 0.3 ? 'tisch' : 'boden' });
    return { ok: true, id: o.id, serverId: o.modell.serverId, name: pr.modell.name, teile: bau.teile.length, fehler: pr.fehler };
  }

  function findeModell(id) {
    if (id === undefined || id === null) return aktuellesModell && objekte.includes(aktuellesModell) ? aktuellesModell : [...objekte].reverse().find((o) => o.art === 'modell') || null;
    return objekte.find((o) => o.art === 'modell' && (o.id === id || String(o.modell.serverId) === String(id))) || null;
  }

  function entferne(o) {
    const i = objekte.indexOf(o); if (i < 0) return;
    objekte.splice(i, 1);
    for (const s of Object.keys(griffe)) if (griffe[s] && griffe[s].o === o) griffe[s] = null;
    physik.entferne(o.k);
    szene.remove(o.obj);
    if (o.modell && o.modell.schilder) szene.remove(o.modell.schilder);
    o.obj.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) [].concat(x.material).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
    if (aktuellesModell === o) aktuellesModell = null;
    log('info', 'Entfernt', { id: o.id, art: o.art });
  }

  // ---------- Zerlegen ----------
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  function zerlegen(id, an = true) {
    const o = findeModell(id);
    if (!o) { log('warn', 'Zerlegen: kein Modell'); return false; }
    const M = o.modell;
    if (an && M.ziel === 1) return true;
    if (!an && M.ziel === 0 && !M.anim) return true;
    M.ziel = an ? 1 : 0;
    // Modell festhalten, solange es zerlegt ist; leicht anheben, damit Teile nicht im Tisch landen
    if (an && !o.k.gehalten) {
      physik.einfrieren(o.k, true);
      o.anhebung = { von: o.obj.position.clone(), nach: o.obj.position.clone().add(new THREE.Vector3(0, M.bau.groesse * o.skala * 0.45, 0)), t: 0 };
    }
    M.anim = { t: 0, dauer: 0.9, start: M.bau.teile.map((t) => ({ p: t.mesh.position.clone(), q: t.mesh.quaternion.clone() })) };
    if (!M.schilder) baueSchilder(o);
    aktuellesModell = o;
    log('info', an ? 'Zerlegen' : 'Zusammensetzen', { modell: M.name });
    return true;
  }
  function animiereZerlegen(o, dt) {
    const M = o.modell;
    if (o.anhebung && !o.k.gehalten) {
      o.anhebung.t = Math.min(1, o.anhebung.t + dt / 0.6);
      o.obj.position.lerpVectors(o.anhebung.von, o.anhebung.nach, ease(o.anhebung.t));
      physik.setzePose(o.k, o.obj.position, o.obj.quaternion);
      if (o.anhebung.t >= 1) o.anhebung = null;
    }
    if (!M.anim) return;
    M.anim.t = Math.min(1, M.anim.t + dt / M.anim.dauer);
    const e = ease(M.anim.t);
    M.bau.teile.forEach((t, i) => {
      if (t.gehalten) return;
      const s = M.anim.start[i];
      if (M.ziel === 1) {
        if (t.verschoben) return;
        tmp.copy(t.basis).add(t.versatz);
        t.mesh.position.lerpVectors(s.p, tmp, e);
      } else {
        t.mesh.position.lerpVectors(s.p, t.basis, e);
        t.mesh.quaternion.slerpQuaternions(s.q, t.basisQuat, e);
      }
    });
    M.zerlegt = M.ziel === 1 ? e : 1 - e;
    if (M.anim.t >= 1) {
      M.anim = null; M.zerlegt = M.ziel;
      if (M.ziel === 0) { M.bau.teile.forEach((t) => { t.verschoben = false; }); if (!o.k.gehalten) physik.einfrieren(o.k, false); }
    }
  }

  // Namensschilder (Sprites) über den Teilen
  function schild(text) {
    const c = document.createElement('canvas'); const g = c.getContext('2d');
    const font = '500 40px system-ui, "Segoe UI", sans-serif';
    g.font = font;
    const b = Math.ceil(g.measureText(text).width) + 48; c.width = b; c.height = 72;
    g.font = font;
    g.fillStyle = 'rgba(8,10,12,.7)'; g.beginPath(); if (g.roundRect) g.roundRect(2, 2, b - 4, 68, 34); else g.rect(2, 2, b - 4, 68); g.fill();
    g.strokeStyle = 'rgba(156,220,255,.6)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#f3f6f9'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(text, b / 2, 37);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false }));
    const h = 0.022; sp.scale.set(h * b / 72, h, 1); sp.renderOrder = 30;
    return sp;
  }
  function baueSchilder(o) {
    const g = new THREE.Group(); g.name = 'schilder';
    for (const t of o.modell.bau.teile) { t.schild = schild(t.daten.name); g.add(t.schild); }
    szene.add(g); o.modell.schilder = g;
  }
  const bx = new THREE.Box3();
  function schilderUpdate(o) {
    const M = o.modell; if (!M.schilder) return;
    M.schilder.visible = M.zerlegt > 0.6;
    if (!M.schilder.visible) return;
    for (const t of M.bau.teile) {
      bx.setFromObject(t.mesh);
      t.schild.position.set((bx.min.x + bx.max.x) / 2, bx.max.y + 0.018, (bx.min.z + bx.max.z) / 2);
      t.schild.material.opacity = Math.min(1, (M.zerlegt - 0.6) / 0.3);
    }
  }

  // ---------- Greifen ----------
  const griffe = { links: null, rechts: null }; // {o, teil?, offset:Matrix4, verlauf:[], start, fern, startPos}
  const handM = (e, fern) => m1.compose(fern ? e.strahl.ursprung : e.greifPunkt, fern ? e.strahl.quat : e.greifQuat, tmp2.set(1, 1, 1));
  const ray = new THREE.Raycaster(); ray.far = 4;
  const istVorfahr = (a, b) => { for (let x = b; x; x = x.parent) if (x === a) return true; return false; };

  function kandidaten() {
    const l = [];
    for (const o of objekte) {
      if (o.art === 'modell' && o.modell.zerlegt > 0.95) for (const t of o.modell.bau.teile) l.push({ o, teil: t, mesh: t.mesh });
      else l.push({ o, teil: null, mesh: o.obj });
    }
    return l;
  }
  function sucheZiel(e) {
    let best = null, bestD = Infinity;
    const ks = kandidaten();
    for (const c of ks) {
      // Abstand zur Hülle (0 = drin); bei Gleichstand gewinnt das kleinere Objekt
      bx.setFromObject(c.mesh);
      const sz = bx.getSize(tmp2);
      const d = bx.distanceToPoint(e.greifPunkt) + (sz.x + sz.y + sz.z) * 0.01;
      if (d < (c.teil ? 0.025 : 0.045) && d < bestD) { best = c; bestD = d; }
    }
    if (best) return { ...best, fern: false };
    // Fern: Strahl
    ray.set(e.strahl.ursprung, e.strahl.richtung);
    const hits = ray.intersectObjects(ks.map((c) => c.mesh), true);
    if (!hits.length) return null;
    const h = hits[0].object;
    const c = ks.find((k) => k.mesh === h || istVorfahr(k.mesh, h));
    return c ? { ...c, fern: true } : null;
  }

  function greifBeginnen(e, ziel, jetzt) {
    const andere = griffe[e.seite === 'links' ? 'rechts' : 'links'];
    const g = { o: ziel.o, teil: ziel.teil, fern: ziel.fern, offset: new THREE.Matrix4(), verlauf: [], start: jetzt, startPos: new THREE.Vector3() };
    const obj = ziel.teil ? ziel.teil.mesh : ziel.o.obj;
    obj.updateMatrixWorld(true);
    g.offset.copy(handM(e, ziel.fern)).invert().multiply(obj.matrixWorld);
    obj.getWorldPosition(g.startPos);
    if (!ziel.teil && andere && andere.o === ziel.o && !andere.teil) {
      // Zwei Hände am selben Objekt → skalieren
      const ae = eingabe.seiten[e.seite === 'links' ? 'rechts' : 'links'];
      g.zwei = { d0: Math.max(0.03, e.greifPunkt.distanceTo(ae.greifPunkt)), s0: ziel.o.skala };
      g.zweitHand = true;
    } else if (!ziel.teil) physik.halten(ziel.o.k);
    if (ziel.teil) ziel.teil.gehalten = true;
    if (ziel.o.anhebung) ziel.o.anhebung = null;
    griffe[e.seite] = g;
    if (ziel.o.art === 'modell') aktuellesModell = ziel.o;
    log('debug', 'Greifen', { seite: e.seite, art: e.art, ziel: ziel.teil ? ziel.teil.daten.name : ziel.o.id, fern: ziel.fern, zweiHaende: !!g.zweitHand });
  }

  function greifHalten(e, g, jetzt) {
    const andereSeite = e.seite === 'links' ? 'rechts' : 'links';
    if (g.zweitHand) {
      // Zweite Hand: nur Skala
      const andere = griffe[andereSeite];
      if (!andere || andere.o !== g.o) { g.zweitHand = false; return; }
      const d = e.greifPunkt.distanceTo(eingabe.seiten[andereSeite].greifPunkt);
      const s = Math.min(6, Math.max(0.2, g.zwei.s0 * d / g.zwei.d0));
      g.o.skala = s; g.o.obj.scale.setScalar(s);
      return;
    }
    m2.multiplyMatrices(handM(e, g.fern), g.offset);
    if (g.teil) {
      // Teil im Modell bewegen: Welt → Modell-Inhalt
      const inhalt = g.teil.mesh.parent; inhalt.updateMatrixWorld(true);
      m1.copy(inhalt.matrixWorld).invert().multiply(m2);
      m1.decompose(g.teil.mesh.position, g.teil.mesh.quaternion, tmp2);
      g.teil.verschoben = true;
    } else {
      m2.decompose(g.o.obj.position, g.o.obj.quaternion, tmp2);
      physik.bewegeGehalten(g.o.k, g.o.obj.position, g.o.obj.quaternion);
    }
    const obj = g.teil ? g.teil.mesh : g.o.obj;
    g.verlauf.push({ t: jetzt, p: obj.getWorldPosition(new THREE.Vector3()), q: obj.getWorldQuaternion(new THREE.Quaternion()) });
    while (g.verlauf.length > 2 && jetzt - g.verlauf[0].t > 120) g.verlauf.shift();
  }

  function greifEnde(e, g, jetzt) {
    griffe[e.seite] = null;
    const andereSeite = e.seite === 'links' ? 'rechts' : 'links';
    const andere = griffe[andereSeite];
    const dauer = jetzt - g.start;
    const obj = g.teil ? g.teil.mesh : g.o.obj;
    const bewegt = obj.getWorldPosition(tmp).distanceTo(g.startPos) > 0.03;
    if (g.teil) { g.teil.gehalten = false; }
    else if (g.zweitHand) {
      // Skalieren fertig → Kollider anpassen
      physik.neueGroesse(g.o.k, g.o.halbBasis.clone().multiplyScalar(g.o.skala));
    } else if (andere && andere.o === g.o && andere.zweitHand) {
      // Andere Hand übernimmt das Halten
      andere.zweitHand = false;
      physik.neueGroesse(g.o.k, g.o.halbBasis.clone().multiplyScalar(g.o.skala));
      g.o.obj.updateMatrixWorld(true);
      andere.offset.copy(handM(eingabe.seiten[andereSeite], andere.fern)).invert().multiply(g.o.obj.matrixWorld);
    } else {
      // Loslassen → Wurf-Geschwindigkeit aus den letzten Frames
      const v = new THREE.Vector3(), w = new THREE.Vector3();
      const a = g.verlauf[0], b = g.verlauf[g.verlauf.length - 1];
      if (a && b && b.t - a.t > 8) {
        const s = (b.t - a.t) / 1000;
        v.subVectors(b.p, a.p).divideScalar(s);
        tq.copy(a.q).invert().premultiply(b.q);
        if (tq.w < 0) { tq.x *= -1; tq.y *= -1; tq.z *= -1; tq.w *= -1; }
        const ang = 2 * Math.acos(Math.min(1, tq.w)), sn = Math.sqrt(Math.max(0, 1 - tq.w * tq.w));
        if (sn > 1e-4) w.set(tq.x / sn, tq.y / sn, tq.z / sn).multiplyScalar(ang / s);
        if (v.length() > 8) v.setLength(8);
        if (w.length() > 20) w.setLength(20);
      }
      if (g.o.art === 'modell' && g.o.modell.ziel === 1) physik.einfrieren(g.o.k, true);
      else physik.loslassen(g.o.k, v, w);
      log('debug', 'Loslassen', { ziel: g.o.id, v: +v.length().toFixed(2) });
    }
    // Doppel-Pinch aufs Modell → zerlegen/zusammensetzen
    if (g.o.art === 'modell' && doppel.los(g.o, jetzt, dauer, bewegt)) zerlegen(g.o.id, g.o.modell.ziel !== 1);
  }

  // ---------- Menüs ----------
  const panels = [];
  const handMenu = erstellePanel({ breite: 0.2, hoehe: 0.25, titel: 'Jimmy' });
  handMenu.knoepfe = [
    { id: 'zerlegen', text: 'Zerlegen', x: 30, y: 140, b: 260, h: 80 },
    { id: 'regal', text: 'Regal', x: 30, y: 230, b: 260, h: 80 },
    { id: 'wuerfel', text: 'Würfel', x: 30, y: 320, b: 125, h: 70, klein: true },
    { id: 'weg', text: 'Weg', x: 165, y: 320, b: 125, h: 70, klein: true },
  ];
  handMenu.zeichne(); handMenu.mesh.visible = false; szene.add(handMenu.mesh); panels.push(handMenu);
  handMenu.beiKlick = (id) => menueAktion(id);
  let menueFrei = false; // per Controller-Stick geöffnet (frei schwebend)

  function menueAktion(id) {
    log('info', 'Menü: ' + id);
    if (id === 'zerlegen') { const o = findeModell(); if (o) zerlegen(o.id, o.modell.ziel !== 1); else kugel.untertitel('Noch kein Modell da', 'status'); }
    else if (id === 'regal') oeffneRegal();
    else if (id === 'wuerfel') neuerWuerfel(vorLias(0.45, 0.05, false).pos);
    else if (id === 'weg') { const o = findeModell() || [...objekte].reverse().find((x) => x.art === 'wuerfel'); if (o) entferne(o); }
    menueText();
  }
  function menueText() {
    const o = findeModell();
    const k = handMenu.knoepfe[0]; k.text = o && o.modell.ziel === 1 ? 'Zusammensetzen' : 'Zerlegen'; k.aus = !o;
    handMenu.unter = o ? o.modell.name : ''; handMenu.zeichne();
  }

  // Regal
  const regal = erstellePanel({ breite: 0.46, hoehe: 0.56, titel: 'Regal' });
  regal.mesh.visible = false; szene.add(regal.mesh); panels.push(regal);
  let regalListe = [], regalSeite = 0;
  const yUnten = 150 + 6 * 98 + 10;
  function regalZeichnen() {
    const n = 6, start = regalSeite * n, teil = regalListe.slice(start, start + n);
    regal.unter = regalListe.length ? `${regalListe.length} Modelle` : 'Noch leer – sag Jimmy, was er bauen soll';
    regal.knoepfe = teil.map((m, i) => ({ id: 'm:' + m.id, text: m.name || 'Modell ' + m.id, neben: m.teile ? m.teile + ' Teile' : '', x: 40, y: 150 + i * 98, b: 656, h: 86, links: true }));
    if (regalListe.length > n) {
      regal.knoepfe.push({ id: 'zurueck', text: '‹', x: 40, y: yUnten, b: 120, h: 80, aus: regalSeite === 0 });
      regal.knoepfe.push({ id: 'weiter', text: '›', x: 170, y: yUnten, b: 120, h: 80, aus: start + n >= regalListe.length });
    }
    regal.knoepfe.push({ id: 'zu', text: 'Schließen', x: 456, y: yUnten, b: 240, h: 80 });
    regal.zeichne();
  }
  async function oeffneRegal() {
    platziereVorne(regal.mesh, 0.7, -0.05);
    regal.mesh.visible = true; regalListe = []; regalSeite = 0; regal.unter = 'Lade …';
    regal.knoepfe = [{ id: 'zu', text: 'Schließen', x: 456, y: yUnten, b: 240, h: 80 }]; regal.zeichne();
    try { regalListe = (await beiRegal.liste()) || []; log('info', 'Regal geladen', { anzahl: regalListe.length }); }
    catch (err) { regal.unter = 'Fehler: ' + err.message; regal.zeichne(); log('error', 'Regal: ' + err.message); return []; }
    regalZeichnen();
    return regalListe;
  }
  regal.beiKlick = (id) => {
    if (id === 'zu') { regal.mesh.visible = false; return; }
    if (id === 'weiter') { regalSeite++; regalZeichnen(); return; }
    if (id === 'zurueck') { regalSeite = Math.max(0, regalSeite - 1); regalZeichnen(); return; }
    if (id.startsWith('m:')) { regal.mesh.visible = false; beiRegal.laden(id.slice(2)); }
  };

  // Debug-Panel in XR
  let debugPanel = null, debugDirty = false;
  const debugZeilen = [];
  if (debug) {
    debugPanel = erstellePanel({ breite: 0.5, hoehe: 0.36, titel: 'Log' });
    debugPanel.mesh.visible = false; szene.add(debugPanel.mesh);
  }
  function debugZeile(e) {
    if (!debugPanel) return;
    debugZeilen.push(`${new Date(e.t).toLocaleTimeString('de-DE')} ${e.lvl[0].toUpperCase()} ${e.msg}`);
    if (debugZeilen.length > 12) debugZeilen.shift();
    debugDirty = true;
  }
  function debugZeichnen() {
    if (!debugPanel || !debugDirty) return; debugDirty = false;
    debugPanel.knoepfe = debugZeilen.map((z, i) => ({ id: 'z' + i, text: z, x: 30, y: 100 + i * 38, b: 740, h: 36, klein: true, links: true, aus: true }));
    debugPanel.zeichne();
  }

  function platziereVorne(mesh, abstand, hoehe) {
    mesh.position.copy(kopf).addScaledVector(blick, abstand); mesh.position.y += hoehe;
    mesh.lookAt(kopf.x, mesh.position.y, kopf.z);
  }

  // Panel-Treffer: Fingerspitze (berühren) oder Strahl
  const sichtbarePanels = () => panels.filter((p) => p.mesh.visible);
  function panelStrahl(e) {
    const ps = sichtbarePanels(); if (!ps.length) return null;
    ray.set(e.strahl.ursprung, e.strahl.richtung);
    const hits = ray.intersectObjects(ps.map((p) => p.mesh), false);
    if (!hits.length) return null;
    const p = ps.find((x) => x.mesh === hits[0].object);
    const l = lokal(p, hits[0].point);
    return { p, knopf: p.knopfBei(l.x, l.y) };
  }
  function panelBeruehrung(e) {
    if (!e.hatZeige || e.art !== 'hand') return null;
    for (const p of sichtbarePanels()) {
      if (p === handMenu && e.seite === 'links' && !menueFrei) continue; // eigene Hand drückt nicht aufs eigene Menü
      const l = lokal(p, e.zeige);
      if (Math.abs(l.z) < 0.014 && Math.abs(l.x) < p.breite / 2 && Math.abs(l.y) < p.hoehe / 2) return { p, knopf: p.knopfBei(l.x, l.y) };
    }
    return null;
  }

  // ---------- Kopf / Kugel folgen ----------
  function kopfUpdate(cam) {
    cam.getWorldPosition(kopf);
    cam.getWorldDirection(tmp); tmp.y = 0;
    if (tmp.lengthSq() > 1e-4) blick.copy(tmp.normalize());
    rechts.set(-blick.z, 0, blick.x);
  }
  const kugelZiel = new THREE.Vector3();
  function kugelFolgen(dt, sofort) {
    kugelZiel.copy(kopf).addScaledVector(blick, 1.0).addScaledVector(rechts, 0.32); kugelZiel.y = kopf.y - 0.08;
    kugel.objekt.position.lerp(kugelZiel, sofort ? 1 : 1 - Math.exp(-dt * 2.2));
    kugel.objekt.lookAt(kopf.x, kugel.objekt.position.y, kopf.z);
  }

  // ---------- Hand-Menü (linke Handfläche zum Gesicht) ----------
  function handMenueUpdate() {
    if (menueFrei) return;
    const l = eingabe.seiten.links;
    let zeigen = false;
    if (l.aktiv && l.art === 'hand' && l.hatFlaeche && !griffe.links) {
      tmp.subVectors(kopf, l.flaeche.pos).normalize();
      zeigen = l.flaeche.normale.dot(tmp) > 0.55;
    }
    if (zeigen && !handMenu.mesh.visible) menueText();
    handMenu.mesh.visible = zeigen;
    if (zeigen) {
      handMenu.mesh.position.copy(l.flaeche.pos).addScaledVector(rechts, -0.02); handMenu.mesh.position.y += 0.16;
      handMenu.mesh.lookAt(kopf);
    }
  }

  // ---------- Hauptschleife ----------
  const uhr = new THREE.Clock();
  let tastaturSprechen = false;
  const sprechSeiten = new Set();
  function schleife(zeit, frame) {
    const dt = Math.min(uhr.getDelta(), 0.1);
    const jetzt = performance.now();
    frames++;
    const imXR = renderer.xr.isPresenting;
    const cam = imXR ? renderer.xr.getCamera() : kamera;
    kopfUpdate(cam);
    if (imXR && frame) {
      const ref = renderer.xr.getReferenceSpace();
      if (frames % 15 === 0 || frames < 5) {
        try { physik.zimmerAktualisieren(frame, ref); }
        catch (err) { if (!schleife.zfehler) { schleife.zfehler = 1; log('error', 'Zimmer-Kollider: ' + err.message); } }
      }
      eingabe.update(frame, ref);
      for (const e of [eingabe.seiten.links, eingabe.seiten.rechts]) {
        // Sprechen (Daumen+Mittel / A/X halten)
        if (e.sprechStart) { sprechSeiten.add(e.seite); if (sprechSeiten.size === 1 && !tastaturSprechen) beiSprechen(true, e.art); }
        if (e.sprechEnde) { sprechSeiten.delete(e.seite); if (!sprechSeiten.size && !tastaturSprechen) beiSprechen(false, e.art); }
        // Controller: B/Y = zerlegen umschalten, Stick drücken = Menü
        if (e.art === 'controller') {
          if (e.knopfStart.b) { const o = findeModell(); if (o) zerlegen(o.id, o.modell.ziel !== 1); }
          if (e.knopfStart.stick) {
            menueFrei = !handMenu.mesh.visible;
            if (menueFrei) { menueText(); platziereVorne(handMenu.mesh, 0.55, -0.15); handMenu.mesh.visible = true; } else handMenu.mesh.visible = false;
          }
        }
        // Panels: Hover + Klick
        const pt = e.aktiv ? panelStrahl(e) : null;
        const pb = e.aktiv ? panelBeruehrung(e) : null;
        for (const p of sichtbarePanels()) {
          const h = (pb && pb.p === p && pb.knopf) || (pt && pt.p === p && pt.knopf);
          if (h || !p.hoverVon || p.hoverVon === e.seite) { p.setzeHover(h ? h.id : null); p.hoverVon = h ? e.seite : null; }
        }
        if (pb && pb.knopf && !griffe[e.seite]) pb.p.klick(pb.knopf);
        if (e.greifStart && !griffe[e.seite]) {
          if (pt && !pb) { if (pt.knopf) pt.p.klick(pt.knopf); }
          else { const z = sucheZiel(e); if (z) greifBeginnen(e, z, jetzt); }
        }
        if (e.greifEnde) { if (griffe[e.seite]) greifEnde(e, griffe[e.seite], jetzt); }
        else if (griffe[e.seite]) greifHalten(e, griffe[e.seite], jetzt);
      }
      handMenueUpdate();
      if (frames > 3 && !wuerfelGesetzt) { wuerfelGesetzt = true; neuerWuerfel(vorLias(0.45, 0.05, false).pos); kugelFolgen(dt, true); }
      if (debugPanel) {
        debugPanel.mesh.visible = true;
        debugPanel.mesh.position.copy(kopf).addScaledVector(blick, 1.1).addScaledVector(rechts, -0.6); debugPanel.mesh.position.y = kopf.y + 0.05;
        debugPanel.mesh.lookAt(kopf); debugZeichnen();
      }
    } else if (!wuerfelGesetzt && !imXR) {
      wuerfelGesetzt = true; neuerWuerfel(vorLias(0.45, 0.05, false).pos);
    }
    physik.schritt(dt);
    for (const o of objekte) if (o.art === 'modell') { animiereZerlegen(o, dt); schilderUpdate(o); }
    kugelFolgen(dt, frames < 3);
    kugel.update(dt, zeit / 1000, cam);
    renderer.render(szene, kamera);
  }
  renderer.setAnimationLoop(schleife);

  // ---------- Desktop-Modus (ohne XR): Maus schaut, Leertaste spricht ----------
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
  async function starteXR() {
    if (!navigator.xr) throw new Error('WebXR fehlt (kein navigator.xr)');
    const ar = await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
    const vr = ar ? false : await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
    if (!ar && !vr) throw new Error('Weder immersive-ar noch immersive-vr verfügbar');
    const modus = ar ? 'immersive-ar' : 'immersive-vr';
    merkmale.angefragt = ['local-floor', ...OPTIONAL];
    const s = await navigator.xr.requestSession(modus, { requiredFeatures: ['local-floor'], optionalFeatures: OPTIONAL });
    sitzung = s; xrModus = modus; frames = 0; wuerfelGesetzt = false; sitzungsStart = performance.now();
    // Würfel aus der Vorschau weg, kommt neu vor Lias
    for (const o of [...objekte]) if (o.art === 'wuerfel') entferne(o);
    merkmale.modus = modus;
    merkmale.aktiv = s.enabledFeatures ? [...s.enabledFeatures] : ['(enabledFeatures unbekannt)'];
    merkmale.blend = s.environmentBlendMode || null;
    szene.background = null; desktopDeko.visible = false;
    renderer.setClearColor(0x000000, 0);
    await renderer.xr.setSession(s);
    log('info', 'XR-Sitzung gestartet', { modus, features: merkmale.aktiv, blend: merkmale.blend, eingaben: [...s.inputSources].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness) });
    if (!ar) log('warn', 'Kein immersive-ar, Fallback immersive-vr (kein Passthrough)');
    s.addEventListener('inputsourceschange', (ev) => log('debug', 'Eingaben geändert', { neu: [...ev.added].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness), weg: [...ev.removed].map((i) => (i.hand ? 'hand' : 'controller') + ':' + i.handedness) }));
    s.addEventListener('end', () => {
      log('info', 'XR-Sitzung beendet', { dauer_s: Math.round((performance.now() - sitzungsStart) / 1000) });
      sitzung = null; xrModus = null; szene.background = HG; desktopDeko.visible = true;
      handMenu.mesh.visible = false; menueFrei = false;
      if (debugPanel) debugPanel.mesh.visible = false;
      for (const k of Object.keys(griffe)) griffe[k] = null;
      sprechSeiten.clear(); beiSprechen(false, 'ende');
      if (szeneApi.beiEnde) szeneApi.beiEnde();
    });
    return modus;
  }
  // Ohne XR (Desktop-Vorschau): Würfel sofort
  function starteDesktop() { wuerfelGesetzt = false; }

  const r3 = (v) => v.toArray().map((x) => +x.toFixed(3));
  function status() {
    return {
      xr: renderer.xr.isPresenting, modus: xrModus, merkmale: { ...merkmale }, frames,
      kopf: r3(kopf),
      kugel: { pos: r3(kugel.objekt.position), pegel: +kugel.pegel.toFixed(3), untertitel: kugel.untertitelText },
      zimmer: { kollider: physik.zimmer.size, ersatzBoden: physik.hatErsatzBoden() },
      objekte: objekte.map((o) => ({
        id: o.id, art: o.art, pos: r3(o.obj.position), skala: o.skala, gehalten: o.k.gehalten, ruht: o.k.body.isSleeping(),
        ...(o.modell ? { serverId: o.modell.serverId, name: o.modell.name, zerlegt: +o.modell.zerlegt.toFixed(2), teile: o.modell.bau.teile.map((t) => ({ name: t.daten.name, form: t.daten.form, pos: r3(t.mesh.getWorldPosition(new THREE.Vector3())) })) } : {}),
      })),
      panels: { handMenu: handMenu.mesh.visible, regal: regal.mesh.visible },
    };
  }

  const szeneApi = {
    renderer, szene, kamera, kugel, physik, eingabe, objekte, griffe, regalPanel: regal, handMenu,
    starteXR, starteDesktop, ladeModell, zerlegen: (id) => zerlegen(id, true), zusammensetzen: (id) => zerlegen(id, false),
    wegraeumen: (id) => { const o = findeModell(id); if (o) { entferne(o); return true; } return false; },
    allesWegraeumen: () => { for (const o of [...objekte]) entferne(o); },
    neuerWuerfel: () => neuerWuerfel(vorLias(0.45, 0.05, false).pos),
    oeffneRegal, menueAktion, status, debugZeile, findeModell,
    beiEnde: null,
    get sitzung() { return sitzung; },
  };
  return szeneApi;
}
