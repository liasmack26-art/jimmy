"""Kleiner GLB-Baukasten ohne Abhaengigkeiten (ausser optional Pillow fuer Planeten-Texturen).

Baut die eigenen Lernmodelle der Bibliothek (Atom, Molekuele, Elektromotor, Getriebe, Planeten, Sonnensystem)
als GLB: jedes Teil ist ein eigener Knoten mit Mesh (fuers Zerlegen in der Quest), Meter, y oben, steht auf y=0.
Keine Kompressions-Erweiterungen, nur Kern-glTF 2.0 (+ KHR_materials_emissive_strength fuer Leuchten).
"""
import json
import math
import struct

# ---------- Geometrie ----------


def _norm(v):
    n = math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2) or 1.0
    return [v[0] / n, v[1] / n, v[2] / n]


def _fix_winding(pos, nrm, idx):
    """Dreiecke so drehen, dass sie zur Vertex-Normale zeigen (CCW nach aussen)."""
    out = []
    for k in range(0, len(idx), 3):
        a, b, c = idx[k:k + 3]
        pa, pb, pc = pos[a], pos[b], pos[c]
        u = [pb[i] - pa[i] for i in range(3)]
        v = [pc[i] - pa[i] for i in range(3)]
        cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        n = [nrm[a][i] + nrm[b][i] + nrm[c][i] for i in range(3)]
        if cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0:
            out += [a, c, b]
        else:
            out += [a, b, c]
    return out


def mesh(pos, nrm, uv, idx):
    return {"pos": pos, "nrm": nrm, "uv": uv, "idx": _fix_winding(pos, nrm, idx)}


def kugel(r, seg=32, ringe=16):
    pos, nrm, uv, idx = [], [], [], []
    for i in range(ringe + 1):
        th = math.pi * i / ringe
        for j in range(seg + 1):
            ph = 2 * math.pi * j / seg
            n = [-math.cos(ph) * math.sin(th), math.cos(th), math.sin(ph) * math.sin(th)]
            pos.append([r * n[0], r * n[1], r * n[2]])
            nrm.append(n)
            uv.append([j / seg, i / ringe])
    for i in range(ringe):
        for j in range(seg):
            a = i * (seg + 1) + j
            b = a + seg + 1
            if i > 0:
                idx += [a, b, a + 1]
            if i < ringe - 1:
                idx += [a + 1, b, b + 1]
    return mesh(pos, nrm, uv, idx)


def zylinder(r, h, seg=32, r_oben=None, deckel=True):
    """Achse y, Mitte im Ursprung."""
    ro = r if r_oben is None else r_oben
    pos, nrm, uv, idx = [], [], [], []
    steig = (r - ro) / h if h else 0
    for i, (y, rr) in enumerate(((-h / 2, r), (h / 2, ro))):
        for j in range(seg + 1):
            ph = 2 * math.pi * j / seg
            pos.append([rr * math.cos(ph), y, rr * math.sin(ph)])
            nrm.append(_norm([math.cos(ph), steig, math.sin(ph)]))
            uv.append([j / seg, 1 - i])
    for j in range(seg):
        idx += [j, j + seg + 1, j + 1, j + 1, j + seg + 1, j + seg + 2]
    if deckel:
        for y, rr, ny in ((-h / 2, r, -1), (h / 2, ro, 1)):
            if rr <= 0:
                continue
            c = len(pos)
            pos.append([0, y, 0]); nrm.append([0, ny, 0]); uv.append([0.5, 0.5])
            for j in range(seg + 1):
                ph = 2 * math.pi * j / seg
                pos.append([rr * math.cos(ph), y, rr * math.sin(ph)]); nrm.append([0, ny, 0])
                uv.append([0.5 + 0.5 * math.cos(ph), 0.5 + 0.5 * math.sin(ph)])
            for j in range(seg):
                idx += [c, c + 1 + j, c + 2 + j]
    return mesh(pos, nrm, uv, idx)


