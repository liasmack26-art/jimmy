/**
 * Wand-Fenster (D2, Auftrag Punkt 12): Tagesplan / Todos / Wetter als Hologramm-Fenster an der echten Wand.
 * Lias zeichnet mit dem Finger ein Rechteck an die Wand → `passeRechteckEin` → `erstelleFenster`.
 * Danach: Pinch auf den Rahmen = verschieben, Pinch auf eine Ecke = Größe ziehen. Schließen = knüllen (F, knuellen.js).
 *
 * Öffentliche API
 *   passeRechteckEin(punkte:Vector3[], ebene?, opt?) → {mitte, normal, rechts, oben, breite, hoehe} | null
 *       ebene: {punkt:Vector3, normal:Vector3} | {pose:{p,q}} (WebXR-Plane, Normale = +Y) | weglassen (PCA aus den Punkten)
 *       opt: {betrachter?:Vector3 (Normale zeigt zu ihm), maxAbstand=0.15, minBreite=0.20, minHoehe=0.15, abhebung=0.006}
 *       Wand (Normale waagrecht): Rechteck bleibt aufrecht (oben = Welt-y). Liegende Fläche: Hauptachse per PCA.
 *   ebeneAusPunkten(punkte) → {punkt, normal} (PCA)     ebeneAusPose({p,q}) → {punkt, normal}
 *   erstelleFenster({inhalt:'tag'|'todos'|'wetter', daten, rechteck, stil?, id?, anker?, jetzt?:()=>Date}) → fenster
 *     fenster.objekt (Group) · .inhalt · .rechteck · .id · .anker
 *     fenster.setzeDaten(daten) · setzeInhalt(inhalt, daten?) · setzeRechteck(r)
 *     fenster.treffer(punkt) → {art:'ecke', index:0..3} | {art:'rahmen'} | {art:'innen'} | null   (Ecken 0=links-unten,1=rechts-unten,2=rechts-oben,3=links-oben)
 *     fenster.startZiehen(punkt, art?) → bool · ziehe(punkt) · endeZiehen() · setzeHover(art|null)
 *     fenster.serialisiere() → JSON {version, id, inhalt, mitte, normal, oben, breite, hoehe, anker}
 *     fenster.schliesse() (blendet aus, .geschlossen) · update(dt, zeit) · dispose()
 *   ausDaten(json, opt) → fenster (Gegenstück zu serialisiere; opt wie erstelleFenster, z. B. {daten, stil})
 *   zeichneInhalt(ctx2d, W, H, inhalt, daten, jetzt:Date)  (rein, testbar mit Fake-Kontext)
 *   Datenformate: tag = GET /api/day/{date} ({date, blocks[], current_block_id, current_progress, minutes_left}),
 *                 todos = GET /api/todos (Liste), wetter = GET /api/weather (API.md 3, 4, 18).
 *
 * Beispiel (F):
 *   const r = passeRechteckEin(fingerPunkte, ebeneAusPose(wandPose), { betrachter: kopf.p });
 *   if (r) { const f = erstelleFenster({ inhalt: 'tag', daten: await api.get('/api/day/' + heute), rechteck: r });
 *            szene.add(f.objekt); localStorage.setItem('jimmy-fenster', JSON.stringify([f.serialisiere()])); }
 *   // Bedienung: bei pinchStart rechts: if (f.treffer(p)) f.startZiehen(p); pro Frame f.ziehe(p); bei pinchEnde f.endeZiehen();
 */
import * as THREE from 'three';
import { mitStil, FARBE, hudText, rundRechteck, scanlines, eckKlammern } from './stil.js';

const OBEN = new THREE.Vector3(0, 1, 0);
const PX = 900; // Canvas-Pixel pro Meter
const MAXPX = 2048;

// ---------- Geometrie ----------
const v3 = (a) => (a && a.isVector3 ? a.clone() : new THREE.Vector3(a[0], a[1], a[2]));

export function ebeneAusPose(pose) {
  const p = v3(pose.p);
  const q = pose.q && pose.q.isQuaternion ? pose.q : new THREE.Quaternion(...pose.q);
  return { punkt: p, normal: new THREE.Vector3(0, 1, 0).applyQuaternion(q).normalize() };
}

