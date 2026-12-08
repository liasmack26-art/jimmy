"""3D-Modell-Bibliothek: fertige GLB-Modelle (CC0/CC-BY/Public Domain) fuer die Quest, Suche DE/EN.

Dateien am Pi: ~/jimmy/data/modelle/<id>.glb + katalog.json (erzeugt von server/modelle-quellen/hole_modelle.py,
nicht im Git). Liegt dort kein katalog.json, wird server/modelle-quellen/katalog.json genommen. Es werden nur
Eintraege gelistet, deren GLB-Datei wirklich da ist.

REST (API.md Abschnitt 14):
  GET /api/models/library            -> Liste (ohne Pfade)
  GET /api/models/library/{id}.glb   -> GLB-Datei (Auth wie ueblich, nur ids aus dem Katalog, private Cache)
"""
import difflib
import json
import re
import unicodedata
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from . import config
from .auth import require_login

router = APIRouter(prefix="/api/models/library", tags=["modelle"], dependencies=[Depends(require_login)])

ID_RE = re.compile(r"^[a-z0-9_]{1,40}$")
FELDER = ("id", "name", "kategorie", "schlagworte_de", "schlagworte_en", "lizenz", "autor", "quelle_url", "groesse",
          "teile", "skala_m")


def ordner() -> Path:
    return config.DATA_DIR / "modelle"


def _katalog_pfad() -> Path:
    p = ordner() / "katalog.json"
    return p if p.is_file() else config.BASE / "modelle-quellen" / "katalog.json"


_cache: dict = {"key": None, "daten": []}


def katalog() -> list[dict]:
    """Gueltige Katalog-Eintraege, deren GLB-Datei existiert (gecacht bis sich katalog.json aendert)."""
    p = _katalog_pfad()
    try:
        st = p.stat()
    except OSError:
        return []
    key = (str(p), st.st_mtime_ns, st.st_size)
    if _cache["key"] != key:
        try:
            roh = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            roh = []
        daten = []
        for e in roh if isinstance(roh, list) else []:
            if not isinstance(e, dict) or not ID_RE.match(str(e.get("id", ""))):
                continue
            daten.append({k: e.get(k) for k in FELDER} | {"datei": f"{e['id']}.glb"})
        _cache.update(key=key, daten=daten)
    return [e for e in _cache["daten"] if (ordner() / e["datei"]).is_file()]


def eintrag(mid: str) -> dict | None:
    if not ID_RE.match(mid or ""):
        return None
    return next((e for e in katalog() if e["id"] == mid), None)


# ---------- Suche ----------

def _norm(s: str) -> str:
    s = (s or "").lower().replace("ß", "ss").replace("ä", "ae").replace("ö", "oe").replace("ü", "ue")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


FUELL = {"ein", "eine", "einen", "einem", "der", "die", "das", "den", "dem", "mal", "bitte", "zeig", "zeige", "mir",
         "modell", "3d", "von", "vom", "a", "an", "the", "of", "model", "show", "me", "hol", "mach"}


def _ziele(e: dict) -> list[tuple[str, float]]:
    """(Text, Gewicht): Name zaehlt am meisten, dann Schlagworte, dann id."""
    z = [(_norm(e.get("name", "")), 1.0), (_norm(e["id"].replace("_", " ")), 0.95)]
    z += [(_norm(w), 0.97) for w in (e.get("schlagworte_de") or []) + (e.get("schlagworte_en") or [])]
    return [(t, g) for t, g in z if t]


def _punkte(q: str, ziel: str) -> float:
    if q == ziel:
        return 1.0
    qw, zw = q.split(), ziel.split()
    if q in zw or (len(q) >= 4 and ziel.startswith(q)):
        return 0.93
    best = difflib.SequenceMatcher(None, q, ziel).ratio()
    # Wort fuer Wort (Tippfehler in einem Wort, Teilwoerter wie "motor" in "elektromotor")
    for a in qw:
        for b in zw:
            r = difflib.SequenceMatcher(None, a, b).ratio()
            if len(a) >= 4 and (a in b or b in a):
                r = max(r, 0.86 if min(len(a), len(b)) / max(len(a), len(b)) > 0.5 else 0.78)
            best = max(best, r * (0.95 if len(qw) > 1 or len(zw) > 1 else 1.0))
    return best


def suche(begriff: str, n: int = 5, schwelle: float = 0.78) -> list[dict]:
    """Beste Treffer (absteigend), jeder mit 'punkte'. Leere Liste, wenn nichts gut genug passt."""
    q = " ".join(w for w in _norm(begriff).split() if w not in FUELL) or _norm(begriff)
    if not q:
        return []
    treffer = []
    for rang, e in enumerate(katalog()):
        p = max((_punkte(q, t) * g for t, g in _ziele(e)), default=0.0)
        if p >= schwelle:
            treffer.append((p, -rang, e))
    treffer.sort(key=lambda x: (x[0], x[1]), reverse=True)
    return [e | {"punkte": round(p, 3)} for p, _, e in treffer[:n]]


def event_daten(e: dict) -> dict:
    """Daten fuers SSE-Event modell_glb (url relativ zu /api/)."""
    return {"id": e["id"], "name": e["name"], "url": f"models/library/{e['id']}.glb", "lizenz": e.get("lizenz"),
            "autor": e.get("autor"), "skala_m": e.get("skala_m"), "teile": e.get("teile")}


# ---------- REST ----------

@router.get("")
def library_list():
    return katalog()


@router.get("/{datei}")
def library_file(datei: str):
    if not datei.endswith(".glb"):
        raise HTTPException(status_code=404, detail="Modell nicht gefunden")
    e = eintrag(datei[:-4])
    if not e:
        raise HTTPException(status_code=404, detail="Modell nicht gefunden")
    base = ordner().resolve()
    p = (base / e["datei"]).resolve()
    if not p.is_relative_to(base) or not p.is_file():
        raise HTTPException(status_code=404, detail="Modell nicht gefunden")
    return FileResponse(p, media_type="model/gltf-binary",
                        headers={"Cache-Control": "private, max-age=604800"})