def torus(R, r, seg=48, rohr_seg=12):
    """Ring in der XZ-Ebene (liegt flach), Achse y."""
    pos, nrm, uv, idx = [], [], [], []
    for i in range(seg + 1):
        u = 2 * math.pi * i / seg
        for j in range(rohr_seg + 1):
            v = 2 * math.pi * j / rohr_seg
            n = [math.cos(v) * math.cos(u), math.sin(v), math.cos(v) * math.sin(u)]
            pos.append([(R + r * math.cos(v)) * math.cos(u), r * math.sin(v), (R + r * math.cos(v)) * math.sin(u)])
            nrm.append(n)
            uv.append([i / seg, j / rohr_seg])
    for i in range(seg):
        for j in range(rohr_seg):
            a = i * (rohr_seg + 1) + j
            b = a + rohr_seg + 1
            idx += [a, b, a + 1, a + 1, b, b + 1]
    return mesh(pos, nrm, uv, idx)


def box(w, h, d):
    pos, nrm, uv, idx = [], [], [], []
    for ax in range(3):
        for s in (-1, 1):
            n = [0, 0, 0]; n[ax] = s
            o1, o2 = [(1, 2), (0, 2), (0, 1)][ax]
            c = len(pos)
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                p = [0, 0, 0]; p[ax] = s; p[o1] = a; p[o2] = b
                pos.append([p[0] * w / 2, p[1] * h / 2, p[2] * d / 2]); nrm.append(list(n))
                uv.append([(a + 1) / 2, (b + 1) / 2])
            idx += [c, c + 1, c + 2, c, c + 2, c + 3]
    return mesh(pos, nrm, uv, idx)


def ring_scheibe(r_in, r_aus, seg=64):
    """Flacher Ring (Saturnring) in XZ, beidseitig (zwei Lagen)."""
    pos, nrm, uv, idx = [], [], [], []
    for ny in (1, -1):
        c = len(pos)
        for j in range(seg + 1):
            ph = 2 * math.pi * j / seg
            for k, rr in enumerate((r_in, r_aus)):
                pos.append([rr * math.cos(ph), 0.0, rr * math.sin(ph)]); nrm.append([0, ny, 0]); uv.append([k, j / seg])
        for j in range(seg):
            a = c + 2 * j
            idx += [a, a + 1, a + 2, a + 1, a + 3, a + 2]
    return mesh(pos, nrm, uv, idx)


def zahnrad(r, zaehne, dicke, zahn_h=None, loch=0.0):
    """Zahnrad, Achse y. Profil als Extrusion (Polygon um die Mitte)."""
    zh = zahn_h or r * 0.12
    prof = []
    for z in range(zaehne):
        a0 = 2 * math.pi * z / zaehne
        st = 2 * math.pi / zaehne
        for f, rr in ((0.0, r - zh), (0.18, r - zh), (0.3, r), (0.62, r), (0.74, r - zh)):
            prof.append((rr * math.cos(a0 + f * st), rr * math.sin(a0 + f * st)))
    pos, nrm, uv, idx = [], [], [], []
    n = len(prof)
    h = dicke / 2
    # Mantel
    for k in range(n):
        x0, z0 = prof[k]; x1, z1 = prof[(k + 1) % n]
        nn = _norm([z1 - z0, 0, -(x1 - x0)])
        mx, mz = (x0 + x1) / 2, (z0 + z1) / 2
        if nn[0] * mx + nn[2] * mz < 0:
            nn = [-nn[0], 0, -nn[2]]
        c = len(pos)
        for (x, z) in ((x0, z0), (x1, z1)):
            for y in (-h, h):
                pos.append([x, y, z]); nrm.append(nn); uv.append([0, 0])
        idx += [c, c + 1, c + 2, c + 2, c + 1, c + 3]
    # Deckel (Faecher um Mitte bzw. Ring um Loch)
    for y, ny in ((-h, -1), (h, 1)):
        c = len(pos)
        if loch > 0:
            for (x, z) in prof:
                pos.append([x, y, z]); nrm.append([0, ny, 0]); uv.append([0, 0])
            for (x, z) in prof:
                a = math.atan2(z, x)
                pos.append([loch * math.cos(a), y, loch * math.sin(a)]); nrm.append([0, ny, 0]); uv.append([0, 0])
            for k in range(n):
                k1 = (k + 1) % n
                idx += [c + k, c + k1, c + n + k, c + k1, c + n + k1, c + n + k]
        else:
            pos.append([0, y, 0]); nrm.append([0, ny, 0]); uv.append([0.5, 0.5])
            for (x, z) in prof:
                pos.append([x, y, z]); nrm.append([0, ny, 0]); uv.append([0, 0])
            for k in range(n):
                idx += [c, c + 1 + k, c + 1 + (k + 1) % n]
    return mesh(pos, nrm, uv, idx)