/** Symmetrische 3×3-Eigenzerlegung (Jacobi). m = [[a,b,c],[b,d,e],[c,e,f]] → {werte[3], vektoren[3] (Spalten als Vector3)} */
function eigen3(m) {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 50; it++) {
    let p = 0, q = 1, max = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > max) { p = 0; q = 2; max = Math.abs(a[0][2]); }
    if (Math.abs(a[1][2]) > max) { p = 1; q = 2; max = Math.abs(a[1][2]); }
    if (max < 1e-12) break;
    const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
    const cs = Math.cos(th), sn = Math.sin(th);
    for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = cs * akp - sn * akq; a[k][q] = sn * akp + cs * akq; }
    for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = cs * apk - sn * aqk; a[q][k] = sn * apk + cs * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = cs * vkp - sn * vkq; v[k][q] = sn * vkp + cs * vkq; }
  }
  return { werte: [a[0][0], a[1][1], a[2][2]], vektoren: [0, 1, 2].map((i) => new THREE.Vector3(v[0][i], v[1][i], v[2][i])) };
}
function kovarianz(punkte, mitte) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of punkte) {
    const d = [p.x - mitte.x, p.y - mitte.y, p.z - mitte.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  return m;
}
const schwerpunkt = (punkte) => punkte.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / punkte.length);

export function ebeneAusPunkten(punkte) {
  const ps = punkte.map(v3);
  if (ps.length < 3) return null;
  const c = schwerpunkt(ps);
  const { werte, vektoren } = eigen3(kovarianz(ps, c));
  let iMin = 0; for (let i = 1; i < 3; i++) if (werte[i] < werte[iMin]) iMin = i;
  return { punkt: c, normal: vektoren[iMin].normalize() };
}

export function passeRechteckEin(punkte, ebene, opt = {}) {
  const ps0 = (punkte || []).map(v3);
  if (ps0.length < 3) return null;
  if (ebene && ebene.pose) ebene = ebeneAusPose(ebene.pose);
  if (!ebene) ebene = ebeneAusPunkten(ps0);
  if (!ebene) return null;
  const n = ebene.normal.clone().normalize();
  const maxAbstand = opt.maxAbstand ?? 0.15;
  const ps = ps0.filter((p) => Math.abs(p.clone().sub(ebene.punkt).dot(n)) <= maxAbstand);
  if (ps.length < 3) return null;
  if (opt.betrachter) { const zu = v3(opt.betrachter).sub(ebene.punkt); if (zu.dot(n) < 0) n.negate(); }
  // Achsen in der Ebene
  let oben;
  if (Math.abs(n.dot(OBEN)) < 0.9) oben = OBEN.clone().addScaledVector(n, -n.dot(OBEN)).normalize();
  else {
    // liegende Fläche: Hauptachse der Punkte (PCA in der Ebene)
    const proj = ps.map((p) => p.clone().addScaledVector(n, -p.clone().sub(ebene.punkt).dot(n)));
    const c = schwerpunkt(proj);
    const { werte, vektoren } = eigen3(kovarianz(proj, c));
    let iMax = 0; for (let i = 1; i < 3; i++) if (werte[i] > werte[iMax]) iMax = i;
    const haupt = vektoren[iMax].addScaledVector(n, -vektoren[iMax].dot(n)).normalize();
    oben = new THREE.Vector3().crossVectors(n, haupt).normalize(); // haupt = rechts
    if (opt.betrachter) { const zu = v3(opt.betrachter).sub(c); zu.addScaledVector(n, -zu.dot(n)); if (zu.lengthSq() > 1e-6 && oben.dot(zu) > 0) oben.negate(); }
  }
  const rechts = new THREE.Vector3().crossVectors(oben, n).normalize();
  // Bounding-Rect in Ebenen-Koordinaten
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  const d = new THREE.Vector3();
  for (const p of ps) {
    d.copy(p).sub(ebene.punkt);
    const u = d.dot(rechts), w = d.dot(oben);
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w);
  }
  const breite = THREE.MathUtils.clamp(u1 - u0, opt.minBreite ?? 0.2, opt.maxBreite ?? 4);
  const hoehe = THREE.MathUtils.clamp(w1 - w0, opt.minHoehe ?? 0.15, opt.maxHoehe ?? 3);
  const mitte = ebene.punkt.clone().addScaledVector(rechts, (u0 + u1) / 2).addScaledVector(oben, (w0 + w1) / 2).addScaledVector(n, opt.abhebung ?? 0.006);
  return { mitte, normal: n, rechts, oben, breite, hoehe };
}

// ---------- Inhalt zeichnen ----------
const TAGE = ['SO', 'MO', 'DI', 'MI', 'DO', 'FR', 'SA'];
const TITEL = { tag: 'TAGESPLAN', todos: 'TODOS', wetter: 'WETTER' };
const KAT_FARBE = { schule: '#7fd8ff', schlafen: '#4a7da0', sport: '#9cffd8', essen: '#ffd59c', projekte: '#c49cff', freizeit: '#9ce0ff', lernen: '#ffb347' };
const z2 = (n) => String(n).padStart(2, '0');
const datumText = (d) => `${TAGE[d.getDay()]} ${z2(d.getDate())}.${z2(d.getMonth() + 1)}.`;
const isoTag = (d) => `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`;

