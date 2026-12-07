"""Schule: Stundenplan + Klassenarbeiten aus dem Second Brain, Hausaufgaben, Noten, Vorbereitung, Quiz."""
import json
import re
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import config
from . import schulmanager as sm
from .auth import require_login
from .db import db, meta_get
from .util import (WEEKDAYS, get_settings, hm_to_min, now, now_iso, parse_date, today, weekday_key)

router = APIRouter(prefix="/api/school", tags=["schule"], dependencies=[Depends(require_login)])

STUNDENPLAN = "02_Projekte/Schule/Stundenplan.md"
KLASSENARBEITEN = "02_Projekte/Schule/Klassenarbeiten.md"

# Lehrerkuerzel-Zeile nutzt Fach-Kuerzel -> Fachname wie in der Tabelle
SUBJECT_ABBR = {
    "M": "Mathe", "G": "Geschichte", "D": "Deutsch", "E": "Englisch", "NWT": "NWT", "BIO": "Bio",
    "GEO": "Geo", "WBS": "WBS", "GK": "GK", "CH": "Chemie", "F": "Französisch", "SPO": "Sport",
    "PH": "Physik", "BK": "BK", "REV": "Religion",
}

_cache: dict[str, tuple[float, object]] = {}


def _read(rel: str) -> str | None:
    p = config.SECOND_BRAIN / rel
    try:
        return p.read_text(encoding="utf-8")
    except OSError:
        return None


def _cached(rel: str, parser, key: str | None = None):
    key = key or rel
    p = config.SECOND_BRAIN / rel
    try:
        mtime = p.stat().st_mtime
    except OSError:
        return parser(None)
    hit = _cache.get(key)
    if hit and hit[0] == mtime:
        return hit[1]
    val = parser(_read(rel))
    _cache[key] = (mtime, val)
    return val


# ---------- Stundenplan ----------

def _parse_timetable(text: str | None) -> dict:
    days = {k: [] for k in WEEKDAYS[:5]}
    out = {"stand": None, "days": days}
    if not text:
        return out
    m = re.search(r"Stand:\s*([^\n(]+)", text)
    if m:
        out["stand"] = m.group(1).strip().rstrip(".")
    rooms: dict[str, str] = {}
    default_room = None
    m = re.search(r"meist in Raum\s+([\w.]+)", text)
    if m:
        default_room = m.group(1).rstrip(".")
    m = re.search(r"Ausnahmen:\s*([^\n]+)", text)
    if m:
        for part in m.group(1).split(","):
            bits = part.strip().rstrip(".").rsplit(" ", 1)
            if len(bits) == 2:
                rooms[bits[0].strip().lower()] = bits[1]
    teachers: dict[str, str] = {}
    m = re.search(r"Lehrerk(?:ü|ue)rzel:\s*([^\n]+)", text)
    if m:
        for part in m.group(1).split(","):
            bits = part.strip().rstrip(".").split()
            if len(bits) == 2 and bits[0] in SUBJECT_ABBR:
                teachers[SUBJECT_ABBR[bits[0]].lower()] = bits[1]
    for line in text.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 6 and cells[0].isdigit():
            period = int(cells[0])
            for i, wd in enumerate(WEEKDAYS[:5]):
                subj = cells[1 + i] if 1 + i < len(cells) else ""
                if subj:
                    key = subj.lower()
                    days[wd].append({"period": period, "subject": subj,
                                     "room": rooms.get(key, default_room), "teacher": teachers.get(key)})
    return out


def periods() -> list[dict]:
    """Stundenzeiten: echte aus dem Schulmanager, sonst die (geschaetzten) aus den Einstellungen."""
    return sm.period_times() or get_settings()["period_times"]


