"""Login: Geraete-Kopplung per Einmal-Code + Bearer-Token (native App), Passkey + Session-Cookie (alte PWA).

Ablauf:
- Erster Passkey: Lias erzeugt am Pi mit `einmalcode.py` einen Einmal-Code (15 min, 5 Versuche).
  Ohne gueltigen Code (oder ohne bestehende Anmeldung) kann niemand einen Passkey anlegen.
- Anmelden: Passkey (Face ID) -> Session-Cookie (HttpOnly, Secure, SameSite=Strict, 30 Tage).
"""
import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from . import config
from .db import db

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Offene WebAuthn-Vorgaenge: flow_id -> (challenge, art, ablauf)
_flows: dict[str, tuple[bytes, str, float]] = {}
FLOW_SECONDS = 300


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _cookie_args() -> dict:
    return dict(httponly=True, secure=not config.INSECURE_COOKIES, samesite="strict", path="/")


def _user_id() -> bytes:
    with db() as con:
        row = con.execute("SELECT value FROM meta WHERE key='user_id'").fetchone()
        if row:
            return base64.urlsafe_b64decode(row["value"])
        uid = secrets.token_bytes(16)
        con.execute("INSERT INTO meta(key, value) VALUES('user_id', ?)",
                    (base64.urlsafe_b64encode(uid).decode(),))
        return uid


# ---------- Session ----------

def session_valid(request: Request) -> bool:
    token = request.cookies.get(config.SESSION_COOKIE)
    if not token:
        return False
    with db() as con:
        row = con.execute("SELECT expires FROM sessions WHERE token_hash=?", (_hash(token),)).fetchone()
    return bool(row) and row["expires"] > _iso(_now())


def _bearer(request: Request) -> str:
    h = request.headers.get("authorization", "")
    return h[7:].strip() if h[:7].lower() == "bearer " else ""


def device_from_token(token: str):
    if not token or not token.startswith("jmy_"):
        return None
    with db() as con:
        row = con.execute("SELECT * FROM devices WHERE token_hash=?", (_hash(token),)).fetchone()
        if row:
            con.execute("UPDATE devices SET last_used=? WHERE id=?", (_now_local(), row["id"]))
    return row


def _melder_ok(token: str) -> bool:
    return bool(config.MELDER_TOKEN) and bool(token) and hmac.compare_digest(
        _hash(token), _hash(config.MELDER_TOKEN))


def require_login(request: Request) -> None:
    """Dependency fuer alle App-Endpunkte: Geraete-Token (Bearer) oder Session-Cookie (alte PWA)."""
    dev = device_from_token(_bearer(request))
    if dev:
        request.state.device = dict(dev)
        return
    if session_valid(request):
        request.state.device = {"id": None, "name": "Browser", "kind": "passkey"}
        return
    raise HTTPException(status_code=401, detail="Nicht angemeldet")


def require_melder(request: Request) -> None:
    """Nur fuer den Melder am PC/Laptop (Claude-Code-Hooks)."""
    if not _melder_ok(_bearer(request)):
        raise HTTPException(status_code=401, detail="Melder-Token ungueltig")


def require_app_or_melder(request: Request) -> None:
    """Geraet, Browser oder Melder (z. B. POST /api/todos aus Claude-Chats)."""
    if _melder_ok(_bearer(request)):
        request.state.device = {"id": None, "name": "melder", "kind": "melder"}
        return
    require_login(request)


def _now_local() -> str:
    from .util import now_iso
    return now_iso()


def _start_session(response: Response) -> None:
    token = secrets.token_urlsafe(32)
    expires = _now() + timedelta(days=config.SESSION_DAYS)
    with db() as con:
        con.execute("DELETE FROM sessions WHERE expires < ?", (_iso(_now()),))
        con.execute("INSERT INTO sessions(token_hash, expires) VALUES(?, ?)", (_hash(token), _iso(expires)))
    response.set_cookie(config.SESSION_COOKIE, token, max_age=config.SESSION_DAYS * 86400, **_cookie_args())


# ---------- Flows (Challenges) ----------

def _new_flow(response: Response, challenge: bytes, kind: str) -> None:
    now = time.time()
    for k in [k for k, v in _flows.items() if v[2] < now]:
        _flows.pop(k, None)
    flow_id = secrets.token_urlsafe(24)
    _flows[flow_id] = (challenge, kind, now + FLOW_SECONDS)
    response.set_cookie(config.FLOW_COOKIE, flow_id, max_age=FLOW_SECONDS, **_cookie_args())