export function zeichneInhalt(c, W, H, inhalt, daten, jetzt = new Date()) {
  const s = Math.min(W, H * 1.4) / 900; // Skalierung der Schrift
  c.clearRect(0, 0, W, H);
  // Grund
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(26,111,160,.30)'); g.addColorStop(1, 'rgba(26,111,160,.12)');
  c.fillStyle = g; rundRechteck(c, 4, 4, W - 8, H - 8, 18 * s); c.fill();
  scanlines(c, 0, 0, W, H, Math.max(3, Math.round(5 * s)), 0.045);
  c.strokeStyle = 'rgba(127,216,255,.30)'; c.lineWidth = 2; rundRechteck(c, 4, 4, W - 8, H - 8, 18 * s); c.stroke();
  eckKlammern(c, 10, 10, W - 20, H - 20, 46 * s, FARBE.haupt, Math.max(2, 4 * s));
  // Titelzeile
  const kopf = 92 * s, rand = 40 * s;
  hudText(c, TITEL[inhalt] || String(inhalt), rand, 52 * s, { px: 40 * s, gewicht: 700, glow: 14, sperr: 0.3 });
  hudText(c, `${datumText(jetzt)}  ${z2(jetzt.getHours())}:${z2(jetzt.getMinutes())}`, W - rand, 52 * s, { px: 26 * s, rechts: true, farbe: 'rgba(127,216,255,.8)', sperr: 0.2 });
  c.fillStyle = 'rgba(127,216,255,.5)'; c.fillRect(rand, kopf, W - 2 * rand, 2);
  for (let x = rand; x < W - rand; x += 24 * s) c.fillRect(x, kopf + 4, 1, 6 * s);
  c.fillStyle = FARBE.haupt; c.fillRect(rand, kopf - 1, 120 * s, 4);
  const bereich = { x: rand, y: kopf + 26 * s, b: W - 2 * rand, h: H - kopf - 26 * s - rand, s };
  if (daten == null) return leer(c, bereich, 'LADE DATEN …');
  if (daten && daten.ok === false) return leer(c, bereich, daten.detail || 'KEINE DATEN');
  if (inhalt === 'tag') zeichneTag(c, bereich, daten, jetzt);
  else if (inhalt === 'todos') zeichneTodos(c, bereich, daten, jetzt);
  else if (inhalt === 'wetter') zeichneWetter(c, bereich, daten);
  else leer(c, bereich, 'UNBEKANNT');
}

function leer(c, b, text) {
  hudText(c, text, b.x + b.b / 2, b.y + b.h / 2, { px: 30 * b.s, mitte: true, farbe: 'rgba(127,216,255,.7)', sperr: 0.3 });
}

function zeichneTag(c, b, daten, jetzt) {
  const bloecke = (Array.isArray(daten) ? daten : daten.blocks || []).slice().sort((x, y) => String(x.start).localeCompare(String(y.start)));
  if (!bloecke.length) return leer(c, b, 'HEUTE NICHTS GEPLANT');
  const s = b.s, zh = 64 * s;
  const n = Math.max(1, Math.floor(b.h / zh));
  const jetztHM = `${z2(jetzt.getHours())}:${z2(jetzt.getMinutes())}`;
  let aktIdx = bloecke.findIndex((x) => x.id === daten.current_block_id);
  if (aktIdx < 0) aktIdx = bloecke.findIndex((x) => x.start <= jetztHM && jetztHM < x.end);
  // Fenster um den aktuellen Block (1 davor)
  let start = Math.max(0, (aktIdx < 0 ? bloecke.findIndex((x) => x.start > jetztHM) : aktIdx) - 1);
  if (start < 0) start = 0;
  start = Math.min(start, Math.max(0, bloecke.length - n));
  const sicht = bloecke.slice(start, start + n);
  // Zeitstrahl links
  const xl = b.x + 150 * s;
  c.fillStyle = 'rgba(127,216,255,.25)'; c.fillRect(xl, b.y, 2, sicht.length * zh - 10 * s);
  sicht.forEach((bl, i) => {
    const y = b.y + i * zh + zh / 2 - 6 * s;
    const akt = bloecke.indexOf(bl) === aktIdx;
    const farbe = KAT_FARBE[bl.category] || FARBE.haupt;
    const alpha = bl.done && !akt ? 0.45 : 1;
    c.globalAlpha = alpha;
    if (akt) {
      c.fillStyle = 'rgba(127,216,255,.13)'; rundRechteck(c, b.x - 12 * s, y - zh / 2 + 4 * s, b.b + 24 * s, zh - 8 * s, 8 * s); c.fill();
      c.strokeStyle = FARBE.haupt; c.lineWidth = 2; c.stroke();
    }
    hudText(c, bl.start || '', b.x, y - 9 * s, { px: 24 * s, farbe: akt ? FARBE.hell : 'rgba(223,246,255,.8)', gewicht: 600, sperr: 0.08 });
    hudText(c, bl.end || '', b.x, y + 15 * s, { px: 18 * s, farbe: 'rgba(127,216,255,.6)', sperr: 0.08 });
    // Knoten
    c.fillStyle = farbe; c.shadowColor = farbe; c.shadowBlur = akt ? 14 : 4;
    c.beginPath(); c.arc(xl + 1, y, (akt ? 8 : 5) * s, 0, Math.PI * 2); c.fill(); c.shadowBlur = 0;
    const tx = xl + 30 * s;
    hudText(c, (bl.done ? '✓ ' : '') + (bl.title || ''), tx, y - (bl.note ? 9 * s : 0), { px: (akt ? 30 : 27) * s, gewicht: akt ? 700 : 500, glow: akt ? 10 : 0, max: b.b - (tx - b.x) - (akt ? 250 * s : 20 * s), sperr: 0.1 });
    if (bl.note) hudText(c, bl.note, tx, y + 16 * s, { px: 18 * s, farbe: 'rgba(127,216,255,.65)', max: b.b - (tx - b.x) - 200 * s, sperr: 0.1 });
    if (akt) {
      const pw = 160 * s, px0 = b.x + b.b - pw;
      const prog = THREE.MathUtils.clamp(daten.current_progress ?? 0, 0, 1);
      c.fillStyle = 'rgba(127,216,255,.2)'; c.fillRect(px0, y + 12 * s, pw, 5 * s);
      c.fillStyle = FARBE.haupt; c.fillRect(px0, y + 12 * s, pw * prog, 5 * s);
      if (daten.minutes_left != null) hudText(c, `NOCH ${daten.minutes_left} MIN`, b.x + b.b, y - 10 * s, { px: 20 * s, rechts: true, farbe: FARBE.hell, sperr: 0.2 });
    }
    c.globalAlpha = 1;
  });
  if (start + n < bloecke.length) hudText(c, `+ ${bloecke.length - start - n} WEITERE`, b.x + b.b, b.y + b.h - 6 * s, { px: 18 * s, rechts: true, farbe: 'rgba(127,216,255,.6)', sperr: 0.25 });
}

