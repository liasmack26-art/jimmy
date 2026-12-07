"""Tablet-Panel: GET /api/panel/summary – alles fuer den Weck-Bildschirm in einem Request.

Nutzt nur die vorhandenen Module (tag, school, schulmanager, claude_tab, weather). Faellt ein Teil aus, ist nur
dieses Feld null, der Rest kommt trotzdem.
"""
import logging
from datetime import timedelta

from fastapi import APIRouter, Depends

from . import claude_tab, school, tag, weather
from . import schulmanager as sm
from .auth import require_login
from .util import hm_to_min, now, now_iso, today

router = APIRouter(prefix="/api/panel", tags=["panel"], dependencies=[Depends(require_login)])
log = logging.getLogger("jimmy.panel")


def _safe(fn):
    try:
        return fn()
    except Exception:   # ein kaputter Teil darf das Panel nicht leer machen
        log.exception("panel: %s", getattr(fn, "__name__", "teil"))
        return None


def _short(s, n: int = 140):
    s = " ".join(str(s or "").split())
    return s if len(s) <= n else s[:n - 1] + "…"


def _minutes() -> int:
    t = now()
    return t.hour * 60 + t.minute


def wetter() -> dict:
    w = weather.weather()
    if not w.get("ok"):
        return {"ok": False}
    h = w.get("heute") or {}
    return {"ok": True, "veraltet": w.get("veraltet", False), **(w.get("jetzt") or {}),
            "min": h.get("min"), "max": h.get("max"), "regen_prozent": h.get("regen_prozent")}


def hausaufgaben() -> dict:
    bis = (today() + timedelta(days=1)).isoformat()
    offen = school.homework_list(done=False, due_until=bis)
    mit = [{"id": h["id"], "subject": h["subject"], "text": _short(h["text"]), "due": h["due"]}
           for h in offen if h.get("due")]
    return {"faellig": mit, "ohne_datum": sum(1 for h in offen if not h.get("due"))}


def _block(b, mit_rest: bool = False):
    if not b:
        return None
    out = {k: b[k] for k in ("id", "date", "start", "end", "title", "category")}
    if mit_rest:
        out["minuten_uebrig"] = hm_to_min(b["end"]) - _minutes()
    return out


def bloecke() -> dict:
    heute = tag.day_blocks(today().isoformat())
    cur = tag.current_block(heute)
    t = _minutes()
    nxt = next((b for b in heute if hm_to_min(b["start"]) > t), None)
    if not nxt:
        morgen = tag.day_blocks((today() + timedelta(days=1)).isoformat())
        nxt = next((b for b in morgen if b["category"] != "schlafen"), None) or (morgen[0] if morgen else None)
    return {"aktuell": _block(cur, True), "naechster": _block(nxt)}


def _lesson(les, d):
    if not les:
        return None
    return {"date": d.isoformat(), "period": les.get("period"), "subject": les.get("subject"),
            "room": les.get("room"), "start": les.get("start"), "end": les.get("end"), "mark": les.get("mark")}


def schulstunde() -> dict:
    t, d0 = _minutes(), today()
    les0 = sorted(school.lessons_for(d0), key=lambda x: hm_to_min(x["start"]))
    cur = next((x for x in les0 if hm_to_min(x["start"]) <= t < hm_to_min(x["end"])), None)
    nxt = None
    for i in range(0, 15):
        d = d0 + timedelta(days=i)
        les = les0 if i == 0 else sorted(school.lessons_for(d), key=lambda x: hm_to_min(x["start"]))
        cand = next((x for x in les if i > 0 or hm_to_min(x["start"]) > t), None)
        if cand:
            nxt = _lesson(cand, d)
            break
    return {"aktuell": _lesson(cur, d0), "naechste": nxt}


def klassenarbeit():
    ex = school.exams_list(True)
    if not ex:
        return None
    e = ex[0]
    return {"id": e["id"], "date": e["date"], "subject": e["subject"], "tage": e["days_left"],
            "readiness": e["readiness"]}


def _widget(raw, endpoint):
    """Antwort eines Schulmanager-Startseiten-Widgets aus dem Mitschnitt (None, wenn nicht dabei)."""
    for c in (raw or {}).get("calls") or []:
        if isinstance(c, dict) and c.get("endpoint") == endpoint and c.get("status") == 200:
            return c.get("data")
    return None


def nachrichten():
    """Ungelesene Elternbriefe + Benachrichtigungen (aus dem Mitschnitt der Startseite) + Termine 7 Tage.
    Liest nur den Cache des Abholers, schickt nichts an den Schulmanager. Ohne Verbindung: null."""
    st = sm.status()
    if not st["connected"]:
        return None
    raw = sm.load_raw()
    briefe_raw = _widget(raw, "get-unread-letters-for-widget")
    briefe = None
    if isinstance(briefe_raw, list):
        briefe = [{"id": b.get("id"), "titel": _short(b.get("title"), 100), "datum": str(b.get("sentDate") or "")[:10]}
                  for b in briefe_raw if isinstance(b, dict)]
    n = _widget(raw, "get-new-notifications-count")
    return {"briefe_ungelesen": briefe, "benachrichtigungen_neu": n if isinstance(n, int) else None,
            "termine": sm.events_between(today(), today() + timedelta(days=7)), "stand": st["stand"]}


def claude_fragen() -> dict:
    ss = claude_tab.sessions("braucht_dich", 20)
    return {"anzahl": len(ss), "fragen": [{"id": s["id"], "titel": s["project"] or s["device"],
                                           "frage": _short(s["question"] or s["last_message"])} for s in ss[:5]]}


def schlaf() -> dict:
    """Schlafbloecke heute/morgen + die naechste Nacht (Abendblock heute bis Morgenblock morgen)."""
    d0, d1 = today(), today() + timedelta(days=1)
    tage = {}
    for key, d in (("heute", d0), ("morgen", d1)):
        tage[key] = [{"start": b["start"], "ende": b["end"]} for b in tag.day_blocks(d.isoformat())
                     if b["category"] == "schlafen"]
    abend = next((b for b in tage["heute"] if hm_to_min(b["start"]) >= 12 * 60), None)
    frueh = next((b for b in tage["morgen"] if b["start"] == "00:00"), None)
    nacht = None
    morgens = next((b for b in tage["heute"] if b["start"] == "00:00"), None)
    if morgens and _minutes() < hm_to_min(morgens["ende"]):     # mitten in der Nacht: die laufende Nacht
        nacht = {"von": f"{d0.isoformat()}T00:00", "bis": f"{d0.isoformat()}T{morgens['ende']}"}
    elif abend:
        bis = f"{d1.isoformat()}T{frueh['ende']}" if frueh else (
            f"{d1.isoformat()}T00:00" if abend["ende"] == "24:00" else f"{d0.isoformat()}T{abend['ende']}")
        nacht = {"von": f"{d0.isoformat()}T{abend['start']}", "bis": bis}
    return {**tage, "nacht": nacht}


def summary() -> dict:
    return {"stand": now_iso(), "wetter": _safe(wetter), "hausaufgaben": _safe(hausaufgaben),
            "block": _safe(bloecke), "schulstunde": _safe(schulstunde), "klassenarbeit": _safe(klassenarbeit),
            "nachrichten": _safe(nachrichten), "claude": _safe(claude_fragen), "schlaf": _safe(schlaf)}


@router.get("/summary")
def get_summary():
    return summary()
