"""3D-Modelle fuer die Quest-App (Regal): Modell-JSON v1 pruefen/klemmen, speichern, REST unter /api/models.

Modell-JSON v1 (Vertrag in API.md, Abschnitt 14): Meter, y nach oben, steht auf y=0, Mitte bei x=z=0, Winkel in Grad
(Euler XYZ), flache Teile-Liste (max 80). Alles, was reinkommt (vom Werkzeug modell_bauen oder per POST), geht durch
validate(): unbekannte Formen/Felder fliegen raus, Zahlen werden begrenzt, Farben geprueft, das Modell wird auf den
Boden gestellt und mittig ausgerichtet.
"""
import json
import math
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .auth import require_login
from .db import db
from .util import now_iso

router = APIRouter(prefix="/api/models", tags=["modelle"], dependencies=[Depends(require_login)])

MAX_TEILE = 80
FORMEN = ("box", "zylinder", "kegel", "kugel", "torus", "kapsel", "extrusion")
MATERIALIEN = ("matt", "glanz", "metall", "glas", "leuchtend", "gummi")
FARBE_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
FARBE3_RE = re.compile(r"^#[0-9a-fA-F]{3}$")
STANDARD_FARBE = "#b0b4bc"
MIN_MASS, MAX_MASS = 0.001, 10.0     # Teil-Masse in Metern
MAX_POS = 10.0                        # Position je Achse (Meter)
MAX_PUNKTE = 64


class ModelError(ValueError):
    pass


def _num(v, default: float, lo: float, hi: float) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(x):
        return default
    return min(max(x, lo), hi)


def _vec(v, default: list[float], lo: float, hi: float) -> list[float]:
    if not isinstance(v, (list, tuple)) or len(v) != 3:
        return list(default)
    return [round(_num(x, d, lo, hi), 5) for x, d in zip(v, default)]


def _mass(v, default: float = 0.05) -> float:
    return round(_num(v, default, MIN_MASS, MAX_MASS), 5)


def _text(v, default: str, n: int) -> str:
    s = " ".join(str(v).split())[:n] if isinstance(v, (str, int, float)) and not isinstance(v, bool) else ""
    return s or default


def _farbe(v) -> str:
    if isinstance(v, str):
        v = v.strip()
        if FARBE_RE.match(v):
            return v.lower()
        if FARBE3_RE.match(v):
            return "#" + "".join(c * 2 for c in v[1:]).lower()
    return STANDARD_FARBE


def _teil(raw: dict, i: int) -> dict | None:
    if not isinstance(raw, dict):
        return None
    form = str(raw.get("form", "")).strip().lower()
    if form not in FORMEN:
        return None
    name = _text(raw.get("name"), f"Teil {i + 1}", 40)
    t = {"name": name, "gruppe": _text(raw.get("gruppe"), name, 40), "form": form,
         "pos": _vec(raw.get("pos"), [0, 0, 0], -MAX_POS, MAX_POS),
         "rot": _vec(raw.get("rot"), [0, 0, 0], -360, 360),
         "farbe": _farbe(raw.get("farbe")),
         "material": raw.get("material") if raw.get("material") in MATERIALIEN else "matt"}
    if form == "box":
        g = raw.get("groesse")
        g = g if isinstance(g, (list, tuple)) and len(g) == 3 else [0.05, 0.05, 0.05]
        t["groesse"] = [_mass(x) for x in g]
    elif form in ("zylinder", "kegel", "kapsel"):
        t["radius"] = _mass(raw.get("radius"))
        t["hoehe"] = _mass(raw.get("hoehe"), 0.1)
        if form == "zylinder" and raw.get("radius_oben") is not None:
            t["radius_oben"] = round(_num(raw.get("radius_oben"), t["radius"], 0.0, MAX_MASS), 5)
        if form == "kapsel":
            t["hoehe"] = max(t["hoehe"], round(2 * t["radius"], 5))   # hoehe = gesamt, mind. 2 x radius
    elif form == "kugel":
        t["radius"] = _mass(raw.get("radius"))
    elif form == "torus":
        t["radius"] = _mass(raw.get("radius"))
        t["rohr"] = min(_mass(raw.get("rohr"), t["radius"] / 4), t["radius"])
    elif form == "extrusion":
        pts = raw.get("punkte")
        good = []
        if isinstance(pts, (list, tuple)):
            for p in pts[:MAX_PUNKTE]:
                if isinstance(p, (list, tuple)) and len(p) == 2:
                    x, y = (_num(p[0], math.nan, -MAX_MASS, MAX_MASS), _num(p[1], math.nan, -MAX_MASS, MAX_MASS))
                    if math.isfinite(x) and math.isfinite(y):
                        good.append([round(x, 5), round(y, 5)])
        if len(good) < 3:
            return None
        t["punkte"] = good
        t["tiefe"] = _mass(raw.get("tiefe"), 0.02)
    ex = raw.get("explosion")
    if isinstance(ex, (list, tuple)) and len(ex) == 3:
        t["explosion"] = _vec(ex, [0, 0, 0], -MAX_POS, MAX_POS)
    return t


