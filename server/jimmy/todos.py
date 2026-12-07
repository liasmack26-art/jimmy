"""Todos: Kategorie, Prioritaet, Faelligkeit, erledigt, aufgeschoben-Zaehler, Pruefung durch Jimmy."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .auth import require_app_or_melder, require_login
from .db import db
from .util import now_iso, parse_date, today

router = APIRouter(prefix="/api/todos", tags=["todos"])
TRUSTED_SOURCES = {"app", "jimmy", "umzug"}


def todo_out(r) -> dict:
    return {"id": r["id"], "text": r["text"], "category": r["category"], "priority": r["priority"],
            "due": r["due"], "done": bool(r["done"]), "done_at": r["done_at"], "postponed": r["postponed"],
            "source": r["source"], "source_detail": r["source_detail"], "status": r["status"],
            "reject_reason": r["reject_reason"], "created": r["created"], "updated": r["updated"]}


def get_todo(tid: int) -> dict:
    with db() as con:
        r = con.execute("SELECT * FROM todos WHERE id=?", (tid,)).fetchone()
    if not r:
        raise HTTPException(status_code=404, detail="Todo nicht gefunden")
    return todo_out(r)


def list_todos(done: bool | None = None, category: str | None = None, status: str = "aktiv") -> list[dict]:
    q, args = "SELECT * FROM todos WHERE status=?", [status]
    if done is not None:
        q += " AND done=?"
        args.append(int(done))
    if category:
        q += " AND category=?"
        args.append(category)
    q += " ORDER BY done, priority, due IS NULL, due, id DESC"
    with db() as con:
        return [todo_out(r) for r in con.execute(q, args)]


class TodoIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    category: str | None = "sonstiges"
    priority: int = Field(2, ge=1, le=3)
    due: str | None = None
    source: str = "app"
    source_detail: str | None = None


def insert_todo(t: TodoIn, status: str = "aktiv", reason: str | None = None, created: str | None = None) -> dict:
    if t.due:
        parse_date(t.due)
    ts = created or now_iso()
    with db() as con:
        cur = con.execute(
            "INSERT INTO todos(text, category, priority, due, source, source_detail, status, reject_reason, created, updated) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            (t.text.strip(), (t.category or "sonstiges").lower(), t.priority, t.due, t.source, t.source_detail,
             status, reason, ts, now_iso()))
    return get_todo(cur.lastrowid)


@router.get("", dependencies=[Depends(require_login)])
def get_todos(done: bool | None = None, category: str | None = None, status: str = "aktiv"):
    return list_todos(done, category, status)


@router.post("", dependencies=[Depends(require_app_or_melder)])
def post_todo(t: TodoIn, request: Request, response: Response):
    dev = getattr(request.state, "device", {}) or {}
    if dev.get("kind") == "melder" and t.source in TRUSTED_SOURCES:
        t.source = "claude"  # Melder-Token darf sich nicht als App ausgeben
    if t.source in TRUSTED_SOURCES:
        response.status_code = 201
        return {"accepted": True, "reason": None, "todo": insert_todo(t)}
    from . import brain
    verdict = brain.check_todo(t)
    if verdict["accept"]:
        t.category = verdict.get("category") or t.category
        t.priority = verdict.get("priority") or t.priority
        response.status_code = 201
        return {"accepted": True, "reason": verdict["reason"], "todo": insert_todo(t)}
    response.status_code = 200
    return {"accepted": False, "reason": verdict["reason"],
            "todo": insert_todo(t, status="abgelehnt", reason=verdict["reason"])}


class TodoPatch(BaseModel):
    text: str | None = None
    category: str | None = None
    priority: int | None = Field(None, ge=1, le=3)
    due: str | None = None
    done: bool | None = None


def update_todo(tid: int, data: dict) -> dict:
    get_todo(tid)
    data = {k: v for k, v in data.items() if k in ("text", "category", "priority", "due", "done")}
    if data.get("due"):
        parse_date(data["due"])
    if "done" in data:
        data["done_at"] = now_iso() if data["done"] else None
        data["done"] = int(bool(data["done"]))
    with db() as con:
        if data:
            con.execute(f"UPDATE todos SET {', '.join(f'{k}=?' for k in data)}, updated=? WHERE id=?",
                        list(data.values()) + [now_iso(), tid])
    return get_todo(tid)


@router.patch("/{tid}", dependencies=[Depends(require_login)])
def patch_todo(tid: int, p: TodoPatch):
    return update_todo(tid, p.model_dump(exclude_unset=True))


@router.post("/{tid}/done", dependencies=[Depends(require_login)])
def done(tid: int):
    return update_todo(tid, {"done": True})


@router.post("/{tid}/undone", dependencies=[Depends(require_login)])
def undone(tid: int):
    return update_todo(tid, {"done": False})


class PostponeIn(BaseModel):
    due: str | None = None


def postpone_todo(tid: int, due: str | None = None) -> dict:
    get_todo(tid)
    due = due or (today() + timedelta(days=1)).isoformat()
    parse_date(due)
    with db() as con:
        con.execute("UPDATE todos SET due=?, postponed=postponed+1, updated=? WHERE id=?", (due, now_iso(), tid))
    return get_todo(tid)


@router.post("/{tid}/postpone", dependencies=[Depends(require_login)])
def postpone(tid: int, body: PostponeIn | None = None):
    return postpone_todo(tid, body.due if body else None)


@router.delete("/{tid}", dependencies=[Depends(require_login)])
def delete(tid: int):
    with db() as con:
        if con.execute("DELETE FROM todos WHERE id=?", (tid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}
