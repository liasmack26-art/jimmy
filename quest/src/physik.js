// Physik mit Rapier (WASM eingebettet). Zimmer (Ebenen/Meshes) = unsichtbare statische Kollider.
// Greifbare Körper: kinematisch beim Halten, sonst dynamisch.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export async function erstellePhysik(log) {
  await RAPIER.init();
  const welt = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const koerper = new Set();          // {body, obj, halb, ...}
  const zimmer = new Map();           // XRPlane/XRMesh → {body, geaendert}
  let boden = null;                   // Ersatz-Boden y=0
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();

  function ersatzBoden(an) {
    if (an && !boden) {
      boden = welt.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.05, 0));
      welt.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.05, 50).setFriction(0.8).setRestitution(0.2), boden);
      log('info', 'Physik: Ersatz-Boden y=0 an');
    } else if (!an && boden) {
      welt.removeRigidBody(boden); boden = null;
      log('info', 'Physik: Ersatz-Boden aus (echter Boden erkannt)');
    }
  }
  ersatzBoden(true);

  function zimmerWeg(k) { const e = zimmer.get(k); if (e) { welt.removeRigidBody(e.body); zimmer.delete(k); } }

  // Statischen Körper an einer XR-Pose anlegen
  function fixAnPose(pose) {
    const t = pose.transform;
    return welt.createRigidBody(RAPIER.RigidBodyDesc.fixed()
      .setTranslation(t.position.x, t.position.y, t.position.z)
      .setRotation({ x: t.orientation.x, y: t.orientation.y, z: t.orientation.z, w: t.orientation.w }));
  }

  // Ebenen und Meshes aus dem XR-Frame übernehmen (nur wenn neu/geändert)
  function zimmerAktualisieren(frame, ref) {
    let echterBoden = false, aenderung = false;
    const gesehen = new Set();
    const ebenen = frame.detectedPlanes;
    if (ebenen) for (const pl of ebenen) {
      gesehen.add(pl);
      const alt = zimmer.get(pl);
      const pose = frame.getPose(pl.planeSpace, ref);
      if (!pose) continue;
      const y = pose.transform.position.y;
      if (pl.orientation === 'horizontal' && (y < 0.25 || pl.semanticLabel === 'floor')) echterBoden = true;
      if (alt && alt.geaendert === pl.lastChangedTime) continue;
      zimmerWeg(pl);
      const pts = [];
      for (const v of pl.polygon) { pts.push(v.x, 0, v.z, v.x, -0.03, v.z); }
      let desc = pts.length >= 18 ? RAPIER.ColliderDesc.convexHull(new Float32Array(pts)) : null;
      if (!desc) continue;
      const body = fixAnPose(pose);
      welt.createCollider(desc.setFriction(0.8).setRestitution(0.15), body);
      zimmer.set(pl, { body, geaendert: pl.lastChangedTime, art: 'ebene', label: pl.semanticLabel || pl.orientation });
      aenderung = true;
    }
    const meshes = frame.detectedMeshes;
    if (meshes) for (const me of meshes) {
      gesehen.add(me);
      const alt = zimmer.get(me);
      if (alt && alt.geaendert === me.lastChangedTime) continue;
      const pose = frame.getPose(me.meshSpace, ref);
      if (!pose || !me.vertices || !me.indices || me.indices.length < 3) continue;
      zimmerWeg(me);
      const body = fixAnPose(pose);
      try {
        welt.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(me.vertices), new Uint32Array(me.indices)).setFriction(0.8), body);
        zimmer.set(me, { body, geaendert: me.lastChangedTime, art: 'mesh', label: me.semanticLabel || 'mesh' });
        if (me.semanticLabel === 'floor') echterBoden = true;
        aenderung = true;
      } catch (e) { welt.removeRigidBody(body); log('warn', 'Physik: Mesh-Kollider fehlgeschlagen', { fehler: e.message }); }
    }
    for (const k of [...zimmer.keys()]) if (!gesehen.has(k)) { zimmerWeg(k); aenderung = true; }
    ersatzBoden(!echterBoden);
    if (aenderung) log('debug', 'Physik: Zimmer aktualisiert', { kollider: zimmer.size });
  }

  // Greifbaren Körper anlegen. obj = three-Objekt (Position = Körpermitte), halb = halbe Ausdehnung (Vector3)
  function neuerKoerper(obj, halb, opt = {}) {
    const body = welt.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(obj.position.x, obj.position.y, obj.position.z)
      .setRotation({ x: obj.quaternion.x, y: obj.quaternion.y, z: obj.quaternion.z, w: obj.quaternion.w })
      .setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.15));
    const k = { body, obj, halb: halb.clone(), collider: null, gehalten: false, opt };
    k.collider = welt.createCollider(kolliderDesc(k.halb, opt), body);
    koerper.add(k);
    return k;
  }
  function kolliderDesc(halb, opt) {
    return RAPIER.ColliderDesc.cuboid(Math.max(halb.x, 0.004), Math.max(halb.y, 0.004), Math.max(halb.z, 0.004))
      .setDensity(opt.dichte || 400).setFriction(opt.reibung ?? 0.7).setRestitution(opt.abprall ?? 0.25);
  }
  function neueGroesse(k, halb) {
    k.halb.copy(halb);
    welt.removeCollider(k.collider, false);
    k.collider = welt.createCollider(kolliderDesc(k.halb, k.opt), k.body);
  }
  function entferne(k) { if (!koerper.has(k)) return; welt.removeRigidBody(k.body); koerper.delete(k); }

  function halten(k) {
    k.gehalten = true;
    k.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
  }
  function bewegeGehalten(k, pos, quat) {
    k.body.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z });
    k.body.setNextKinematicRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
  }
  function loslassen(k, v, w) {
    k.gehalten = false;
    k.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    if (v) k.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
    if (w) k.body.setAngvel({ x: w.x, y: w.y, z: w.z }, true);
  }
  // Festhalten ohne Hand (z. B. beim Zerlegen): kinematisch, bleibt wo es ist
  function einfrieren(k, an) {
    k.eingefroren = an;
    k.body.setBodyType(an ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic, true);
    if (!an) k.body.wakeUp();
  }
  function setzePose(k, pos, quat) {
    k.body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    if (quat) k.body.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }, true);
    k.body.setLinvel({ x: 0, y: 0, z: 0 }, true); k.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  let rest = 0;
  const DT = 1 / 72;
  function schritt(dt) {
    rest += Math.min(dt, 0.1);
    let n = 0;
    while (rest >= DT && n < 4) { welt.timestep = DT; welt.step(); rest -= DT; n++; }
    if (n === 4) rest = 0;
    for (const k of koerper) {
      if (k.gehalten) continue;
      const t = k.body.translation(), r = k.body.rotation();
      k.obj.position.set(t.x, t.y, t.z);
      k.obj.quaternion.set(r.x, r.y, r.z, r.w);
      // Ins Bodenlose gefallen → zurückholen
      if (t.y < -5) { setzePose(k, p.set(t.x, 1.2, t.z)); }
    }
  }

  // Strahl nach unten/vorne: erste Fläche (für "auf den Tisch stellen")
  // nurZimmer: greifbare Körper ignorieren
  function strahl(origin, dir, max = 5, nurZimmer = true) {
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    let filter;
    if (nurZimmer) {
      const greifbar = new Set(); for (const k of koerper) greifbar.add(k.body.handle);
      filter = (c) => { const b = c.parent(); return !b || !greifbar.has(b.handle); };
    }
    const hit = welt.castRay(ray, max, true, undefined, undefined, undefined, undefined, filter);
    if (!hit) return null;
    const toi = hit.timeOfImpact ?? hit.toi;
    return { abstand: toi, punkt: new THREE.Vector3(origin.x + dir.x * toi, origin.y + dir.y * toi, origin.z + dir.z * toi) };
  }

  return {
    RAPIER, welt, koerper, zimmer,
    zimmerAktualisieren, neuerKoerper, neueGroesse, entferne, halten, bewegeGehalten, loslassen, einfrieren, setzePose, schritt, strahl,
    hatErsatzBoden: () => !!boden,
  };
}