function zeichneTodos(c, b, daten, jetzt) {
  const liste = (Array.isArray(daten) ? daten : daten.todos || []).filter((t) => t.status !== 'abgelehnt');
  const offen = liste.filter((t) => !t.done), fertig = liste.filter((t) => t.done);
  const s = b.s, zh = 58 * s;
  const n = Math.max(1, Math.floor((b.h - 30 * s) / zh));
  hudText(c, `${offen.length} OFFEN · ${fertig.length} ERLEDIGT`, b.x, b.y + 4 * s, { px: 20 * s, farbe: 'rgba(127,216,255,.75)', sperr: 0.25 });
  if (!liste.length) return leer(c, b, 'ALLES ERLEDIGT');
  const heute = isoTag(jetzt);
  offen.concat(fertig).slice(0, n).forEach((t, i) => {
    const y = b.y + 40 * s + i * zh + zh / 2;
    c.globalAlpha = t.done ? 0.45 : 1;
    // Kästchen
    const k = 26 * s;
    c.strokeStyle = FARBE.haupt; c.lineWidth = 2; c.strokeRect(b.x, y - k / 2, k, k);
    if (t.done) { c.beginPath(); c.moveTo(b.x + 5 * s, y); c.lineTo(b.x + 11 * s, y + 7 * s); c.lineTo(b.x + 22 * s, y - 8 * s); c.stroke(); }
    // Priorität als Balken
    const pr = t.priority ?? 3;
    for (let j = 0; j < 3; j++) { c.fillStyle = j < 4 - pr ? FARBE.haupt : 'rgba(127,216,255,.18)'; c.fillRect(b.x + 40 * s + j * 7 * s, y + 6 * s - j * 5 * s, 4 * s, 6 * s + j * 5 * s); }
    const tx = b.x + 80 * s;
    let faellig = '';
    let warn = false;
    if (t.due) { const d = new Date(t.due + 'T12:00:00'); faellig = t.due === heute ? 'HEUTE' : datumText(d); warn = !t.done && t.due <= heute; }
    hudText(c, t.text || '', tx, y, { px: 27 * s, gewicht: 500, max: b.b - (tx - b.x) - (faellig ? 150 * s : 10 * s), sperr: 0.06 });
    if (faellig) hudText(c, faellig, b.x + b.b, y, { px: 20 * s, rechts: true, farbe: warn ? FARBE.warn : 'rgba(127,216,255,.7)', sperr: 0.2, glow: warn ? 8 : 0 });
    c.fillStyle = 'rgba(127,216,255,.12)'; c.fillRect(tx, y + zh / 2 - 2, b.b - (tx - b.x), 1);
    c.globalAlpha = 1;
  });
  if (offen.length + fertig.length > n) hudText(c, `+ ${offen.length + fertig.length - n} WEITERE`, b.x + b.b, b.y + b.h - 6 * s, { px: 18 * s, rechts: true, farbe: 'rgba(127,216,255,.6)', sperr: 0.25 });
}

