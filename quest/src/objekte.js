/**
 * objekte.js – alle greifbaren Dinge der Szene (Stufe 2): Würfel (6 cm), Modell-JSON v1, GLB aus der Bibliothek,
 * Papierkugeln. Jedes Objekt hat Physik (physik.js), Hologramm ↔ echt (look/holo + materialisieren), Kontaktschatten,
 * HUD-Label und – bei Modellen – Zerlegen/Zusammensetzen (Explosionsansicht).
 *
 * Zustände eines Objekts (o.zustand): 'holo' (schwebt/gehalten/fliegt/zerlegt) | 'echt' (liegt, massiv).
 *   Greifen → zu Holo (0,45 s). Losgelassen + zur Ruhe gekommen (physik.onRuhe) → materialisiert (0,7 s).
 *
 * Öffentliche API
 *   erstelleObjekte({szene, physik, log, partikel, klang, kopfInfo:()=>({kopf,blick,rechts})}) → ob
 *   ob.liste                         Array der Objekte {id, art:'wuerfel'|'modell'|'glb'|'papier', name, obj, k, skala, zustand, …}
 *   ob.neuerWuerfel(pos?)            → o   (ohne pos: vor Lias auf die nächste Fläche)
 *   ob.ladeModell(json, {id})        → {ok, id, serverId, name, teile, fehler}
 *   ob.ladeGlb(arrayBuffer, {id, name, lizenz, autor, skala_m}) → Promise<{ok, id, name, teile}>
 *   ob.papierkugel(pos, radius)      → o
 *   ob.entferne(o, {effekt})         ob.allesWeg()
 *   ob.finde(id) / ob.findeModell(id?) / ob.letztes()
 *   ob.zerlegen(id?, an=true)        → bool
 *   ob.knuellen(o, beiFertig(kugel)) → startet Knüll-Animation (0,45 s), danach Papierkugel
 *   ob.greifbare()                   → Objekte im Format von hand/greifen.js. Ist ein Modell fertig zerlegt (und nicht
 *                                      gehalten), sind statt des Modells seine EINZELTEILE greifbar (id `<modell>#<i>`,
 *                                      gruppe = Modell-Id). ob.finde('<modell>#<i>') → Teil {id, art:'teil', modell, teil, obj, gehalten};
 *                                      haltStart/haltZiel/haltEnde nehmen auch Teile (Teil bleibt beim Loslassen schweben,
 *                                      beim Zusammensetzen kehrt es an seinen Platz zurück).
 *   ob.haltStart(o) / ob.haltZiel(o, p, q, skala) / ob.haltEnde(o, v, w)
 *   ob.strahlTreffer(ursprung, richtung, max=5, ausser?) → o|null   (Kugel-Hülle; Controller-Strahl)
 *   ob.kegelTreffer(ursprung, richtung, maxWinkel, max=5, minAbstand=0) → o|null   (Force-Pull: kleinster Winkel im Kegel,
 *                                      nur ruhende Objekte: nicht gehalten/fliegend, Geschwindigkeit ≤ 0,15 m/s)
 *   ob.update(dt, zeit, kamera)      ob.status() → [{id, art, name, pos, skala, zustand, gehalten, ruht, zerlegt, teile…}]
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pruefeModell, baueModell, berechneExplosion } from './modell.js';
import { macheHolo, blendeEin, blendeAus } from './look/holo.js';
import { materialisiere } from './look/materialisieren.js';
import { erstelleSchatten } from './look/schatten.js';
import { erstelleHudText } from './look/hudtext.js';
import { erstelleKnueller, erstellePapierkugel } from './ui/knuellen.js';

export const WUERFEL_KANTE = 0.06;
const MAX_GLB_GROESSE = 0.6;     // „Tischgröße“: größte Ausdehnung höchstens 60 cm
const MAX_LABEL_TEILE = 24;

const r3 = (v) => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(2 - 2 * x, 3) / 2);

export function erstelleObjekte({ szene, physik, log, partikel = null, klang = null, kopfInfo }) {
  const liste = [];
  let naechsteId = 1, aktuellesModell = null;
  const uebergaenge = new Set();
  const knuell = new Set();
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), bx = new THREE.Box3(), unten = new THREE.Vector3(0, -1, 0);
  const loader = new GLTFLoader();

  // ---------- gemeinsame Teile ----------
  function neuesObjekt(art, obj, form, physOpt, extra = {}) {
    szene.add(obj);
    obj.updateMatrixWorld(true);
    const k = physik.neuerKoerper(obj, form, physOpt);
    const halb = form.isVector3 ? form.clone() : form.halb ? form.halb.clone() : new THREE.Vector3(form.radius, form.radius, form.radius);
    const o = {
      id: (art === 'wuerfel' ? 'w' : art === 'papier' ? 'p' : 'm') + naechsteId++, art, name: extra.name || art, obj, k, form,
      halbBasis: halb, skala: 1, basisSkala: 1, zustand: 'holo', gehalten: false, flug: null, erstellt: performance.now(),
      lokalBox: new THREE.Box3(halb.clone().negate(), halb.clone()),
      schatten: erstelleSchatten({ radius: Math.max(halb.x, halb.z) }), schattenY: null, schattenZaehler: 0,
      label: null, ...extra,
    };
    szene.add(o.schatten.objekt);
    macheHolo(obj); blendeEin(obj, 0.5);
    liste.push(o);
    return o;
  }

  function setzeLabel(o, text, unter) {
    if (o.label) { o.label.setzeText(text, unter); return; }
    o.label = erstelleHudText(text, { unter, ziel: o.obj, hoehe: 0.012 });
    o.label.setzeSicht(0);
    szene.add(o.label.objekt);
  }

  // Punkt vor Lias, auf die nächste Fläche darunter gestellt
  function vorLias(abstand, halbY, seitlich = 0) {
    const { kopf, blick, rechts } = kopfInfo();
    const p = kopf.clone().addScaledVector(blick, abstand).addScaledVector(rechts, seitlich);
    const hit = physik.strahl(new THREE.Vector3(p.x, kopf.y - 0.05, p.z), unten, 3);
    if (hit) { p.y = hit.punkt.y + halbY + 0.002; return { pos: p, flaeche: hit.label || 'flaeche' }; }
    p.y = Math.max(kopf.y - 0.45, halbY);
    return { pos: p, flaeche: null };
  }
  function freiePosition(abstand, halb) {
    const r = Math.max(halb.x, halb.z);
    let erster = null;
    for (const seit of [0, 1, -1, 2, -2]) {
      const v = vorLias(abstand + r * 0.5, halb.y, seit * (r + 0.1));
      if (!erster) erster = v;
      const frei = liste.every((o) => {
        bx.setFromObject(o.obj).expandByScalar(0.03);
        return bx.max.x < v.pos.x - halb.x || bx.min.x > v.pos.x + halb.x || bx.max.z < v.pos.z - halb.z || bx.min.z > v.pos.z + halb.z;
      });
      if (frei) return v;
    }
    return erster;
  }
  const zuLias = (obj) => { const { blick } = kopfInfo(); obj.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-blick.x, -blick.z)); };

  // ---------- Würfel ----------
  function neuerWuerfel(pos) {
    const a = WUERFEL_KANTE, halb = new THREE.Vector3(a / 2, a / 2, a / 2);
    const geo = new THREE.BoxGeometry(a, a, a);
    const mat = new THREE.MeshPhysicalMaterial({ color: 0xc9d6e2, metalness: 0.75, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.15, emissive: 0x0b2a3d, emissiveIntensity: 0.35 });
    const mesh = new THREE.Mesh(geo, mat); mesh.name = 'wuerfel-koerper';
    const kanten = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.55 }));
    kanten.userData.keinHolo = true;
    mesh.add(kanten);
    const obj = new THREE.Group(); obj.name = 'wuerfel'; obj.add(mesh);
    const wo = pos ? { pos, flaeche: null } : freiePosition(0.42, halb);
    obj.position.copy(wo.pos); zuLias(obj);
    const o = neuesObjekt('wuerfel', obj, halb, { dichte: 700, reibung: 0.6, abprall: 0.25 }, { name: 'Würfel' });
    setzeLabel(o, 'WÜRFEL', '6 CM · ' + Math.round(a * a * a * 700 * 1000) + ' G');
    log('info', 'Würfel erstellt', { id: o.id, pos: r3(obj.position), auf: wo.flaeche });
    return o;
  }

  // ---------- Modell-JSON v1 ----------
  function ladeModell(json, info = {}) {
    const pr = pruefeModell(json);
    if (!pr.ok) { log('error', 'Modell ungültig', { fehler: pr.fehler }); return { ok: false, fehler: pr.fehler }; }
    if (pr.fehler.length) log('warn', 'Modell geklemmt', { fehler: pr.fehler });
    if (info.id !== undefined && info.id !== null) { const alt = liste.find((o) => o.modell && String(o.modell.serverId) === String(info.id)); if (alt) entferne(alt); }
    const bau = baueModell(pr.modell);
    const obj = new THREE.Group(); obj.name = 'modell';
    bau.gruppe.position.y = -bau.halb.y;
    obj.add(bau.gruppe);
    const { pos, flaeche } = freiePosition(0.5, bau.halb);
    obj.position.copy(pos); zuLias(obj);
    const ausd = bau.groesse / bau.skala;
    const offs = berechneExplosion(bau.teile.map((t) => ({ mitte: t.mitte.toArray(), gruppe: t.daten.gruppe, explosion: t.daten.explosion })), bau.mitteModell.toArray(), ausd);
    const teile = bau.teile.map((t, i) => ({ mesh: t.mesh, name: t.daten.name, form: t.daten.form, basis: t.basis, basisQuat: t.basisQuat, versatz: new THREE.Vector3().fromArray(offs[i]) }));
    const o = neuesObjekt('modell', obj, bau.halb.clone(), { dichte: 250 }, {
      name: pr.modell.name,
      modell: { serverId: info.id ?? null, teile, zerlegt: 0, ziel: 0, anim: null, groesse: bau.groesse, zerlegbar: teile.length > 1, anhebung: null },
    });
    setzeLabel(o, pr.modell.name, teile.length + ' TEILE');
    aktuellesModell = o;
    log('info', 'Modell geladen', { name: pr.modell.name, id: info.id, teile: teile.length, auf: flaeche || 'frei' });
    return { ok: true, id: o.id, serverId: o.modell.serverId, name: pr.modell.name, teile: teile.length, fehler: pr.fehler };
  }

  // ---------- GLB ----------
  async function ladeGlb(buf, info = {}) {
    let gltf;
    try { gltf = await new Promise((ok, err) => loader.parse(buf, '', ok, err)); }
    catch (e) { const msg = e && e.message ? e.message : String(e); log('error', 'GLB kaputt: ' + msg, { id: info.id }); return { ok: false, fehler: [msg] }; }
    if (info.id !== undefined && info.id !== null) { const alt = liste.find((o) => o.modell && String(o.modell.serverId) === String(info.id)); if (alt) entferne(alt); }
    const roh = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!roh) return { ok: false, fehler: ['GLB ohne Szene'] };
    const inhalt = new THREE.Group(); inhalt.add(roh);
    inhalt.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inhalt);
    if (box.isEmpty()) return { ok: false, fehler: ['GLB leer'] };
    const ausd = box.getSize(new THREE.Vector3()), mitte = box.getCenter(new THREE.Vector3());
    const groesste = Math.max(ausd.x, ausd.y, ausd.z, 1e-6);
    const zielM = Math.min(Number(info.skala_m) > 0 ? Number(info.skala_m) : 0.3, MAX_GLB_GROESSE);
    const s = zielM / groesste;
    inhalt.scale.setScalar(s);
    inhalt.position.set(-mitte.x * s, -box.min.y * s, -mitte.z * s);
    const halb = ausd.clone().multiplyScalar(s / 2);
    const gruppe = new THREE.Group(); gruppe.add(inhalt); gruppe.position.y = -halb.y;
    const obj = new THREE.Group(); obj.name = 'glb'; obj.add(gruppe);
    obj.updateMatrixWorld(true);
    // Teile = Mesh-Knoten (mehrere Primitive eines Knotens = ein Teil)
    const knoten = new Set();
    roh.traverse((x) => { if (x.isMesh) knoten.add(x.parent && x.parent !== roh && x.parent.isGroup && x.parent.children.every((c) => c.isMesh) ? x.parent : x); });
    const tl = [...knoten];
    let teile = [];
    if (tl.length > 1 && tl.length <= 150) {
      const invInhalt = new THREE.Matrix4().copy(inhalt.matrixWorld).invert();
      const mitten = tl.map((t) => new THREE.Box3().setFromObject(t).getCenter(new THREE.Vector3()).applyMatrix4(invInhalt));
      const mitteM = new THREE.Box3().setFromObject(roh).getCenter(new THREE.Vector3()).applyMatrix4(invInhalt);
      const offs = berechneExplosion(mitten.map((m) => ({ mitte: m.toArray(), gruppe: null, explosion: null })), mitteM.toArray(), groesste);
      teile = tl.map((t, i) => {
        // Versatz (Modell-Raum) in den Raum des Eltern-Knotens umrechnen
        const M = new THREE.Matrix4().copy(t.parent.matrixWorld).invert().multiply(inhalt.matrixWorld);
        const a = mitten[i].clone().applyMatrix4(M), b = mitten[i].clone().add(new THREE.Vector3().fromArray(offs[i])).applyMatrix4(M);
        return { mesh: t, name: t.name || 'Teil ' + (i + 1), form: 'glb', basis: t.position.clone(), basisQuat: t.quaternion.clone(), versatz: b.sub(a) };
      });
    }
    const { pos, flaeche } = freiePosition(0.5, halb);
    obj.position.copy(pos); zuLias(obj);
    const o = neuesObjekt('glb', obj, halb.clone(), { dichte: 300 }, {
      name: info.name || info.id || 'Modell',
      modell: { serverId: info.id ?? null, teile, zerlegt: 0, ziel: 0, anim: null, groesse: zielM, zerlegbar: teile.length > 1, anhebung: null, lizenz: info.lizenz || '', autor: info.autor || '' },
    });
    const ccby = /cc[\s-]?by/i.test(info.lizenz || '') && !/cc0/i.test(info.lizenz || '');
    setzeLabel(o, o.name, ccby ? `${(info.lizenz || 'CC BY').replace(/\s*\(.*$/, '')} · ${info.autor || ''}`.slice(0, 60) : (teile.length > 1 ? teile.length + ' TEILE' : ''));
    aktuellesModell = o;
    log('info', 'GLB geladen', { id: info.id, name: o.name, teile: teile.length, skala: +s.toFixed(4), groesse_m: +zielM.toFixed(2), auf: flaeche || 'frei' });
    return { ok: true, id: o.id, serverId: info.id ?? null, name: o.name, teile: teile.length };
  }

  // ---------- Papierkugel ----------
  function papierkugel(pos, radius = 0.04, gruppe = null) {
    const obj = gruppe || erstellePapierkugel(radius);
    obj.position.copy(pos);
    const o = neuesObjekt('papier', obj, { form: 'kugel', radius }, { dichte: 60, reibung: 0.7, abprall: 0.35, rollwiderstand: 0.08 }, { name: 'Papierkugel' });
    return o;
  }

  // ---------- Suchen / Entfernen ----------
  const teile = new Map(); // id '<modell>#<i>' → Teil-Stellvertreter (für greifen.js)
  function teilVon(o, i) {
    const id = o.id + '#' + i;
    let p = teile.get(id);
    if (!p || p.modell !== o) { p = { id, art: 'teil', modell: o, index: i, teil: o.modell.teile[i], obj: o.modell.teile[i].mesh, name: o.modell.teile[i].name, k: null, gehalten: false }; teile.set(id, p); }
    return p;
  }
  const finde = (id) => {
    if (typeof id === 'string' && id.includes('#')) {
      const [mid, i] = id.split('#'); const o = liste.find((x) => x.id === mid);
      return o && o.modell && o.modell.teile[+i] ? teilVon(o, +i) : null;
    }
    return liste.find((o) => o.id === id) || null;
  };
  const teileLoslassen = (o) => { for (const p of teile.values()) if (p.modell === o) p.gehalten = false; };
  function findeModell(id) {
    const istM = (o) => !!o.modell;
    if (id === undefined || id === null) return aktuellesModell && liste.includes(aktuellesModell) ? aktuellesModell : [...liste].reverse().find(istM) || null;
    return liste.find((o) => istM(o) && (o.id === id || String(o.modell.serverId) === String(id))) || null;
  }
  const letztes = () => findeModell() || [...liste].reverse().find((o) => o.art === 'wuerfel') || null;

  function entsorge(o) {
    o.obj.removeFromParent();
    o.schatten.objekt.removeFromParent();
    if (o.label) { o.label.objekt.removeFromParent(); o.label.dispose(); }
    if (o.teilLabels) for (const l of o.teilLabels) { l.objekt.removeFromParent(); l.dispose(); }
    o.obj.traverse((x) => { if (x.geometry) x.geometry.dispose(); });
  }
  function entferne(o, { effekt = false } = {}) {
    const i = liste.indexOf(o); if (i < 0) return;
    for (const [id, p] of [...teile]) if (p.modell === o) teile.delete(id);
    liste.splice(i, 1);
    physik.entferne(o.k);
    if (aktuellesModell === o) aktuellesModell = null;
    for (const u of [...uebergaenge]) if (u.obj === o.obj) uebergaenge.delete(u);
    if (effekt) {
      o.obj.getWorldPosition(tmp);
      if (partikel) partikel.emit(tmp, 40, { art: 'staub', geschw: 0.35, leben: 0.9 });
      macheHolo(o.obj); blendeAus(o.obj, 0.35, () => entsorge(o));
      if (o.label) o.label.setzeSicht(0);
      o.schatten.objekt.visible = false;
    } else entsorge(o);
    log('info', 'Entfernt', { id: o.id, art: o.art, effekt });
  }
  function allesWeg() { for (const o of [...liste]) entferne(o); }

  // ---------- Holo ↔ echt ----------
  function zuHolo(o, dauer = 0.45) {
    if (o.zustand === 'holo' && !o.uebergang) return;
    o.zustand = 'holo';
    starteUebergang(o, 'holo', dauer);
  }
  function zuEcht(o) {
    if (o.zustand === 'echt' || o.gehalten || o.flug || (o.modell && o.modell.ziel === 1) || knuellt(o)) return;
    o.zustand = 'echt';
    starteUebergang(o, 'echt', 0.7);
  }
  function starteUebergang(o, zu, dauer) {
    if (o.uebergang) uebergaenge.delete(o.uebergang);
    const ue = materialisiere(o.obj, { zu, dauer, partikel, klang, beiFertig: () => { if (o.uebergang === ue) o.uebergang = null; } });
    ue.obj = o.obj; o.uebergang = ue;
    uebergaenge.add(ue);
  }
  physik.onRuhe((k) => { const o = liste.find((x) => x.k === k); if (o) zuEcht(o); });

  // ---------- Halten (von greifen.js / Force-Pull) ----------
  const tmpQ = new THREE.Quaternion();
  function haltStart(o) {
    if (o.art === 'teil') { o.gehalten = true; return; }
    o.gehalten = true; o.flug = null;
    if (o.modell && o.modell.anhebung) o.modell.anhebung = null;
    physik.halten(o.k);
    zuHolo(o);
    if (o.modell) aktuellesModell = o;
  }
  function haltZiel(o, p, q, skala) {
    if (o.art === 'teil') {
      // Weltpose → lokale Pose im Eltern-Knoten des Teils (Modell-Gruppe, ggf. skaliert)
      const eltern = o.obj.parent; if (!eltern) return;
      eltern.updateMatrixWorld(true);
      o.obj.position.copy(eltern.worldToLocal(tmp2.copy(p)));
      if (q) o.obj.quaternion.copy(eltern.getWorldQuaternion(tmpQ).invert().multiply(q));
      return;
    }
    o.obj.position.copy(p); if (q) o.obj.quaternion.copy(q);
    if (skala !== undefined && Math.abs(skala - o.skala) > 1e-5) { o.skala = skala; o.obj.scale.setScalar(skala); }
    physik.setzeZiel(o.k, p, q);
  }
  function haltEnde(o, v, w) {
    o.gehalten = false;
    if (o.art === 'teil') return; // Teil bleibt in der Explosionsansicht schweben
    if (Math.abs(o.k.halb.x - o.halbBasis.x * o.skala) > 1e-4) {
      physik.neueGroesse(o.k, o.form.form === 'kugel' ? { form: 'kugel', radius: o.halbBasis.x * o.skala } : o.halbBasis.clone().multiplyScalar(o.skala));
      o.schatten.objekt.removeFromParent(); o.schatten = erstelleSchatten({ radius: Math.max(o.halbBasis.x, o.halbBasis.z) * o.skala }); szene.add(o.schatten.objekt);
    }
    if (o.modell && o.modell.ziel === 1) { physik.setzeKinematisch(o.k, true); return; } // zerlegt: bleibt schweben
    physik.wirf(o.k, v, w);
  }
  // Force-Pull / Herbeirufen: schwebt kinematisch zum Ziel (ohne greifen.js)
  function fliege(o, art, seite) {
    if (o.gehalten) return false;
    o.flug = { art, seite, phase: 'flug', t: 0, ohneHand: 0 };
    physik.halten(o.k); o.k.gehalten = true;
    zuHolo(o, 0.3);
    if (partikel) partikel.emit(o.obj.position, 14, { art: 'funke' });
    return true;
  }
  function flugZiel(o, p, dt) {
    const f = 1 - Math.exp(-dt * (o.flug.phase === 'flug' ? 7 : 18));
    tmp2.copy(o.obj.position).lerp(p, f);
    o.obj.position.copy(tmp2);
    physik.setzeZiel(o.k, tmp2, o.obj.quaternion);
    if (o.obj.position.distanceTo(p) < 0.03) o.flug.phase = 'schwebt';
  }
  function flugEnde(o) {
    if (!o.flug) return;
    o.flug = null; o.k.gehalten = false;
    if (o.modell && o.modell.ziel === 1) { physik.setzeKinematisch(o.k, true); return; }
    physik.wirf(o.k);
  }

  // ---------- Greifbar-Format für hand/greifen.js ----------
  const posen = new Map();
  function greifbar(o) {
    let g = posen.get(o);
    if (!g) {
      g = {
        id: o.id, o,
        pose: () => ({ p: o.obj.position, q: o.obj.quaternion }),
        get skala() { return o.skala; }, basisSkala: 1,
        get zerlegt() { return !!(o.modell && o.modell.zerlegt > 0.5); },
        get zerlegbar() { return !!(o.modell && o.modell.zerlegbar); },
        greifRadius(punkt) {
          if (o.modell && o.modell.zerlegt > 0.5) {
            let d = Infinity;
            for (const t of o.modell.teile) { bx.setFromObject(t.mesh); d = Math.min(d, bx.distanceToPoint(punkt)); }
            return d;
          }
          o.obj.updateMatrixWorld(true);
          tmp.copy(punkt); o.obj.worldToLocal(tmp);
          if (o.form.form === 'kugel') return Math.max(0, tmp.length() - o.halbBasis.x) * o.skala;
          return o.lokalBox.distanceToPoint(tmp) * o.skala;
        },
      };
      posen.set(o, g);
    }
    return g;
  }
  // Einzelteil im Greif-Format: Weltpose des Teil-Meshes, Abstand zur Welt-Bounding-Box
  const teilPosen = new Map();
  function greifbarTeil(o, i) {
    const p = teilVon(o, i);
    let g = teilPosen.get(p);
    if (!g) {
      const wp = new THREE.Vector3(), wq = new THREE.Quaternion(), tb = new THREE.Box3();
      g = {
        id: p.id, o: p, gruppe: o.id, skala: 1, basisSkala: 1, zerlegt: false, zerlegbar: false,
        pose: () => { p.obj.updateWorldMatrix(true, false); return { p: p.obj.getWorldPosition(wp), q: p.obj.getWorldQuaternion(wq) }; },
        greifRadius: (punkt) => tb.setFromObject(p.obj).distanceToPoint(punkt),
      };
      teilPosen.set(p, g);
    }
    return g;
  }
  const fertigZerlegt = (o) => !!(o.modell && o.modell.ziel === 1 && !o.modell.anim && o.modell.zerlegt >= 1 && !o.gehalten && !o.flug);
  function greifbare() {
    const r = [];
    for (const o of liste) {
      if (knuellt(o)) continue;
      if (fertigZerlegt(o)) { for (let i = 0; i < o.modell.teile.length; i++) r.push(greifbarTeil(o, i)); }
      else r.push(greifbar(o));
    }
    return r;
  }

  // Strahl gegen Kugel-Hüllen (Controller, Force-Pull-Ziel)
  const ray = new THREE.Ray(), kugel = new THREE.Sphere();
  function strahlTreffer(ursprung, richtung, max = 5, ausser = null) {
    ray.set(ursprung, richtung);
    let best = null, bestD = max;
    for (const o of liste) {
      if (o === ausser || o.gehalten || knuellt(o)) continue;
      kugel.center.copy(o.obj.position); kugel.radius = Math.max(0.05, o.halbBasis.length() * o.skala * 0.9);
      const p = ray.intersectSphere(kugel, tmp);
      if (!p) continue;
      const d = p.distanceTo(ursprung);
      if (d < bestD) { best = o; bestD = d; }
    }
    return best;
  }

  // Kegel statt dünnem Strahl (Force-Pull): Objekt mit dem kleinsten Winkel zur Richtung, höchstens maxWinkel (rad),
  // Abstand zwischen minAbstand und max. Eine echte Hand zielt nur auf ±5–10° genau – ein 6-cm-Strahl träfe in 2 m nie.
  function kegelTreffer(ursprung, richtung, maxWinkel, max = 5, minAbstand = 0) {
    let best = null, bestW = maxWinkel;
    for (const o of liste) {
      if (o.gehalten || o.flug || knuellt(o)) continue;
      // nur Objekte, die (fast) still liegen/schweben – ein gerade geworfenes Objekt kommt nicht von selbst zurück
      if (o.k && o.k.body.isDynamic() && !o.k.body.isSleeping()) { const v = o.k.body.linvel(); if (Math.hypot(v.x, v.y, v.z) > 0.15) continue; }
      tmp.subVectors(o.obj.position, ursprung);
      const d = tmp.length();
      if (d < minAbstand || d > max || d < 1e-6) continue;
      // Winkel zur Objektmitte, abzüglich des Winkelradius des Objekts
      const w = Math.acos(Math.max(-1, Math.min(1, tmp.dot(richtung) / d))) - Math.atan2(Math.max(0.04, o.halbBasis.length() * o.skala * 0.9), d);
      if (w < bestW) { best = o; bestW = w; }
    }
    return best;
  }

  // ---------- Zerlegen ----------
  function zerlegen(id, an = true) {
    const o = typeof id === 'object' && id ? id : findeModell(id);
    if (!o || !o.modell) { log('warn', 'Zerlegen: kein Modell'); return false; }
    const M = o.modell;
    if (!M.zerlegbar) { log('info', 'Zerlegen: Modell hat nur ein Teil', { id: o.id }); return false; }
    if (an && M.ziel === 1) return true;
    if (!an && M.ziel === 0 && !M.anim) return true;
    M.ziel = an ? 1 : 0;
    if (!an) teileLoslassen(o);
    if (an) {
      zuHolo(o);
      if (!o.gehalten && !o.flug) {
        physik.setzeKinematisch(o.k, true);
        M.anhebung = { von: o.obj.position.clone(), nach: o.obj.position.clone().add(new THREE.Vector3(0, M.groesse * o.skala * 0.45, 0)), t: 0 };
      }
      if (!o.teilLabels && M.teile.length <= MAX_LABEL_TEILE) {
        o.teilLabels = M.teile.map((t) => { const l = erstelleHudText(t.name, { hoehe: 0.008, ziel: t.mesh }); l.setzeSicht(0); szene.add(l.objekt); return l; });
      }
    }
    M.anim = { t: 0, dauer: 0.9, start: M.teile.map((t) => ({ p: t.mesh.position.clone(), q: t.mesh.quaternion.clone() })) };
    aktuellesModell = o;
    if (klang) klang.materialisieren(an ? 'holo' : 'echt');
    log('info', an ? 'Zerlegen' : 'Zusammensetzen', { modell: o.name, teile: M.teile.length });
    return true;
  }
  function animiereZerlegen(o, dt) {
    const M = o.modell;
    if (M.anhebung && !o.gehalten && !o.flug) {
      M.anhebung.t = Math.min(1, M.anhebung.t + dt / 0.6);
      o.obj.position.lerpVectors(M.anhebung.von, M.anhebung.nach, ease(M.anhebung.t));
      physik.setzePose(o.k, o.obj.position, o.obj.quaternion);
      if (M.anhebung.t >= 1) M.anhebung = null;
    }
    if (!M.anim) return;
    M.anim.t = Math.min(1, M.anim.t + dt / M.anim.dauer);
    const e = ease(M.anim.t);
    M.teile.forEach((t, i) => {
      const s = M.anim.start[i];
      if (M.ziel === 1) { tmp.copy(t.basis).add(t.versatz); t.mesh.position.lerpVectors(s.p, tmp, e); }
      else { t.mesh.position.lerpVectors(s.p, t.basis, e); t.mesh.quaternion.slerpQuaternions(s.q, t.basisQuat, e); }
    });
    M.zerlegt = M.ziel === 1 ? e : 1 - e;
    if (M.anim.t >= 1) {
      M.anim = null; M.zerlegt = M.ziel;
      if (M.ziel === 0 && !o.gehalten && !o.flug) physik.setzeKinematisch(o.k, false); // fällt → ruht → materialisiert
    }
  }

  // ---------- Knüllen ----------
  const knuellt = (o) => [...knuell].some((x) => x.o === o);
  function knuellen(o, beiFertig) {
    if (!o || knuellt(o)) return false;
    if (o.modell && o.modell.zerlegt > 0) { for (const t of o.modell.teile) { t.mesh.position.copy(t.basis); t.mesh.quaternion.copy(t.basisQuat); } o.modell.zerlegt = 0; o.modell.ziel = 0; o.modell.anim = null; }
    if (o.teilLabels) o.teilLabels.forEach((l) => l.setzeSicht(0));
    zuHolo(o, 0.2);
    if (o.uebergang) { o.uebergang.abbrechen(); o.uebergang = null; }
    const kn = erstelleKnueller(o.obj, { radius: 0.04 });
    knuell.add({ o, kn, t: 0, beiFertig });
    if (klang) klang.materialisieren('holo');
    log('info', 'Knüllen', { id: o.id });
    return true;
  }
  function knuellUpdate(dt) {
    for (const e of [...knuell]) {
      e.t += dt;
      const f = Math.min(1, e.t / 0.45);
      e.kn.setzeFortschritt(f * f * (3 - 2 * f));
      if (f >= 1) {
        knuell.delete(e);
        const { objekt, radius } = e.kn.fertig();
        const pos = objekt.position.clone();
        objekt.removeFromParent();
        entferne(e.o);
        const ball = papierkugel(pos, radius, objekt);
        if (partikel) partikel.emit(pos, 20, { art: 'funke', geschw: 0.3 });
        try { e.beiFertig && e.beiFertig(ball); } catch (x) { log('warn', 'Knüllen-Callback: ' + x.message); }
      }
    }
  }

  // ---------- Pro Frame ----------
  function update(dt, zeit, kamera) {
    knuellUpdate(dt);
    for (const u of [...uebergaenge]) if (!u.update(dt)) uebergaenge.delete(u);
    for (const o of liste) {
      if (o.modell) animiereZerlegen(o, dt);
      // Kontaktschatten: Fläche darunter (alle 6 Frames neu suchen)
      if (++o.schattenZaehler % 6 === 1) {
        const hit = physik.strahl(tmp.copy(o.obj.position), unten, 3);
        o.schattenY = hit ? hit.punkt.y : null;
      }
      const r = Math.max(o.halbBasis.x, o.halbBasis.z) * o.skala;
      o.schatten.update(dt, { p: o.obj.position, flaecheY: o.schattenY, radius: r, holo: o.zustand === 'holo' ? 1 : 0, unterkante: o.obj.position.y - o.halbBasis.y * o.skala });
      // Labels: sichtbar, solange Holo (gehalten/schwebend/zerlegt); Teil-Labels nur zerlegt
      if (o.label) {
        const sicht = o.zustand === 'holo' && !knuellt(o) ? 1 : 0;
        o.label.setzeSicht(sicht);
        if (sicht) {
          o.label.objekt.position.copy(o.obj.position);
          o.label.objekt.position.y += o.halbBasis.y * o.skala + 0.05;
          o.label.objekt.position.x += 0.05;
          o.label.update(kamera);
        }
      }
      if (o.teilLabels) {
        const sicht = o.modell.zerlegt > 0.8 ? 1 : 0;
        o.modell.teile.forEach((t, i) => {
          const l = o.teilLabels[i]; l.setzeSicht(sicht);
          if (sicht) { bx.setFromObject(t.mesh); bx.getCenter(l.objekt.position); l.objekt.position.y = bx.max.y + 0.025; l.objekt.position.x += 0.02; l.update(kamera); }
        });
      }
    }
  }

  function status() {
    return liste.map((o) => ({
      id: o.id, art: o.art, name: o.name, pos: r3(o.obj.position), skala: +o.skala.toFixed(3), zustand: o.zustand,
      gehalten: o.gehalten, flug: o.flug ? o.flug.art + ':' + o.flug.phase : null, ruht: o.k.body.isSleeping(), knuellt: knuellt(o),
      ...(o.modell ? { serverId: o.modell.serverId, zerlegt: +o.modell.zerlegt.toFixed(2), zerlegbar: o.modell.zerlegbar, lizenz: o.modell.lizenz,
        teile: o.modell.teile.map((t, i) => ({ name: t.name, form: t.form, pos: r3(t.mesh.getWorldPosition(new THREE.Vector3())), mitte: r3(bx.setFromObject(t.mesh).getCenter(new THREE.Vector3())), gehalten: !!(teile.get(o.id + '#' + i) || {}).gehalten })) } : {}),
    }));
  }

  return {
    liste, neuerWuerfel, ladeModell, ladeGlb, papierkugel, entferne, allesWeg, finde, findeModell, letztes,
    zerlegen, knuellen, greifbare, haltStart, haltZiel, haltEnde, fliege, flugZiel, flugEnde, strahlTreffer, kegelTreffer, zuHolo, zuEcht,
    update, status, vorLias,
  };
}