def _sm_week() -> tuple[date, dict[str, list[dict]]] | None:
    """Diese Schulwoche (am Wochenende: die naechste) aus dem Schulmanager, Tag fuer Tag, falls vorhanden."""
    d = today()
    mon = sm.week_start(d) + (timedelta(days=7) if d.weekday() >= 5 else timedelta(0))
    days, any_day = {}, False
    for i, wd in enumerate(WEEKDAYS[:5]):
        les = sm.lessons_on(mon + timedelta(days=i))
        if les is not None:
            any_day = True
            days[wd] = [{"period": x["period"], "subject": x["subject"], "room": x["room"], "teacher": x["teacher"],
                         "mark": x["mark"], "note": x["note"], "original": x["original"],
                         "date": (mon + timedelta(days=i)).isoformat()} for x in les]
    return (mon, days) if any_day else None


def timetable() -> dict:
    tt = _cached(STUNDENPLAN, _parse_timetable)
    out = {"stand": tt["stand"], "periods": periods(), "days": dict(tt["days"]), "source": "notiz",
           "schulmanager": sm.status()}
    wk = _sm_week()
    if wk:
        mon, days = wk
        out["days"].update(days)
        out["source"] = "schulmanager"
        out["week_start"] = mon.isoformat()
        out["stand"] = f"Schulmanager, Woche ab {mon.strftime('%d.%m.%Y')}"
    return out


def _period_map() -> dict[int, dict]:
    return {p["n"]: p for p in periods()}


# ---------- Ferien ----------

def _parse_holidays(text: str | None) -> list[tuple[date, date, str]]:
    out = []
    if not text:
        return out
    sec = text.split("## Ferien", 1)
    if len(sec) < 2:
        return out
    for line in sec[1].splitlines():
        line = line.strip("- ").strip()
        if not line:
            continue
        for m in re.finditer(r"(\d{2})\.(\d{2})\.(\d{4})?\s*bis\s*(\d{2})\.(\d{2})\.(\d{4})", line):
            d1, m1, y1, d2, m2, y2 = m.groups()
            y2 = int(y2)
            y1 = int(y1) if y1 else (y2 - 1 if int(m1) > int(m2) else y2)
            name = re.split(r"\s*(?:ca\.\s*)?\d", line[:m.start()] or line)[0].strip() or "Ferien"
            try:
                out.append((date(y1, int(m1), int(d1)), date(y2, int(m2), int(d2)), name))
            except ValueError:
                pass
        for part in line.split(","):
            m = re.fullmatch(r"\s*(\d{2})\.(\d{2})\.(\d{4})?\s+([A-Za-zÄÖÜäöüß][^,]*)", part)
            if m and "bis" not in part:
                dd, mm, yy, name = m.groups()
                y = int(yy) if yy else (2026 if int(mm) >= 8 else 2027)
                try:
                    dt = date(y, int(mm), int(dd))
                    out.append((dt, dt, name.strip()))
                except ValueError:
                    pass
    return out


def holiday_for(d: date) -> str | None:
    if d.weekday() >= 5:
        return "Wochenende"
    if sm.holidays_known():           # Schulmanager kennt alle Ferien und Feiertage genau
        return sm.holiday_on(d)
    for a, b, name in _cached(KLASSENARBEITEN, _parse_holidays, "ferien"):
        if a <= d <= b:
            return name
    return None


def lessons_for(d: date, include_cancelled: bool = False) -> list[dict]:
    """Stunden eines Tages mit Zeiten (leer an Ferien/Wochenende). Mit Schulmanager-Daten: echte Stunden des
    Datums inkl. mark (entfall/vertretung/ka/test); entfallene nur mit include_cancelled."""
    if d.weekday() >= 5:
        return []
    pm = _period_map()
    real = sm.lessons_on(d)
    if real is not None:
        out = []
        for les in real:
            if les["mark"] == "entfall" and not include_cancelled:
                continue
            p = pm.get(les["period"], {})
            les["start"] = les["start"] or p.get("start")
            les["end"] = les["end"] or p.get("end")
            if les["start"] and les["end"]:
                out.append(les)
        return out
    if holiday_for(d):
        return []
    tt = _cached(STUNDENPLAN, _parse_timetable)
    out = []
    for les in tt["days"].get(weekday_key(d), []):
        p = pm.get(les["period"])
        if p:
            out.append({**les, "start": p["start"], "end": p["end"]})
    return out


