"""Zimmer fuer Tablet-Panel und Quest-App: Raummodell (GET/PUT /api/room) und Geraete (Licht, Drucker, PC, ...).

Raummodell (Vertrag in API.md, Abschnitt 17): Meter, y oben, Ursprung = Raumecke am Boden. Jedes Item hat pos/rot
(Bezugspunkt des Items, meist Mitte unten) und Teile genau wie Modell-JSON v1 (models3d), relativ zum Item, NICHT neu
ausgerichtet. Datei: data/room.json; fehlt sie, gibt es ein Platzhalter-Jugendzimmer aus dem Code.

Geraete: ein Adapter pro `art`. Echte Steuerung = neuer/fertiger Adapter, der Rest bleibt gleich.
Nicht verbunden heisst immer {ok: false, detail: "nicht verbunden"} mit HTTP 200.
"""
import json
import os
import re
import threading
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import config
from .auth import require_login
from .models3d import MAX_TEILE, _num, _teil, _text, _vec

router = APIRouter(prefix="/api/room", tags=["zimmer"], dependencies=[Depends(require_login)])

ROOM_FILE = config.DATA_DIR / "room.json"
HUE_FILE = config.DATA_DIR / "hue.json"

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
    return load_room()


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
