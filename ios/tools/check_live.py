"""Smoke-Test: echte API-Antworten gegen die Swift-Modelle der App prüfen (Pflichtfelder + Typen).

Aufruf (Token nie ins Repo!):
    JIMMY_TOKEN=... python tools/check_live.py [--save DIR]
Mit --save werden die Antworten gespeichert, dann geht auch:
    JIMMY_LIVE_DIR=DIR swift test   (im Ordner JimmyCore)
"""
import json
import os
import sys
import urllib.request
from datetime import date

BASE = os.environ.get("JIMMY_BASE", "https://jarvis-pi.tailbbb2af.ts.net/jimmy")
TOKEN = os.environ.get("JIMMY_TOKEN", "")

S, I, N, B, D = "str", "int", "num", "bool", "dict"


def opt(t):
    return ("opt", t)


def lst(t):
    return ("list", t)


BLOCK = {"id": I, "date": S, "start": S, "end": S, "title": S, "category": S, "note": opt(S), "done": opt(B), "source": opt(S)}
FIELDS = {"date": opt(S), "start": opt(S), "end": opt(S), "title": opt(S), "category": opt(S)}
PROPOSAL = {"id": I, "status": opt(S), "date": opt(S), "reason": opt(S),
            "changes": opt(lst({"op": S, "block_id": opt(I), "before": opt(FIELDS), "after": opt(FIELDS)}))}
TODO = {"id": I, "text": S, "category": opt(S), "priority": opt(I), "due": opt(S), "done": opt(B), "postponed": opt(I),
        "status": opt(S), "created": opt(S)}
TOPIC = {"text": S, "ready": B}
EXAM = {"id": I, "date": S, "subject": S, "days_left": opt(I), "topics": opt(lst(TOPIC)), "readiness": opt(N), "note": opt(S)}
HOMEWORK = {"id": I, "subject": S, "text": S, "due": opt(S), "done": opt(B)}
LESSON = {"period": I, "start": opt(S), "end": opt(S), "subject": S, "room": opt(S), "teacher": opt(S),
          "prep": opt({"text": opt(S), "source": opt(S), "updated": opt(S)}), "mark": opt(S)}
NODE = {"id": S, "text": S, "kind": opt(S), "level": opt(I), "color": opt(S), "path": opt(S), "desc": opt(S)}
SESSION = {"id": S, "status": S, "device": opt(S), "project": opt(S), "question": opt(S), "updated": opt(S),
           "reply": opt({"id": opt(I), "status": opt(S), "text": opt(S), "result": opt(S)})}

today = date.today().isoformat()
CHECKS = [
    ("health.json", "/api/health", {"ok": B, "name": opt(S), "version": opt(S)}),
    ("status.json", "/api/status", {"ok": opt(B), "api_key_set": opt(B), "push_topic_set": opt(B)}),
    ("day.json", f"/api/day/{today}", {"date": S, "blocks": lst(BLOCK), "current_block_id": opt(I),
                                       "current_progress": opt(N), "minutes_left": opt(I), "proposals": opt(lst(PROPOSAL))}),
    ("week.json", "/api/week", {"start": S, "days": lst({"date": S, "blocks": lst(BLOCK)})}),
    ("proposals.json", "/api/proposals?status=offen", lst(PROPOSAL)),
    ("todos.json", "/api/todos?done=false", lst(TODO)),
    ("timetable.json", "/api/school/timetable", {"stand": opt(S), "periods": lst({"n": I, "start": S, "end": S}),
                                                 "days": ("dictof", lst({"period": I, "subject": S, "room": opt(S), "teacher": opt(S), "mark": opt(S)}))}),
    ("school_day.json", f"/api/school/day?date={today}", {"date": S, "holiday": opt(S), "current_period": opt(I),
                                                         "lessons": lst(LESSON), "homework_due": opt(lst(HOMEWORK)), "exams_soon": opt(lst(EXAM))}),
    ("exams.json", "/api/school/exams?upcoming=true", lst(EXAM)),
    ("homework.json", "/api/school/homework?done=false", lst(HOMEWORK)),
    ("grades.json", "/api/school/grades", {"grades": lst({"id": I, "subject": S, "grade": N, "kind": opt(S), "date": opt(S)}),
                                           "averages": opt(("dictof", N))}),
    ("mindmaps.json", "/api/mindmaps", lst({"path": S, "title": S, "group": opt(S), "color": opt(S), "desc": opt(S)})),
    ("about_me.json", "/api/mindmaps/about-me", ("tree", NODE)),
    ("claude_overview.json", "/api/claude/overview", {"needs_you": lst(SESSION), "running": lst(SESSION), "done": lst(SESSION),
                                                      "costs": opt({"today_usd": opt(N), "month_usd": opt(N), "budget_usd": opt(N)}),
                                                      "pro_usage": opt({"five_hour_pct": opt(N), "week_pct": opt(N), "resets_at": opt(S)})}),
    ("conversations.json", "/api/chat/conversations", lst({"id": I, "title": opt(S), "updated": opt(S), "message_count": opt(I)})),
    ("push.json", "/api/push", {"server": S, "topic": S, "subscribe_url": opt(S), "ws_url": opt(S)}),
    ("notifications.json", "/api/notifications?limit=20", lst({"id": I, "kind": opt(S), "title": opt(S), "message": opt(S), "click": opt(S)})),
    ("settings.json", "/api/settings", {"morning_briefing_time": opt(S), "quiet_hours": opt({"from": opt(S), "to": opt(S)}),
                                        "push": opt(("dictof", B)), "prep_minutes_before": opt(I),
                                        "period_times": opt(lst({"n": I, "start": S, "end": S})), "budget_usd": opt(N),
                                        "todo_reminder_after_postpones": opt(I)}),
    ("regions.json", "/api/location/regions", lst({"name": S, "lat": N, "lon": N, "radius_m": N})),
]