# ---------- Rotation ----------

def quat_achse(ax, grad):
    a = math.radians(grad) / 2
    ax = _norm(ax)
    return [ax[0] * math.sin(a), ax[1] * math.sin(a), ax[2] * math.sin(a), math.cos(a)]


def quat_von_y_nach(v):
    """Quaternion, das die y-Achse auf Richtung v dreht."""
    v = _norm(v)
    d = v[1]
    if d > 0.99999:
        return [0, 0, 0, 1]
    if d < -0.99999:
        return [1, 0, 0, 0]
    ax = _norm([v[2], 0, -v[0]])  # y x v
    return quat_achse(ax, math.degrees(math.acos(d)))


# ---------- GLB schreiben ----------

class Bau:
    def __init__(self):
        self.mats, self.mat_idx = [], {}
        self.teile = []        # (name, mesh, mat, t, q)
        self.bilder = []       # (bytes, mime)

    def material(self, name, farbe, metall=0.0, rau=0.6, leuchten=None, staerke=1.0, textur=None, alpha=None,
                 beidseitig=False):
        if name in self.mat_idx:
            return self.mat_idx[name]
        m = {"name": name, "pbrMetallicRoughness": {"baseColorFactor": list(farbe[:3]) + [alpha if alpha else 1.0],
                                                     "metallicFactor": metall, "roughnessFactor": rau}}
        if textur is not None:
            self.bilder.append(textur)
            m["pbrMetallicRoughness"]["baseColorTexture"] = {"index": len(self.bilder) - 1}
        if leuchten:
            m["emissiveFactor"] = list(leuchten)
            if staerke != 1.0:
                m["extensions"] = {"KHR_materials_emissive_strength": {"emissiveStrength": staerke}}
        if alpha:
            m["alphaMode"] = "BLEND"
        if beidseitig:
            m["doubleSided"] = True
        self.mats.append(m)
        self.mat_idx[name] = len(self.mats) - 1
        return self.mat_idx[name]

    def teil(self, name, m, mat, t=(0, 0, 0), q=(0, 0, 0, 1)):
        self.teile.append((name, m, mat, list(t), list(q)))

    def glb(self, auf_boden=True) -> bytes:
        # Bounding (grob, ueber transformierte Punkte) -> auf y=0 stellen, x/z mittig
        def rot(q, p):
            x, y, z, w = q
            ix = w * p[0] + y * p[2] - z * p[1]; iy = w * p[1] + z * p[0] - x * p[2]
            iz = w * p[2] + x * p[1] - y * p[0]; iw = -x * p[0] - y * p[1] - z * p[2]
            return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z,
                    iz * w + iw * -z + ix * -y - iy * -x]
        lo, hi = [1e9] * 3, [-1e9] * 3
        for _, m, _, t, q in self.teile:
            for p in m["pos"]:
                r = rot(q, p)
                for k in range(3):
                    lo[k] = min(lo[k], r[k] + t[k]); hi[k] = max(hi[k], r[k] + t[k])
        shift = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2] if auf_boden else [0, 0, 0]

        bin_ = bytearray()
        views, acc = [], []

        def add_view(data: bytes, target=None):
            while len(bin_) % 4:
                bin_.append(0)
            v = {"buffer": 0, "byteOffset": len(bin_), "byteLength": len(data)}
            if target:
                v["target"] = target
            bin_.extend(data)
            views.append(v)
            return len(views) - 1

        meshes, nodes = [], []
        for name, m, mat, t, q in self.teile:
            p = m["pos"]
            mn = [min(x[k] for x in p) for k in range(3)]
            mx = [max(x[k] for x in p) for k in range(3)]
            attrs = {}
            for key, data, typ, n in (("POSITION", p, "VEC3", 3), ("NORMAL", m["nrm"], "VEC3", 3),
                                      ("TEXCOORD_0", m["uv"], "VEC2", 2)):
                v = add_view(struct.pack(f"<{len(data) * n}f", *[c for x in data for c in x]), 34962)
                a = {"bufferView": v, "componentType": 5126, "count": len(data), "type": typ}
                if key == "POSITION":
                    a["min"], a["max"] = mn, mx
                acc.append(a); attrs[key] = len(acc) - 1
            big = len(p) > 65535
            v = add_view(struct.pack(f"<{len(m['idx'])}{'I' if big else 'H'}", *m["idx"]), 34963)
            acc.append({"bufferView": v, "componentType": 5125 if big else 5123, "count": len(m["idx"]),
                        "type": "SCALAR"})
            meshes.append({"name": name, "primitives": [{"attributes": attrs, "indices": len(acc) - 1,
                                                          "material": mat}]})
            node = {"name": name, "mesh": len(meshes) - 1,
                    "translation": [round(t[k] + shift[k], 6) for k in range(3)]}
            if q != [0, 0, 0, 1]:
                node["rotation"] = q
            nodes.append(node)
        images, textures = [], []
        for data, mime in self.bilder:
            images.append({"bufferView": add_view(data), "mimeType": mime})
            textures.append({"source": len(images) - 1, "sampler": 0})
        while len(bin_) % 4:
            bin_.append(0)
        gj = {"asset": {"version": "2.0", "generator": "jimmy glbbau.py"}, "scene": 0,
              "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": meshes,
              "materials": self.mats, "accessors": acc, "bufferViews": views,
              "buffers": [{"byteLength": len(bin_)}]}
        if images:
            gj["images"], gj["textures"] = images, textures
            gj["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 33071}]
        if any("extensions" in m for m in self.mats):
            gj["extensionsUsed"] = ["KHR_materials_emissive_strength"]
        js = json.dumps(gj, separators=(",", ":")).encode()
        js += b" " * ((4 - len(js) % 4) % 4)
        total = 12 + 8 + len(js) + 8 + len(bin_)
        return (struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(js), b"JSON") + js
                + struct.pack("<I4s", len(bin_), b"BIN\x00") + bytes(bin_))