def _take_flow(request: Request, response: Response, kind: str) -> bytes:
    flow_id = request.cookies.get(config.FLOW_COOKIE, "")
    flow = _flows.pop(flow_id, None)
    response.delete_cookie(config.FLOW_COOKIE, path="/")
    if not flow or flow[1] != kind or flow[2] < time.time():
        raise HTTPException(status_code=400, detail="Vorgang abgelaufen, bitte nochmal")
    return flow[0]


# ---------- Einmal-Code ----------

def create_setup_code() -> str:
    """Wird vom Skript einmalcode.py am Pi aufgerufen."""
    code = "-".join(secrets.token_hex(2).upper() for _ in range(3))  # z. B. 3F2A-91BC-07DE
    expires = _now() + timedelta(minutes=config.SETUP_CODE_MINUTES)
    with db() as con:
        con.execute("DELETE FROM setup_codes")
        con.execute("INSERT INTO setup_codes(code_hash, expires) VALUES(?, ?)",
                    (_hash(code.upper()), _iso(expires)))
    return code


def _check_setup_code(code: str, consume: bool) -> bool:
    code = (code or "").strip().upper()
    with db() as con:
        row = con.execute("SELECT code_hash, expires, tries FROM setup_codes").fetchone()
        if not row or row["expires"] < _iso(_now()):
            return False
        if not hmac.compare_digest(row["code_hash"], _hash(code)):
            tries = row["tries"] + 1
            if tries >= config.SETUP_CODE_MAX_TRIES:
                con.execute("DELETE FROM setup_codes")  # zu viele Fehlversuche: Code ungueltig
            else:
                con.execute("UPDATE setup_codes SET tries=?", (tries,))
            return False
        if consume:
            con.execute("DELETE FROM setup_codes")
        return True


# ---------- Endpunkte ----------

class RegisterStart(BaseModel):
    code: str | None = None
    name: str | None = None


@router.get("/status")
def status(request: Request):
    with db() as con:
        has = con.execute("SELECT COUNT(*) AS n FROM credentials").fetchone()["n"] > 0
    return {"logged_in": session_valid(request), "has_passkey": has}


@router.post("/register/options")
def register_options(body: RegisterStart, request: Request, response: Response):
    logged_in = session_valid(request)
    if not logged_in and not _check_setup_code(body.code or "", consume=False):
        raise HTTPException(status_code=403, detail="Code falsch oder abgelaufen")
    with db() as con:
        existing = [PublicKeyCredentialDescriptor(id=r["id"]) for r in con.execute("SELECT id FROM credentials")]
    opts = generate_registration_options(
        rp_id=config.RP_ID,
        rp_name=config.RP_NAME,
        user_id=_user_id(),
        user_name="lias",
        user_display_name="Lias",
        exclude_credentials=existing,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
    )
    _new_flow(response, opts.challenge, "register")
    # Der Code wird erst in register_verify verbraucht (nach erfolgreichem Anlegen)
    return json.loads(options_to_json(opts))


class RegisterFinish(BaseModel):
    credential: dict
    code: str | None = None
    name: str | None = None


@router.post("/register/verify")
def register_verify(body: RegisterFinish, request: Request, response: Response):
    logged_in = session_valid(request)
    challenge = _take_flow(request, response, "register")
    if not logged_in and not _check_setup_code(body.code or "", consume=False):
        raise HTTPException(status_code=403, detail="Code falsch oder abgelaufen")
    try:
        v = verify_registration_response(
            credential=body.credential,
            expected_challenge=challenge,
            expected_rp_id=config.RP_ID,
            expected_origin=config.ORIGINS,
            require_user_verification=True,
        )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Passkey ungueltig: {e}")
    transports = json.dumps(body.credential.get("response", {}).get("transports") or [])
    with db() as con:
        con.execute(
            "INSERT INTO credentials(id, public_key, sign_count, transports, name) VALUES(?,?,?,?,?)",
            (v.credential_id, v.credential_public_key, v.sign_count, transports, (body.name or "iPhone")[:60]),
        )
        if not logged_in:
            con.execute("DELETE FROM setup_codes")  # Einmal-Code verbraucht
    _start_session(response)
    return {"ok": True}


