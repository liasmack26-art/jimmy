"""Zimmer fuer Tablet-Panel und Quest-App: Raummodell (GET/PUT /api/room) und Geraete (Licht, Drucker, PC, ...).

Raummodell (Vertrag in API.md, Abschnitt 17): Meter, y oben, Ursprung = Raumecke am Boden. Jedes Item hat pos/rot
(Bezugspunkt des Items, meist Mitte unten) und Teile genau wie Modell-JSON v1 (models3d), relativ zum Item, NICHT neu
ausgerichtet. Datei: data/room.json; fehlt sie, gibt es ein Platzhalter-Jugendzimmer aus dem Code.

Geraete: ein Adapter pro `art`. Echte Steuerung = neuer/fertiger Adapter, der Rest bleibt gleich.
Nicht verbunden heisst immer {ok: false, detail: "nicht verbunden"} mit HTTP 200.
"""
import array
import base64
import binascii
import json
import math
import os
import re
import sys
import threading
import time
import zlib

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import config
from .auth import require_login
from .models3d import MAX_TEILE, _num, _teil, _text, _vec

router = APIRouter(prefix="/api/room", tags=["zimmer"], dependencies=[Depends(require_login)])

ROOM_FILE = config.DATA_DIR / "room.json"
HUE_FILE = config.DATA_DIR / "hue.json"
SCAN_FILE = config.DATA_DIR / "room-scan.json"          # Raum-Scan der Quest (PUT/GET /api/room/scan)
SCAN_INFO_FILE = config.DATA_DIR / "room-scan.info.json"  # kleine Zusammenfassung fuer GET /api/room

TYPEN = ("licht", "drucker", "monitor", "tastatur", "tv", "moebel", "wand")
ARTEN = ("hue", "bambu", "pc", "openrgb", "firetv")
MAX_ITEMS = 150
MAX_RAUM = 30.0                 # Raumgroesse je Achse (m)
MAX_EXTRA_BYTES = 5 * 1024 * 1024   # scan + anchors zusammen
ID_RE = re.compile(r"^[a-z0-9_-]{1,40}$")
GLB_RE = re.compile(r"^[A-Za-z0-9_\-][A-Za-z0-9_\-./]{0,150}\.glb$")
NICHT_VERBUNDEN = "nicht verbunden"
_lock = threading.Lock()


class RoomError(ValueError):
    pass


# ---------- Pruefen ----------

def _slug(s: str) -> str:
    s = str(s).lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9_-]+", "_", s).strip("_")[:40] or "item"


def _geraet(raw) -> dict | None:
    if not isinstance(raw, dict) or raw.get("art") not in ARTEN:
        return None
    return {"art": raw["art"], "ref": _text(raw.get("ref"), "", 60)}


def _item(raw: dict, i: int, ids: set) -> dict | None:
    if not isinstance(raw, dict):
        return None
    name = _text(raw.get("name"), f"Ding {i + 1}", 60)
    iid = raw.get("id") if isinstance(raw.get("id"), str) and ID_RE.match(raw.get("id")) else _slug(name)
    base, n = iid, 2
    while iid in ids:
        iid = f"{base[:36]}_{n}"
        n += 1
    ids.add(iid)
    teile_raw = raw.get("teile") if isinstance(raw.get("teile"), list) else []
    teile = [t for t in (_teil(x, k) for k, x in enumerate(teile_raw[:MAX_TEILE * 2])) if t][:MAX_TEILE]
    it = {"id": iid, "name": name, "typ": raw.get("typ") if raw.get("typ") in TYPEN else "moebel",
          "pos": _vec(raw.get("pos"), [0, 0, 0], -MAX_RAUM, MAX_RAUM),
          "rot": _vec(raw.get("rot"), [0, 0, 0], -360, 360),
          "teile": teile, "geraet": _geraet(raw.get("geraet"))}
    mid = raw.get("model_id")
    if isinstance(mid, int) and not isinstance(mid, bool) and mid > 0:
        it["model_id"] = mid
    glb = raw.get("glb")
    if isinstance(glb, str) and GLB_RE.match(glb) and ".." not in glb:
        it["glb"] = glb
    return it