# ---------- Eigene Lernmodelle ----------

def atom_kohlenstoff() -> bytes:
    """Bohrsches Atommodell Kohlenstoff-12: 6 Protonen, 6 Neutronen, 2 + 4 Elektronen. ~0,4 m breit."""
    b = Bau()
    mp = b.material("Proton", (0.86, 0.2, 0.18), rau=0.4)
    mn = b.material("Neutron", (0.7, 0.72, 0.76), rau=0.45)
    me = b.material("Elektron", (0.25, 0.75, 1.0), rau=0.3, leuchten=(0.15, 0.5, 0.8))
    ms = b.material("Schale", (0.5, 0.85, 1.0), rau=0.3, leuchten=(0.1, 0.3, 0.45), alpha=0.55)
    k = kugel(0.018, 20, 10)
    # Kern: 12 Kugeln dicht gepackt
    pts = [(0, 0, 0), (0.03, 0, 0), (-0.03, 0, 0), (0, 0.03, 0), (0, -0.03, 0), (0, 0, 0.03), (0, 0, -0.03),
           (0.02, 0.02, 0.02), (-0.02, 0.02, -0.02), (0.02, -0.02, -0.02), (-0.02, -0.02, 0.02), (0.02, 0.02, -0.02)]
    for i, p in enumerate(pts):
        if i % 2 == 0:
            b.teil(f"Proton {i // 2 + 1}", k, mp, p)
        else:
            b.teil(f"Neutron {i // 2 + 1}", k, mn, p)
    ke = kugel(0.012, 16, 8)
    for s, (R, n, kipp) in enumerate(((0.11, 2, (1, 0, 0, 25)), (0.19, 4, (0, 0, 1, -30)))):
        q = quat_achse(kipp[:3], kipp[3])
        b.teil(f"Elektronenschale {s + 1}", torus(R, 0.0025, 72, 8), ms, (0, 0, 0), q)
        for e in range(n):
            a = 2 * math.pi * (e + 0.25 * s) / n
            p = [R * math.cos(a), 0, R * math.sin(a)]
            # Punkt mit derselben Kippung drehen
            x, y, z, w = q
            ix = w * p[0] + y * p[2] - z * p[1]; iy = w * p[1] + z * p[0] - x * p[2]
            iz = w * p[2] + x * p[1] - y * p[0]; iw = -x * p[0] - y * p[1] - z * p[2]
            r = [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z,
                 iz * w + iw * -z + ix * -y - iy * -x]
            b.teil(f"Elektron {s + 1}.{e + 1}", ke, me, r)
    return b.glb()