/** Wetter-Icons als Linienzeichnung (Namen aus API.md 18). */
export function zeichneIcon(c, icon, x, y, r) {
  c.save(); c.strokeStyle = FARBE.hell; c.fillStyle = FARBE.hell; c.lineWidth = Math.max(2, r * 0.09); c.lineCap = 'round';
  c.shadowColor = FARBE.haupt; c.shadowBlur = r * 0.4;
  const sonne = (cx, cy, rr) => { c.beginPath(); c.arc(cx, cy, rr * 0.45, 0, Math.PI * 2); c.stroke(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; c.beginPath(); c.moveTo(cx + Math.cos(a) * rr * 0.65, cy + Math.sin(a) * rr * 0.65); c.lineTo(cx + Math.cos(a) * rr * 0.9, cy + Math.sin(a) * rr * 0.9); c.stroke(); } };
  const mond = (cx, cy, rr) => { c.beginPath(); c.arc(cx, cy, rr * 0.6, Math.PI * 0.35, Math.PI * 1.65); c.quadraticCurveTo(cx - rr * 0.05, cy, cx + rr * 0.6 * Math.cos(Math.PI * 0.35), cy + rr * 0.6 * Math.sin(Math.PI * 0.35)); c.stroke(); };
  const wolke = (cx, cy, rr) => { c.beginPath(); c.moveTo(cx - rr * 0.8, cy + rr * 0.35); c.lineTo(cx + rr * 0.8, cy + rr * 0.35); c.arc(cx + rr * 0.55, cy + rr * 0.05, rr * 0.3, Math.PI / 2, -Math.PI / 2, true); c.arc(cx + rr * 0.05, cy - rr * 0.1, rr * 0.45, 0, -Math.PI, true); c.arc(cx - rr * 0.55, cy + rr * 0.08, rr * 0.27, -Math.PI / 2, Math.PI / 2, true); c.stroke(); };
  const striche = (n, laenge, schraeg) => { for (let i = 0; i < n; i++) { const xx = x - r * 0.45 + i * r * 0.9 / Math.max(1, n - 1); c.beginPath(); c.moveTo(xx, y + r * 0.6); c.lineTo(xx - schraeg, y + r * 0.6 + laenge); c.stroke(); } };
  switch (icon) {
    case 'sonne': sonne(x, y, r); break;
    case 'mond': mond(x, y, r); break;
    case 'sonne_wolke': sonne(x - r * 0.3, y - r * 0.3, r * 0.7); wolke(x + r * 0.1, y + r * 0.1, r * 0.8); break;
    case 'mond_wolke': mond(x - r * 0.3, y - r * 0.3, r * 0.7); wolke(x + r * 0.1, y + r * 0.1, r * 0.8); break;
    case 'nebel': for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(x - r * 0.8 + (i % 2) * r * 0.2, y - r * 0.45 + i * r * 0.3); c.lineTo(x + r * 0.8 - ((i + 1) % 2) * r * 0.2, y - r * 0.45 + i * r * 0.3); c.stroke(); } break;
    case 'niesel': wolke(x, y - r * 0.25, r); striche(4, r * 0.15, r * 0.05); break;
    case 'regen': case 'schauer': wolke(x, y - r * 0.25, r); striche(icon === 'regen' ? 4 : 3, r * 0.35, r * 0.15); break;
    case 'schnee': wolke(x, y - r * 0.25, r); for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(x - r * 0.45 + i * r * 0.3, y + r * 0.7 + (i % 2) * r * 0.15, r * 0.06, 0, Math.PI * 2); c.fill(); } break;
    case 'gewitter': wolke(x, y - r * 0.25, r); c.strokeStyle = FARBE.warn; c.beginPath(); c.moveTo(x + r * 0.05, y + r * 0.45); c.lineTo(x - r * 0.15, y + r * 0.75); c.lineTo(x + r * 0.1, y + r * 0.75); c.lineTo(x - r * 0.1, y + r * 1.05); c.stroke(); break;
    default: wolke(x, y, r);
  }
  c.restore();
}