def validate(raw) -> dict:
    """Raummodell pruefen/klemmen. scan/anchors gehen unveraendert durch (nur Typ + Groesse geprueft)."""
    if not isinstance(raw, dict):
        raise RoomError("Zimmer muss ein JSON-Objekt sein")
    items_raw = raw.get("items")
    if not isinstance(items_raw, list):
        raise RoomError("items fehlt (Liste)")
    ids: set = set()
    items = [x for x in (_item(r, i, ids) for i, r in enumerate(items_raw[:MAX_ITEMS * 2])) if x][:MAX_ITEMS]
    g = raw.get("groesse")
    g = g if isinstance(g, (list, tuple)) and len(g) == 3 else [4, 2.5, 3.5]
    out = {"version": 1, "name": _text(raw.get("name"), "Zimmer", 60),
           "groesse": [round(_num(x, 3.0, 0.5, MAX_RAUM), 4) for x in g],
           "ursprung": "ecke_boden", "items": items}
    if raw.get("scan") is not None:
        if not isinstance(raw["scan"], dict):
            raise RoomError("scan muss ein Objekt sein")
        out["scan"] = raw["scan"]
    if raw.get("anchors") is not None:
        if not isinstance(raw["anchors"], list):
            raise RoomError("anchors muss eine Liste sein")
        out["anchors"] = raw["anchors"]
    if len(json.dumps({k: out.get(k) for k in ("scan", "anchors")})) > MAX_EXTRA_BYTES:
        raise RoomError("scan/anchors zu gross (max. 5 MB)")
    return out


# ---------- Platzhalter-Jugendzimmer (ca. 4 x 2,5 x 3,5 m) ----------

def _box(name, g, pos, farbe, material="matt", rot=None):
    t = {"name": name, "form": "box", "groesse": g, "pos": pos, "farbe": farbe, "material": material}
    if rot:
        t["rot"] = rot
    return t


def _monitor(iid, name, x, ry):
    return {"id": iid, "name": name, "typ": "monitor", "pos": [x, 0.75, 0.22], "rot": [0, ry, 0],
            "geraet": {"art": "pc", "ref": iid}, "teile": [
                _box("Fuss", [0.22, 0.02, 0.18], [0, 0.01, 0], "#2b2d31", "metall"),
                _box("Arm", [0.04, 0.2, 0.03], [0, 0.12, -0.04], "#2b2d31", "metall"),
                _box("Gehaeuse", [0.62, 0.38, 0.03], [0, 0.36, -0.01], "#1c1d20", "glanz"),
                _box("Bild", [0.59, 0.34, 0.005], [0, 0.36, 0.006], "#3a5a8c", "leuchtend")]}