def _bindung(b, name, p0, p1, r, mat):
    d = [p1[i] - p0[i] for i in range(3)]
    L = math.sqrt(sum(x * x for x in d))
    mid = [(p0[i] + p1[i]) / 2 for i in range(3)]
    b.teil(name, zylinder(r, L, 16), mat, mid, quat_von_y_nach(d))


def wassermolekuel() -> bytes:
    """H2O, Kalottenmodell-Farben (O rot, H weiss), Winkel 104,5 Grad. ~0,3 m."""
    b = Bau()
    mo = b.material("Sauerstoff", (0.85, 0.12, 0.12), rau=0.35)
    mh = b.material("Wasserstoff", (0.95, 0.95, 0.95), rau=0.35)
    mb = b.material("Bindung", (0.75, 0.75, 0.78), rau=0.5)
    o = [0, 0.12, 0]
    L = 0.13
    w = math.radians(104.5 / 2)
    h1 = [L * math.sin(w), 0.12 - L * math.cos(w), 0]
    h2 = [-L * math.sin(w), 0.12 - L * math.cos(w), 0]
    b.teil("Sauerstoff", kugel(0.06), mo, o)
    b.teil("Wasserstoff 1", kugel(0.035), mh, h1)
    b.teil("Wasserstoff 2", kugel(0.035), mh, h2)
    _bindung(b, "Bindung 1", o, h1, 0.012, mb)
    _bindung(b, "Bindung 2", o, h2, 0.012, mb)
    return b.glb()


def methan() -> bytes:
    """CH4, Tetraeder (109,5 Grad), C schwarz/grau, H weiss. ~0,3 m."""
    b = Bau()
    mc = b.material("Kohlenstoff", (0.2, 0.2, 0.22), rau=0.4)
    mh = b.material("Wasserstoff", (0.95, 0.95, 0.95), rau=0.35)
    mb = b.material("Bindung", (0.75, 0.75, 0.78), rau=0.5)
    c = [0, 0.14, 0]
    L = 0.12
    dirs = [(1, 1, 1), (1, -1, -1), (-1, 1, -1), (-1, -1, 1)]
    # so drehen, dass eine Bindung nach oben zeigt
    b.teil("Kohlenstoff", kugel(0.05), mc, c)
    up = _norm(dirs[0])
    q = quat_von_y_nach(up)
    qi = [-q[0], -q[1], -q[2], q[3]]
    for i, d in enumerate(dirs):
        d = _norm(d)
        x, y, z, w = qi
        ix = w * d[0] + y * d[2] - z * d[1]; iy = w * d[1] + z * d[0] - x * d[2]
        iz = w * d[2] + x * d[1] - y * d[0]; iw = -x * d[0] - y * d[1] - z * d[2]
        r = [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z,
             iz * w + iw * -z + ix * -y - iy * -x]
        p = [c[k] + L * r[k] for k in range(3)]
        b.teil(f"Wasserstoff {i + 1}", kugel(0.032), mh, p)
        _bindung(b, f"Bindung {i + 1}", c, p, 0.01, mb)
    return b.glb()