@router.post("/login/options")
def login_options(response: Response):
    opts = generate_authentication_options(
        rp_id=config.RP_ID,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    _new_flow(response, opts.challenge, "login")
    return json.loads(options_to_json(opts))


class LoginFinish(BaseModel):
    credential: dict


def _b64url_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


@router.post("/login/verify")
def login_verify(body: LoginFinish, request: Request, response: Response):
    challenge = _take_flow(request, response, "login")
    try:
        cred_id = _b64url_decode(body.credential["rawId"])
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Ungueltige Anfrage")
    with db() as con:
        row = con.execute("SELECT public_key, sign_count FROM credentials WHERE id=?", (cred_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Passkey unbekannt")
    try:
        v = verify_authentication_response(
            credential=body.credential,
            expected_challenge=challenge,
            expected_rp_id=config.RP_ID,
            expected_origin=config.ORIGINS,
            credential_public_key=row["public_key"],
            credential_current_sign_count=row["sign_count"],
            require_user_verification=True,
        )
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=401, detail="Anmeldung fehlgeschlagen")
    with db() as con:
        con.execute("UPDATE credentials SET sign_count=?, last_used=datetime('now') WHERE id=?",
                    (v.new_sign_count, cred_id))
    _start_session(response)
    return {"ok": True}



# ---------- Geraete-Kopplung (native App) ----------

_pair_tries: dict[str, list[float]] = {}


def _rate_limit(ip: str) -> None:
    now = time.time()
    window = config.PAIR_WINDOW_SECONDS
    for k in list(_pair_tries):
        _pair_tries[k] = [t for t in _pair_tries[k] if t > now - window]
        if not _pair_tries[k]:
            _pair_tries.pop(k)
    mine = _pair_tries.get(ip, [])
    total = sum(len(v) for v in _pair_tries.values())
    if len(mine) >= config.PAIR_LIMIT_PER_IP or total >= config.PAIR_LIMIT_TOTAL:
        oldest = min(mine or [t for v in _pair_tries.values() for t in v])
        retry = int(oldest + window - now) + 1
        raise HTTPException(status_code=429, detail="Zu viele Versuche, bitte spaeter nochmal",
                            headers={"Retry-After": str(max(retry, 1))})
    _pair_tries.setdefault(ip, []).append(now)


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else "") or (request.client.host if request.client else "?")


class PairIn(BaseModel):
    code: str
    device_name: str | None = None
    platform: str | None = None


pair_router = APIRouter(prefix="/api", tags=["geraete"])


@pair_router.post("/pair", status_code=201)
def pair(body: PairIn, request: Request):
    _rate_limit(client_ip(request))
    if not _check_setup_code(body.code, consume=True):
        raise HTTPException(status_code=403, detail="Code falsch oder abgelaufen")
    token = "jmy_" + secrets.token_urlsafe(48)
    name = (body.device_name or "iPhone").strip()[:60] or "iPhone"
    with db() as con:
        cur = con.execute("INSERT INTO devices(token_hash, name, platform, created) VALUES(?,?,?,?)",
                          (_hash(token), name, (body.platform or "ios")[:20], _now_local()))
        dev_id = cur.lastrowid
    return {"token": token, "device_id": dev_id, "device_name": name}


@pair_router.get("/auth/me", dependencies=[Depends(require_login)])
def auth_me(request: Request):
    d = request.state.device
    return {"device_id": d.get("id"), "device_name": d.get("name"),
            "kind": "geraet" if d.get("id") else d.get("kind"), "created": d.get("created")}


@pair_router.post("/auth/logout")
def auth_logout(request: Request, response: Response):
    token = _bearer(request)
    with db() as con:
        if token:
            con.execute("DELETE FROM devices WHERE token_hash=?", (_hash(token),))
        cookie = request.cookies.get(config.SESSION_COOKIE)
        if cookie:
            con.execute("DELETE FROM sessions WHERE token_hash=?", (_hash(cookie),))
    response.delete_cookie(config.SESSION_COOKIE, path="/")
    return {"ok": True}


@pair_router.get("/devices", dependencies=[Depends(require_login)])
def devices():
    with db() as con:
        return [dict(r) for r in con.execute(
            "SELECT id, name, platform, created, last_used FROM devices ORDER BY id")]


@pair_router.delete("/devices/{dev_id}", dependencies=[Depends(require_login)])
def delete_device(dev_id: int):
    with db() as con:
        cur = con.execute("DELETE FROM devices WHERE id=?", (dev_id,))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return {"ok": True}