def default_room() -> dict:
    holz, weiss, dunkel = "#b08a5f", "#e8e6e1", "#2b2d31"
    items = [
        {"id": "bett", "name": "Bett", "typ": "moebel", "pos": [3.5, 0, 2.4], "teile": [
            _box("Rahmen", [0.96, 0.3, 2.06], [0, 0.15, 0], holz),
            _box("Matratze", [0.9, 0.18, 2.0], [0, 0.39, 0], weiss),
            _box("Decke", [0.92, 0.06, 1.3], [0, 0.5, 0.32], "#3c5a7a"),
            _box("Kissen", [0.6, 0.1, 0.35], [0, 0.53, -0.78], "#f2f0ea")]},
        {"id": "schreibtisch", "name": "Schreibtisch", "typ": "moebel", "pos": [1.5, 0, 0.4], "teile": [
            _box("Platte", [1.6, 0.03, 0.8], [0, 0.735, 0], weiss),
            _box("Bein links", [0.05, 0.72, 0.7], [-0.75, 0.36, 0], dunkel, "metall"),
            _box("Bein rechts", [0.05, 0.72, 0.7], [0.75, 0.36, 0], dunkel, "metall")]},
        _monitor("monitor_links", "Monitor links", 1.15, 12),
        _monitor("monitor_rechts", "Monitor rechts", 1.8, -12),
        {"id": "tastatur", "name": "Tastatur", "typ": "tastatur", "pos": [1.45, 0.75, 0.55],
         "geraet": {"art": "openrgb", "ref": "tastatur"}, "teile": [
             _box("Gehaeuse", [0.44, 0.03, 0.14], [0, 0.015, 0], "#1c1d20"),
             _box("Tasten-LEDs", [0.42, 0.006, 0.12], [0, 0.033, 0], "#7a5cff", "leuchtend")]},
        {"id": "pc", "name": "PC", "typ": "moebel", "pos": [2.1, 0, 0.45], "teile": [
            _box("Gehaeuse", [0.22, 0.48, 0.46], [0, 0.24, 0], "#1c1d20", "glanz"),
            _box("Glasseite", [0.005, 0.4, 0.38], [-0.112, 0.25, 0], "#6a7cff", "glas")]},
        {"id": "lampe_schreibtisch", "name": "Schreibtischlampe", "typ": "licht", "pos": [0.85, 0.75, 0.2],
         "geraet": {"art": "hue", "ref": "Schreibtisch"}, "teile": [
             {"name": "Fuss", "form": "zylinder", "radius": 0.08, "hoehe": 0.02, "pos": [0, 0.01, 0],
              "farbe": dunkel, "material": "metall"},
             {"name": "Arm", "form": "zylinder", "radius": 0.01, "hoehe": 0.4, "pos": [0, 0.21, 0],
              "farbe": dunkel, "material": "metall"},
             {"name": "Schirm", "form": "kegel", "radius": 0.09, "hoehe": 0.12, "pos": [0, 0.45, 0.04],
              "rot": [20, 0, 0], "farbe": dunkel, "material": "metall"},
             {"name": "Birne", "form": "kugel", "radius": 0.03, "pos": [0, 0.41, 0.05],
              "farbe": "#ffe2a8", "material": "leuchtend"}]},
        {"id": "licht_decke", "name": "Deckenlicht", "typ": "licht", "pos": [2.0, 2.5, 1.75],
         "geraet": {"art": "hue", "ref": "Decke"}, "teile": [
             {"name": "Leuchte", "form": "zylinder", "radius": 0.22, "hoehe": 0.06, "pos": [0, -0.03, 0],
              "farbe": "#fff4dc", "material": "leuchtend"}]},
        {"id": "led_streifen", "name": "LED-Streifen", "typ": "licht", "pos": [1.5, 2.35, 0.02],
         "geraet": {"art": "hue", "ref": "LED-Streifen"}, "teile": [
             _box("Streifen", [2.0, 0.012, 0.012], [0, 0, 0], "#8a6cff", "leuchtend")]},
        {"id": "regal", "name": "Regal", "typ": "moebel", "pos": [0.2, 0, 1.3], "rot": [0, 90, 0], "teile": [
            _box("Seite links", [0.02, 1.8, 0.38], [-0.39, 0.9, 0], holz),
            _box("Seite rechts", [0.02, 1.8, 0.38], [0.39, 0.9, 0], holz),
            *[_box(f"Brett {k + 1}", [0.76, 0.02, 0.38], [0, 0.02 + k * 0.44, 0], holz) for k in range(5)],
            _box("Buecher", [0.5, 0.25, 0.25], [-0.1, 0.57, 0], "#8c3b3b"),
            _box("Kiste", [0.35, 0.25, 0.3], [0.15, 1.02, 0], "#5d7a5a")]},
        {"id": "fenster", "name": "Fenster", "typ": "wand", "pos": [1.5, 0.95, 0.0], "teile": [
            _box("Rahmen", [1.24, 1.34, 0.06], [0, 0.67, 0.0], weiss),
            _box("Glas", [1.12, 1.22, 0.02], [0, 0.67, 0.02], "#a9c7e8", "glas"),
            _box("Fensterbank", [1.3, 0.03, 0.2], [0, 0.0, 0.08], weiss)]},
        {"id": "tuer", "name": "Tür", "typ": "wand", "pos": [0.0, 0, 3.0], "rot": [0, 90, 0], "teile": [
            _box("Blatt", [0.86, 2.0, 0.04], [0, 1.0, 0.02], "#d9d4ca"),
            {"name": "Griff", "form": "zylinder", "radius": 0.012, "hoehe": 0.12, "pos": [0.33, 1.05, 0.06],
             "rot": [0, 0, 90], "farbe": "#9aa0a8", "material": "metall"}]},
        {"id": "druckertisch", "name": "Druckertisch", "typ": "moebel", "pos": [3.55, 0, 0.38], "teile": [
            _box("Platte", [0.7, 0.03, 0.6], [0, 0.685, 0], holz),
            *[_box(f"Bein {k + 1}", [0.04, 0.67, 0.04], [sx * 0.31, 0.335, sz * 0.26], dunkel, "metall")
              for k, (sx, sz) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1)))]]},
        {"id": "drucker", "name": "Bambu P2S", "typ": "drucker", "pos": [3.55, 0.7, 0.38],
         "geraet": {"art": "bambu", "ref": "P2S"}, "teile": [
             _box("Gehaeuse", [0.4, 0.48, 0.42], [0, 0.24, 0], "#26282c", "glanz"),
             _box("Tuer", [0.34, 0.36, 0.01], [0, 0.25, 0.212], "#5a6270", "glas"),
             _box("Kammerlicht", [0.3, 0.01, 0.01], [0, 0.44, 0.19], "#fff2cc", "leuchtend"),
             _box("Display", [0.08, 0.05, 0.01], [0.14, 0.05, 0.212], "#3a5a8c", "leuchtend")]},
        {"id": "lowboard", "name": "Lowboard", "typ": "moebel", "pos": [0.22, 0, 2.15], "rot": [0, 90, 0],
         "teile": [_box("Korpus", [0.7, 0.45, 0.4], [0, 0.225, 0], weiss)]},
        {"id": "tv", "name": "Fire TV (alter Monitor)", "typ": "tv", "pos": [0.25, 0.45, 2.15], "rot": [0, 90, 0],
         "geraet": {"art": "firetv", "ref": "firetv"}, "teile": [
             _box("Fuss", [0.2, 0.02, 0.15], [0, 0.01, 0], dunkel),
             _box("Gehaeuse", [0.56, 0.34, 0.04], [0, 0.22, 0], "#1c1d20", "glanz"),
             _box("Bild", [0.53, 0.3, 0.005], [0, 0.22, 0.022], "#2e3c52", "leuchtend")]},
    ]
    return validate({"name": "Zimmer (Platzhalter)", "groesse": [4.0, 2.5, 3.5], "items": items})