function zeichneWetter(c, b, d) {
  const s = b.s;
  const jetzt = d.jetzt || {}, heute = d.heute || {}, morgen = d.morgen || {};
  const r = Math.min(b.h * 0.22, 80 * s);
  zeichneIcon(c, jetzt.icon || heute.icon, b.x + r, b.y + r + 6 * s, r);
  hudText(c, (jetzt.temp ?? '–') + '°', b.x + 2 * r + 30 * s, b.y + r * 0.8, { px: 96 * s, gewicht: 300, glow: 18, sperr: 0.02 });
  hudText(c, jetzt.text || '', b.x + 2 * r + 34 * s, b.y + r * 1.75, { px: 22 * s, farbe: 'rgba(127,216,255,.85)', sperr: 0.25, max: b.b * 0.4 });
  // rechts: heute / morgen
  const kx = b.x + b.b * 0.62;
  [['HEUTE', heute], ['MORGEN', morgen]].forEach(([name, t], i) => {
    const y = b.y + 16 * s + i * 68 * s;
    hudText(c, name, kx, y, { px: 18 * s, farbe: 'rgba(127,216,255,.65)', sperr: 0.3 });
    hudText(c, `${t.min ?? '–'}° / ${t.max ?? '–'}°`, kx, y + 28 * s, { px: 28 * s, gewicht: 600, sperr: 0.05 });
    if (t.regen_prozent != null) hudText(c, `☂ ${t.regen_prozent} %`, b.x + b.b, y + 28 * s, { px: 22 * s, rechts: true, farbe: t.regen_prozent >= 50 ? FARBE.warn : 'rgba(127,216,255,.85)' });
  });
  if (d.veraltet) hudText(c, 'VERALTET', b.x + b.b, b.y - 6 * s, { px: 16 * s, rechts: true, farbe: FARBE.warn, sperr: 0.3 });
  // Stunden-Diagramm
  const st = (d.stunden || []).slice(0, 12);
  const gy = b.y + Math.max(2 * r + 40 * s, 150 * s), gh = b.y + b.h - gy - 30 * s;
  if (!st.length || gh < 40 * s) return;
  const temps = st.map((x) => x.temp ?? 0), tmin = Math.min(...temps), tmax = Math.max(...temps), spanne = Math.max(1, tmax - tmin);
  const sw = b.b / st.length;
  c.strokeStyle = 'rgba(127,216,255,.15)'; c.lineWidth = 1; c.beginPath(); c.moveTo(b.x, gy + gh); c.lineTo(b.x + b.b, gy + gh); c.stroke();
  st.forEach((x, i) => {
    const bx = b.x + i * sw;
    const rh = (x.regen_prozent || 0) / 100 * gh * 0.6;
    c.fillStyle = 'rgba(127,216,255,.18)'; c.fillRect(bx + sw * 0.25, gy + gh - rh, sw * 0.5, rh);
    if (i % 2 === 0) hudText(c, String(x.zeit || '').slice(0, 2), bx + sw / 2, gy + gh + 16 * s, { px: 16 * s, mitte: true, farbe: 'rgba(127,216,255,.6)', sperr: 0.1 });
  });
  c.strokeStyle = FARBE.hell; c.lineWidth = Math.max(2, 3 * s); c.shadowColor = FARBE.haupt; c.shadowBlur = 10;
  c.beginPath();
  st.forEach((x, i) => { const px = b.x + i * sw + sw / 2, py = gy + 20 * s + (1 - ((x.temp ?? 0) - tmin) / spanne) * (gh * 0.55); i ? c.lineTo(px, py) : c.moveTo(px, py); });
  c.stroke(); c.shadowBlur = 0;
  st.forEach((x, i) => { if (i % 3) return; const px = b.x + i * sw + sw / 2, py = gy + 20 * s + (1 - ((x.temp ?? 0) - tmin) / spanne) * (gh * 0.55); hudText(c, (x.temp ?? '') + '°', px, py - 16 * s, { px: 18 * s, mitte: true, farbe: FARBE.hell }); });
}

