"""Tests fuer das Zimmer (Raummodell, Geraete, Hue-Kopplung) – ohne echte Bridge (httpx wird ersetzt).

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest discover -s tests -v
"""
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TMP = tempfile.mkdtemp(prefix="jimmy-room-test-")
os.environ["JIMMY_DATA"] = TMP
os.environ["JIMMY_SECOND_BRAIN"] = TMP
# nie die echten Builds am Pi beruehren (config wird nur einmal je Testlauf gelesen)
for _k, _d in (("JIMMY_QUEST_DIST", "quest-dist"), ("JIMMY_TABLET_DIST", "tablet-dist"), ("JIMMY_APP_DIST", "app-dist")):
    os.environ[_k] = str(Path(TMP) / _d)
os.environ.pop("JIMMY_HUE_BRIDGE", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    from fastapi.testclient import TestClient
    from jimmy import auth, db, main, room
    HAVE_APP = True
except ImportError:
    HAVE_APP = False


class _Resp:
    def __init__(self, data, status=200):
        self._d, self.status_code = data, status

    def json(self):
        return self._d


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class RoomTest(unittest.TestCase):
    def setUp(self):
        for f in (room.ROOM_FILE, room.HUE_FILE):
            f.unlink(missing_ok=True)
        room.HueAdapter._cache.update(t=0.0, lights=None)

    def test_platzhalter(self):
        r = room.load_room()
        self.assertEqual(r["version"], 1)
        self.assertEqual(r["ursprung"], "ecke_boden")
        self.assertEqual(r["groesse"], [4.0, 2.5, 3.5])
        ids = [i["id"] for i in r["items"]]
        self.assertEqual(len(ids), len(set(ids)))
        typen = {i["typ"] for i in r["items"]}
        self.assertTrue({"licht", "drucker", "monitor", "tastatur", "tv", "moebel", "wand"} <= typen)
        arten = [i["geraet"]["art"] for i in r["items"] if i["geraet"]]
        self.assertEqual(arten.count("hue"), 3)
        for a in ("bambu", "pc", "openrgb", "firetv"):
            self.assertIn(a, arten)
        for i in r["items"]:
            for k in range(3):
                self.assertTrue(-0.01 <= i["pos"][k] <= r["groesse"][k] + 0.01, i["id"])

    def test_validate(self):
        r = room.validate({"groesse": [99, "x", 2], "scan": {"source": "quest", "planes": [{"label": "wall"}]},
                           "anchors": [{"id": "a"}], "items": [
            {"id": "BÖSE ID", "name": "Lampe", "typ": "rakete", "pos": [1e9, 0, 0], "boese": 1,
             "teile": [{"form": "kugel", "radius": 0.1, "pos": [0, 2, 0]}, {"form": "nix"}],
             "geraet": {"art": "hue", "ref": "3"}, "model_id": 7, "glb": "../x.glb"},
            {"name": "Lampe", "geraet": {"art": "toaster"}, "glb": "moebel/stuhl.glb"}, "kaputt"]})
        self.assertEqual(r["groesse"], [room.MAX_RAUM, 3.0, 2.0])
        a, b = r["items"]
        self.assertEqual((a["id"], b["id"]), ("lampe", "lampe_2"))
        self.assertEqual(a["typ"], "moebel")
        self.assertEqual(a["pos"][0], room.MAX_RAUM)
        self.assertEqual(a["teile"][0]["pos"], [0, 2, 0])       # relativ, nicht neu ausgerichtet
        self.assertEqual(len(a["teile"]), 1)
        self.assertNotIn("boese", a)
        self.assertEqual(a["model_id"], 7)
        self.assertNotIn("glb", a)
        self.assertEqual(b["glb"], "moebel/stuhl.glb")
        self.assertIsNone(b["geraet"])
        self.assertEqual(r["scan"]["planes"][0]["label"], "wall")
        self.assertEqual(r["anchors"], [{"id": "a"}])
        for bad in (None, [], {}, {"items": "x"}, {"items": [], "scan": []}, {"items": [], "anchors": {}}):
            with self.assertRaises(room.RoomError):
                room.validate(bad)
        with mock.patch.object(room, "MAX_EXTRA_BYTES", 100):
            with self.assertRaises(room.RoomError):
                room.validate({"items": [], "scan": {"mesh": "x" * 200}})

    def test_speichern(self):
        r = room.save_room({"name": "Test", "items": [{"id": "a", "name": "A"}]})
        self.assertEqual(room.load_room(), r)
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(room.ROOM_FILE.stat().st_mode), 0o600)

    def test_geraete_nicht_verbunden(self):
        ds = room.devices()
        self.assertTrue(ds and all(not d["online"] and d["zustand"] == {} for d in ds))
        self.assertEqual(room.device_action("licht_decke", "an"), {"ok": False, "detail": "nicht verbunden"})
        self.assertEqual(room.device_action("drucker", "umschalten")["ok"], False)

    def test_hue_koppeln_und_schalten(self):
        state = {"on": False, "bri": 100, "reachable": True}
        calls = []

        def post(url, json=None, timeout=None):
            calls.append(("post", url, json))
            return _Resp([{"success": {"username": "geheim123"}}] if state.get("knopf")
                         else [{"error": {"type": 101, "description": "link button not pressed"}}])

        def get(url, timeout=None):
            if "discovery" in url:
                return _Resp([{"id": "x", "internalipaddress": "192.168.1.50"}])
            self.assertIn("/api/geheim123/lights", url)
            return _Resp({"7": {"name": "Decke", "type": "Extended color light", "state": dict(state)}})

        def put(url, json=None, timeout=None):
            self.assertTrue(url.endswith("/lights/7/state"))
            state.update(json)
            return _Resp([{"success": {}}])

        with mock.patch.object(room.httpx, "post", post), mock.patch.object(room.httpx, "get", get), \
                mock.patch.object(room.httpx, "put", put):
            r = room.hue_pair()
            self.assertFalse(r["ok"])
            self.assertIn("Knopf", r["detail"])
            state["knopf"] = True
            self.assertTrue(room.hue_pair()["ok"])
            self.assertEqual(calls[-1][2], {"devicetype": "jimmy#pi"})
            self.assertEqual(json.loads(room.HUE_FILE.read_text())["username"], "geheim123")
            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(room.HUE_FILE.stat().st_mode), 0o600)
            r = room.device_action("licht_decke", "umschalten")   # ref "Decke" -> per Name gefunden
            self.assertTrue(r["ok"])
            self.assertTrue(r["zustand"]["an"])
            r = room.device_action("licht_decke", "helligkeit", 50)
            self.assertEqual(r["zustand"]["helligkeit"], 50)
            r = room.device_action("licht_decke", "helligkeit", 0)
            self.assertFalse(r["zustand"]["an"])
            # Schreibtisch-Lampe gibt es an dieser Bridge nicht
            self.assertFalse(room.device_action("lampe_schreibtisch", "an")["ok"])
            online = {d["id"]: d["online"] for d in room.devices()}
            self.assertTrue(online["licht_decke"])
            self.assertFalse(online["lampe_schreibtisch"])


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class RoomApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()
        from jimmy.auth import create_setup_code
        cls.c = TestClient(main.app)
        r = cls.c.post("/api/pair", json={"code": create_setup_code(), "device_name": "Test", "platform": "test"})
        cls.h = {"Authorization": f"Bearer {r.json()['token']}"}

    def setUp(self):
        for f in (room.ROOM_FILE, room.HUE_FILE):
            f.unlink(missing_ok=True)

    def test_routen(self):
        c, h = self.c, self.h
        self.assertEqual(c.get("/api/room").status_code, 401)
        self.assertEqual(c.get("/api/room", headers=h).json()["ursprung"], "ecke_boden")
        self.assertTrue(c.get("/api/room/devices", headers=h).json())
        r = c.post("/api/room/devices/licht_decke/action", json={"aktion": "an"}, headers=h)
        self.assertEqual((r.status_code, r.json()["ok"]), (200, False))
        self.assertEqual(c.post("/api/room/devices/nix/action", json={"aktion": "an"}, headers=h).status_code, 404)
        self.assertEqual(c.post("/api/room/devices/monitor_links/action", json={"aktion": "an"},
                                headers=h).status_code, 400)
        self.assertEqual(c.put("/api/room", json={"items": "x"}, headers=h).status_code, 400)
        r = c.put("/api/room", json={"name": "Neu", "items": []}, headers=h)
        self.assertEqual(r.json()["name"], "Neu")
        self.assertEqual(c.get("/api/room", headers=h).json()["name"], "Neu")
        self.assertEqual(c.get("/api/room/hue/lights", headers=h).json()["ok"], False)


if __name__ == "__main__":
    unittest.main()