# ---------- Klassenarbeiten ----------

def _parse_exams(text: str | None) -> list[tuple[str, str, str | None]]:
    out = []
    if not text:
        return out
    part = text.split("## Klassenarbeiten", 1)[-1].split("\n## ", 1)[0]
    year = None
    last_month = None
    for line in part.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 2:
            continue
        m = re.search(r"(\d{2})\.(\d{2})\.(\d{4})?", cells[0])
        if not m:
            continue
        dd, mm, yy = m.groups()
        if yy:
            year = int(yy)
        elif year is None:
            year = today().year
        elif last_month and int(mm) < last_month:
            year += 1
        last_month = int(mm)
        subj = cells[1]
        note = None
        mm2 = re.search(r"\((.*?)\)", subj)
        if mm2:
            note = mm2.group(1)
            subj = subj[:mm2.start()].strip()
        out.append((date(year, int(mm), int(dd)).isoformat(), subj, note))
    return out


def sync_exams() -> None:
    """Klassenarbeiten aus der Notiz und dem Schulmanager in die DB uebernehmen (Themen/Bereitschaft bleiben)."""
    exams = _cached(KLASSENARBEITEN, _parse_exams)
    with db() as con:
        for d, subj, note in exams:
            con.execute("INSERT INTO exams(date, subject, note, source) VALUES(?,?,?,'notiz') "
                        "ON CONFLICT(date, subject) DO NOTHING", (d, subj, note))
        for e in sm.data()["exams"]:
            kind = e["kind"] or ""
            note = kind if kind and not re.search(r"klassenarbeit|klausur", kind, re.I) else None
            if e["note"]:
                note = f"{note}: {e['note']}" if note else e["note"]
            # gleiche KA schon da (Notiz schreibt z. B. "Biologie", Schulmanager "Bio")? Dann nicht doppelt anlegen
            same = [r for r in con.execute("SELECT id, subject, note FROM exams WHERE date=?", (e["date"],))
                    if sm.subject_name(r["subject"]) == e["subject"]]
            if same:
                if note and not same[0]["note"]:
                    con.execute("UPDATE exams SET note=? WHERE id=?", (note, same[0]["id"]))
                continue
            con.execute("INSERT INTO exams(date, subject, note, source) VALUES(?,?,?,'schulmanager') "
                        "ON CONFLICT(date, subject) DO NOTHING", (e["date"], e["subject"], note))


def _exam_out(r) -> dict:
    topics = json.loads(r["topics"] or "[]")
    readiness = r["readiness"]
    if topics:
        readiness = round(100 * sum(1 for t in topics if t.get("ready")) / len(topics))
    cached = meta_get(f"exam_brief:{r['id']}") or {}
    return {"id": r["id"], "date": r["date"], "subject": r["subject"],
            "days_left": (parse_date(r["date"]) - today()).days,
            "topics": topics, "readiness": readiness, "note": r["note"],
            "source": r["source"], "brief_ready": bool(cached.get("brief"))}


def exams_list(upcoming: bool = True, within_days: int | None = None) -> list[dict]:
    sync_exams()
    q = "SELECT * FROM exams"
    args: list = []
    if upcoming:
        q += " WHERE date >= ?"
        args.append(today().isoformat())
    q += " ORDER BY date"
    with db() as con:
        rows = [_exam_out(r) for r in con.execute(q, args)]
    if within_days is not None:
        rows = [r for r in rows if r["days_left"] <= within_days]
    return rows


@router.get("/timetable")
def get_timetable():
    return timetable()


