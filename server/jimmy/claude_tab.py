"""Claude-Tab: Sessions von PC/Laptop (ueber den Melder), Antworten aus der App, API-Kosten, Pro-Usage."""
from datetime import timedelta
from pathlib import PureWindowsPath

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from .auth import require_login, require_melder
from .db import db, meta_get, meta_set
from .util import get_settings, now, now_iso, today

router = APIRouter(prefix="/api/claude", tags=["claude"], dependencies=[Depends(require_login)])
melder = APIRouter(prefix="/api/melder", tags=["melder"], dependencies=[Depends(require_melder)])

STATUS_BY_EVENT = {"SessionStart": "laeuft", "UserPromptSubmit": "laeuft", "Stop": "fertig",
                   "Notification": "braucht_dich", "SessionEnd": "beendet"}


def _project(cwd: str | None) -> str | None:
    if not cwd:
        return None
    return PureWindowsPath(cwd).name if "\\" in cwd or ":" in cwd else cwd.rstrip("/").split("/")[-1]


def _reply_for(con, sid: str):
    r = con.execute("SELECT * FROM claude_replies WHERE session_id=? ORDER BY id DESC LIMIT 1", (sid,)).fetchone()
    return {"id": r["id"], "status": r["status"], "text": r["text"], "result": r["result"]} if r else None


def session_out(con, r) -> dict:
    return {"id": r["id"], "device": r["device"], "cwd": r["cwd"], "project": _project(r["cwd"]),
            "status": r["status"], "question": r["question"], "last_prompt": r["last_prompt"],
            "last_message": r["last_message"], "started": r["started"], "updated": r["updated"],
            "reply": _reply_for(con, r["id"])}


def sessions(status: str | None = None, limit: int = 50) -> list[dict]:
    q, args = "SELECT * FROM claude_sessions", []
    if status:
        q += " WHERE status=?"
        args.append(status)
    q += " ORDER BY updated DESC LIMIT ?"
    args.append(min(max(limit, 1), 200))
    with db() as con:
        return [session_out(con, r) for r in con.execute(q, args)]


def get_session(sid: str) -> dict:
    with db() as con:
        r = con.execute("SELECT * FROM claude_sessions WHERE id=?", (sid,)).fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Session unbekannt")
        return session_out(con, r)


def costs() -> dict:
    d = today()
    month = d.strftime("%Y-%m")
    with db() as con:
        t = con.execute("SELECT COALESCE(SUM(usd),0) s FROM api_calls WHERE date=?", (d.isoformat(),)).fetchone()["s"]
        m = con.execute("SELECT COALESCE(SUM(usd),0) s FROM api_calls WHERE substr(date,1,7)=?", (month,)).fetchone()["s"]
        days = [{"date": r["date"], "usd": round(r["s"], 4)} for r in con.execute(
            "SELECT date, SUM(usd) s FROM api_calls WHERE date>=? GROUP BY date ORDER BY date",
            ((d - timedelta(days=30)).isoformat(),))]
        purp = {r["purpose"]: round(r["s"], 4) for r in con.execute(
            "SELECT purpose, SUM(usd) s FROM api_calls WHERE substr(date,1,7)=? GROUP BY purpose", (month,))}
    return {"today_usd": round(t, 4), "month_usd": round(m, 4), "budget_usd": get_settings()["budget_usd"],
            "days": days, "by_purpose": purp}


def pro_usage() -> dict:
    u = meta_get("pro_usage") or {}
    return {"five_hour_pct": u.get("five_hour_pct"), "week_pct": u.get("week_pct"),
            "resets_at": u.get("resets_at"), "updated": u.get("updated")}


@router.get("/overview")
def overview():
    since = (now() - timedelta(hours=24)).isoformat(timespec="seconds")
    c = costs()
    return {"needs_you": sessions("braucht_dich"), "running": sessions("laeuft"),
            "done": [s for s in sessions("fertig") if s["updated"] >= since],
            "costs": {k: c[k] for k in ("today_usd", "month_usd", "budget_usd")}, "pro_usage": pro_usage()}


@router.get("/sessions")
def list_sessions(status: str | None = None, limit: int = 50):
    return sessions(status, limit)


@router.get("/sessions/{sid}")
def one_session(sid: str):
    return get_session(sid)


class ReplyIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


