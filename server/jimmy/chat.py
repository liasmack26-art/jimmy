"""Chat mit Jimmy: Streaming per Server-Sent Events, Verlauf in der DB."""
import asyncio
import json
import queue
import threading

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import brain
from .auth import require_login
from .db import db
from .util import now_iso

router = APIRouter(prefix="/api/chat", tags=["chat"], dependencies=[Depends(require_login)])


def _conv_out(con, r) -> dict:
    n = con.execute("SELECT COUNT(*) n FROM messages WHERE conversation_id=?", (r["id"],)).fetchone()["n"]
    return {"id": r["id"], "title": r["title"], "created": r["created"], "updated": r["updated"], "message_count": n}


def new_conversation(title: str | None = None) -> int:
    with db() as con:
        cur = con.execute("INSERT INTO conversations(title, created, updated) VALUES(?,?,?)",
                          (title, now_iso(), now_iso()))
        return cur.lastrowid


def latest_conversation() -> int:
    with db() as con:
        r = con.execute("SELECT id FROM conversations ORDER BY updated DESC LIMIT 1").fetchone()
    return r["id"] if r else new_conversation("Jimmy")


def save_message(conv_id: int, role: str, text: str, tools: list[str] | None = None) -> int:
    with db() as con:
        cur = con.execute("INSERT INTO messages(conversation_id, role, text, tools, created) VALUES(?,?,?,?,?)",
                          (conv_id, role, text, json.dumps(tools) if tools else None, now_iso()))
        con.execute("UPDATE conversations SET updated=? WHERE id=?", (now_iso(), conv_id))
        return cur.lastrowid


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=20000)
    conversation_id: int | None = None
    mode: str = Field("text", pattern="^(text|sprache)$")
    client: str | None = Field(None, max_length=20)   # z. B. "quest" (Meta Quest 3), "ios", "web"


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("")
async def chat(body: ChatIn):
    if body.conversation_id:
        with db() as con:
            if not con.execute("SELECT 1 FROM conversations WHERE id=?", (body.conversation_id,)).fetchone():
                raise HTTPException(status_code=404, detail="Gespräch unbekannt")
        conv_id = body.conversation_id
    else:
        conv_id = latest_conversation()
    q: queue.Queue = queue.Queue()

    def emit(ev: str, data: dict) -> None:
        q.put((ev, data))

    def worker():
        try:
            # Verlauf vor dem Speichern laden, dann die neue Frage speichern
            hist_user_id = None
            result = None
            try:
                brain.client()
            except brain.NoKeyError as e:
                save_message(conv_id, "user", body.message)
                emit("error", {"detail": str(e)})
                return
            result = brain.chat_turn(conv_id, body.message, body.mode, emit, (body.client or "").lower() or None)
            hist_user_id = save_message(conv_id, "user", body.message)
            mid = save_message(conv_id, "assistant", result["text"], result["tools"])
            emit("done", {"message_id": mid, "user_message_id": hist_user_id, "cost_usd": result["cost_usd"],
                          "input_tokens": result["input_tokens"], "output_tokens": result["output_tokens"],
                          "cache_read_tokens": result["cache_read_tokens"]})
        except Exception as e:  # noqa: BLE001
            emit("error", {"detail": f"Fehler: {type(e).__name__}: {str(e)[:300]}"})
        finally:
            q.put(None)

    threading.Thread(target=worker, daemon=True).start()

    async def gen():
        yield _sse("start", {"conversation_id": conv_id})
        loop = asyncio.get_running_loop()
        while True:
            try:
                item = await loop.run_in_executor(None, q.get, True, 15)
            except queue.Empty:
                yield ": ping\n\n"
                continue
            if item is None:
                break
            yield _sse(*item)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.get("/conversations")
def conversations():
    with db() as con:
        return [_conv_out(con, r) for r in con.execute("SELECT * FROM conversations ORDER BY updated DESC LIMIT 100")]


class ConvIn(BaseModel):
    title: str | None = None


@router.post("/conversations", status_code=201)
def create_conversation(body: ConvIn | None = None):
    cid = new_conversation(body.title if body else None)
    with db() as con:
        return _conv_out(con, con.execute("SELECT * FROM conversations WHERE id=?", (cid,)).fetchone())


@router.get("/conversations/{cid}/messages")
def messages(cid: int, before: int | None = None, limit: int = 50):
    q, args = "SELECT id, role, text, tools, created FROM messages WHERE conversation_id=?", [cid]
    if before:
        q += " AND id<?"
        args.append(before)
    q += " ORDER BY id DESC LIMIT ?"
    args.append(min(max(limit, 1), 200))
    with db() as con:
        rows = [dict(r) for r in con.execute(q, args)][::-1]
    for r in rows:
        r["tools"] = json.loads(r["tools"]) if r["tools"] else []
    return rows


@router.delete("/conversations/{cid}")
def delete_conversation(cid: int):
    with db() as con:
        con.execute("DELETE FROM messages WHERE conversation_id=?", (cid,))
        if con.execute("DELETE FROM conversations WHERE id=?", (cid,)).rowcount == 0:
            raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}
