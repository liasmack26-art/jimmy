"""Tag-Tab: Bloecke pro Datum, Woche, Wochenvorlage, Fertig/Brauche-laenger, Umplan-Vorschlaege."""
import json
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from .auth import require_login
from .db import db, meta_get, meta_set
from .util import (BLOCK_CATEGORIES, WEEKDAYS, hm_to_min, min_to_hm, monday_of, now, now_iso,
                   parse_date, today, valid_hm, weekday_key)

router = APIRouter(prefix="/api", tags=["tag"], dependencies=[Depends(require_login)])

FIXED_SOURCES = {"stundenplan"}  # Schule kann nicht verschoben werden

# Standard-Wochenvorlage (unsicher, Lias passt sie an): Schlafen jede Nacht
DEFAULT_TEMPLATE = {wd: [
    {"start": "00:00", "end": "06:30", "title": "Schlafen", "category": "schlafen"},
    {"start": "22:30", "end": "24:00", "title": "Schlafen", "category": "schlafen"},
] for wd in WEEKDAYS}


def _block_out(r) -> dict:
    return {"id": r["id"], "date": r["date"], "start": r["start"], "end": r["end"], "title": r["title"],
            "category": r["category"], "note": r["note"], "done": bool(r["done"]),
            "source": r["source"] or "app"}


def get_template() -> dict:
    t = meta_get("template")
    return t if isinstance(t, dict) else DEFAULT_TEMPLATE


def fill_day(d: date) -> None:
    """Tag beim ersten Abruf aus Stundenplan + Vorlage befuellen."""
    ds = d.isoformat()
    with db() as con:
        if con.execute("SELECT 1 FROM filled_days WHERE date=?", (ds,)).fetchone():
            return
        con.execute("INSERT INTO filled_days(date) VALUES(?)", (ds,))
    from .school import lessons_for
    rows = []
    lessons = lessons_for(d)
    if lessons:
        start = min(lessons, key=lambda x: hm_to_min(x["start"]))["start"]
        end = max(lessons, key=lambda x: hm_to_min(x["end"]))["end"]
        subjects = []
        for les in sorted(lessons, key=lambda x: x["period"]):
            if not subjects or subjects[-1] != les["subject"]:
                subjects.append(les["subject"])
        rows.append((ds, start, end, "Schule", "schule", ", ".join(subjects), "stundenplan"))
    for t in get_template().get(weekday_key(d), []):
        rows.append((ds, t["start"], t["end"], t["title"], t.get("category") or "sonstiges", t.get("note"), "vorlage"))
    with db() as con:
        con.executemany("INSERT INTO blocks(date, start, end, title, category, note, source) VALUES(?,?,?,?,?,?,?)", rows)


def day_blocks(ds: str) -> list[dict]:
    fill_day(parse_date(ds))
    with db() as con:
        return [_block_out(r) for r in con.execute("SELECT * FROM blocks WHERE date=? ORDER BY start, end", (ds,))]


def current_block(blocks: list[dict]):
    t = now().hour * 60 + now().minute
    cur = [b for b in blocks if hm_to_min(b["start"]) <= t < hm_to_min(b["end"])]
    return cur[-1] if cur else None


def day_view(ds: str) -> dict:
    d = parse_date(ds)
    blocks = day_blocks(ds)
    out = {"date": ds, "weekday": weekday_key(d), "blocks": blocks,
           "current_block_id": None, "current_progress": None, "minutes_left": None,
           "proposals": proposals_list("offen", ds)}
    if d == today():
        b = current_block(blocks)
        if b:
            t = now().hour * 60 + now().minute
            a, e = hm_to_min(b["start"]), hm_to_min(b["end"])
            out.update(current_block_id=b["id"], current_progress=round((t - a) / max(e - a, 1), 3),
                       minutes_left=e - t)
    return out


