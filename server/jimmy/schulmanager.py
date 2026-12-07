"""Schulmanager-Daten fuer Jimmy: liest den Cache data/schulmanager.json und macht daraus Jimmy-Daten.

Den Cache schreibt der Abholer (server/schulmanager_abholer.py, laeuft mit dem Jarvis-venv und nutzt Jarvis'
Schulmanager-Login, Timer jimmy-schulmanager.timer). Der Cache enthaelt die rohen Antworten der Schulmanager-API
(/api/calls, je module/endpoint). Hier wird nur gelesen und umgeformt, nie etwas an den Schulmanager geschickt.

Ohne Cache (Zugang fehlt) liefert status() connected=False und alle Teile sind leer, dann nutzt school.py weiter
die Notizen und die geschaetzten Stundenzeiten.
Nur config importieren (kein FastAPI), damit die Tests ohne Server laufen.
"""
import json
import re
from datetime import date, datetime, timedelta

from . import config

CACHE = config.DATA_DIR / "schulmanager.json"
MAX_AGE_HOURS = 36          # aelter: Daten gelten als veraltet (stale), werden aber weiter genutzt

# Fach-Kuerzel (Schulmanager) -> Fachname wie in Stundenplan.md
ABBR = {
    "M": "Mathe", "MA": "Mathe", "G": "Geschichte", "GE": "Geschichte", "D": "Deutsch", "DE": "Deutsch",
    "E": "Englisch", "EN": "Englisch", "NWT": "NWT", "BIO": "Bio", "BI": "Bio", "GEO": "Geo", "EK": "Geo",
    "WBS": "WBS", "GK": "GK", "CH": "Chemie", "F": "Französisch", "FR": "Französisch", "SPO": "Sport",
    "SP": "Sport", "PH": "Physik", "BK": "BK", "REV": "Religion", "RE": "Religion", "REK": "Religion",
    "ETH": "Ethik", "INF": "Informatik", "MU": "Musik",
}
LONG = {
    "mathematik": "Mathe", "mathe": "Mathe", "biologie": "Bio", "geographie": "Geo", "erdkunde": "Geo",
    "chemie": "Chemie", "physik": "Physik", "deutsch": "Deutsch", "englisch": "Englisch",
    "französisch": "Französisch", "franzoesisch": "Französisch", "geschichte": "Geschichte", "sport": "Sport",
    "religion": "Religion", "evangelische religion": "Religion", "bildende kunst": "BK", "kunst": "BK",
    "gemeinschaftskunde": "GK", "wirtschaft / berufs- und studienorientierung": "WBS",
    "wirtschaft/berufs- und studienorientierung": "WBS", "naturwissenschaft und technik": "NWT",
}

_mem: dict = {"mtime": None, "raw": None, "norm": None}


# ---------- Cache lesen ----------