def elektromotor() -> bytes:
    """Gleichstrom-Elektromotor (Lehrmodell): Grundplatte, Dauermagnete N/S, Anker mit 3 Spulen, Welle,
    Kommutator, 2 Kohlebuersten, Lager. Welle laeuft entlang x. ~0,35 m."""
    b = Bau()
    m_platte = b.material("Grundplatte", (0.32, 0.22, 0.14), rau=0.8)
    m_n = b.material("Nordpol", (0.85, 0.15, 0.15), rau=0.5)
    m_s = b.material("Suedpol", (0.15, 0.35, 0.85), rau=0.5)
    m_eisen = b.material("Eisenkern", (0.45, 0.47, 0.5), metall=0.8, rau=0.4)
    m_kupfer = b.material("Kupfer", (0.85, 0.48, 0.25), metall=1.0, rau=0.3)
    m_stahl = b.material("Stahl", (0.78, 0.8, 0.83), metall=1.0, rau=0.25)
    m_kohle = b.material("Kohle", (0.12, 0.12, 0.13), rau=0.9)
    m_lager = b.material("Lagerbock", (0.25, 0.25, 0.28), metall=0.5, rau=0.5)
    achse_x = quat_achse((0, 0, 1), 90)   # y -> x
    hy = 0.12  # Wellenhoehe
    b.teil("Grundplatte", box(0.36, 0.02, 0.22), m_platte, (0, 0.01, 0))
    # Dauermagnete (links/rechts der Welle in z)
    b.teil("Dauermagnet Nordpol", box(0.1, 0.13, 0.03), m_n, (0, 0.085, 0.085))
    b.teil("Dauermagnet Suedpol", box(0.1, 0.13, 0.03), m_s, (0, 0.085, -0.085))
    # Welle
    b.teil("Welle", zylinder(0.006, 0.32, 16), m_stahl, (0.01, hy, 0), achse_x)
    # Anker: 3 Eisenarme + Spulen, in der y-z-Ebene um die Welle
    for i in range(3):
        a = 2 * math.pi * i / 3 + math.pi / 2
        d = (0, math.sin(a), math.cos(a))
        q = quat_von_y_nach(d)
        b.teil(f"Ankerarm {i + 1}", box(0.05, 0.055, 0.014), m_eisen, (0, hy + 0.0275 * d[1], 0.0275 * d[2]), q)
        b.teil(f"Polschuh {i + 1}", box(0.06, 0.008, 0.04), m_eisen, (0, hy + 0.058 * d[1], 0.058 * d[2]), q)
        b.teil(f"Spule {i + 1}", zylinder(0.022, 0.03, 24), m_kupfer, (0, hy + 0.033 * d[1], 0.033 * d[2]), q)
    # Kommutator + Buersten
    b.teil("Kommutator", zylinder(0.014, 0.03, 24), m_kupfer, (0.075, hy, 0), achse_x)
    b.teil("Kohlebuerste oben", box(0.012, 0.03, 0.012), m_kohle, (0.075, hy + 0.029, 0))
    b.teil("Kohlebuerste unten", box(0.012, 0.03, 0.012), m_kohle, (0.075, hy - 0.029, 0))
    b.teil("Anschluss Plus", zylinder(0.006, 0.08, 12), m_kupfer, (0.075, 0.06 + 0.0, 0.03))
    # Lagerboecke
    for name, x in (("Lagerbock links", -0.13), ("Lagerbock rechts", 0.13)):
        b.teil(name, box(0.02, hy - 0.02 + 0.01, 0.04), m_lager, (x, 0.02 + (hy - 0.01) / 2, 0))
    b.teil("Riemenscheibe", zylinder(0.025, 0.015, 32), m_stahl, (0.165, hy, 0), achse_x)
    return b.glb()


