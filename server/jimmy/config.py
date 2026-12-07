"""Einstellungen. Werte kommen aus Umgebungsvariablen (systemd-Dienst, ~/jimmy/jimmy.env), sonst Standard.

Keine Keys im Code. ANTHROPIC_API_KEY und JIMMY_MELDER_TOKEN stehen nur in jimmy.env.
"""
import os
from pathlib import Path

VERSION = "2.0"

BASE = Path(__file__).resolve().parent.parent  # ~/jimmy/server
DATA_DIR = Path(os.environ.get("JIMMY_DATA", BASE.parent / "data"))
DB_PATH = DATA_DIR / "jimmy.db"
APP_DIST = Path(os.environ.get("JIMMY_APP_DIST", BASE.parent / "app" / "dist"))
# Quest-App (Meta Quest 3, vite-Build) unter /quest/
QUEST_DIST = Path(os.environ.get("JIMMY_QUEST_DIST", BASE.parent / "quest" / "dist"))
# Tablet-Panel (Fire HD 10, vite-Build) unter /tablet/
TABLET_DIST = Path(os.environ.get("JIMMY_TABLET_DIST", BASE.parent / "tablet" / "dist"))
QUEST_LOG = DATA_DIR / "quest-log.jsonl"

# Spracherkennung (Deepgram): Key aus Env DEEPGRAM_API_KEY, sonst aus dieser Datei (nur im Code lesen, nie ausgeben)
DEEPGRAM_KEY_FILE = Path(os.environ.get("JIMMY_DEEPGRAM_KEY_FILE", Path.home() / "jarvis" / "secrets" / "deepgram.key"))
# Microsoft-Edge-Stimme (Fallback, wenn ElevenLabs nicht geht)
EDGE_VOICE = os.environ.get("JIMMY_EDGE_VOICE", "de-DE-ConradNeural")

# Second Brain (am Pi per Syncthing unter ~/SecondBrain)
SECOND_BRAIN = Path(os.environ.get("JIMMY_SECOND_BRAIN", Path.home() / "SecondBrain"))

TZ = os.environ.get("JIMMY_TZ", "Europe/Berlin")

# Passkey (alte PWA): RP-ID = Tailscale-Hostname des Pi. Origins = alle Adressen, unter denen die PWA laeuft.
RP_ID = os.environ.get("JIMMY_RP_ID", "jarvis-pi.tailbbb2af.ts.net")
RP_NAME = "Jimmy"
ORIGINS = [o.strip() for o in os.environ.get(
    "JIMMY_ORIGINS", f"https://{RP_ID}:8445").split(",") if o.strip()]

SESSION_COOKIE = "jimmy_session"
FLOW_COOKIE = "jimmy_flow"
SESSION_DAYS = 30
SETUP_CODE_MINUTES = 15
SETUP_CODE_MAX_TRIES = 5

# Kopplung: Rate-Limit
PAIR_LIMIT_PER_IP = 10      # Versuche pro Fenster und IP
PAIR_LIMIT_TOTAL = 30       # Versuche pro Fenster insgesamt
PAIR_WINDOW_SECONDS = 900

# Melder (Claude-Code-Hooks am PC/Laptop) – eigenes Token, steht in jimmy.env
MELDER_TOKEN = os.environ.get("JIMMY_MELDER_TOKEN", "")

# Jimmy-Gehirn
MODEL = os.environ.get("JIMMY_MODEL", "claude-opus-5-5")
# Preise in $ pro 1 Mio. Tokens: input, output, cache_read, cache_write(5 min)
PRICES = {
    "claude-opus-5-5": (4.0, 20.0, 0.20, 5.0),
    "claude-opus-5": (5.0, 25.0, 0.50, 6.25),
    "claude-opus-4-8": (5.0, 25.0, 0.50, 6.25),
    "claude-sonnet-5-5": (2.0, 10.0, 0.10, 2.5),
}
DEFAULT_BUDGET_USD = 100.0

# Push ueber ntfy
NTFY_SERVER = os.environ.get("JIMMY_NTFY_SERVER", "https://ntfy.sh").rstrip("/")

# Nur fuer lokale Tests ohne HTTPS (nie am Pi setzen).
INSECURE_COOKIES = os.environ.get("JIMMY_INSECURE_COOKIES") == "1"


def api_key_set() -> bool:
    """Nur pruefen, ob ein Key da ist. Den Wert nie ausgeben oder loggen."""
    return bool(os.environ.get("ANTHROPIC_API_KEY", "").strip())
