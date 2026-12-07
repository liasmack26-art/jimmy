"""Spracherkennung (POST /api/stt): rohes Audio -> Deepgram nova-3 (Deutsch) -> {text, dauer_ms}.

Key: Env DEEPGRAM_API_KEY, sonst Datei config.DEEPGRAM_KEY_FILE (Standard ~/jarvis/secrets/deepgram.key).
Der Key wird nur hier zur Laufzeit gelesen und an Deepgram geschickt – nie ausgeben, loggen oder speichern.
"""
import os
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from . import config
from .auth import require_login
from .db import db
from .util import now_iso, today

router = APIRouter(prefix="/api/stt", dependencies=[Depends(require_login)])

MAX_BYTES = 10 * 1024 * 1024
TYPES = {"audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/wave", "audio/mp4", "audio/m4a",
         "audio/x-m4a", "audio/mpeg", "audio/mp3", "audio/aac", "audio/flac"}
MODEL = os.environ.get("JIMMY_DEEPGRAM_MODEL", "nova-3")
LANG = os.environ.get("JIMMY_DEEPGRAM_LANGUAGE", "de")
USD_PER_MIN = float(os.environ.get("JIMMY_DEEPGRAM_USD_PER_MIN", "0.0077") or 0.0077)  # Schaetzung


def _key() -> str:
    k = os.environ.get("DEEPGRAM_API_KEY", "").strip()
    if k:
        return k
    try:
        return config.DEEPGRAM_KEY_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _record(ms: int) -> None:
    with db() as con:
        con.execute("INSERT INTO api_calls(ts, date, purpose, model, input, output, cache_read, cache_write, usd) "
                    "VALUES(?,?,?,?,?,?,?,?,?)",
                    (now_iso(), today().isoformat(), "stt", f"deepgram-{MODEL}", ms, 0, 0, 0, ms / 60000 * USD_PER_MIN))


@router.get("/status")
def stt_status():
    ok = bool(_key())
    return {"available": ok, "reason": None if ok else "Kein Deepgram-Key", "model": MODEL, "language": LANG,
            "max_bytes": MAX_BYTES}


@router.post("")
async def stt(request: Request):
    ctype = (request.headers.get("content-type") or "").strip()
    base = ctype.split(";")[0].strip().lower()
    if base not in TYPES:
        raise HTTPException(status_code=415, detail="Content-Type muss audio/webm, audio/ogg, audio/wav oder audio/mp4 sein")
    try:
        if int(request.headers.get("content-length") or 0) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Audio zu gross (max 10 MB)")
    except ValueError:
        raise HTTPException(status_code=400, detail="Content-Length ungueltig")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Audio zu gross (max 10 MB)")
    if len(buf) < 100:
        raise HTTPException(status_code=400, detail="Kein Audio")
    key = _key()
    if not key:
        raise HTTPException(status_code=503, detail="Keine Spracherkennung: Deepgram-Key fehlt am Pi.")
    params = {"model": MODEL, "language": LANG, "smart_format": "true", "punctuate": "true"}
    t0 = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10)) as c:
            r = await c.post("https://api.deepgram.com/v1/listen", params=params, content=bytes(buf),
                             headers={"Authorization": "Token " + key, "Content-Type": ctype})
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Deepgram nicht erreichbar")
    if r.status_code in (401, 402, 403):
        raise HTTPException(status_code=503, detail=f"Deepgram lehnt ab ({r.status_code}), Key/Konto pruefen")
    if r.status_code != 200:
        msg = ""
        try:
            msg = str(r.json().get("err_msg") or "")[:150]
        except Exception:  # noqa: BLE001
            pass
        raise HTTPException(status_code=502, detail=f"Deepgram-Fehler {r.status_code} {msg}".strip())
    d = r.json()
    try:
        text = (d["results"]["channels"][0]["alternatives"][0].get("transcript") or "").strip()
    except (KeyError, IndexError, TypeError):
        text = ""
    dur_ms = int(float((d.get("metadata") or {}).get("duration") or 0) * 1000)
    _record(dur_ms)
    return {"text": text, "dauer_ms": dur_ms, "verarbeitung_ms": int((time.monotonic() - t0) * 1000)}