@router.get("/exams")
def get_exams(upcoming: bool = True):
    return exams_list(upcoming)


@router.get("/exams/{exam_id}/brief")
def get_exam_brief(exam_id: int):
    """Worum geht's: Themen, Uebersicht, Abfrage-Fragen + Quellen (status fertig|veraltet|fehlt|laeuft|kein_key|kein_material)."""
    from . import ka_brief
    b = ka_brief.brief(exam_id)
    if not b:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return b


@router.post("/exams/{exam_id}/brief")
def post_exam_brief(exam_id: int, refresh: bool = False):
    """Uebersicht (neu) erzeugen lassen; laeuft im Hintergrund, danach GET abfragen."""
    from . import ka_brief
    if not ka_brief.brief(exam_id):
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return ka_brief.start(exam_id, force=refresh)


@router.get("/search")
def get_search(q: str, fach: str | None = None, kind: str | None = None, limit: int = 12):
    """Suche in allen Schul-Quellen (notiz, merkzettel, unterlage, lernplan, schuljahr, onenote, buch)."""
    from . import wissen
    return wissen.search(q, fach, [k for k in (kind or "").split(",") if k] or None, min(max(limit, 1), 40))


@router.get("/source")
def get_source(id: str):
    from . import wissen
    d = wissen.read_doc(id, 40000)
    if not d:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return d


@router.get("/sources")
def get_sources():
    from . import wissen
    return wissen.stats()


class Topic(BaseModel):
    text: str
    ready: bool = False


class ExamPatch(BaseModel):
    topics: list[Topic] | None = None
    readiness: int | None = Field(None, ge=0, le=100)
    note: str | None = None
    date: str | None = None