def getriebe() -> bytes:
    """Zahnradgetriebe mit 3 Zahnraedern (Untersetzung) auf Achsen und Grundplatte. ~0,4 m."""
    b = Bau()
    m_platte = b.material("Grundplatte", (0.2, 0.22, 0.26), metall=0.3, rau=0.6)
    m_rot = b.material("Zahnrad Messing", (0.85, 0.65, 0.25), metall=1.0, rau=0.3)
    m_stahl = b.material("Zahnrad Stahl", (0.75, 0.77, 0.8), metall=1.0, rau=0.3)
    m_achse = b.material("Achse", (0.35, 0.35, 0.38), metall=1.0, rau=0.4)
    vorne = quat_achse((1, 0, 0), 90)   # y -> z: Zahnraeder stehen aufrecht
    b.teil("Grundplatte", box(0.42, 0.02, 0.12), m_platte, (0, 0.01, 0))
    b.teil("Rueckwand", box(0.42, 0.22, 0.015), m_platte, (0, 0.13, -0.05))
    raeder = [("Antriebsrad (klein, 10 Zaehne)", 0.04, 10, -0.13, 0.12, m_stahl),
              ("Zwischenrad (gross, 24 Zaehne)", 0.09, 24, 0.0, 0.12, m_rot),
              ("Abtriebsrad (mittel, 16 Zaehne)", 0.062, 16, 0.143, 0.12, m_stahl)]
    for name, r, z, x, y, m in raeder:
        b.teil(name, zahnrad(r, z, 0.02, loch=0.008), m, (x, y, 0), vorne)
        b.teil("Achse " + name.split(" ")[0], zylinder(0.007, 0.1, 16), m_achse, (x, y, -0.005), vorne)
    b.teil("Kurbel", box(0.012, 0.05, 0.012), m_achse, (-0.13, 0.145, 0.05))
    return b.glb()


# ---------- Planeten ----------

def _textur(pfad, breite=2048):
    from PIL import Image
    import io
    im = Image.open(pfad).convert("RGB")
    if im.width > breite:
        im = im.resize((breite, breite // 2), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "JPEG", quality=85, optimize=True)
    return out.getvalue(), "image/jpeg"


def planet(name, r, textur_pfad=None, farbe=(1, 1, 1), ring=None, leuchten=None, breite=2048) -> bytes:
    b = Bau()
    tex = _textur(textur_pfad, breite) if textur_pfad else None
    m = b.material(name, farbe if not tex else (1, 1, 1), rau=0.85, textur=tex, leuchten=leuchten,
                   staerke=3.0 if leuchten else 1.0)
    b.teil(name, kugel(r, 64, 32), m)
    if ring:
        mr = b.material(name + " Ring", (0.85, 0.75, 0.58), rau=0.9, alpha=0.75, beidseitig=True)
        b.teil(name + " Ring", ring_scheibe(r * 1.25, r * 2.2), mr, (0, 0, 0), quat_achse((1, 0, 0), 26.7))
    return b.glb()


def sonnensystem(texturen: dict) -> bytes:
    """Sonne + 8 Planeten in einer Reihe (Groessen nicht massstaeblich, aber Reihenfolge stimmt). ~0,9 m."""
    b = Bau()
    ms = b.material("Sonne", (1.0, 0.75, 0.25), rau=1.0, leuchten=(1.0, 0.6, 0.15), staerke=3.0)
    b.teil("Sonne", kugel(0.09, 48, 24), ms, (-0.4, 0.09, 0))
    planeten = [("Merkur", 0.012, None, (0.6, 0.58, 0.55)), ("Venus", 0.02, "venus", None),
                ("Erde", 0.021, "erde", None), ("Mars", 0.016, "mars", None),
                ("Jupiter", 0.05, "jupiter", None), ("Saturn", 0.042, "saturn", None),
                ("Uranus", 0.03, None, (0.6, 0.85, 0.9)), ("Neptun", 0.029, "neptun", None)]
    x = -0.28
    for name, r, tk, farbe in planeten:
        x += r + 0.02
        tex = _textur(texturen[tk], 512) if tk and tk in texturen else None
        m = b.material(name, farbe or (1, 1, 1), rau=0.85, textur=tex)
        b.teil(name, kugel(r, 32, 16), m, (x, 0.09, 0))
        if name == "Saturn":
            mr = b.material("Saturnring", (0.85, 0.75, 0.58), rau=0.9, alpha=0.75, beidseitig=True)
            b.teil("Saturnring", ring_scheibe(r * 1.25, r * 2.1), mr, (x, 0.09, 0), quat_achse((1, 0, 0), 26.7))
            x += r * 1.1
        x += r
    return b.glb()
