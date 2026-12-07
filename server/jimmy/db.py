"""SQLite-Datenbank: Schema, Migrationen und Verbindung."""
import json
import sqlite3
from contextlib import contextmanager

from .config import DATA_DIR, DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS credentials (
    id          BLOB PRIMARY KEY,
    public_key  BLOB NOT NULL,
    sign_count  INTEGER NOT NULL DEFAULT 0,
    transports  TEXT,
    name        TEXT,
    created     TEXT NOT NULL DEFAULT (datetime('now')),
    last_used   TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    created     TEXT NOT NULL DEFAULT (datetime('now')),
    expires     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS setup_codes (
    code_hash   TEXT PRIMARY KEY,
    expires     TEXT NOT NULL,
    tries       INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Geraete (native App): langes Token, nur als Hash gespeichert
CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash  TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    platform    TEXT,
    created     TEXT NOT NULL,
    last_used   TEXT
);

CREATE TABLE IF NOT EXISTS blocks (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    date      TEXT NOT NULL,
    start     TEXT NOT NULL,
    end       TEXT NOT NULL,
    title     TEXT NOT NULL,
    category  TEXT,
    done      INTEGER NOT NULL DEFAULT 0,
    note      TEXT,
    created   TEXT NOT NULL DEFAULT (datetime('now')),
    updated   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS blocks_date ON blocks(date);
CREATE TABLE IF NOT EXISTS filled_days (
    date TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS proposals (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    date      TEXT,
    reason    TEXT NOT NULL,
    changes   TEXT NOT NULL,             -- JSON
    status    TEXT NOT NULL DEFAULT 'offen',
    source    TEXT,
    comment   TEXT,
    created   TEXT NOT NULL,
    decided   TEXT
);

CREATE TABLE IF NOT EXISTS todos (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    text      TEXT NOT NULL,
    category  TEXT,
    due       TEXT,
    done      INTEGER NOT NULL DEFAULT 0,
    source    TEXT,
    created   TEXT NOT NULL DEFAULT (datetime('now')),
    updated   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    title     TEXT NOT NULL,
    date      TEXT NOT NULL,
    start     TEXT,
    end       TEXT,
    location  TEXT,
    note      TEXT,
    created   TEXT NOT NULL DEFAULT (datetime('now')),
    updated   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Schule
CREATE TABLE IF NOT EXISTS exams (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    date      TEXT NOT NULL,
    subject   TEXT NOT NULL,
    topics    TEXT NOT NULL DEFAULT '[]',  -- JSON [{text, ready}]
    readiness INTEGER,
    note      TEXT,
    source    TEXT NOT NULL DEFAULT 'notiz',
    UNIQUE(date, subject)
);
CREATE TABLE IF NOT EXISTS homework (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    subject   TEXT NOT NULL,
    text      TEXT NOT NULL,
    due       TEXT,
    done      INTEGER NOT NULL DEFAULT 0,
    created   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS grades (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    subject   TEXT NOT NULL,
    grade     REAL NOT NULL,
    kind      TEXT NOT NULL DEFAULT 'ka',
    date      TEXT,
    note      TEXT,
    created   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prep (
    date      TEXT NOT NULL,
    period    INTEGER NOT NULL,
    subject   TEXT,
    text      TEXT NOT NULL,
    source    TEXT,
    updated   TEXT NOT NULL,
    PRIMARY KEY(date, period)
);

-- Claude-Tab
CREATE TABLE IF NOT EXISTS claude_sessions (
    id           TEXT PRIMARY KEY,
    device       TEXT,
    cwd          TEXT,
    status       TEXT NOT NULL,
    question     TEXT,
    last_prompt  TEXT,
    last_message TEXT,
    started      TEXT NOT NULL,
    updated      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS claude_replies (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL,
    text        TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'wartet',
    result      TEXT,
    created     TEXT NOT NULL,
    updated     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS api_calls (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          TEXT NOT NULL,
    date        TEXT NOT NULL,
    purpose     TEXT NOT NULL,
    model       TEXT,
    input       INTEGER, output INTEGER, cache_read INTEGER, cache_write INTEGER,
    usd         REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS api_calls_date ON api_calls(date);

-- Chat
CREATE TABLE IF NOT EXISTS conversations (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    title    TEXT,
    created  TEXT NOT NULL,
    updated  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role             TEXT NOT NULL,
    text             TEXT NOT NULL,
    tools            TEXT,
    created          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation_id, id);

-- Standort
CREATE TABLE IF NOT EXISTS locations (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL NOT NULL, lon REAL NOT NULL, accuracy REAL, speed REAL,
    ts        TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS region_events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    region    TEXT NOT NULL,
    event     TEXT NOT NULL,
    ts        TEXT NOT NULL
);

-- Push
CREATE TABLE IF NOT EXISTS notifications (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    kind      TEXT NOT NULL,
    title     TEXT NOT NULL,
    message   TEXT NOT NULL,
    click     TEXT,
    ok        INTEGER NOT NULL DEFAULT 1,
    created   TEXT NOT NULL
);
-- 3D-Modelle (Quest-Regal), json = gepruefte Modell-JSON v1
CREATE TABLE IF NOT EXISTS models (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    beschreibung TEXT NOT NULL DEFAULT '',
    teile        INTEGER NOT NULL DEFAULT 0,
    json         TEXT NOT NULL,
    source       TEXT NOT NULL DEFAULT 'app',
    created      TEXT NOT NULL,
    updated      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sent_keys (
    key      TEXT PRIMARY KEY,
    created  TEXT NOT NULL
);
"""

# Spalten, die nach Phase 1 dazugekommen sind: (tabelle, spalte, definition)
MIGRATIONS = [
    ("blocks", "source", "TEXT DEFAULT 'app'"),
    ("todos", "priority", "INTEGER NOT NULL DEFAULT 2"),
    ("todos", "done_at", "TEXT"),
    ("todos", "postponed", "INTEGER NOT NULL DEFAULT 0"),
    ("todos", "source_detail", "TEXT"),
    ("todos", "status", "TEXT NOT NULL DEFAULT 'aktiv'"),
    ("todos", "reject_reason", "TEXT"),
    ("homework", "source", "TEXT DEFAULT 'app'"),
    ("homework", "ext_id", "TEXT"),
    ("grades", "source", "TEXT DEFAULT 'app'"),
    ("grades", "ext_id", "TEXT"),
]


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    con.execute("PRAGMA synchronous = NORMAL")
    return con


def init() -> None:
    with connect() as con:
        con.executescript(SCHEMA)
        for table, col, definition in MIGRATIONS:
            cols = {r["name"] for r in con.execute(f"PRAGMA table_info({table})")}
            if col not in cols:
                con.execute(f"ALTER TABLE {table} ADD COLUMN {col} {definition}")


@contextmanager
def db():
    con = connect()
    try:
        yield con
        con.commit()
    finally:
        con.close()


def meta_get(key: str, default=None):
    with db() as con:
        row = con.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    if not row:
        return default
    try:
        return json.loads(row["value"])
    except ValueError:
        return row["value"]


def meta_set(key: str, value) -> None:
    with db() as con:
        con.execute("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (key, json.dumps(value, ensure_ascii=False)))


def once(key: str) -> bool:
    """True genau beim ersten Aufruf mit diesem Schluessel (fuer Push-Doppelungen)."""
    from .util import now_iso
    with db() as con:
        try:
            con.execute("INSERT INTO sent_keys(key, created) VALUES(?, ?)", (key, now_iso()))
            return True
        except sqlite3.IntegrityError:
            return False