@router.get("/day/{ds}")
def get_day(ds: str):
    try:
        parse_date(ds)
    except ValueError:
        raise HTTPException(status_code=400, detail="Datum ungueltig")
    return day_view(ds)


@router.get("/week")
def get_week(start: str | None = None):
    mon = monday_of(parse_date(start) if start else today())
    days = []
    for i in range(7):
        d = mon + timedelta(days=i)
        days.append({"date": d.isoformat(), "weekday": weekday_key(d), "blocks": day_blocks(d.isoformat())})
    return {"start": mon.isoformat(), "days": days}


# ---------- Bloecke ----------

class BlockIn(BaseModel):
    date: str
    start: str
    end: str
    title: str = Field(min_length=1, max_length=120)
    category: str = "sonstiges"
    note: str | None = None
    done: bool = False

    @field_validator("start", "end")
    @classmethod
    def _hm(cls, v):
        if not valid_hm(v):
            raise ValueError("Zeit als HH:MM")
        return v

    @field_validator("category")
    @classmethod
    def _cat(cls, v):
        if v not in BLOCK_CATEGORIES:
            raise ValueError(f"Kategorie: {', '.join(BLOCK_CATEGORIES)}")
        return v


class BlockPatch(BaseModel):
    date: str | None = None
    start: str | None = None
    end: str | None = None
    title: str | None = None
    category: str | None = None
    note: str | None = None
    done: bool | None = None


def create_block(b: BlockIn, source: str = "app") -> dict:
    parse_date(b.date)
    if hm_to_min(b.end) <= hm_to_min(b.start):
        raise HTTPException(status_code=400, detail="Ende muss nach dem Start liegen")
    fill_day(parse_date(b.date))
    with db() as con:
        cur = con.execute("INSERT INTO blocks(date, start, end, title, category, note, done, source) VALUES(?,?,?,?,?,?,?,?)",
                          (b.date, b.start, b.end, b.title, b.category, b.note, int(b.done), source))
        return _block_out(con.execute("SELECT * FROM blocks WHERE id=?", (cur.lastrowid,)).fetchone())


