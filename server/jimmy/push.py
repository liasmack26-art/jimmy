"""Push ueber ntfy. Thema mit zufaelligem Namen (geheim), die App abonniert es. Keine Tokens in Nachrichten."""
import secrets

import httpx
from fastapi import APIRouter, Depends, HTTPException

from . import config
from .auth import require_login
from .db import db, meta_get, meta_set
from .util import get_settings, in_quiet_hours, now_iso

router = APIRouter(prefix="/api", tags=["push"], dependencies=[Depends(require_login)])

KINDS = ["briefing", "block", "prep", "todo", "claude", "proposal", "schule", "test"]


def topic() -> str:
    t = meta_get("ntfy_topic")
    if not t:
        t = "jimmy-" + secrets.token_urlsafe(24).replace("_", "").replace("-", "")[:28]
        meta_set("ntfy_topic", t)
    return t


def push_info() -> dict:
    t = topic()
    ws = config.NTFY_SERVER.replace("https://", "wss://").replace("http://", "ws://")
    return {"server": config.NTFY_SERVER, "topic": t, "subscribe_url": f"{config.NTFY_SERVER}/{t}",
            "ws_url": f"{ws}/{t}/ws"}


def notify(kind: str, title: str, message: str, click: str | None = None, actions: list | None = None,
           force: bool = False, priority: int = 3) -> bool:
    """Push senden (respektiert Einstellungen und Ruhezeit, ausser force)."""
    s = get_settings()
    if not force:
        if kind in s["push"] and not s["push"][kind]:
            return False
        if in_quiet_hours():
            return False
    body = {"topic": topic(), "title": title[:200], "message": message[:3500], "tags": ["jimmy", kind],
            "priority": priority}
    if click:
        body["click"] = click
    if actions:
        body["actions"] = actions[:3]
    ok = True
    try:
        r = httpx.post(config.NTFY_SERVER + "/", json=body, timeout=10)
        ok = r.status_code < 300
    except httpx.HTTPError:
        ok = False
    with db() as con:
        con.execute("INSERT INTO notifications(kind, title, message, click, ok, created) VALUES(?,?,?,?,?,?)",
                    (kind, title, message, click, int(ok), now_iso()))
    return ok


@router.get("/push")
def get_push():
    return push_info()


@router.post("/push/rotate")
def rotate():
    meta_set("ntfy_topic", "")
    return push_info()


@router.post("/push/test")
def test():
    if not notify("test", "Test von Jimmy", "Push klappt.", click="jimmy://chat", force=True):
        raise HTTPException(status_code=502, detail="ntfy nicht erreichbar")
    return {"ok": True}


@router.get("/notifications")
def notifications(limit: int = 50):
    with db() as con:
        return [dict(r) for r in con.execute(
            "SELECT id, kind, title, message, click, created FROM notifications ORDER BY id DESC LIMIT ?",
            (min(max(limit, 1), 200),))]
