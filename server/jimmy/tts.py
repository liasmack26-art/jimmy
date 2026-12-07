"""Sprachausgabe (POST /api/tts -> audio/mpeg): erst ElevenLabs, sonst Microsoft Edge Neural (edge-tts).

ElevenLabs-Key nur aus der Umgebung (ELEVENLABS_API_KEY in ~/jimmy/jimmy.env, legt Lias selbst ab). Nie ausgeben
oder loggen. Ohne Key, bei Konto-Sperre oder Fehler nimmt der Server die kostenlose Edge-Stimme (kein Key noetig).
503 nur, wenn beides nicht geht – dann nehmen die Apps ihre lokale Stimme.
"""
import asyncio
import json
import os
import re
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from . import config
from .auth import require_login
from .db import db
from .util import now_iso, today

router = APIRouter(prefix="/api/tts", dependencies=[Depends(require_login)])

# Standard: "George" (vorgefertigte, mehrsprachige Stimme, klingt auch auf Deutsch gut)
DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb"
# Schnellstes mehrsprachiges Modell (Deutsch ok); fuer mehr Qualitaet ELEVENLABS_MODEL=eleven_multilingual_v2
DEFAULT_MODEL = "eleven_flash_v2_5"


def _key() -> str:
    return os.environ.get("ELEVENLABS_API_KEY", "").strip()


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


MAX_CHARS = _int("ELEVENLABS_MAX_CHARS", 1500)         # pro Aufruf (gilt fuer beide Stimmen)
DAY_CHARS = _int("ELEVENLABS_DAY_CHARS", 30000)        # pro Tag (Kostenschutz, nur ElevenLabs)
EDGE_DAY_CHARS = _int("JIMMY_EDGE_DAY_CHARS", 300000)  # pro Tag Edge (kostenlos, nur gegen Missbrauch)
USD_PER_1K = float(os.environ.get("ELEVENLABS_USD_PER_1K", "0.10") or 0.10)  # Schaetzung fuer den Kostenzaehler
EDGE_VOICE_RE = re.compile(r"^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$")


# Merkt sich Konto-Fehler (Zahlung, Kontingent, falscher Key) 10 min, solange spricht die Edge-Stimme.
_down = {"until": 0.0, "reason": ""}
_edge_down = {"until": 0.0, "reason": ""}
_REASONS = {"payment_issue": "Zahlungsproblem im ElevenLabs-Konto", "quota_exceeded": "ElevenLabs-Kontingent aufgebraucht",
            "invalid_api_key": "ElevenLabs-Key ungueltig", "detected_unusual_activity": "ElevenLabs hat das Konto gesperrt"}


def _is_down() -> bool:
    return time.time() < _down["until"]


def _edge_installed() -> bool:
    try:
        import edge_tts  # noqa: F401
        return True
    except ImportError:
        return False


def _edge_ok() -> bool:
    return _edge_installed() and time.time() >= _edge_down["until"]


class TtsIn(BaseModel):
    text: str
    voice: str | None = None
    engine: str | None = None   # None/"auto" = erst ElevenLabs, "edge" = nur Edge, "elevenlabs" = nur ElevenLabs


def _chars_today(purpose: str = "tts") -> int:
    with db() as con:
        r = con.execute("SELECT COALESCE(SUM(input),0) s FROM api_calls WHERE purpose=? AND date=?",
                        (purpose, today().isoformat())).fetchone()
    return int(r["s"])


def _record(chars: int, model: str, purpose: str = "tts", usd: float | None = None) -> None:
    with db() as con:
        con.execute("INSERT INTO api_calls(ts, date, purpose, model, input, output, cache_read, cache_write, usd) "
                    "VALUES(?,?,?,?,?,?,?,?,?)",
                    (now_iso(), today().isoformat(), purpose, model, chars, 0, 0, 0,
                     chars / 1000 * USD_PER_1K if usd is None else usd))


def _eleven_ready() -> str | None:
    """None = ElevenLabs nutzbar, sonst Grund."""
    if not _key():
        return "Kein ELEVENLABS_API_KEY"
    if _is_down():
        return _down["reason"]
    return None


@router.get("/status")
def tts_status():
    el_reason = _eleven_ready()
    el_ok = el_reason is None and _chars_today() < DAY_CHARS
    edge = _edge_ok()
    return {"available": el_ok or edge, "engine": "elevenlabs" if el_ok else "edge" if edge else None,
            "elevenlabs_available": el_ok, "edge_available": edge, "edge_voice": config.EDGE_VOICE,
            "reason": el_reason or (None if el_ok else "ElevenLabs-Tageslimit erreicht"),
            "edge_reason": None if edge else (_edge_down["reason"] or "edge-tts nicht installiert"),
            "max_chars": MAX_CHARS, "chars_today": _chars_today(), "chars_day_limit": DAY_CHARS,
            "edge_chars_today": _chars_today("tts_edge"), "edge_chars_day_limit": EDGE_DAY_CHARS}


def _clean(text: str) -> str:
    text = " ".join((text or "").split())
    if len(text) > MAX_CHARS:
        cut = text[:MAX_CHARS]
        dot = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        text = cut[:dot + 1] if dot > MAX_CHARS // 2 else cut
    return text