// ---------- Fenster-Objekt ----------
let zaehler = 0;
export function erstelleFenster(opt = {}) {
  const stil = mitStil(opt.stil);
  const jetzt = opt.jetzt || (() => new Date());
  let inhalt = opt.inhalt || 'tag', daten = opt.daten ?? null;
  const id = opt.id || `fenster-${Date.now().toString(36)}-${zaehler++}`;
  const anker = opt.anker || null;
  const r0 = opt.rechteck;
  const rechteck = {
    mitte: v3(r0.mitte), normal: v3(r0.normal).normalize(), oben: v3(r0.oben).normalize(),
    breite: r0.breite, hoehe: r0.hoehe,
  };
  rechteck.rechts = r0.rechts ? v3(r0.rechts).normalize() : new THREE.Vector3().crossVectors(rechteck.oben, rechteck.normal).normalize();

  const objekt = new THREE.Group(); objekt.name = 'fenster:' + inhalt;
  const koerper = new THREE.Group(); objekt.add(koerper);
  let cv = null, c = null, tex = null, cvB = 0, cvH = 0;
  const flaeche = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), stil.bild({}));
  flaeche.renderOrder = 25; koerper.add(flaeche);
  const rahmenLinie = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.5, -0.5, 0), new THREE.Vector3(0.5, -0.5, 0), new THREE.Vector3(0.5, 0.5, 0), new THREE.Vector3(-0.5, 0.5, 0)]), stil.linie({ deckkraft: 0.35 }));
  koerper.add(rahmenLinie);
  // Eck-Griffe (L-Form)
  const griffe = [];
  const gl = 0.035;
  const grPunkte = [new THREE.Vector3(0, gl, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(gl, 0, 0)];
  for (let i = 0; i < 4; i++) {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(grPunkte), stil.linie({ deckkraft: 0.9, farbe: FARBE.hell }));
    l.rotation.z = i * Math.PI / 2; // 0 links-unten, 1 rechts-unten, 2 rechts-oben, 3 links-oben
    l.renderOrder = 26; objekt.add(l); griffe.push(l);
  }
  const zeichneNeu = () => {
    const W = Math.min(MAXPX, Math.round(rechteck.breite * PX)), H = Math.min(MAXPX, Math.round(rechteck.hoehe * PX));
    if (!cv || Math.abs(W - cvB) / cvB > 0.08 || Math.abs(H - cvH) / cvH > 0.08) {
      const neu = stil.canvas(W, H);
      if (neu) { cv = neu; c = cv.getContext('2d'); cvB = W; cvH = H; if (tex) tex.dispose(); tex = stil.textur(cv); flaeche.material.map = tex; flaeche.material.needsUpdate = true; }
    }
    if (c) { zeichneInhalt(c, cvB, cvH, inhalt, daten, jetzt()); tex.needsUpdate = true; }
    letztesZeichnen = 0;
  };
  let letztesZeichnen = 0, dirty = true;

  const basis = new THREE.Matrix4();
  function anwenden() {
    basis.makeBasis(rechteck.rechts, rechteck.oben, rechteck.normal);
    objekt.quaternion.setFromRotationMatrix(basis);
    objekt.position.copy(rechteck.mitte);
    koerper.scale.set(rechteck.breite, rechteck.hoehe, 1);
    const bx = rechteck.breite / 2, by = rechteck.hoehe / 2;
    griffe[0].position.set(-bx, -by, 0.001); griffe[1].position.set(bx, -by, 0.001); griffe[2].position.set(bx, by, 0.001); griffe[3].position.set(-bx, by, 0.001);
    objekt.updateMatrixWorld(true);
    dirty = true;
  }
  anwenden();

  // Ebenen-Koordinaten eines Weltpunkts
  const d = new THREE.Vector3();
  const lokal = (p) => { d.copy(p).sub(rechteck.mitte); return { x: d.dot(rechteck.rechts), y: d.dot(rechteck.oben), z: d.dot(rechteck.normal) }; };
  const ECKE = 0.045, BAND = 0.035, TIEFE = 0.08;
  function treffer(p) {
    if (geschlossen) return null;
    const l = lokal(p);
    if (Math.abs(l.z) > TIEFE) return null;
    const bx = rechteck.breite / 2, by = rechteck.hoehe / 2;
    const ecken = [[-bx, -by], [bx, -by], [bx, by], [-bx, by]];
    for (let i = 0; i < 4; i++) if (Math.hypot(l.x - ecken[i][0], l.y - ecken[i][1]) < ECKE) return { art: 'ecke', index: i };
    const ax = Math.abs(l.x), ay = Math.abs(l.y);
    if (ax > bx + BAND || ay > by + BAND) return null;
    if (ax > bx - BAND || ay > by - BAND) return { art: 'rahmen' };
    return { art: 'innen' };
  }
  let zug = null;
  function startZiehen(p, art) {
    const t = art ? (typeof art === 'string' ? { art } : art) : treffer(p);
    if (!t || t.art === 'innen') return false;
    const l = lokal(p);
    if (t.art === 'rahmen') zug = { art: 'rahmen', versatz: rechteck.mitte.clone().sub(p).addScaledVector(rechteck.normal, -rechteck.mitte.clone().sub(p).dot(rechteck.normal)), l0: l };
    else {
      const bx = rechteck.breite / 2, by = rechteck.hoehe / 2;
      const ecken = [[-bx, -by], [bx, -by], [bx, by], [-bx, by]];
      const geg = ecken[(t.index + 2) % 4];
      zug = { art: 'ecke', index: t.index, fest: rechteck.mitte.clone().addScaledVector(rechteck.rechts, geg[0]).addScaledVector(rechteck.oben, geg[1]), griffVersatz: [ecken[t.index][0] - l.x, ecken[t.index][1] - l.y] };
    }
    setzeHover(t.art === 'ecke' ? t : { art: 'rahmen' });
    return true;
  }
  function ziehe(p) {
    if (!zug) return;
    if (zug.art === 'rahmen') {
      // auf der Ebene bleiben
      const l = lokal(p);
      rechteck.mitte.addScaledVector(rechteck.rechts, l.x - zug.l0.x).addScaledVector(rechteck.oben, l.y - zug.l0.y);
      // l0 bleibt relativ zur Mitte gleich → nächste Differenz wieder relativ
    } else {
      const l = lokal(p);
      const neu = rechteck.mitte.clone().addScaledVector(rechteck.rechts, l.x + zug.griffVersatz[0]).addScaledVector(rechteck.oben, l.y + zug.griffVersatz[1]);
      const diff = neu.sub(zug.fest);
      let u = diff.dot(rechteck.rechts), w = diff.dot(rechteck.oben);
      const su = [-1, 1, 1, -1][zug.index], sw = [-1, -1, 1, 1][zug.index];
      u = su * Math.max(0.2, Math.min(4, su * u)); w = sw * Math.max(0.15, Math.min(3, sw * w));
      rechteck.breite = Math.abs(u); rechteck.hoehe = Math.abs(w);
      rechteck.mitte.copy(zug.fest).addScaledVector(rechteck.rechts, u / 2).addScaledVector(rechteck.oben, w / 2);
    }
    anwenden();
  }
  function endeZiehen() { zug = null; setzeHover(null); dirty = true; }
  let hover = null;
  function setzeHover(h) {
    hover = h ? (typeof h === 'string' ? { art: h } : h) : null;
    griffe.forEach((g, i) => { g.material.opacity = !hover ? 0.7 : hover.art === 'rahmen' || (hover.art === 'ecke' && hover.index === i) ? 1 : 0.4; g.scale.setScalar(hover && hover.art === 'ecke' && hover.index === i ? 1.5 : 1); });
    rahmenLinie.material.opacity = hover && hover.art === 'rahmen' ? 0.9 : 0.35;
  }
  setzeHover(null);

  // Auf-/Zublende
  let sicht = 0, geschlossen = false;
  function update(dt, zeit = 0) {
    const ziel = geschlossen ? 0 : 1;
    sicht = ziel > sicht ? Math.min(1, sicht + dt / 0.5) : Math.max(0, sicht - dt / 0.35);
    const e = 1 - Math.pow(1 - sicht, 3);
    koerper.scale.y = rechteck.hoehe * Math.max(0.01, e);
    griffe.forEach((g) => { g.visible = sicht > 0.3; });
    flaeche.material.opacity = e * (0.94 + 0.06 * Math.sin(zeit * 23 + rechteck.mitte.x * 7));
    objekt.visible = sicht > 0.001;
    letztesZeichnen += dt;
    if (dirty || letztesZeichnen > 30) { dirty = false; zeichneNeu(); }
    if (stil.tick) stil.tick(zeit);
  }

  const fenster = {
    objekt, id, anker, get inhalt() { return inhalt; }, get daten() { return daten; }, rechteck,
    get geschlossen() { return geschlossen; }, get zieht() { return !!zug; },
    setzeDaten(dn) { daten = dn; dirty = true; },
    setzeInhalt(i, dn) { inhalt = i; objekt.name = 'fenster:' + i; if (dn !== undefined) daten = dn; dirty = true; },
    setzeRechteck(r) { Object.assign(rechteck, { mitte: v3(r.mitte), normal: v3(r.normal).normalize(), oben: v3(r.oben).normalize(), breite: r.breite, hoehe: r.hoehe }); rechteck.rechts = new THREE.Vector3().crossVectors(rechteck.oben, rechteck.normal).normalize(); anwenden(); },
    treffer, startZiehen, ziehe, endeZiehen, setzeHover, update,
    schliesse() { geschlossen = true; zug = null; },
    serialisiere() {
      const a = (v) => [v.x, v.y, v.z].map((x) => Math.round(x * 10000) / 10000);
      return { version: 1, id, inhalt, mitte: a(rechteck.mitte), normal: a(rechteck.normal), oben: a(rechteck.oben), breite: Math.round(rechteck.breite * 10000) / 10000, hoehe: Math.round(rechteck.hoehe * 10000) / 10000, anker };
    },
    dispose() { objekt.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); if (tex) tex.dispose(); },
    /** nur für Tests/Debug */
    get canvas() { return cv; },
  };
  return fenster;
}

export function ausDaten(json, opt = {}) {
  const j = typeof json === 'string' ? JSON.parse(json) : json;
  if (!j || !j.mitte || !j.normal || !j.oben) throw new Error('Fenster-Daten unvollständig');
  return erstelleFenster({ ...opt, id: j.id, anker: j.anker ?? opt.anker, inhalt: j.inhalt, rechteck: { mitte: j.mitte, normal: j.normal, oben: j.oben, breite: j.breite, hoehe: j.hoehe } });
}
