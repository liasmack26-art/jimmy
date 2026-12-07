"""Einfaches CRUD fuer Einzeltermine (events). Bloecke: tag.py, Todos: todos.py."""
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .auth import require_login
from .db import db


class BlockIn(BaseModel):
    date: str
    start: str
    end: str
    title: str
    category: str | None = None
    done: bool = False
    note: str | None = None


class TodoIn(BaseModel):
    text: str
    category: str | None = None
    due: str | None = None
    done: bool = False
    source: str | None = "app"


class EventIn(BaseModel):
    title: str
    date: str
    start: str | None = None
    end: str | None = None
    location: str | None = None
    note: str | None = None


def _make_router(table: str, model: type[BaseModel], order: str) -> APIRouter:
    r = APIRouter(prefix=f"/api/{table}", tags=[table], dependencies=[Depends(require_login)])
    fields = list(model.model_fields)

    @r.get("")
    def list_all() -> list[dict[str, Any]]:
        with db() as con:
            return [dict(x) for x in con.execute(f"SELECT * FROM {table} ORDER BY {order}")]

    @r.post("", status_code=201)
    def create(item: model):  # type: ignore[valid-type]
        data = item.model_dump()
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        with db() as con:
            cur = con.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", [data[f] for f in fields])
            return dict(con.execute(f"SELECT * FROM {table} WHERE id=?", (cur.lastrowid,)).fetchone())

    @r.put("/{item_id}")
    def update(item_id: int, item: model):  # type: ignore[valid-type]
        data = item.model_dump()
        sets = ", ".join(f"{f}=?" for f in fields)
        with db() as con:
            cur = con.execute(f"UPDATE {table} SET {sets}, updated=datetime('now') WHERE id=?",
                              [data[f] for f in fields] + [item_id])
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Nicht gefunden")
            return dict(con.execute(f"SELECT * FROM {table} WHERE id=?", (item_id,)).fetchone())

    @r.delete("/{item_id}")
    def delete(item_id: int):
        with db() as con:
            cur = con.execute(f"DELETE FROM {table} WHERE id=?", (item_id,))
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Nicht gefunden")
        return {"ok": True}

    return r


events = _make_router("events", EventIn, "date, start")
