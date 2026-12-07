"""Push-Planer (Hintergrund): Morgen-Briefing, Block-Wechsel, Vorbereitung vor jeder Stunde,
aufgeschobene wichtige Todos mit Angebot. ('Claude braucht dich' und Umplan-Vorschlaege pushen sofort.)"""
import asyncio
import logging
import traceback

from .db import db, once
from .util import get_settings, hm_to_min, now, today

log = logging.getLogger("jimmy.planer")


def _minute() -> int:
    n = now()
    return n.hour * 60 + n.minute


def morning_briefing() -> None:
    from .push import notify
    from .school import exams_list, holiday_for, lessons_for
    from .tag import day_blocks
    from .todos import list_todos
    s = get_settings()
    d = today()
    if _minute() < hm_to_min(s["morning_briefing_time"]) or _minute() > hm_to_min(s["morning_briefing_time"]) + 60:
        return
    if not once(f"briefing:{d}"):
        return
    blocks = [b for b in day_blocks(d.isoformat()) if b["category"] != "schlafen"]
    lines = []
    hol = holiday_for(d)
    les = lessons_for(d)
    if les:
        lines.append(f"Schule {les[0]['start']}–{les[-1]['end']}: " + ", ".join(dict.fromkeys(x["subject"] for x in les)))
    ch = [x for x in lessons_for(d, include_cancelled=True) if x.get("mark") in ("entfall", "vertretung")]
    if ch:
        lines.append("Änderungen: " + "; ".join(_change_text(x) for x in ch))
    elif hol and hol != "Wochenende":
        lines.append(f"Keine Schule ({hol}).")
    for b in blocks:
        if b["source"] != "stundenplan":
            lines.append(f"{b['start']} {b['title']}")
    ex = exams_list(True, 7)
    if ex:
        lines.append("KA: " + ", ".join(f"{e['subject']} in {e['days_left']} T." if e["days_left"] else f"{e['subject']} HEUTE"
                                        for e in ex))
    due = [t for t in list_todos(False) if t["due"] and t["due"] <= d.isoformat()]
    if due:
        lines.append(f"{len(due)} Todo(s) fällig: " + "; ".join(t["text"][:50] for t in due[:3]))
    notify("briefing", "Guten Morgen, Lias", "\n".join(lines) or "Heute ist nichts geplant.", click=f"jimmy://tag/{d}")


def block_change() -> None:
    from .push import notify
    from .tag import day_blocks
    d = today()
    t = _minute()
    for b in day_blocks(d.isoformat()):
        if b["category"] == "schlafen" or b["source"] == "stundenplan":
            continue
        s = hm_to_min(b["start"])
        if 0 <= t - s <= 2 and once(f"block:{b['id']}:{b['start']}"):
            notify("block", "Block-Wechsel", f"Jetzt: {b['title']} bis {b['end']}", click=f"jimmy://tag/{d}")


def lesson_prep() -> None:
    from .push import notify
    from .school import lessons_for, prep_for
    d = today()
    before = get_settings()["prep_minutes_before"]
    t = _minute()
    lessons = lessons_for(d)
    prep = prep_for(d.isoformat())
    prev_subject = None
    for les in lessons:
        s = hm_to_min(les["start"])
        same_as_prev = prev_subject == les["subject"]
        prev_subject = les["subject"]
        if same_as_prev:
            continue  # Doppelstunde: nur einmal
        if (s - before) <= t <= (s - before) + 2:
            if not once(f"prep:{d}:{les['period']}"):
                continue
            p = prep.get(les["period"])
            room = f" in {les['room']}" if les.get("room") else ""
            text = p["text"] if p else "Noch keine Vorbereitung. Frag mich, wenn du was wissen willst."
            notify("prep", f"{les['subject']} um {les['start']}{room}", text,
                   click=f"jimmy://schule/{d}/{les['period']}")


def _change_text(x: dict) -> str:
    if x["mark"] == "entfall":
        return f"{x['period']}. Std. {x['subject']} entfällt"
    extra = ", ".join(v for v in (x.get("teacher"), x.get("room")) if v)
    return f"{x['period']}. Std. {x['subject']} Vertretung" + (f" ({extra})" if extra else "")


_sm_seen = {"mtime": None}


def school_changes() -> None:
    """Neue Schulmanager-Daten: Entfall/Vertretung fuer heute (noch kommende Stunden) und morgen pushen, je einmal."""
    from . import schulmanager as sm
    from .push import notify
    from datetime import timedelta
    mt = sm.cache_mtime()
    if mt is None or mt == _sm_seen["mtime"]:
        return
    _sm_seen["mtime"] = mt
    d = today()
    t = _minute()
    for day, label in ((d, "Heute"), (d + timedelta(days=1), "Morgen")):
        new = []
        for x in sm.changes_on(day):
            if day == d and x.get("start") and hm_to_min(x["start"]) <= t:
                continue
            if once(f"smchange:{day}:{x['period']}:{x['mark']}:{x['subject']}:{x.get('teacher')}:{x.get('room')}"):
                new.append(x)
        if new:
            notify("schule", f"{label}: Stundenplan geändert", "\n".join(_change_text(x) for x in new),
                   click=f"jimmy://schule/{day}/{new[0]['period']}")


def postponed_todos() -> None:
    from . import brain
    from .push import notify
    from .todos import list_todos
    s = get_settings()
    if not (16 * 60 <= _minute() <= 16 * 60 + 30):
        return
    d = today()
    for t in list_todos(False):
        if t["priority"] == 1 and t["postponed"] >= s["todo_reminder_after_postpones"]:
            if not once(f"todo:{t['id']}:{d}"):
                continue
            offer = brain.short_text(
                "push", f"Lias hat dieses wichtige Todo schon {t['postponed']}-mal aufgeschoben: „{t['text']}“. "
                "Schreib EINEN kurzen, lockeren Satz (max. 20 Wörter) mit einem konkreten Angebot, wie du hilfst "
                "(z. B. „Soll ich dir den Lebenslauf schon mal entwerfen?“). Nur der Satz.",
                f"„{t['text']}“ schiebst du schon {t['postponed']}-mal. Soll ich dir helfen, damit anzufangen?")
            notify("todo", "Aufgeschoben", offer, click=f"jimmy://todo/{t['id']}",
                   actions=[{"action": "view", "label": "Ja, hilf mir", "url": f"jimmy://chat?todo={t['id']}"},
                            {"action": "view", "label": "Öffnen", "url": f"jimmy://todo/{t['id']}"}])


def cleanup() -> None:
    if _minute() == 3 * 60 + 17:
        with db() as con:
            con.execute("DELETE FROM sent_keys WHERE created < date('now', '-30 day')")


def exam_briefs() -> None:
    from . import ka_brief
    ka_brief.auto_job()


JOBS = [morning_briefing, block_change, lesson_prep, school_changes, exam_briefs, postponed_todos, cleanup]


def tick() -> None:
    for job in JOBS:
        try:
            job()
        except Exception:  # noqa: BLE001
            log.error("Job %s: %s", job.__name__, traceback.format_exc(limit=3))


async def run() -> None:
    while True:
        await asyncio.to_thread(tick)
        await asyncio.sleep(30)
