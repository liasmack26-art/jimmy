"""Spracherkennung (POST /api/stt): rohes Audio -> Deepgram nova-3 (Deutsch) -> {text, dauer_ms}.
Live (WebSocket /api/stt/live): PCM16-Strom -> Deepgram live -> Teil-/Satz-/Ende-Nachrichten (Protokoll in API.md 13).

Key: Env DEEPGRAM_API_KEY, sonst Datei config.DEEPGRAM_KEY_FILE (Standard ~/jarvis/secrets/deepgram.key).
Der Key wird nur hier zur Laufzeit gelesen und an Deepgram geschickt – nie ausgeben, loggen oder speichern.
"""
import asyncio
import contextlib
import json
import logging
import os
import time
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket
from starlette.concurrency import run_in_threadpool

from . import config
from .auth import require_login
from .db import db
from .util import now_iso, today

router = APIRouter(prefix="/api/stt", dependencies=[Depends(require_login)])
# WebSocket ohne Router-Dependency: Login steckt in der ersten Nachricht (Browser koennen beim WS keinen Header setzen)
live_router = APIRouter(prefix="/api/stt")
log = logging.getLogger("jimmy.stt")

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


# ---------- Live: WebSocket-Proxy zu Deepgram ----------
DG_LIVE_URL = "wss://api.deepgram.com/v1/listen"
LIVE_START_TIMEOUT = 10        # s bis zur Start-Nachricht
LIVE_MAX_SECONDS = 30 * 60     # danach schliesst der Server (Client verbindet neu)
LIVE_KEEPALIVE = 4             # s ohne Audio -> KeepAlive an Deepgram (Deepgram schliesst nach ~10 s)
LIVE_MAX_FRAME = 256 * 1024    # Bytes je Audio-Frame
LIVE_RATES = (8000, 16000, 22050, 24000, 32000, 44100, 48000)


def live_params(rate: int = 16000) -> dict:
    return {"model": MODEL, "language": LANG, "encoding": "linear16", "sample_rate": str(rate), "channels": "1",
            "interim_results": "true", "endpointing": "300", "utterance_end_ms": "1000", "vad_events": "true",
            "smart_format": "true", "punctuate": "true"}


async def _upstream_connect(url: str, key: str):
    """Verbindung zu Deepgram. Rueckgabe hat async send(str|bytes), recv() -> str|bytes, close().
    In Tests per monkeypatch ersetzt."""
    from websockets.asyncio.client import connect
    return await connect(url, additional_headers={"Authorization": "Token " + key}, open_timeout=10,
                         ping_interval=20, max_size=2 ** 20)


def _live_auth(ws: WebSocket, token: str) -> bool:
    """Wie require_login: Geraete-Token, sonst Session-Cookie (dann nur vom eigenen Ursprung, gegen CSWSH)."""
    from .auth import device_from_token, session_valid
    if token and device_from_token(token):
        return True
    origin = ws.headers.get("origin")
    return (not origin or origin in config.ORIGINS) and session_valid(ws)


def _upstream_fehler(e: Exception) -> str:
    """Kurzer Text ohne Interna (nie Header/Key)."""
    status = getattr(getattr(e, "response", None), "status_code", None) or getattr(e, "status_code", None)
    if status in (401, 402, 403):
        return f"Deepgram lehnt ab ({status}), Key/Konto pruefen"
    if status:
        return f"Deepgram-Fehler {status}"
    return "Deepgram nicht erreichbar"


class _Uebersetzer:
    """Deepgram-Nachrichten -> Jimmy-Protokoll. Sammelt finale Teile bis speech_final/UtteranceEnd."""

    def __init__(self):
        self.saetze: list[str] = []

    def _ganz(self, extra: str = "") -> str:
        return " ".join(x for x in [*self.saetze, extra] if x).strip()

    def ende(self) -> list[dict]:
        if not self.saetze:
            return []
        t = self._ganz()
        self.saetze = []
        return [{"typ": "ende", "text": t}]

    def __call__(self, d: dict) -> list[dict]:
        typ = d.get("type")
        if typ == "SpeechStarted":
            return [{"typ": "spricht"}]
        if typ == "UtteranceEnd":
            return self.ende()
        if typ == "Error" or d.get("err_msg"):
            return [{"typ": "fehler", "msg": "Deepgram: " + str(d.get("description") or d.get("err_msg") or "Fehler")[:150]}]
        if typ != "Results":
            return []
        try:
            text = (d["channel"]["alternatives"][0].get("transcript") or "").strip()
        except (KeyError, IndexError, TypeError):
            return []
        out: list[dict] = []
        if d.get("is_final"):
            if text:
                self.saetze.append(text)
                out.append({"typ": "satz", "text": text, "gesamt": self._ganz()})
            if d.get("speech_final"):
                out += self.ende()
        elif text:
            out.append({"typ": "teil", "text": text, "gesamt": self._ganz(text)})
        return out


async def _send(ws: WebSocket, msg: dict) -> bool:
    try:
        await ws.send_text(json.dumps(msg, ensure_ascii=False))
        return True
    except Exception:  # noqa: BLE001 – Client weg
        return False


async def _close(ws: WebSocket, code: int = 1000) -> None:
    with contextlib.suppress(Exception):
        await ws.close(code)


