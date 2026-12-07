"""Hilfen: Zeit (Europe/Berlin), Einstellungen, Second-Brain-Pfade, Geheimnis-Pruefung."""
import copy
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from . import config
from .db import meta_get, meta_set

TZ = ZoneInfo(config.TZ)
WEEKDAYS = ["mo", "di", "mi", "do", "fr", "sa", "so"]
BLOCK_CATEGORIES = ["schule", "schlafen", "projekte", "sport", "essen", "freizeit", "sonstiges"]


def now() -> datetime:
    return datetime.now(TZ)


def now_iso() -> str:
    return now().isoformat(timespec="seconds")


def today() -> date:
    return now().date()


def parse_date(s: str) -> date:
    return date.fromisoformat(s)


def weekday_key(d: date) -> str:
    return WEEKDAYS[d.weekday()]


def hm_to_min(hm: str) -> int:
    h, m = hm.split(":")
    return int(h) * 60 + int(m)


def min_to_hm(m: int) -> str:
    m = max(0, min(24 * 60, int(m)))
    return f"{m // 60:02d}:{m % 60:02d}"


def valid_hm(s: str) -> bool:
    return bool(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d|24:00", s or ""))


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


# ---------- Einstellungen ----------

# Stundenzeiten: (unsicher) – Lias liefert die echten Zeiten, dann in den Einstellungen aendern.
DEFAULT_PERIODS = [
    ("07:45", "08:30"), ("08:30", "09:15"), ("09:35", "10:20"), ("10:20", "11:05"),
    ("11:25", "12:10"), ("12:10", "12:55"), ("13:40", "14:25"), ("14:25", "15:10"),
    ("15:20", "16:05"), ("16:05", "16:50"),
]

DEFAULT_SETTINGS = {
    "morning_briefing_time": "06:30",
    "quiet_hours": {"from": "22:00", "to": "06:00"},
    "push": {"briefing": True, "block": True, "prep": True, "todo": True, "claude": True, "proposal": True,
             "schule": True},
    "prep_minutes_before": 10,
    "period_times": [{"n": i + 1, "start": s, "end": e} for i, (s, e) in enumerate(DEFAULT_PERIODS)],
    "budget_usd": config.DEFAULT_BUDGET_USD,
    "todo_reminder_after_postpones": 3,
}


def _merge(base: dict, extra: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def get_settings() -> dict:
    return _merge(DEFAULT_SETTINGS, meta_get("settings", {}) or {})


def update_settings(patch: dict) -> dict:
    allowed = {k: v for k, v in patch.items() if k in DEFAULT_SETTINGS}
    merged = _merge(get_settings(), allowed)
    meta_set("settings", merged)
    return merged


def in_quiet_hours(t: datetime | None = None) -> bool:
    q = get_settings()["quiet_hours"]
    t = t or now()
    cur = t.hour * 60 + t.minute
    a, b = hm_to_min(q["from"]), hm_to_min(q["to"])
    return (a <= cur < b) if a < b else (cur >= a or cur < b)


# ---------- Second Brain ----------

class PathError(ValueError):
    pass


def sb_path(rel: str, must_exist: bool = True) -> Path:
    """Sicherer Pfad im Second Brain: nur .md, kein Ausbruch, keine versteckten Ordner."""
    rel = (rel or "").replace("\\", "/").strip().lstrip("/")
    if not rel.endswith(".md"):
        raise PathError("Nur .md-Dateien im Second Brain")
    if any(part.startswith(".") for part in rel.split("/")):
        raise PathError("Versteckte Ordner sind tabu")
    root = config.SECOND_BRAIN.resolve()
    p = (root / rel).resolve()
    if not p.is_relative_to(root):
        raise PathError("Pfad ausserhalb des Second Brain")
    if must_exist and not p.is_file():
        raise PathError(f"Notiz nicht gefunden: {rel}")
    return p


SECRET_PATTERNS = [
    r"sk-ant-[A-Za-z0-9_\-]{10,}", r"\bjmy_[A-Za-z0-9_\-]{20,}", r"\bghp_[A-Za-z0-9]{20,}",
    r"\bgithub_pat_[A-Za-z0-9_]{20,}", r"\bAKIA[0-9A-Z]{16}\b", r"-----BEGIN [A-Z ]*PRIVATE KEY",
    r"\bxox[abpr]-[A-Za-z0-9-]{10,}", r"\bsk-[A-Za-z0-9]{32,}",
    r"(?i)\b(api[_-]?key|token|passwor[dt]|kennwort|secret)\b\s*[:=]\s*\S{8,}",
]


def contains_secret(text: str) -> bool:
    return any(re.search(p, text or "") for p in SECRET_PATTERNS)
