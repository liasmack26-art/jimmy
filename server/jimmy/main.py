"""Jimmy-Server: API fuer die iPhone-App (Vertrag: API.md), Push-Planer, Auslieferung der alten PWA."""
import asyncio
import contextlib

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse

from . import (auth, chat, claude_tab, config, crud, db, location, mindmaps, modellbib, models3d, panel, push,
               questlog, room, scheduler, school, stt, tag, todos, tts, weather)
from .auth import require_login
from .db import meta_get
from .util import get_settings, now_iso, update_settings


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    push.topic()
    task = asyncio.create_task(scheduler.run())
    yield
    task.cancel()


app = FastAPI(title="Jimmy", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def _validation(_request: Request, exc: RequestValidationError):
    msgs = []
    for e in exc.errors()[:5]:
        loc = ".".join(str(x) for x in e.get("loc", []) if x != "body")
        msgs.append(f"{loc}: {e.get('msg')}" if loc else str(e.get("msg")))
    return JSONResponse({"detail": "Ungueltige Eingabe – " + "; ".join(msgs)}, status_code=422)


@app.exception_handler(ValueError)
async def _value_error(_request: Request, exc: ValueError):
    return JSONResponse({"detail": f"Ungueltiger Wert: {exc}"}, status_code=400)


@app.middleware("http")
async def security(request: Request, call_next):
    # Schreibende Aufrufe aus Browsern nur von der eigenen PWA (die native App schickt keinen Origin)
    if request.url.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        if origin and origin not in config.ORIGINS:
            return JSONResponse({"detail": "Falscher Ursprung"}, status_code=403)
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/models/library/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health():
    return {"ok": True, "name": "jimmy", "version": config.VERSION}


@app.get("/api/status", dependencies=[Depends(require_login)])
def status():
    return {"ok": True, "now": now_iso(), "api_key_set": config.api_key_set(),
            "push_topic_set": bool(meta_get("ntfy_topic")),
            "melder_last_seen": {d: meta_get(f"melder_seen_{d}") for d in ("pc", "laptop")}}


@app.get("/api/settings", dependencies=[Depends(require_login)])
def get_settings_ep():
    return get_settings()


@app.patch("/api/settings", dependencies=[Depends(require_login)])
def patch_settings(patch: dict):
    s = get_settings()
    if "period_times" in patch:
        from .util import valid_hm
        for p in patch["period_times"]:
            if not (valid_hm(p.get("start", "")) and valid_hm(p.get("end", "")) and isinstance(p.get("n"), int)):
                raise HTTPException(status_code=400, detail="period_times: [{n, start HH:MM, end HH:MM}]")
    for k in ("morning_briefing_time",):
        if k in patch:
            from .util import valid_hm
            if not valid_hm(patch[k]):
                raise HTTPException(status_code=400, detail=f"{k}: HH:MM")
    unknown = [k for k in patch if k not in s]
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unbekannt: {', '.join(unknown)}")
    return update_settings(patch)


app.include_router(auth.router)
app.include_router(auth.pair_router)
app.include_router(tag.router)
app.include_router(todos.router)
app.include_router(school.router)
app.include_router(mindmaps.router)
app.include_router(claude_tab.router)
app.include_router(claude_tab.melder)
app.include_router(chat.router)
app.include_router(location.router)
app.include_router(push.router)
app.include_router(crud.events)
app.include_router(tts.router)
app.include_router(stt.router)
app.include_router(stt.live_router)  # WebSocket /api/stt/live (Login in der ersten Nachricht)
app.include_router(modellbib.router)   # vor models3d, sonst faengt /api/models/{mid} "library" ab
app.include_router(models3d.router)
app.include_router(questlog.router)
app.include_router(room.router)
app.include_router(weather.router)
app.include_router(panel.router)


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
def api_not_found(rest: str):
    raise HTTPException(status_code=404, detail="Unbekannt")


# ---------- Windows-App: Setup + Versionsdatei fürs Auto-Update (desktop/dev/release.ps1 legt sie ab) ----------
DESKTOP_FILES = {"version.json": "application/json", "JimmySetup.exe": "application/vnd.microsoft.portable-executable"}


@app.api_route("/desktop/{name}", methods=["GET", "HEAD"])
def desktop_file(name: str):
    target = config.DATA_DIR / "desktop" / name
    if name not in DESKTOP_FILES or not target.is_file():
        raise HTTPException(status_code=404, detail="Nicht da")
    return FileResponse(target, media_type=DESKTOP_FILES[name], headers={"Cache-Control": "no-cache"})


# ---------- alte PWA / Quest-App ausliefern ----------
NO_CACHE = {"index.html", "sw.js", "manifest.webmanifest"}
EXTRA_MIME = {".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".mjs": "text/javascript",
              ".glb": "model/gltf-binary", ".ktx2": "image/ktx2"}


def _static(dist_dir, path: str, sw_scope: str, missing: str):
    """Datei aus einem vite-dist (kein Ausbruch aus dem Ordner), sonst index.html, ohne Build 503."""
    dist = dist_dir.resolve()
    target = (dist / path).resolve() if path else dist / "index.html"
    if not target.is_relative_to(dist) or not target.is_file():
        target = dist / "index.html"
    if not target.is_file():
        return JSONResponse({"detail": missing}, status_code=503)
    headers = {"Cache-Control": "no-cache"} if target.name in NO_CACHE else         {"Cache-Control": "public, max-age=31536000, immutable"} if "/assets/" in target.as_posix() else {}
    if target.name == "sw.js":
        headers["Service-Worker-Allowed"] = sw_scope
    return FileResponse(target, headers=headers, media_type=EXTRA_MIME.get(target.suffix.lower()))


@app.api_route("/quest", methods=["GET", "HEAD"])
def quest_redirect():
    # relativ, damit es auch hinter dem Funnel-Praefix /jimmy stimmt
    return RedirectResponse("quest/", status_code=308)


@app.api_route("/quest/{path:path}", methods=["GET", "HEAD"])
def quest_app(path: str):
    return _static(config.QUEST_DIST, path, "./", "Quest-App nicht gebaut")


@app.api_route("/tablet", methods=["GET", "HEAD"])
def tablet_redirect():
    return RedirectResponse("tablet/", status_code=308)


@app.api_route("/tablet/{path:path}", methods=["GET", "HEAD"])
def tablet_app(path: str):
    return _static(config.TABLET_DIST, path, "./", "Tablet-Panel nicht gebaut")



@app.api_route("/{path:path}", methods=["GET", "HEAD"])
def spa(path: str):
    return _static(config.APP_DIST, path, "/", "App nicht gebaut")
