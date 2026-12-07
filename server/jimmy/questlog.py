"""Debug-Log der Quest-App: POST /api/quest/log (auch ohne Token, Rate-Limit + Groessenlimit), GET mit Token.

Datei: <data>/quest-log.jsonl (eine JSON-Zeile pro Eintrag), rotiert bei 2 MB nach quest-log.jsonl.1.
Am Pi mitlesen:  tail -f ~/jimmy/data/quest-log.jsonl
"""
import json
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request

from . import config
from .auth import _bearer, client_ip, device_from_token, require_login, session_valid
from .util import now_iso

router = APIRouter(prefix="/api/quest", tags=["quest"])

MAX_BODY = 64 * 1024
MAX_FILE = 2 * 1024 * 1024
MAX_ENTRIES = 200            # pro Aufruf
RATE_PER_IP = 60             # Aufrufe pro Minute und IP
RATE_TOTAL = 300             # Aufrufe pro Minute insgesamt
LEVELS = ("debug", "info", "warn", "error")

_lock = threading.Lock()
_hits: dict[str, list[float]] = {}


def _rate(ip: str) -> None:
    now = time.time()
    with _lock:
        for k in list(_hits):
            _hits[k] = [t for t in _hits[k] if t > now - 60]
            if not _hits[k]:
                _hits.pop(k)
        mine = _hits.get(ip, [])
        if len(mine) >= RATE_PER_IP or sum(len(v) for v in _hits.values()) >= RATE_TOTAL:
            raise HTTPException(status_code=429, detail="Zu viele Log-Aufrufe", headers={"Retry-After": "60"})
        _hits.setdefault(ip, []).append(now)


def _auth(request: Request) -> tuple[bool, str | None]:
    dev = device_from_token(_bearer(request))
    if dev:
        return True, dev["name"]
    if session_valid(request):
        return True, "Browser"
    return False, None


def _clip(v, n: int) -> str:
    return str(v)[:n] if v is not None else ""


def _entry(e, base: dict) -> dict | None:
    if not isinstance(e, dict):
        return None
    try:
        t = int(e.get("t") or 0)
    except (TypeError, ValueError):
        t = 0
    lvl = e.get("lvl") if e.get("lvl") in LEVELS else "info"
    out = {"ts": now_iso(), "t": t, "lvl": lvl, "msg": _clip(e.get("msg"), 2000), **base}
    if e.get("data") is not None:
        try:
            raw = json.dumps(e["data"], ensure_ascii=False)
            out["data"] = e["data"] if len(raw) <= 8000 else raw[:8000] + "…"
        except (TypeError, ValueError):
            out["data"] = _clip(e["data"], 8000)
    return out


def _write(lines: list[str]) -> None:
    path = config.QUEST_LOG
    with _lock:
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            if path.stat().st_size > MAX_FILE:
                path.replace(path.with_name(path.name + ".1"))
        except FileNotFoundError:
            pass
        with path.open("a", encoding="utf-8") as f:
            f.write("".join(lines))


@router.post("/log")
async def quest_log(request: Request):
    _rate(client_ip(request))
    try:
        if int(request.headers.get("content-length") or 0) > MAX_BODY:
            raise HTTPException(status_code=413, detail="Log zu gross (max 64 KB pro Aufruf)")
    except ValueError:
        raise HTTPException(status_code=400, detail="Content-Length ungueltig")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > MAX_BODY:
            raise HTTPException(status_code=413, detail="Log zu gross (max 64 KB pro Aufruf)")
    try:
        body = json.loads(bytes(buf) or b"{}")
    except ValueError:
        raise HTTPException(status_code=400, detail="Kein gueltiges JSON")
    if not isinstance(body, dict) or not isinstance(body.get("entries"), list):
        raise HTTPException(status_code=400, detail="Erwartet {entries: [...]}")
    auth, device = _auth(request)
    base = {"session": _clip(body.get("session"), 80) or None, "ua": _clip(body.get("ua"), 300) or None,
            "auth": auth}
    if device:
        base["device"] = device
    entries = [x for x in (_entry(e, base) for e in body["entries"][:MAX_ENTRIES]) if x]
    if entries:
        _write([json.dumps(x, ensure_ascii=False) + "\n" for x in entries])
    return {"ok": True, "saved": len(entries)}


def tail(n: int) -> list[dict]:
    path = config.QUEST_LOG
    if not path.is_file():
        return []
    with _lock, path.open("rb") as f:
        f.seek(0, 2)
        size = f.tell()
        f.seek(max(0, size - 1024 * 1024))
        raw = f.read().decode("utf-8", errors="replace")
    out = []
    for ln in raw.splitlines()[-n:]:
        try:
            out.append(json.loads(ln))
        except ValueError:
            continue
    return out


@router.get("/log", dependencies=[Depends(require_login)])
def quest_log_read(n: int = 200):
    return tail(min(max(n, 1), 2000))
