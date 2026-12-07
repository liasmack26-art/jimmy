"""Wetter fuer Loerrach ueber Open-Meteo (gratis, kein Key). GET /api/weather, 20 min Cache.

Feste, gerundete Koordinaten (kein genauer Standort). Bei Fehler: letzte Daten (veraltet: true) oder {ok: false}.
"""
import threading
import time

import httpx
from fastapi import APIRouter, Depends

from .auth import require_login
from .util import now, now_iso

router = APIRouter(prefix="/api", tags=["wetter"], dependencies=[Depends(require_login)])

ORT, LAT, LON = "Lörrach", 47.61, 7.66
URL = "https://api.open-meteo.com/v1/forecast"
CACHE_S = 20 * 60
PARAMS = {"latitude": LAT, "longitude": LON, "timezone": "Europe/Berlin", "forecast_days": 3,
          "current": "temperature_2m,weather_code,is_day",
          "hourly": "temperature_2m,weather_code,precipitation_probability,is_day",
          "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"}

# WMO-Code -> (Text, Icon). Icons: sonne, sonne_wolke, wolke, nebel, niesel, regen, schauer, schnee, gewitter
# (bei Nacht wird aus sonne -> mond, sonne_wolke -> mond_wolke)
WMO = {
    0: ("Klar", "sonne"), 1: ("Überwiegend klar", "sonne"), 2: ("Teilweise bewölkt", "sonne_wolke"),
    3: ("Bedeckt", "wolke"), 45: ("Nebel", "nebel"), 48: ("Reifnebel", "nebel"),
    51: ("Leichter Nieselregen", "niesel"), 53: ("Nieselregen", "niesel"), 55: ("Starker Nieselregen", "niesel"),
    56: ("Gefrierender Nieselregen", "niesel"), 57: ("Starker gefrierender Nieselregen", "niesel"),
    61: ("Leichter Regen", "regen"), 63: ("Regen", "regen"), 65: ("Starker Regen", "regen"),
    66: ("Gefrierender Regen", "regen"), 67: ("Starker gefrierender Regen", "regen"),
    71: ("Leichter Schneefall", "schnee"), 73: ("Schneefall", "schnee"), 75: ("Starker Schneefall", "schnee"),
    77: ("Schneegriesel", "schnee"), 80: ("Leichte Regenschauer", "schauer"), 81: ("Regenschauer", "schauer"),
    82: ("Heftige Regenschauer", "schauer"), 85: ("Leichte Schneeschauer", "schnee"),
    86: ("Starke Schneeschauer", "schnee"), 95: ("Gewitter", "gewitter"),
    96: ("Gewitter mit Hagel", "gewitter"), 99: ("Gewitter mit starkem Hagel", "gewitter"),
}

_cache: dict = {"t": 0.0, "data": None, "fail_t": 0.0}
RETRY_S = 60     # nach Fehler so lange nicht erneut fragen
_lock = threading.Lock()


def describe(code, is_day: bool = True) -> tuple[str, str]:
    try:
        text, icon = WMO.get(int(code), ("Unbekannt", "wolke"))
    except (TypeError, ValueError):
        text, icon = "Unbekannt", "wolke"
    if not is_day:
        icon = {"sonne": "mond", "sonne_wolke": "mond_wolke"}.get(icon, icon)
        if text == "Klar":
            text = "Klare Nacht"
    elif text == "Klar":
        text = "Sonnig"
    return text, icon


def _r(v):
    return round(v) if isinstance(v, (int, float)) else None


def parse(raw: dict) -> dict:
    cur, hourly, daily = raw.get("current") or {}, raw.get("hourly") or {}, raw.get("daily") or {}
    text, icon = describe(cur.get("weather_code"), bool(cur.get("is_day", 1)))
    out = {"ok": True, "ort": ORT, "stand": now_iso(), "veraltet": False,
           "jetzt": {"temp": _r(cur.get("temperature_2m")), "code": cur.get("weather_code"), "text": text, "icon": icon}}
    days = daily.get("time") or []
    for i, key in enumerate(("heute", "morgen")):
        if i >= len(days):
            out[key] = None
            continue
        code = (daily.get("weather_code") or [None] * 3)[i]
        t, ic = describe(code)
        out[key] = {"datum": days[i], "min": _r((daily.get("temperature_2m_min") or [None] * 3)[i]),
                    "max": _r((daily.get("temperature_2m_max") or [None] * 3)[i]),
                    "regen_prozent": (daily.get("precipitation_probability_max") or [None] * 3)[i],
                    "code": code, "text": t, "icon": ic}
    hour_now = now().strftime("%Y-%m-%dT%H:00")
    stunden = []
    times = hourly.get("time") or []
    for i, ts in enumerate(times):
        if ts < hour_now:
            continue
        code = hourly["weather_code"][i] if i < len(hourly.get("weather_code") or []) else None
        is_day = bool((hourly.get("is_day") or [1] * len(times))[i])
        t, ic = describe(code, is_day)
        stunden.append({"zeit": ts[11:16], "datum": ts[:10], "temp": _r((hourly.get("temperature_2m") or [None] * len(times))[i]),
                        "regen_prozent": (hourly.get("precipitation_probability") or [None] * len(times))[i],
                        "code": code, "text": t, "icon": ic})
        if len(stunden) == 12:
            break
    out["stunden"] = stunden
    return out


def weather(force: bool = False) -> dict:
    with _lock:
        if not force and _cache["data"] and time.time() - _cache["t"] < CACHE_S:
            return _cache["data"]
        if not force and time.time() - _cache["fail_t"] < RETRY_S:
            return {**_cache["data"], "veraltet": True} if _cache["data"] else                 {"ok": False, "ort": ORT, "detail": "Wetter gerade nicht erreichbar"}
        try:
            r = httpx.get(URL, params=PARAMS, timeout=10)
            r.raise_for_status()
            data = parse(r.json())
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, IndexError):
            _cache["fail_t"] = time.time()
            if _cache["data"]:
                return {**_cache["data"], "veraltet": True}
            return {"ok": False, "ort": ORT, "detail": "Wetter gerade nicht erreichbar"}
        _cache.update(t=time.time(), data=data)
        return data


@router.get("/weather")
def get_weather():
    return weather()