def load_raw() -> dict | None:
    try:
        mtime = CACHE.stat().st_mtime
    except OSError:
        _mem.update(mtime=None, raw=None, norm=None)
        return None
    if _mem["mtime"] != mtime:
        try:
            raw = json.loads(CACHE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raw = None
        _mem.update(mtime=mtime, raw=raw if isinstance(raw, dict) else None, norm=None)
    return _mem["raw"]


def data() -> dict:
    """Normalisierte Daten (gecacht bis sich die Datei aendert)."""
    raw = load_raw()
    if _mem["norm"] is None:
        _mem["norm"] = normalize(raw)
    return _mem["norm"]


def cache_mtime() -> float | None:
    load_raw()
    return _mem["mtime"]


def status() -> dict:
    raw = load_raw()
    d = data()
    stand = d.get("stand")
    age = None
    if stand:
        try:
            age = round((datetime.now() - datetime.fromisoformat(stand)).total_seconds() / 3600, 1)
        except ValueError:
            age = None
    connected = bool(d.get("has_data"))
    return {
        "connected": connected,
        "state": ("verbunden" if connected and (age is None or age <= MAX_AGE_HOURS) else
                  "veraltet" if connected else "nicht verbunden"),
        "stand": stand,
        "age_hours": age,
        "last_check": (raw or {}).get("geprueft"),
        "last_ok": bool((raw or {}).get("ok")),
        "error": (raw or {}).get("fehler") if raw else "Noch nie abgeholt (Zugang fehlt oder Abholer lief noch nicht).",
        "has_credentials": (raw or {}).get("zugang"),
        "parts": {k: len(d[k]) if isinstance(d[k], (list, dict)) else 0
                  for k in ("lessons", "period_times", "homework", "exams", "events", "grades", "holidays")},
        "grades": ("verfügbar" if d.get("grades_available") else
                   "nicht verfügbar (Noten sind im Schulmanager für Schüler nicht freigeschaltet)" if connected else
                   "nicht verbunden"),
    }


# ---------- Helfer ----------

def _s(v) -> str:
    if v is None:
        return ""
    if isinstance(v, dict):
        for k in ("name", "label", "title", "abbreviation", "text"):
            if v.get(k):
                return str(v[k]).strip()
        return ""
    return str(v).strip()


def _hm(v) -> str | None:
    m = re.match(r"(\d{1,2}):(\d{2})", str(v or "").strip())
    return f"{int(m.group(1)):02d}:{m.group(2)}" if m else None


def _date(v) -> str | None:
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(v or "").strip())
    if m:
        return m.group(0)
    m = re.match(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", str(v or "").strip())
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return None


def _int(v) -> int | None:
    try:
        return int(str(v).strip())
    except (TypeError, ValueError):
        return None


def subject_name(subj, label=None) -> str:
    """Schulmanager-Fach -> Jimmy-Fachname (Kuerzel zuerst, dann langer Name)."""
    abbr = ""
    name = ""
    if isinstance(subj, dict):
        abbr = str(subj.get("abbreviation") or "").strip()
        name = str(subj.get("name") or subj.get("longName") or "").strip()
    elif subj:
        name = str(subj).strip()
    for cand in (abbr, label, name):
        c = str(cand or "").strip()
        if not c:
            continue
        key = re.sub(r"[\d_\-\s]+$", "", c).upper()        # "M1", "BIO-2" -> "M", "BIO"
        if key in ABBR:
            return ABBR[key]
        if c.lower() in LONG:
            return LONG[c.lower()]
    return name or abbr or str(label or "").strip() or "?"


def _teachers(lesson: dict) -> str | None:
    ts = lesson.get("teachers") or ([lesson["teacher"]] if lesson.get("teacher") else [])
    out = []
    for t in ts if isinstance(ts, list) else [ts]:
        if isinstance(t, dict):
            out.append(str(t.get("abbreviation") or t.get("lastname") or t.get("name") or "").strip())
        elif t:
            out.append(str(t).strip())
    out = [x for x in out if x]
    return ", ".join(out) or None


def _room(lesson: dict) -> str | None:
    r = lesson.get("room") or lesson.get("rooms")
    if isinstance(r, list):
        return ", ".join(x for x in (_s(i) for i in r) if x) or None
    return _s(r) or None


def _lesson_info(lesson) -> dict | None:
    if not isinstance(lesson, dict) or not lesson:
        return None
    return {"subject": subject_name(lesson.get("subject"), lesson.get("subjectLabel")),
            "teacher": _teachers(lesson), "room": _room(lesson)}


# ---------- Aufrufe aus dem Cache ----------

def _calls(raw: dict | None, *needles: str) -> list:
    """Alle erfolgreichen Antworten, deren module/endpoint eines der Stichwoerter enthaelt (direkt zuerst)."""
    out = []
    for c in (raw or {}).get("calls") or []:
        if not isinstance(c, dict) or c.get("status") not in (200, None) or c.get("data") is None:
            continue
        name = f"{c.get('module') or ''}/{c.get('endpoint') or ''}".lower()
        if any(n in name for n in needles):
            out.append(c)
    out.sort(key=lambda c: 0 if c.get("quelle") == "direkt" else 1)
    return out


def _items(d) -> list:
    if isinstance(d, list):
        return d
    if isinstance(d, dict):
        if isinstance(d.get("nonRecurringEvents"), list) or isinstance(d.get("recurringEvents"), list):
            return (d.get("nonRecurringEvents") or []) + (d.get("recurringEvents") or [])
        for k in ("lessons", "items", "data", "homeworks", "homework", "exams", "events", "grades", "classHours"):
            if isinstance(d.get(k), list):
                return d[k]
    return []


# ---------- Normalisieren ----------

def parse_period_times(raw: dict | None) -> list[dict]:
    seen: dict[int, dict] = {}
    for c in _calls(raw, "class-hour", "classhour"):
        for h in _items(c["data"]):
            if not isinstance(h, dict):
                continue
            n = _int(h.get("number") or h.get("n"))
            a, b = _hm(h.get("from") or h.get("start")), _hm(h.get("until") or h.get("to") or h.get("end"))
            if n and a and b and n not in seen:
                seen[n] = {"n": n, "start": a, "end": b}
    if not seen:      # aus den Stunden selbst ableiten
        for c in _calls(raw, "lesson"):
            for it in _items(c["data"]):
                ch = it.get("classHour") if isinstance(it, dict) else None
                if isinstance(ch, dict):
                    n = _int(ch.get("number"))
                    a, b = _hm(ch.get("from")), _hm(ch.get("until"))
                    if n and a and b and n not in seen:
                        seen[n] = {"n": n, "start": a, "end": b}
    return [seen[k] for k in sorted(seen)]


def _mark(it: dict, actual: dict | None, originals: list) -> str | None:
    typ = str(it.get("type") or "").lower()
    if it.get("isCancelled") or it.get("cancelled") or "cancel" in typ or "entfall" in typ or (not actual and originals):
        return "entfall"
    if (it.get("isSubstitution") or it.get("isChanged") or it.get("isNew") or "substitut" in typ or "vertret" in typ
            or "change" in typ or "special" in typ):
        return "vertretung"
    if actual and originals:
        o = originals[0]
        if any(actual.get(k) and o.get(k) and actual[k] != o[k] for k in ("subject", "teacher", "room")):
            return "vertretung"
    return None


def parse_lessons(raw: dict | None, period_times: list[dict]) -> dict[str, list[dict]]:
    """{datum: [{period, start, end, subject, room, teacher, mark, note, original}]}"""
    pm = {p["n"]: p for p in period_times}
    days: dict[str, dict[int, dict]] = {}
    for c in _calls(raw, "lesson"):
        for it in _items(c["data"]):
            if not isinstance(it, dict):
                continue
            ds = _date(it.get("date") or it.get("day"))
            ch = it.get("classHour") or {}
            n = _int(ch.get("number") if isinstance(ch, dict) else ch) or _int(it.get("period") or it.get("classHourNumber"))
            if not ds or not n:
                continue
            actual = _lesson_info(it.get("actualLesson") or it.get("lesson"))
            origs = [x for x in (_lesson_info(o) for o in (it.get("originalLessons") or [])) if x]
            if not actual and not origs and it.get("subject"):
                actual = _lesson_info(it)
            if not actual and not origs:
                ev = _s(it.get("event")) or _s(it.get("comment"))
                if not ev:
                    continue
                actual = {"subject": ev, "teacher": None, "room": None}
            mark = _mark(it, actual, origs)
            base = actual or origs[0]
            if mark == "entfall" and origs:
                base = origs[0]
            p = pm.get(n, {})
            start = _hm(ch.get("from")) if isinstance(ch, dict) else None
            end = _hm(ch.get("until")) if isinstance(ch, dict) else None
            note = " ".join(x for x in (_s(it.get("comment")), _s((it.get("actualLesson") or {}).get("comment"))
                                        if isinstance(it.get("actualLesson"), dict) else "") if x) or None
            entry = {"period": n, "start": start or p.get("start"), "end": end or p.get("end"),
                     "subject": base["subject"], "room": base["room"], "teacher": base["teacher"],
                     "mark": mark, "note": note,
                     "original": origs[0] if mark and origs and origs[0] != base else None}
            day = days.setdefault(ds, {})
            old = day.get(n)
            # Pro Stunde ein Eintrag; Kurse parallel (z. B. Religion/Ethik) -> erster echter gewinnt
            if old is None:
                day[n] = entry
            elif old["mark"] == "entfall" and mark != "entfall":
                # z. B. Stundentausch: ausgefallene Stunde + neue Stunde im selben Platz -> Vertretung
                orig = {k: old[k] for k in ("subject", "teacher", "room")}
                entry["mark"] = entry["mark"] or "vertretung"
                entry["original"] = entry["original"] or (orig if orig != {k: entry[k] for k in orig} else None)
                day[n] = entry
            elif mark == "vertretung" and old["mark"] is None:
                # neue/geaenderte Stunde (z. B. Stundentausch) neben der regulaeren: die neue findet statt
                orig = {k: old[k] for k in ("subject", "teacher", "room")}
                entry["original"] = entry["original"] or (orig if orig != {k: entry[k] for k in orig} else None)
                day[n] = entry
            elif mark == "entfall" and old["mark"] != "entfall" and not old["original"]:
                orig = {k: entry[k] for k in ("subject", "teacher", "room")}
                old["mark"] = old["mark"] or "vertretung"
                old["original"] = orig if orig != {k: old[k] for k in orig} else None
    return {ds: [v[k] for k in sorted(v)] for ds, v in sorted(days.items())}


def parse_exams(raw: dict | None) -> list[dict]:
    out, seen = [], set()
    for c in _calls(raw, "exam"):
        for it in _items(c["data"]):
            if not isinstance(it, dict):
                continue
            ds = _date(it.get("date") or it.get("startDate") or it.get("start"))
            if not ds:
                continue
            subj = subject_name(it.get("subject"), it.get("subjectLabel"))
            kind = _s(it.get("type")) or _s(it.get("examType")) or "Klassenarbeit"
            ch = it.get("startClassHour") or it.get("classHour") or {}
            period = _int(ch.get("number")) if isinstance(ch, dict) else _int(ch)
            key = (ds, subj)
            if key in seen:
                continue
            seen.add(key)
            out.append({"date": ds, "subject": subj, "kind": kind,
                        "mark": "test" if re.search(r"test|lzk|lernzielkontrolle|vokabel", kind, re.I) else "ka",
                        "period": period, "note": _s(it.get("comment")) or None})
    return sorted(out, key=lambda e: e["date"])


def parse_holidays(raw: dict | None) -> list[dict]:
    out, seen = [], set()
    for c in _calls(raw, "holiday"):
        for it in _items(c["data"]):
            if not isinstance(it, dict):
                continue
            a, b = _date(it.get("start") or it.get("date")), _date(it.get("end") or it.get("start") or it.get("date"))
            name = _s(it.get("name")) or "Ferien"
            if a and b and (a, b, name) not in seen:
                seen.add((a, b, name))
                out.append({"start": a, "end": b, "name": name})
    return sorted(out, key=lambda h: h["start"])


def _due_dates(homework: list[dict], lessons: dict[str, list[dict]]) -> None:
    """Schulmanager liefert nur das Aufgabe-Datum: faellig = naechste (nicht entfallene) Stunde des Fachs danach."""
    by_subject: dict[str, list[str]] = {}
    for ds, ls in lessons.items():
        for x in ls:
            if x["mark"] != "entfall":
                by_subject.setdefault(x["subject"], []).append(ds)
    for h in homework:
        if h["due"] or not h["given"]:
            continue
        nxt = sorted(d for d in set(by_subject.get(h["subject"], [])) if d > h["given"])
        if nxt:
            h["due"] = nxt[0]
            h["due_guess"] = True


def parse_homework(raw: dict | None) -> list[dict]:
    out, seen = [], set()
    for c in _calls(raw, "homework"):
        for it in _items(c["data"]):
            if not isinstance(it, dict):
                continue
            text = (_s(it.get("homework")) or _s(it.get("text")) or _s(it.get("description")) or
                    _s(it.get("content")))
            if not text:
                continue
            subj = subject_name(it.get("subject"), it.get("subjectLabel"))
            given = _date(it.get("date") or it.get("lessonDate") or it.get("createdAt"))
            due = _date(it.get("dueDate") or it.get("due") or it.get("deadline") or it.get("until"))
            key = (subj, text, given, due)
            if key in seen:
                continue
            seen.add(key)
            out.append({"subject": subj, "text": text, "given": given, "due": due, "due_guess": False,
                        "ext_id": "sm:" + _hash(f"{subj}|{text}|{given}|{due}")})
    return out


def parse_events(raw: dict | None) -> list[dict]:
    out, seen = [], set()
    for c in _calls(raw, "event", "calendar", "termin"):
        for it in _items(c["data"]):
            if not isinstance(it, dict):
                continue
            title = _s(it.get("summary")) or _s(it.get("title")) or _s(it.get("name")) or _s(it.get("description"))
            start = str(it.get("start") or it.get("startDate") or it.get("date") or "")
            if not title or not _date(start):
                continue
            end = str(it.get("end") or it.get("endDate") or start)
            ev = {"date": _date(start), "end_date": _date(end) or _date(start),
                  "time": None if it.get("allDay") else _hm(start[11:16] if "T" in start else ""),
                  "title": title, "place": _s(it.get("location")) or None}
            if it.get("allDay") and ev["end_date"] > ev["date"] and "T" in end and end[11:16] == "00:00":
                ev["end_date"] = (date.fromisoformat(ev["end_date"]) - timedelta(days=1)).isoformat()  # exklusives Ende
            key = (ev["date"], ev["time"], title)
            if key not in seen:
                seen.add(key)
                out.append(ev)
    return sorted(out, key=lambda e: (e["date"], e["time"] or ""))


def parse_grades(raw: dict | None) -> list[dict]:
    out = []

    def grade_of(it):
        for k in ("value", "grade", "note", "mark"):
            v = it.get(k)
            if isinstance(v, dict):
                v = v.get("value") or v.get("name")
            try:
                g = float(str(v).replace(",", ".").rstrip("+-"))
            except (TypeError, ValueError):
                continue
            if 1.0 <= g <= 6.0:
                return g
        return None

    def walk(x, subj=None):
        if isinstance(x, list):
            for i in x:
                walk(i, subj)
        elif isinstance(x, dict):
            s = x.get("subject")
            subj2 = subject_name(s, x.get("subjectLabel")) if s else subj
            g = grade_of(x)
            if g is not None and subj2:
                ds = _date(x.get("date"))
                out.append({"subject": subj2, "grade": g, "kind": _s(x.get("type")) or _s(x.get("category")) or "sonstiges",
                            "date": ds, "ext_id": "sm:" + _hash(f"{subj2}|{g}|{ds}|{_s(x.get('id'))}|{_s(x.get('type'))}")})
                return
            for v in x.values():
                if isinstance(v, (list, dict)):
                    walk(v, subj2)

    for c in _calls(raw, "grade", "note"):
        walk(c["data"])
    return out


def _hash(s: str) -> str:
    import hashlib
    return hashlib.sha1(s.encode("utf-8")).hexdigest()[:16]


def normalize(raw: dict | None) -> dict:
    empty = {"has_data": False, "stand": None, "lessons": {}, "period_times": [], "homework": [], "exams": [],
             "events": [], "grades": [], "grades_available": False, "holidays": [], "range": None}
    if not raw or not raw.get("calls"):
        return {**empty, "stand": (raw or {}).get("stand")}
    pt = parse_period_times(raw)
    lessons = parse_lessons(raw, pt)
    exams = parse_exams(raw)
    # KA/Test-Marke in die passende Stunde
    for e in exams:
        for les in lessons.get(e["date"], []):
            if les["subject"] == e["subject"] and not les["mark"] and (e["period"] in (None, les["period"])):
                les["mark"] = e["mark"]
    rng = (raw.get("zeitraum") or {})
    hw = parse_homework(raw)
    _due_dates(hw, lessons)
    grades = parse_grades(raw)
    out = {"has_data": bool(lessons or exams or pt), "stand": raw.get("stand"), "lessons": lessons,
           "period_times": pt, "homework": hw, "exams": exams, "events": parse_events(raw),
           "grades": grades, "grades_available": bool(grades), "holidays": parse_holidays(raw),
           "range": rng if rng.get("start") else None}
    return out


# ---------- Abfragen fuer school.py ----------

def period_times() -> list[dict]:
    return data()["period_times"]


def covers(d: date) -> bool:
    """Hat der Cache Stundenplan-Daten fuer dieses Datum (auch wenn der Tag leer ist)?"""
    dd = data()
    rng = dd.get("range")
    ds = d.isoformat()
    if ds in dd["lessons"]:
        return True
    if rng and rng.get("start") and rng.get("end"):
        return rng["start"] <= ds <= rng["end"] and bool(dd["lessons"])
    return False


def lessons_on(d: date) -> list[dict] | None:
    """Stunden mit Marken fuer ein Datum, None wenn der Cache das Datum nicht abdeckt."""
    if not covers(d):
        return None
    return [dict(x) for x in data()["lessons"].get(d.isoformat(), [])]


def holiday_on(d: date) -> str | None:
    ds = d.isoformat()
    for h in data()["holidays"]:
        if h["start"] <= ds <= h["end"]:
            return h["name"]
    return None


def holidays_known() -> bool:
    return bool(data()["holidays"])


def changes_on(d: date) -> list[dict]:
    return [x for x in (lessons_on(d) or []) if x["mark"] in ("entfall", "vertretung")]


def events_between(a: date, b: date) -> list[dict]:
    return [e for e in data()["events"] if e["date"] <= b.isoformat() and (e["end_date"] or e["date"]) >= a.isoformat()]


def week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())