def typeok(v, t):
    return {S: isinstance(v, str), I: isinstance(v, int) and not isinstance(v, bool),
            N: isinstance(v, (int, float)) and not isinstance(v, bool), B: isinstance(v, bool), D: isinstance(v, dict)}[t]


def check(v, schema, path, errs):
    if isinstance(schema, tuple):
        kind, inner = schema
        if kind == "opt":
            if v is not None:
                check(v, inner, path, errs)
            return
        if kind == "list":
            if not isinstance(v, list):
                errs.append(f"{path}: Liste erwartet, ist {type(v).__name__}")
                return
            for i, x in enumerate(v[:50]):
                check(x, inner, f"{path}[{i}]", errs)
            return
        if kind == "dictof":
            if not isinstance(v, dict):
                errs.append(f"{path}: Objekt erwartet")
                return
            for k, x in v.items():
                check(x, inner, f"{path}.{k}", errs)
            return
        if kind == "tree":
            check(v, inner, path, errs)
            for i, c in enumerate((v or {}).get("children") or []):
                check(c, schema, f"{path}.children[{i}]", errs)
            return
    if isinstance(schema, dict):
        if not isinstance(v, dict):
            errs.append(f"{path}: Objekt erwartet, ist {type(v).__name__}")
            return
        for k, t in schema.items():
            if k not in v or v[k] is None:
                if not (isinstance(t, tuple) and t[0] == "opt"):
                    errs.append(f"{path}.{k}: fehlt (Pflichtfeld)")
                continue
            check(v[k], t, f"{path}.{k}", errs)
        return
    if v is None:
        errs.append(f"{path}: null statt {schema}")
    elif not typeok(v, schema):
        errs.append(f"{path}: {schema} erwartet, ist {type(v).__name__}")


def get(path):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {TOKEN}", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def main():
    save = None
    if "--save" in sys.argv:
        save = sys.argv[sys.argv.index("--save") + 1]
        os.makedirs(save, exist_ok=True)
    bad = 0
    for fname, path, schema in CHECKS:
        try:
            raw = get(path)
            data = json.loads(raw)
        except Exception as e:  # noqa: BLE001
            print(f"FEHLER {path}: {e}")
            bad += 1
            continue
        if save:
            with open(os.path.join(save, fname), "wb") as f:
                f.write(raw)
        errs = []
        check(data, schema, fname.replace(".json", ""), errs)
        size = len(data) if isinstance(data, list) else ""
        print(("ok    " if not errs else "PASST NICHT ") + f"{path} {size}")
        for e in errs[:8]:
            print("      " + e)
        bad += bool(errs)
    print(f"\n{len(CHECKS) - bad}/{len(CHECKS)} ok")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