class _Fail(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


async def _eleven(text: str, voice: str | None):
    """Startet den ElevenLabs-Stream. Gibt einen Byte-Generator zurueck oder wirft _Fail."""
    reason = _eleven_ready()
    if reason:
        raise _Fail(503, reason)
    if _chars_today() + len(text) > DAY_CHARS:
        raise _Fail(429, "Tageslimit fuer die ElevenLabs-Stimme erreicht")
    voice = voice or os.environ.get("ELEVENLABS_VOICE_ID", "").strip() or DEFAULT_VOICE
    if not voice.isalnum() or len(voice) > 64:
        raise _Fail(400, "Ungueltige Stimme")
    model = os.environ.get("ELEVENLABS_MODEL", "").strip() or DEFAULT_MODEL
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice}/stream?output_format=mp3_44100_128"
    client = httpx.AsyncClient(timeout=httpx.Timeout(60, connect=10))
    try:
        req = client.build_request("POST", url, headers={"xi-api-key": _key(), "Accept": "audio/mpeg"},
                                   json={"text": text, "model_id": model,
                                         "voice_settings": {"stability": 0.45, "similarity_boost": 0.8}})
        resp = await client.send(req, stream=True)
    except httpx.HTTPError:
        await client.aclose()
        raise _Fail(502, "ElevenLabs nicht erreichbar")
    if resp.status_code != 200:
        msg = ""
        try:
            raw = await resp.aread()
            det = json.loads(raw).get("detail")
            msg = (det.get("status") or det.get("message") or "") if isinstance(det, dict) else str(det or "")
        except Exception:  # noqa: BLE001
            pass
        await resp.aclose()
        await client.aclose()
        if resp.status_code in (401, 402, 403) or msg in _REASONS:
            _down.update(until=time.time() + 600, reason=_REASONS.get(msg, f"ElevenLabs lehnt ab ({resp.status_code})"))
            raise _Fail(503, _down["reason"])
        raise _Fail(502, f"ElevenLabs-Fehler {resp.status_code} {msg[:120]}".strip())
    _record(len(text), model)

    async def gen():
        try:
            async for chunk in resp.aiter_bytes():
                yield chunk
        finally:
            await resp.aclose()
            await client.aclose()

    return gen()


async def _edge(text: str, voice: str | None):
    """Startet die Edge-Stimme. Wartet auf das erste Audio-Stueck (Fehler kommen so vor dem 200)."""
    if not _edge_installed():
        raise _Fail(503, "edge-tts nicht installiert")
    if not _edge_ok():
        raise _Fail(503, _edge_down["reason"])
    if _chars_today("tts_edge") + len(text) > EDGE_DAY_CHARS:
        raise _Fail(429, "Tageslimit fuer die Edge-Stimme erreicht")
    import edge_tts
    voice = voice if voice and EDGE_VOICE_RE.match(voice) else config.EDGE_VOICE
    agen = edge_tts.Communicate(text, voice).stream()
    first = b""
    try:
        while not first:
            ch = await asyncio.wait_for(agen.__anext__(), timeout=20)
            if ch.get("type") == "audio" and ch.get("data"):
                first = ch["data"]
    except StopAsyncIteration:
        raise _Fail(502, "Edge-Stimme lieferte kein Audio")
    except Exception as e:  # noqa: BLE001  (Netz, Dienst, Timeout)
        await agen.aclose()
        _edge_down.update(until=time.time() + 120, reason=f"Edge-Stimme gestoert ({type(e).__name__})")
        raise _Fail(502, _edge_down["reason"])
    _record(len(text), f"edge:{voice}", "tts_edge", 0.0)

    async def gen():
        try:
            yield first
            async for ch in agen:
                if ch.get("type") == "audio" and ch.get("data"):
                    yield ch["data"]
        finally:
            await agen.aclose()

    return gen()


@router.post("")
async def tts(body: TtsIn):
    text = _clean(body.text)
    if not text:
        raise HTTPException(status_code=400, detail="Kein Text")
    engine = (body.engine or "auto").lower()
    if engine not in ("auto", "edge", "elevenlabs"):
        raise HTTPException(status_code=400, detail="engine: auto, edge oder elevenlabs")
    fails: list[_Fail] = []
    if engine in ("auto", "elevenlabs"):
        try:
            stream = await _eleven(text, None if (body.voice and EDGE_VOICE_RE.match(body.voice)) else body.voice)
            return StreamingResponse(stream, media_type="audio/mpeg",
                                     headers={"Cache-Control": "no-store", "X-Jimmy-Voice": "elevenlabs"})
        except _Fail as f:
            if f.status == 400 or engine == "elevenlabs":
                raise HTTPException(status_code=f.status, detail=f.detail)
            fails.append(f)
    try:
        stream = await _edge(text, body.voice)
        return StreamingResponse(stream, media_type="audio/mpeg",
                                 headers={"Cache-Control": "no-store", "X-Jimmy-Voice": "edge"})
    except _Fail as f:
        fails.append(f)
    status = 429 if all(f.status == 429 for f in fails) else 503
    raise HTTPException(status_code=status, detail="Keine Server-Stimme: " + "; ".join(f.detail for f in fails)
                        + ". Bis dahin die eigene Stimme nehmen.")