# ---------- Speicher ----------

def _write_private(path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def load_room() -> dict:
    try:
        raw = json.loads(ROOM_FILE.read_text(encoding="utf-8"))
        return validate(raw)
    except (OSError, ValueError):
        return default_room()


def save_room(raw) -> dict:
    room = validate(raw)
    with _lock:
        _write_private(ROOM_FILE, room)
    return room


# ---------- Raum-Scan der Quest (PUT/GET /api/room/scan, Format in API.md Abschnitt 17) ----------
# Welt = WebXR local-floor (Meter, y oben). Meshes: positionen = base64 Float32 (x,y,z, little endian),
# indizes = base64 Uint32 (Dreiecke). Gespeichert wird das gepruefte JSON, dazu eine kleine Info-Datei.

MAX_SCAN_BYTES = 20 * 1024 * 1024        # Body (auch gzip) und gespeichertes JSON
MAX_EBENEN = 500
MAX_MESHES = 500
MAX_POLYGON = 1000                       # Punkte je Ebene
MAX_MESH_POS_BYTES = 12 * 1024 * 1024    # je Mesh: 1 Mio. Punkte
MAX_MESH_IDX_BYTES = 16 * 1024 * 1024    # je Mesh: ~1,3 Mio. Dreiecke
MAX_SCAN_KOORD = 100.0                   # m, je Achse
MAX_SCAN_EXTRA = 3 * 1024 * 1024             # anker + Zusatzfelder (z. B. tiefenpunkte, bis 60000 Punkte) zusammen
SCAN_ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_SCAN_KEYS = ("version", "frame", "erfasst", "geraet", "ebenen", "meshes", "anker")


def _scan_text(v, name: str, maxlen: int, pflicht: bool = False) -> str | None:
    if v is None and not pflicht:
        return None
    if not isinstance(v, str) or not v.strip() or len(v) > maxlen:
        raise RoomError(f"{name}: Text mit 1–{maxlen} Zeichen")
    return v.strip()


def _scan_label(v) -> str:
    """Semantisches Label (WebXR: table, wall, floor, couch, …): klein, kurz, harmlos."""
    if v is None:
        return "unbekannt"
    if not isinstance(v, str) or len(v) > 80:
        raise RoomError("label: kurzer Text")
    s = re.sub(r"[^a-z0-9 _-]+", "", v.strip().lower())[:40].strip()
    return s or "unbekannt"


def _scan_id(v, name: str, i: int, ids: set) -> str:
    sid = v if isinstance(v, str) and SCAN_ID_RE.match(v) else f"{name}{i + 1}"
    if sid in ids:
        raise RoomError(f"doppelte id {sid}")
    ids.add(sid)
    return sid


def _scan_num(v, name: str, lim: float) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > lim:
        raise RoomError(f"{name}: Zahl zwischen -{lim:g} und {lim:g}")
    return float(v)


def _scan_pose(raw, name: str) -> dict:
    if not isinstance(raw, dict):
        raise RoomError(f"{name}.pose fehlt ({{p:[x,y,z], q:[x,y,z,w]}})")
    p, q = raw.get("p"), raw.get("q")
    if not isinstance(p, list) or len(p) != 3 or not isinstance(q, list) or len(q) != 4:
        raise RoomError(f"{name}.pose: p hat 3, q hat 4 Zahlen")
    pp = [_scan_num(x, f"{name}.pose.p", MAX_SCAN_KOORD) for x in p]
    qq = [_scan_num(x, f"{name}.pose.q", 1.01) for x in q]
    n = math.sqrt(sum(x * x for x in qq))
    if not 0.9 <= n <= 1.1:
        raise RoomError(f"{name}.pose.q ist kein Einheits-Quaternion")
    return {"p": pp, "q": qq}


def _b64(v, name: str, maxbytes: int, elem: int) -> bytes:
    if not isinstance(v, str) or not v:
        raise RoomError(f"{name}: base64-Text fehlt")
    if len(v) > maxbytes * 4 // 3 + 8:
        raise RoomError(f"{name}: zu gross (max. {maxbytes // (1024 * 1024)} MB je Mesh)")
    try:
        raw = base64.b64decode(v, validate=True)
    except (binascii.Error, ValueError):
        raise RoomError(f"{name}: kein gueltiges base64")
    if not raw or len(raw) % elem:
        raise RoomError(f"{name}: Laenge passt nicht zu {elem}-Byte-Werten")
    return raw


def _typed(raw: bytes, code: str) -> array.array:
    a = array.array(code)
    a.frombytes(raw)
    if sys.byteorder != "little":   # Quest/JS schickt little endian
        a.byteswap()
    return a


def _scan_ebene(raw, i: int, ids: set) -> dict:
    if not isinstance(raw, dict):
        raise RoomError(f"ebenen[{i}] muss ein Objekt sein")
    name = f"ebenen[{i}]"
    poly = raw.get("polygon")
    if not isinstance(poly, list) or not 3 <= len(poly) <= MAX_POLYGON:
        raise RoomError(f"{name}.polygon: 3–{MAX_POLYGON} Punkte [x,z]")
    pts = []
    for pt in poly:
        if not isinstance(pt, list) or len(pt) not in (2, 3):
            raise RoomError(f"{name}.polygon: Punkte als [x,z]")
        pts.append([_scan_num(x, f"{name}.polygon", MAX_SCAN_KOORD) for x in pt])
    ori = raw.get("orientierung")
    if ori is not None and (not isinstance(ori, str) or len(ori) > 20):
        raise RoomError(f"{name}.orientierung: kurzer Text")
    return {"id": _scan_id(raw.get("id"), "p", i, ids), "label": _scan_label(raw.get("label")),
            "orientierung": (ori or "unbekannt").strip().lower() or "unbekannt",
            "pose": _scan_pose(raw.get("pose"), name), "polygon": pts}


def _scan_mesh(raw, i: int, ids: set) -> tuple[dict, int, int]:
    if not isinstance(raw, dict):
        raise RoomError(f"meshes[{i}] muss ein Objekt sein")
    name = f"meshes[{i}]"
    pos_raw = _b64(raw.get("positionen"), f"{name}.positionen", MAX_MESH_POS_BYTES, 12)
    idx_raw = _b64(raw.get("indizes"), f"{name}.indizes", MAX_MESH_IDX_BYTES, 4)
    pos = _typed(pos_raw, "f")
    if not all(math.isfinite(x) and abs(x) <= MAX_SCAN_KOORD for x in pos):
        raise RoomError(f"{name}.positionen: Werte muessen endlich und innerhalb ±{MAX_SCAN_KOORD:g} m sein")
    idx = _typed(idx_raw, "I" if array.array("I").itemsize == 4 else "L")
    n_pkt = len(pos) // 3
    if len(idx) % 3:
        raise RoomError(f"{name}.indizes: Anzahl muss durch 3 teilbar sein (Dreiecke)")
    if max(idx) >= n_pkt:
        raise RoomError(f"{name}.indizes: Index ausserhalb der Punkte")
    m = {"id": _scan_id(raw.get("id"), "m", i, ids), "label": _scan_label(raw.get("label")),
         "pose": _scan_pose(raw.get("pose"), name), "positionen": raw["positionen"], "indizes": raw["indizes"]}
    return m, n_pkt, len(idx) // 3


def validate_scan(raw) -> dict:
    """Raum-Scan pruefen. Wirft RoomError (-> 400). Unbekannte Zusatzfelder bleiben (max. 3 MB mit anker)."""
    if not isinstance(raw, dict):
        raise RoomError("Scan muss ein JSON-Objekt sein")
    if raw.get("version") != 1 or isinstance(raw.get("version"), bool):
        raise RoomError("version muss 1 sein")
    ebenen_raw, meshes_raw = raw.get("ebenen", []), raw.get("meshes", [])
    if not isinstance(ebenen_raw, list) or not isinstance(meshes_raw, list):
        raise RoomError("ebenen und meshes muessen Listen sein")
    if len(ebenen_raw) > MAX_EBENEN or len(meshes_raw) > MAX_MESHES:
        raise RoomError(f"max. {MAX_EBENEN} Ebenen und {MAX_MESHES} Meshes")
    if not ebenen_raw and not meshes_raw:
        raise RoomError("Scan ist leer (keine Ebenen, keine Meshes)")
    ids: set = set()
    ebenen = [_scan_ebene(r, i, ids) for i, r in enumerate(ebenen_raw)]
    meshes, punkte, dreiecke = [], 0, 0
    for i, r in enumerate(meshes_raw):
        m, n_p, n_d = _scan_mesh(r, i, ids)
        meshes.append(m)
        punkte += n_p
        dreiecke += n_d
    anker = raw.get("anker")
    if anker is not None and not isinstance(anker, dict):
        raise RoomError("anker muss ein Objekt sein")
    extra = {k: v for k, v in raw.items() if k not in _SCAN_KEYS}
    if len(json.dumps({"anker": anker, **extra}, ensure_ascii=False)) > MAX_SCAN_EXTRA:
        raise RoomError("anker/Zusatzfelder zu gross (max. 3 MB)")
    out = {**extra, "version": 1,
           "frame": _scan_text(raw.get("frame"), "frame", 30) or "local-floor",
           "erfasst": _scan_text(raw.get("erfasst"), "erfasst", 40),
           "geraet": _scan_text(raw.get("geraet"), "geraet", 60),
           "ebenen": ebenen, "meshes": meshes, "anker": anker or {},
           "punkte": punkte, "dreiecke": dreiecke}
    return out


def _labels(scan: dict) -> dict:
    z: dict[str, int] = {}
    for x in scan["ebenen"] + scan["meshes"]:
        z[x["label"]] = z.get(x["label"], 0) + 1
    return dict(sorted(z.items(), key=lambda kv: (-kv[1], kv[0])))


def save_scan(raw) -> dict:
    from .util import now_iso
    scan = {**validate_scan(raw), "empfangen": now_iso()}
    data = json.dumps(scan, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode("utf-8")) > MAX_SCAN_BYTES:
        raise RoomError("Scan zu gross (max. 20 MB)")
    info = {"erfasst": scan["erfasst"], "empfangen": scan["empfangen"], "geraet": scan["geraet"],
            "frame": scan["frame"], "ebenen": len(scan["ebenen"]), "meshes": len(scan["meshes"]),
            "punkte": scan["punkte"], "dreiecke": scan["dreiecke"], "labels": _labels(scan),
            "groesse": len(data.encode("utf-8"))}
    with _lock:
        SCAN_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = SCAN_FILE.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(data)
        os.replace(tmp, SCAN_FILE)
        _write_private(SCAN_INFO_FILE, info)
    return {"ok": True, "groesse": info["groesse"], "ebenen": info["ebenen"], "meshes": info["meshes"],
            "punkte": info["punkte"], "dreiecke": info["dreiecke"], "labels": info["labels"]}


def scan_info() -> dict | None:
    """Kurzinfo zum gespeicherten Scan (fuer GET /api/room), None wenn keiner da."""
    if not SCAN_FILE.is_file():
        return None
    try:
        d = json.loads(SCAN_INFO_FILE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


async def _read_body(request: Request, limit: int) -> bytes:
    try:
        if int(request.headers.get("content-length") or 0) > limit:
            raise HTTPException(status_code=413, detail="Scan zu gross (max. 20 MB)")
    except ValueError:
        raise HTTPException(status_code=400, detail="Content-Length ungueltig")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > limit:
            raise HTTPException(status_code=413, detail="Scan zu gross (max. 20 MB)")
    enc = (request.headers.get("content-encoding") or "").strip().lower()
    if enc in ("gzip", "deflate"):
        d = zlib.decompressobj(zlib.MAX_WBITS | 32)   # gzip oder zlib automatisch
        try:
            out = d.decompress(bytes(buf), limit + 1)
        except zlib.error:
            raise HTTPException(status_code=400, detail="gzip kaputt")
        if len(out) > limit or d.unconsumed_tail:
            raise HTTPException(status_code=413, detail="Scan zu gross (max. 20 MB entpackt)")
        return out
    if enc not in ("", "identity"):
        raise HTTPException(status_code=415, detail="Content-Encoding nur gzip")
    return bytes(buf)


# ---------- Hue (Bridge API v1, lokal per http) ----------

def _hue_cfg() -> dict:
    try:
        d = json.loads(HUE_FILE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _hue_bridge(discover: bool = False) -> str | None:
    """IP der Bridge: Env JIMMY_HUE_BRIDGE, sonst hue.json, sonst (nur beim Koppeln) discovery.meethue.com."""
    ip = os.environ.get("JIMMY_HUE_BRIDGE", "").strip() or _hue_cfg().get("bridge")
    if ip or not discover:
        return ip or None
    try:
        r = httpx.get("https://discovery.meethue.com", timeout=8)
        found = r.json() if r.status_code == 200 else []
        ip = found[0].get("internalipaddress") if isinstance(found, list) and found else None
    except (httpx.HTTPError, ValueError, AttributeError):
        ip = None
    if ip:
        _write_private(HUE_FILE, {**_hue_cfg(), "bridge": ip})
    return ip


def _xy_to_hex(xy, bri: int) -> str | None:
    try:
        x, y = float(xy[0]), float(xy[1])
    except (TypeError, ValueError, IndexError):
        return None
    if y <= 0:
        return None
    Y = 1.0
    X, Z = (Y / y) * x, (Y / y) * (1 - x - y)
    rgb = [X * 1.656492 - Y * 0.354851 - Z * 0.255038, -X * 0.707196 + Y * 1.655397 + Z * 0.036152,
           X * 0.051713 - Y * 0.121364 + Z * 1.011530]
    rgb = [12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055 for c in (max(c, 0) for c in rgb)]
    m = max(rgb) or 1
    return "#" + "".join(f"{round(255 * c / m):02x}" for c in rgb)


class Adapter:
    """Schnittstelle je Geraete-Art. zustand() -> dict oder None (= nicht verbunden)."""
    art = ""
    aktionen: list[str] = []

    def zustand(self, ref: str) -> dict | None:
        return None

    def aktion(self, ref: str, aktion: str, wert) -> dict | None:
        """Neuer Zustand, oder None wenn nicht verbunden."""
        return None


class HueAdapter(Adapter):
    art = "hue"
    aktionen = ["umschalten", "an", "aus", "helligkeit"]
    _cache: dict = {"t": 0.0, "lights": None}

    def _base(self) -> str | None:
        user = _hue_cfg().get("username")
        ip = _hue_bridge()
        return f"http://{ip}/api/{user}" if user and ip else None

    def lights(self, fresh: bool = False) -> dict | None:
        base = self._base()
        if not base:
            return None
        if not fresh and self._cache["lights"] is not None and time.time() - self._cache["t"] < 2:
            return self._cache["lights"]
        try:
            r = httpx.get(base + "/lights", timeout=4)
            d = r.json()
        except (httpx.HTTPError, ValueError):
            return None
        if not isinstance(d, dict):   # Fehlerliste, z. B. Benutzer nicht mehr gueltig
            return None
        self._cache.update(t=time.time(), lights=d)
        return d

    def _find(self, ref: str, lights: dict) -> str | None:
        if ref in lights:
            return ref
        low = ref.strip().lower()
        for lid, l in lights.items():
            if str(l.get("name", "")).strip().lower() == low:
                return lid
        return None

    @staticmethod
    def _state(l: dict) -> dict:
        st = l.get("state") or {}
        z = {"an": bool(st.get("on")), "erreichbar": bool(st.get("reachable", True))}
        if "bri" in st:
            z["helligkeit"] = round(int(st["bri"]) * 100 / 254)
        if st.get("colormode") == "xy" and st.get("xy"):
            z["farbe"] = _xy_to_hex(st["xy"], st.get("bri", 254))
        return z

    def zustand(self, ref: str) -> dict | None:
        lights = self.lights()
        lid = self._find(ref, lights) if lights else None
        return self._state(lights[lid]) if lid else None

    def aktion(self, ref: str, aktion: str, wert) -> dict | None:
        lights = self.lights(fresh=True)
        lid = self._find(ref, lights) if lights else None
        if not lid:
            return None
        on = bool((lights[lid].get("state") or {}).get("on"))
        body: dict = {"umschalten": {"on": not on}, "an": {"on": True}, "aus": {"on": False}}.get(aktion, {})
        if aktion == "helligkeit":
            pct = _num(wert, 100, 0, 100)
            body = {"on": False} if pct <= 0 else {"on": True, "bri": max(1, round(pct * 254 / 100))}
        try:
            httpx.put(f"{self._base()}/lights/{lid}/state", json=body, timeout=4)
        except httpx.HTTPError:
            return None
        lights = self.lights(fresh=True)
        return self._state(lights[lid]) if lights and lid in lights else None


class BambuAdapter(Adapter):
    # Spaeter: LAN-MQTT (mqtts://<drucker-ip>:8883, Benutzer bblp, Zugangscode vom Drucker-Display, den Lias ablegt,
    # nie hier im Code). Kammerlicht per "ledctrl", Status aus "push_status".
    art = "bambu"
    aktionen = ["umschalten", "an", "aus"]


class PcAdapter(Adapter):
    # Spaeter: Befehl an die Jimmy-Windows-App (desktop/), die z. B. die Monitore per SendMessage(SC_MONITORPOWER)
    # ausschaltet. Bewegt sich die Maus, gehen sie wieder an.
    art = "pc"
    aktionen = ["aus"]


class OpenRgbAdapter(Adapter):
    # Spaeter: OpenRGB-SDK-Server am PC (Port 6742, im PC-Tailnet), Tastatur-LEDs an/aus/Helligkeit.
    art = "openrgb"
    aktionen = ["umschalten", "an", "aus", "helligkeit"]


class FireTvAdapter(Adapter):
    # Spaeter: ADB uebers Netz (adb connect <ip>:5555, Entwickleroptionen am Fire TV), KEYCODE_POWER/WAKEUP/SLEEP.
    art = "firetv"
    aktionen = ["umschalten", "an", "aus"]


ADAPTER: dict[str, Adapter] = {a.art: a for a in (HueAdapter(), BambuAdapter(), PcAdapter(), OpenRgbAdapter(),
                                                    FireTvAdapter())}


def devices() -> list[dict]:
    out = []
    for it in load_room()["items"]:
        g = it.get("geraet")
        if not g:
            continue
        ad = ADAPTER[g["art"]]
        z = ad.zustand(g["ref"])
        out.append({"id": it["id"], "art": g["art"], "name": it["name"], "typ": it["typ"],
                    "online": z is not None and z.get("erreichbar", True), "zustand": z or {},
                    "aktionen": list(ad.aktionen)})
    return out


def device_action(did: str, aktion: str, wert=None) -> dict:
    it = next((x for x in load_room()["items"] if x["id"] == did and x.get("geraet")), None)
    if not it:
        raise HTTPException(status_code=404, detail="Gerät unbekannt")
    ad = ADAPTER[it["geraet"]["art"]]
    if aktion not in ad.aktionen:
        raise HTTPException(status_code=400, detail=f"Aktion geht hier nicht ({', '.join(ad.aktionen)})")
    z = ad.aktion(it["geraet"]["ref"], aktion, wert)
    return {"ok": True, "zustand": z} if z is not None else {"ok": False, "detail": NICHT_VERBUNDEN}


def hue_pair() -> dict:
    ip = _hue_bridge(discover=True)
    if not ip:
        return {"ok": False, "detail": "Keine Hue-Bridge gefunden (im selben Netz? sonst JIMMY_HUE_BRIDGE setzen)"}
    try:
        r = httpx.post(f"http://{ip}/api", json={"devicetype": "jimmy#pi"}, timeout=6)
        d = r.json()
    except (httpx.HTTPError, ValueError):
        return {"ok": False, "detail": "Bridge antwortet nicht"}
    first = d[0] if isinstance(d, list) and d else {}
    user = (first.get("success") or {}).get("username") if isinstance(first, dict) else None
    if user:
        _write_private(HUE_FILE, {**_hue_cfg(), "bridge": ip, "username": user})
        return {"ok": True, "detail": "Gekoppelt"}
    if isinstance(first, dict) and (first.get("error") or {}).get("type") == 101:
        return {"ok": False, "detail": "Knopf an der Bridge drücken und nochmal"}
    return {"ok": False, "detail": "Bridge hat abgelehnt"}


# ---------- Routen ----------

@router.get("")
def get_room():
    return {**load_room(), "scan_info": scan_info()}


@router.put("/scan")
async def put_scan(request: Request):
    body = await _read_body(request, MAX_SCAN_BYTES)
    try:
        raw = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Kein gueltiges JSON")
    try:
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(save_scan, raw)   # Pruefen grosser Meshes blockiert sonst die Schleife
    except RoomError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/scan")
def get_scan():
    if not SCAN_FILE.is_file():
        raise HTTPException(status_code=404, detail="Noch kein Raum-Scan")
    return FileResponse(SCAN_FILE, media_type="application/json")


@router.put("")
def put_room(body: dict):
    try:
        return save_room(body)
    except RoomError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/devices")
def get_devices():
    return devices()


class ActionIn(BaseModel):
    aktion: str
    wert: float | None = None


@router.post("/devices/{did}/action")
def post_action(did: str, body: ActionIn):
    return device_action(did, body.aktion, body.wert)


@router.post("/hue/pair")
def post_hue_pair():
    return hue_pair()


@router.get("/hue/lights")
def get_hue_lights():
    lights = ADAPTER["hue"].lights(fresh=True)
    if lights is None:
        return {"ok": False, "detail": NICHT_VERBUNDEN, "lights": []}
    return {"ok": True, "lights": [{"id": lid, "name": l.get("name"), "typ": l.get("type"),
                                    "zustand": HueAdapter._state(l)} for lid, l in lights.items()]}