# ---------- Ausrichten: auf y=0 stellen, x/z mittig ----------

def _local_box(t: dict) -> tuple[list[float], list[float]]:
    """Achsenbox (min, max) des Teils im eigenen Koordinatensystem (wie three.js-Geometrien, Mitte im Ursprung)."""
    f = t["form"]
    if f == "box":
        h = [g / 2 for g in t["groesse"]]
        return [-h[0], -h[1], -h[2]], h
    if f in ("zylinder", "kegel", "kapsel"):
        r = max(t["radius"], t.get("radius_oben", 0.0))
        return [-r, -t["hoehe"] / 2, -r], [r, t["hoehe"] / 2, r]
    if f == "kugel":
        r = t["radius"]
        return [-r, -r, -r], [r, r, r]
    if f == "torus":   # liegt in der XY-Ebene, Achse Z
        a = t["radius"] + t["rohr"]
        return [-a, -a, -t["rohr"]], [a, a, t["rohr"]]
    xs = [p[0] for p in t["punkte"]]
    ys = [p[1] for p in t["punkte"]]
    d = t["tiefe"] / 2
    return [min(xs), min(ys), -d], [max(xs), max(ys), d]


def _rotate(p: list[float], rot: list[float]) -> list[float]:
    """Euler XYZ (three.js-Reihenfolge 'XYZ': v' = Rx * Ry * Rz * v), Grad."""
    ax, ay, az = (math.radians(a) for a in rot)
    x, y, z = p
    x, y = x * math.cos(az) - y * math.sin(az), x * math.sin(az) + y * math.cos(az)
    x, z = x * math.cos(ay) + z * math.sin(ay), -x * math.sin(ay) + z * math.cos(ay)
    y, z = y * math.cos(ax) - z * math.sin(ax), y * math.sin(ax) + z * math.cos(ax)
    return [x, y, z]


def bounds(teile: list[dict]) -> tuple[list[float], list[float]]:
    lo, hi = [math.inf] * 3, [-math.inf] * 3
    for t in teile:
        a, b = _local_box(t)
        for cx in (a[0], b[0]):
            for cy in (a[1], b[1]):
                for cz in (a[2], b[2]):
                    q = _rotate([cx, cy, cz], t["rot"])
                    for k in range(3):
                        v = q[k] + t["pos"][k]
                        lo[k], hi[k] = min(lo[k], v), max(hi[k], v)
    return lo, hi


def _ground(teile: list[dict]) -> None:
    lo, hi = bounds(teile)
    shift = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2]
    if all(abs(s) < 0.001 for s in shift):
        return
    for t in teile:
        t["pos"] = [round(t["pos"][k] + shift[k], 5) for k in range(3)]