def update_exam(exam_id: int, p: ExamPatch) -> dict:
    sets, args = [], []
    if p.topics is not None:
        sets.append("topics=?")
        args.append(json.dumps([t.model_dump() for t in p.topics], ensure_ascii=False))
    for f in ("readiness", "note", "date"):
        v = getattr(p, f)
        if v is not None:
            sets.append(f"{f}=?")
            args.append(v)
    with db() as con:
        if sets:
            con.execute(f"UPDATE exams SET {', '.join(sets)} WHERE id=?", args + [exam_id])
        r = con.execute("SELECT * FROM exams WHERE id=?", (exam_id,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return _exam_out(r)


@router.patch("/exams/{exam_id}")
def patch_exam(exam_id: int, p: ExamPatch):
    return update_exam(exam_id, p)


class ExamIn(BaseModel):
    date: str
    subject: str


@router.post("/exams", status_code=201)
def add_exam(e: ExamIn):
    parse_date(e.date)
    with db() as con:
        con.execute("INSERT INTO exams(date, subject, source) VALUES(?,?,'app') ON CONFLICT DO NOTHING",
                    (e.date, e.subject))
        r = con.execute("SELECT * FROM exams WHERE date=? AND subject=?", (e.date, e.subject)).fetchone()
    return _exam_out(r)


# ---------- Vorbereitung ----------

def prep_for(d: str) -> dict[int, dict]:
    with db() as con:
        return {r["period"]: dict(r) for r in con.execute("SELECT * FROM prep WHERE date=?", (d,))}


class PrepIn(BaseModel):
    date: str
    period: int
    subject: str | None = None
    text: str


def save_prep(p: PrepIn, source: str = "app") -> dict:
    parse_date(p.date)
    with db() as con:
        con.execute("INSERT INTO prep(date, period, subject, text, source, updated) VALUES(?,?,?,?,?,?) "
                    "ON CONFLICT(date, period) DO UPDATE SET subject=excluded.subject, text=excluded.text, "
                    "source=excluded.source, updated=excluded.updated",
                    (p.date, p.period, p.subject, p.text, source, now_iso()))
    return prep_for(p.date)[p.period]


@router.get("/prep")
def get_prep(date: str):
    return list(prep_for(date).values())


@router.put("/prep")
def put_prep(p: PrepIn):
    return save_prep(p)


# ---------- Tag ----------

def school_day(d: date) -> dict:
    lessons = lessons_for(d, include_cancelled=True)
    prep = prep_for(d.isoformat())
    cur = None
    if d == today():
        t = now().hour * 60 + now().minute
        for les in lessons:
            if les.get("mark") != "entfall" and hm_to_min(les["start"]) <= t < hm_to_min(les["end"]):
                cur = les["period"]
    out_lessons = []
    for les in lessons:
        p = prep.get(les["period"])
        out_lessons.append({**les, "prep": {"text": p["text"], "source": p["source"], "updated": p["updated"]}
                            if p else None})
    holiday = holiday_for(d)
    if holiday and holiday != "Wochenende" and lessons:
        holiday = None      # Schulmanager hat echte Stunden: die Ferien-Notiz war ungenau
    return {"date": d.isoformat(), "holiday": holiday, "current_period": cur, "lessons": out_lessons,
            "homework_due": homework_list(done=False, due_until=(d + timedelta(days=1)).isoformat()),
            "exams_soon": exams_list(True, 14),
            "changes": [x for x in out_lessons if x.get("mark") in ("entfall", "vertretung")],
            "events": sm.events_between(d, d), "schulmanager": sm.status()}


def changes_ahead(days: int = 7) -> list[dict]:
    """Entfall/Vertretung ab heute (Schulmanager)."""
    out = []
    for i in range(days):
        dd = today() + timedelta(days=i)
        for x in sm.changes_on(dd):
            out.append({"date": dd.isoformat(), **x})
    return out


def schulmanager_overview() -> dict:
    return {**sm.status(), "changes": changes_ahead(7),
            "events": sm.events_between(today(), today() + timedelta(days=14))}


@router.get("/schulmanager")
def get_schulmanager():
    """Verbindungsstatus + Entfall/Vertretung der naechsten 7 Tage + Termine der naechsten 14 Tage."""
    return schulmanager_overview()


@router.get("/day")
def get_day(date: str | None = None):
    return school_day(parse_date(date) if date else today())


# ---------- Hausaufgaben ----------

def sync_homework() -> None:
    """Hausaufgaben aus dem Schulmanager uebernehmen (nur neue der letzten 14 Tage; abhaken bleibt in Jimmy)."""
    items = sm.data()["homework"]
    if not items:
        return
    cutoff = (today() - timedelta(days=14)).isoformat()
    with db() as con:
        known = {r[0] for r in con.execute("SELECT ext_id FROM homework WHERE ext_id IS NOT NULL")}
        for h in items:
            ref = h["given"] or h["due"]          # Aufgabe-Datum zaehlt (faellig ist oft nur geschaetzt)
            if h["ext_id"] in known or (ref and ref < cutoff):
                continue
            con.execute("INSERT INTO homework(subject, text, due, created, source, ext_id) VALUES(?,?,?,?,?,?)",
                        (h["subject"], h["text"], h["due"], now_iso(), "schulmanager", h["ext_id"]))


def homework_list(done: bool | None = None, due_until: str | None = None) -> list[dict]:
    sync_homework()
    q, args = "SELECT * FROM homework WHERE 1=1", []
    if done is not None:
        q += " AND done=?"
        args.append(int(done))
    if due_until:
        q += " AND (due IS NULL OR due <= ?)"
        args.append(due_until)
    q += " ORDER BY done, due IS NULL, due, id"
    with db() as con:
        return [{**dict(r), "done": bool(r["done"])} for r in con.execute(q, args)]


class HomeworkIn(BaseModel):
    subject: str
    text: str
    due: str | None = None


class HomeworkPatch(BaseModel):
    subject: str | None = None
    text: str | None = None
    due: str | None = None
    done: bool | None = None


@router.get("/homework")
def get_homework(done: bool | None = None):
    return homework_list(done)


def add_homework(h: HomeworkIn) -> dict:
    with db() as con:
        cur = con.execute("INSERT INTO homework(subject, text, due, created) VALUES(?,?,?,?)",
                          (h.subject, h.text, h.due, now_iso()))
        r = con.execute("SELECT * FROM homework WHERE id=?", (cur.lastrowid,)).fetchone()
    return {**dict(r), "done": bool(r["done"])}


@router.post("/homework", status_code=201)
def post_homework(h: HomeworkIn):
    return add_homework(h)


@router.patch("/homework/{hid}")
def patch_homework(hid: int, h: HomeworkPatch):
    data = h.model_dump(exclude_none=True)
    if "done" in data:
        data["done"] = int(data["done"])
    with db() as con:
        if data:
            con.execute(f"UPDATE homework SET {', '.join(f'{k}=?' for k in data)} WHERE id=?",
                        list(data.values()) + [hid])
        r = con.execute("SELECT * FROM homework WHERE id=?", (hid,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {**dict(r), "done": bool(r["done"])}


@router.delete("/homework/{hid}")
def delete_homework(hid: int):
    with db() as con:
        if con.execute("DELETE FROM homework WHERE id=?", (hid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}


# ---------- Noten ----------

class GradeIn(BaseModel):
    subject: str
    grade: float = Field(ge=1.0, le=6.0)
    kind: str = "ka"
    date: str | None = None
    note: str | None = None


def sync_grades() -> None:
    items = sm.data()["grades"]
    if not items:
        return
    with db() as con:
        known = {r[0] for r in con.execute("SELECT ext_id FROM grades WHERE ext_id IS NOT NULL")}
        for g in items:
            if g["ext_id"] not in known:
                con.execute("INSERT INTO grades(subject, grade, kind, date, created, source, ext_id) VALUES(?,?,?,?,?,?,?)",
                            (g["subject"], g["grade"], g["kind"], g["date"], now_iso(), "schulmanager", g["ext_id"]))


def grades_overview() -> dict:
    sync_grades()
    with db() as con:
        rows = [dict(r) for r in con.execute("SELECT id, subject, grade, kind, date, note, source FROM grades ORDER BY date, id")]
    avg: dict[str, list[float]] = {}
    for r in rows:
        avg.setdefault(r["subject"], []).append(r["grade"])
    return {"grades": rows, "averages": {k: round(sum(v) / len(v), 2) for k, v in avg.items()},
            "schulmanager": sm.status()["grades"]}


def add_grade(g: GradeIn) -> dict:
    with db() as con:
        con.execute("INSERT INTO grades(subject, grade, kind, date, note, created) VALUES(?,?,?,?,?,?)",
                    (g.subject, g.grade, g.kind, g.date, g.note, now_iso()))
    return grades_overview()


@router.get("/grades")
def get_grades():
    return grades_overview()


@router.post("/grades", status_code=201)
def post_grade(g: GradeIn):
    return add_grade(g)


@router.delete("/grades/{gid}")
def delete_grade(gid: int):
    with db() as con:
        if con.execute("DELETE FROM grades WHERE id=?", (gid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}


# ---------- Quiz ----------

class QuizIn(BaseModel):
    subject: str
    topic: str | None = None
    exam_id: int | None = None
    count: int = Field(5, ge=1, le=15)


@router.post("/quiz")
def quiz(q: QuizIn):
    from . import brain
    topics = []
    if q.exam_id:
        with db() as con:
            r = con.execute("SELECT * FROM exams WHERE id=?", (q.exam_id,)).fetchone()
        if r:
            topics = [t["text"] for t in json.loads(r["topics"] or "[]")]
    try:
        return brain.make_quiz(q.subject, q.topic, topics, q.count)
    except brain.NoKeyError as e:
        raise HTTPException(status_code=503, detail=str(e))