@live_router.websocket("/live")
async def stt_live(ws: WebSocket):
    await ws.accept()
    # 1) Start-Nachricht mit Login
    try:
        first = await asyncio.wait_for(ws.receive_text(), LIVE_START_TIMEOUT)
        start = json.loads(first)
        if not isinstance(start, dict) or start.get("typ") != "start":
            raise ValueError
    except asyncio.TimeoutError:
        await _send(ws, {"typ": "fehler", "msg": "Keine Start-Nachricht"})
        return await _close(ws, 1008)
    except Exception:  # noqa: BLE001 – kaputtes JSON, Binaer statt Text, Abbruch
        await _send(ws, {"typ": "fehler", "msg": 'Erste Nachricht muss {"typ":"start","token":"…"} sein'})
        return await _close(ws, 1008)
    token = start.get("token") if isinstance(start.get("token"), str) else ""
    if not await run_in_threadpool(_live_auth, ws, token):
        await _send(ws, {"typ": "fehler", "msg": "Nicht angemeldet"})
        return await _close(ws, 4401)
    rate = start.get("rate", 16000)
    if rate not in LIVE_RATES:
        await _send(ws, {"typ": "fehler", "msg": "rate: 16000 (oder 8000–48000)"})
        return await _close(ws, 1008)
    key = _key()
    if not key:
        await _send(ws, {"typ": "fehler", "msg": "Keine Spracherkennung: Deepgram-Key fehlt am Pi."})
        return await _close(ws, 1011)
    # 2) Deepgram verbinden
    try:
        up = await _upstream_connect(DG_LIVE_URL + "?" + urlencode(live_params(rate)), key)
    except Exception as e:  # noqa: BLE001
        log.warning("Deepgram live: Verbindung fehlgeschlagen (%s)", type(e).__name__)
        await _send(ws, {"typ": "fehler", "msg": _upstream_fehler(e)})
        return await _close(ws, 1011)
    del key
    await _send(ws, {"typ": "bereit"})
    stats = {"bytes": 0, "letztes_audio": time.monotonic(), "zu": False}
    uebers = _Uebersetzer()

    async def vom_client():
        """Audio weiterreichen, bis stop/Abbruch. Danach CloseStream, damit Deepgram die letzten Woerter liefert."""
        try:
            while True:
                m = await ws.receive()
                if m.get("type") == "websocket.disconnect":
                    break
                if m.get("bytes") is not None:
                    b = m["bytes"]
                    if not b or len(b) > LIVE_MAX_FRAME:
                        continue
                    stats["bytes"] += len(b)
                    stats["letztes_audio"] = time.monotonic()
                    await up.send(b)
                elif m.get("text") is not None:
                    try:
                        d = json.loads(m["text"])
                    except ValueError:
                        continue
                    if isinstance(d, dict) and d.get("typ") == "stop":
                        break
        finally:
            stats["zu"] = True
            with contextlib.suppress(Exception):
                await up.send(json.dumps({"type": "CloseStream"}))

    async def von_deepgram():
        try:
            while True:
                raw = await up.recv()
                if isinstance(raw, bytes):
                    continue
                try:
                    d = json.loads(raw)
                except ValueError:
                    continue
                for msg in uebers(d if isinstance(d, dict) else {}):
                    await _send(ws, msg)
        except Exception:  # noqa: BLE001 – Deepgram hat geschlossen
            pass
        for msg in uebers.ende():   # angefangener Satz nicht verlieren
            await _send(ws, msg)

    async def keepalive():
        t0 = time.monotonic()
        while not stats["zu"]:
            await asyncio.sleep(1)
            if time.monotonic() - t0 > LIVE_MAX_SECONDS:
                await _send(ws, {"typ": "fehler", "msg": "Zeitlimit (30 min), bitte neu verbinden"})
                return
            if time.monotonic() - stats["letztes_audio"] >= LIVE_KEEPALIVE:
                stats["letztes_audio"] = time.monotonic()
                with contextlib.suppress(Exception):
                    await up.send(json.dumps({"type": "KeepAlive"}))

    t_client = asyncio.create_task(vom_client())
    t_dg = asyncio.create_task(von_deepgram())
    t_ka = asyncio.create_task(keepalive())
    try:
        done, _ = await asyncio.wait({t_client, t_dg, t_ka}, return_when=asyncio.FIRST_COMPLETED)
        if t_client in done or t_ka in done:
            if t_ka in done:   # Zeitlimit: Strom beenden
                t_client.cancel()
                with contextlib.suppress(Exception):
                    await up.send(json.dumps({"type": "CloseStream"}))
            with contextlib.suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(asyncio.shield(t_dg), 3)   # letzte Ergebnisse abholen
    finally:
        stats["zu"] = True
        for t in (t_client, t_dg, t_ka):
            t.cancel()
        await asyncio.gather(t_client, t_dg, t_ka, return_exceptions=True)
        with contextlib.suppress(Exception):
            await up.close()
        if stats["bytes"]:
            ms = int(stats["bytes"] / 2 / rate * 1000)
            with contextlib.suppress(Exception):
                await run_in_threadpool(_record, ms)
        await _close(ws, 1000)