def get_block(bid: int) -> dict:
    with db() as con:
        r = con.execute("SELECT * FROM blocks WHERE id=?", (bid,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Block nicht gefunden")
    return _block_out(r)


def update_block(bid: int, data: dict) -> dict:
    data = {k: v for k, v in data.items() if k in ("date", "start", "end", "title", "category", "note", "done")}
    for k in ("start", "end"):
        if k in data and not valid_hm(data[k]):
            raise HTTPException(status_code=400, detail="Zeit als HH:MM")
    if "category" in data and data["category"] not in BLOCK_CATEGORIES:
        raise HTTPException(status_code=400, detail="Kategorie unbekannt")
    if "done" in data:
        data["done"] = int(bool(data["done"]))
    get_block(bid)
    with db() as con:
        if data:
            con.execute(f"UPDATE blocks SET {', '.join(f'{k}=?' for k in data)}, updated=datetime('now') WHERE id=?",
                        list(data.values()) + [bid])
    return get_block(bid)


@router.post("/blocks", status_code=201)
def post_block(b: BlockIn):
    return create_block(b)


@router.patch("/blocks/{bid}")
def patch_block(bid: int, p: BlockPatch):
    return update_block(bid, p.model_dump(exclude_none=True))


@router.delete("/blocks/{bid}")
def delete_block(bid: int):
    with db() as con:
        if con.execute("DELETE FROM blocks WHERE id=?", (bid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}


# ---------- Umplanen ----------

def _proposal_out(r) -> dict:
    return {"id": r["id"], "status": r["status"], "date": r["date"], "reason": r["reason"],
            "changes": json.loads(r["changes"]), "created": r["created"], "source": r["source"]}


def proposals_list(status: str | None = "offen", ds: str | None = None) -> list[dict]:
    q, args = "SELECT * FROM proposals WHERE 1=1", []
    if status:
        q += " AND status=?"
        args.append(status)
    if ds:
        q += " AND date=?"
        args.append(ds)
    q += " ORDER BY id DESC LIMIT 50"
    with db() as con:
        return [_proposal_out(r) for r in con.execute(q, args)]


def create_proposal(ds: str, reason: str, changes: list[dict], source: str = "app", push: bool = True) -> dict | None:
    if not changes:
        return None
    with db() as con:
        cur = con.execute("INSERT INTO proposals(date, reason, changes, source, created) VALUES(?,?,?,?,?)",
                          (ds, reason, json.dumps(changes, ensure_ascii=False), source, now_iso()))
        p = _proposal_out(con.execute("SELECT * FROM proposals WHERE id=?", (cur.lastrowid,)).fetchone())
    if push:
        from .push import notify
        notify("proposal", "Umplan-Vorschlag", reason, click=f"jimmy://proposal/{p['id']}")
    return p


def _shift_following(blocks: list[dict], after: dict, delta: int, ds: str) -> list[dict]:
    """Bloecke nach `after` um `delta` Minuten verschieben (Luecken schlucken die Verschiebung).
    Positiv = nach hinten, negativ = nach vorne (nur direkt anschliessende Bloecke)."""
    changes = []
    cursor = hm_to_min(after["end"]) + delta if delta > 0 else hm_to_min(after["end"])
    nxt = [b for b in blocks if hm_to_min(b["start"]) >= hm_to_min(after["end"]) and b["id"] != after["id"]]
    nxt.sort(key=lambda b: hm_to_min(b["start"]))
    if delta < 0:
        free = -delta
        prev_end = hm_to_min(after["end"]) + delta  # neues Ende des fertigen Blocks
        orig_end = hm_to_min(after["end"])
        for b in nxt:
            s, e = hm_to_min(b["start"]), hm_to_min(b["end"])
            if s != orig_end or b["source"] in FIXED_SOURCES or b["category"] == "schlafen":
                break
            changes.append({"op": "update", "block_id": b["id"], "before": {"start": b["start"], "end": b["end"]},
                            "after": {"start": min_to_hm(s - free), "end": min_to_hm(e - free)}})
            orig_end = e
        return changes
    for b in nxt:
        s, e = hm_to_min(b["start"]), hm_to_min(b["end"])
        if s >= cursor:
            break  # Luecke hat die Verschiebung geschluckt
        shift = cursor - s
        if b["source"] in FIXED_SOURCES or b["category"] == "schlafen" or e + shift > 24 * 60:
            nd = (parse_date(ds) + timedelta(days=1)).isoformat()
            changes.append({"op": "delete", "block_id": b["id"],
                            "before": {"title": b["title"], "start": b["start"], "end": b["end"]}, "after": None})
            if b["source"] not in FIXED_SOURCES and b["category"] != "schlafen":
                changes.append({"op": "create", "block_id": None, "before": None,
                                "after": {"date": nd, "start": b["start"], "end": b["end"], "title": b["title"],
                                          "category": b["category"]}})
            else:
                changes.pop()  # feste Bloecke/Schlafen nicht loeschen, Kette endet hier
                break
            continue
        changes.append({"op": "update", "block_id": b["id"], "before": {"start": b["start"], "end": b["end"]},
                        "after": {"start": min_to_hm(s + shift), "end": min_to_hm(e + shift)}})
        cursor = e + shift
    return changes


class LongerIn(BaseModel):
    minutes: int = Field(ge=5, le=600)


@router.post("/blocks/{bid}/longer")
def block_longer(bid: int, body: LongerIn):
    b = get_block(bid)
    blocks = day_blocks(b["date"])
    new_end = min(hm_to_min(b["end"]) + body.minutes, 24 * 60)
    changes = [{"op": "update", "block_id": b["id"], "before": {"start": b["start"], "end": b["end"]},
                "after": {"start": b["start"], "end": min_to_hm(new_end)}}]
    changes += _shift_following(blocks, b, body.minutes, b["date"])
    moved = [c for c in changes[1:] if c["op"] != "create"]
    reason = f"{b['title']} dauert {body.minutes} min länger"
    reason += (", ich schiebe " + ", ".join(sorted({next(x['title'] for x in blocks if x['id'] == c['block_id'])
                                                     for c in moved})) + " nach hinten.") if moved else "."
    return {"proposal": create_proposal(b["date"], reason, changes, "app", push=False)}


@router.post("/blocks/{bid}/finish")
def block_finish(bid: int):
    b = get_block(bid)
    blocks = day_blocks(b["date"])
    data = {"done": True}
    proposal = None
    t = now().hour * 60 + now().minute
    if b["date"] == today().isoformat() and hm_to_min(b["start"]) < t < hm_to_min(b["end"]):
        freed = hm_to_min(b["end"]) - t
        changes = _shift_following(blocks, b, -freed, b["date"])
        data["end"] = min_to_hm(t)
        if changes:
            proposal = create_proposal(b["date"], f"{b['title']} ist {freed} min früher fertig. Soll ich das Nächste vorziehen?",
                                       changes, "app", push=False)
    return {"block": update_block(bid, data), "proposal": proposal}


def apply_proposal(pid: int) -> list[dict]:
    with db() as con:
        r = con.execute("SELECT * FROM proposals WHERE id=?", (pid,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    if r["status"] != "offen":
        raise HTTPException(status_code=409, detail="Vorschlag ist schon erledigt")
    out = []
    for c in json.loads(r["changes"]):
        try:
            if c["op"] == "update" and c.get("block_id"):
                out.append(update_block(c["block_id"], c["after"]))
            elif c["op"] == "delete" and c.get("block_id"):
                with db() as con:
                    con.execute("DELETE FROM blocks WHERE id=?", (c["block_id"],))
            elif c["op"] == "create" and c.get("after"):
                a = c["after"]
                out.append(create_block(BlockIn(date=a["date"], start=a["start"], end=a["end"], title=a["title"],
                                                category=a.get("category") or "sonstiges", note=a.get("note")),
                                        source="jimmy"))
        except HTTPException:
            pass  # Block inzwischen geloescht: Rest trotzdem anwenden
    with db() as con:
        con.execute("UPDATE proposals SET status='angenommen', decided=? WHERE id=?", (now_iso(), pid))
    return out


@router.get("/proposals")
def get_proposals(status: str | None = "offen"):
    return proposals_list(status)


@router.post("/proposals/{pid}/accept")
def accept(pid: int):
    return {"ok": True, "blocks": apply_proposal(pid)}


class RejectIn(BaseModel):
    comment: str | None = None


@router.post("/proposals/{pid}/reject")
def reject(pid: int, body: RejectIn | None = None):
    with db() as con:
        cur = con.execute("UPDATE proposals SET status='abgelehnt', decided=?, comment=? WHERE id=? AND status='offen'",
                          (now_iso(), body.comment if body else None, pid))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Kein offener Vorschlag")
    return {"ok": True}


# ---------- Vorlage ----------

class TemplateEntry(BaseModel):
    start: str
    end: str
    title: str
    category: str = "sonstiges"
    note: str | None = None


@router.get("/template")
def template():
    return get_template()


@router.put("/template")
def put_template(t: dict[str, list[TemplateEntry]]):
    clean = {wd: [e.model_dump() for e in t.get(wd, [])] for wd in WEEKDAYS}
    for entries in clean.values():
        for e in entries:
            if not (valid_hm(e["start"]) and valid_hm(e["end"])) or e["category"] not in BLOCK_CATEGORIES:
                raise HTTPException(status_code=400, detail="Zeit (HH:MM) oder Kategorie ungueltig")
    meta_set("template", clean)
    return clean