def validate(raw) -> dict:
    """Modell-JSON pruefen und klemmen. Wirft ModelError, wenn nichts Brauchbares uebrig bleibt."""
    if not isinstance(raw, dict):
        raise ModelError("Modell muss ein JSON-Objekt sein")
    teile_raw = raw.get("teile")
    if not isinstance(teile_raw, list) or not teile_raw:
        raise ModelError("teile fehlt oder ist leer")
    teile = [t for t in (_teil(x, i) for i, x in enumerate(teile_raw[:MAX_TEILE * 2])) if t][:MAX_TEILE]
    if not teile:
        raise ModelError("keine gueltigen Teile (Formen: " + ", ".join(FORMEN) + ")")
    _ground(teile)
    return {"version": 1, "name": _text(raw.get("name"), "Modell", 60),
            "beschreibung": _text(raw.get("beschreibung"), "", 300),
            "groesse": round(_num(raw.get("groesse"), 0.3, 0.05, 2.0), 4), "teile": teile}


# ---------- Speicher ----------

def _row_out(r, full: bool = False) -> dict:
    d = {"id": r["id"], "name": r["name"], "beschreibung": r["beschreibung"], "teile": r["teile"],
         "created": r["created"], "updated": r["updated"]}
    if full:
        d.pop("teile")
        d["modell"] = json.loads(r["json"])
    return d


def save(modell: dict, source: str = "app") -> dict:
    m = validate(modell)
    with db() as con:
        cur = con.execute("INSERT INTO models(name, beschreibung, teile, json, source, created, updated) "
                          "VALUES(?,?,?,?,?,?,?)", (m["name"], m["beschreibung"], len(m["teile"]),
                                                    json.dumps(m, ensure_ascii=False), source, now_iso(), now_iso()))
        return _row_out(con.execute("SELECT * FROM models WHERE id=?", (cur.lastrowid,)).fetchone())


def list_models(limit: int = 200) -> list[dict]:
    with db() as con:
        return [_row_out(r) for r in con.execute("SELECT * FROM models ORDER BY id DESC LIMIT ?", (limit,))]


def get(mid: int, full: bool = True) -> dict | None:
    with db() as con:
        r = con.execute("SELECT * FROM models WHERE id=?", (mid,)).fetchone()
    return _row_out(r, full) if r else None


def find(name: str) -> dict | None:
    """Neuestes Modell, dessen Name passt (erst genau, dann enthaelt)."""
    n = (name or "").strip()
    if not n:
        return None
    with db() as con:
        r = con.execute("SELECT * FROM models WHERE lower(name)=lower(?) ORDER BY id DESC LIMIT 1", (n,)).fetchone() \
            or con.execute("SELECT * FROM models WHERE lower(name) LIKE lower(?) ORDER BY id DESC LIMIT 1",
                           (f"%{n}%",)).fetchone()
    return _row_out(r) if r else None


# ---------- REST ----------

@router.get("")
def models_list():
    return list_models()


@router.get("/{mid}")
def models_get(mid: int):
    m = get(mid)
    if not m:
        raise HTTPException(status_code=404, detail="Modell nicht gefunden")
    return m


@router.post("", status_code=201)
def models_create(body: dict):
    try:
        return save(body, "app")
    except ModelError as e:
        raise HTTPException(status_code=400, detail=f"Modell ungueltig: {e}")


class ModelPatch(BaseModel):
    name: str = Field(min_length=1, max_length=60)


@router.patch("/{mid}")
def models_patch(mid: int, body: ModelPatch):
    name = _text(body.name, "", 60)
    if not name:
        raise HTTPException(status_code=400, detail="Name leer")
    with db() as con:
        r = con.execute("SELECT json FROM models WHERE id=?", (mid,)).fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Modell nicht gefunden")
        m = json.loads(r["json"])
        m["name"] = name
        con.execute("UPDATE models SET name=?, json=?, updated=? WHERE id=?",
                    (name, json.dumps(m, ensure_ascii=False), now_iso(), mid))
    return get(mid, full=False)


@router.delete("/{mid}")
def models_delete(mid: int):
    with db() as con:
        if con.execute("DELETE FROM models WHERE id=?", (mid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Modell nicht gefunden")
    return {"ok": True}
