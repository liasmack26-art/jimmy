"""Standort: Positionen und Regionen-Ereignisse von der App."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from .auth import require_login
from .db import db, meta_get, meta_set
from .util import hm_to_min, min_to_hm, now, now_iso, today

router = APIRouter(prefix="/api/location", tags=["standort"], dependencies=[Depends(require_login)])


class Point(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    accuracy: float | None = None
    speed: float | None = None
    ts: str | None = None


class PointsIn(BaseModel):
    points: list[Point] = Field(max_length=500)


@router.post("")
def post_points(body: PointsIn):
    with db() as con:
        con.executemany("INSERT INTO locations(lat, lon, accuracy, speed, ts) VALUES(?,?,?,?,?)",
                        [(p.lat, p.lon, p.accuracy, p.speed, p.ts or now_iso()) for p in body.points])
        # nur 60 Tage behalten
        con.execute("DELETE FROM locations WHERE ts < date('now', '-60 day')")
    return {"ok": True, "stored": len(body.points)}


def latest() -> dict | None:
    with db() as con:
        p = con.execute("SELECT lat, lon, accuracy, ts FROM locations ORDER BY ts DESC, id DESC LIMIT 1").fetchone()
        last = con.execute("SELECT region, event FROM region_events ORDER BY id DESC LIMIT 1").fetchone()
    region = last["region"] if last and last["event"] == "enter" else None
    if not p:
        return {"lat": None, "lon": None, "accuracy": None, "ts": None, "region": region}
    return {**dict(p), "region": region}


@router.get("/latest")
def get_latest():
    return latest()


class RegionEvent(BaseModel):
    region: str = Field(min_length=1, max_length=40)
    event: str = Field(pattern="^(enter|exit)$")
    ts: str | None = None


def handle_region(region: str, event: str):
    """Gym/Sport frueher verlassen -> Vorschlag, den Sportblock jetzt zu beenden und Folgendes vorzuziehen."""
    from .tag import _shift_following, create_proposal, current_block, day_blocks
    if event != "exit":
        return None
    ds = today().isoformat()
    b = current_block(day_blocks(ds))
    if not b or b["category"] != "sport":
        return None
    t = now().hour * 60 + now().minute
    freed = hm_to_min(b["end"]) - t
    if freed < 10:
        return None
    changes = [{"op": "update", "block_id": b["id"], "before": {"start": b["start"], "end": b["end"]},
                "after": {"start": b["start"], "end": min_to_hm(t), "done": True}}]
    changes += _shift_following(day_blocks(ds), b, -freed, ds)
    return create_proposal(ds, f"Du hast {region} {freed} min früher verlassen. {b['title']} beenden und das Nächste vorziehen?",
                           changes, "standort")


@router.post("/region")
def post_region(e: RegionEvent):
    with db() as con:
        con.execute("INSERT INTO region_events(region, event, ts) VALUES(?,?,?)", (e.region.lower(), e.event, e.ts or now_iso()))
    return {"ok": True, "proposal": handle_region(e.region.lower(), e.event)}


class Region(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    lat: float
    lon: float
    radius_m: float = Field(100, ge=20, le=5000)


@router.get("/regions")
def get_regions():
    return meta_get("regions") or []


@router.put("/regions")
def put_regions(regions: list[Region]):
    data = [r.model_dump() for r in regions[:20]]
    meta_set("regions", data)
    return data