def queue_reply(sid: str, text: str) -> dict:
    get_session(sid)
    with db() as con:
        con.execute("UPDATE claude_replies SET status='ersetzt', updated=? WHERE session_id=? AND status='wartet'",
                    (now_iso(), sid))
        cur = con.execute("INSERT INTO claude_replies(session_id, text, created, updated) VALUES(?,?,?,?)",
                          (sid, text, now_iso(), now_iso()))
        r = con.execute("SELECT * FROM claude_replies WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"id": r["id"], "status": r["status"], "text": r["text"], "result": None}


@router.post("/sessions/{sid}/reply", status_code=202)
def reply(sid: str, body: ReplyIn):
    return {"reply": queue_reply(sid, body.text)}


@router.post("/sessions/{sid}/dismiss")
def dismiss(sid: str):
    with db() as con:
        if con.execute("UPDATE claude_sessions SET status='beendet', updated=? WHERE id=?",
                       (now_iso(), sid)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Session unbekannt")
    return {"ok": True}


@router.get("/costs")
def get_costs():
    return costs()


@router.get("/usage")
def get_usage():
    return pro_usage()


# ---------- Melder ----------

class EventIn(BaseModel):
    session_id: str = Field(min_length=1, max_length=100)
    device: str = Field("pc", max_length=40)
    cwd: str | None = None
    event: str
    message: str | None = None
    prompt: str | None = None
    last_message: str | None = None


def _cut(s: str | None, n: int) -> str | None:
    return s[:n] if s else s


@melder.post("/event")
def event(e: EventIn):
    status = STATUS_BY_EVENT.get(e.event)
    if not status:
        return {"ok": True, "ignored": True}
    ts = now_iso()
    with db() as con:
        old = con.execute("SELECT * FROM claude_sessions WHERE id=?", (e.session_id,)).fetchone()
        if not old:
            con.execute("INSERT INTO claude_sessions(id, device, cwd, status, started, updated) VALUES(?,?,?,?,?,?)",
                        (e.session_id, e.device, e.cwd, status, ts, ts))
        sets = {"status": status, "updated": ts, "device": e.device}
        if e.cwd:
            sets["cwd"] = e.cwd
        if e.event == "Notification":
            sets["question"] = _cut(e.message, 2000)
        elif e.event in ("UserPromptSubmit", "Stop", "SessionStart"):
            sets["question"] = None
        if e.prompt:
            sets["last_prompt"] = _cut(e.prompt, 2000)
        if e.last_message:
            sets["last_message"] = _cut(e.last_message, 4000)
        con.execute(f"UPDATE claude_sessions SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?",
                    list(sets.values()) + [e.session_id])
        meta_key = f"melder_seen_{e.device}"
    meta_set(meta_key, ts)
    if status == "braucht_dich":
        from .db import once
        from .push import notify
        if once(f"claude:{e.session_id}:{(e.message or '')[:80]}:{ts[:15]}"):
            proj = _project(e.cwd) or "Claude"
            notify("claude", f"Claude braucht dich ({proj})", e.message or "Wartet auf dich.",
                   click=f"jimmy://claude/{e.session_id}", priority=4)
    return {"ok": True, "status": status}


@melder.get("/replies")
def replies(device: str = "pc"):
    with db() as con:
        rows = con.execute(
            "SELECT r.id, r.session_id, r.text, s.cwd FROM claude_replies r JOIN claude_sessions s ON s.id=r.session_id "
            "WHERE r.status='wartet' AND s.device=? ORDER BY r.id", (device,)).fetchall()
        for r in rows:
            con.execute("UPDATE claude_replies SET status='laeuft', updated=? WHERE id=?", (now_iso(), r["id"]))
    meta_set(f"melder_seen_{device}", now_iso())
    return [dict(r) for r in rows]


class ResultIn(BaseModel):
    ok: bool
    output: str | None = None


@melder.post("/replies/{rid}/result")
def reply_result(rid: int, body: ResultIn):
    with db() as con:
        if con.execute("UPDATE claude_replies SET status=?, result=?, updated=? WHERE id=?",
                       ("fertig" if body.ok else "fehler", _cut(body.output, 8000), now_iso(), rid)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Antwort unbekannt")
    return {"ok": True}


class UsageIn(BaseModel):
    five_hour_pct: float | None = None
    week_pct: float | None = None
    resets_at: str | None = None


@melder.put("/usage")
def put_usage(u: UsageIn, response: Response):
    meta_set("pro_usage", {**u.model_dump(), "updated": now_iso()})
    return pro_usage()
