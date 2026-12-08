"""Tests Quest Stufe 2 (Server, A1): Raum-Scan (PUT/GET /api/room/scan, scan_info), Live-Spracherkennung
(WebSocket /api/stt/live mit gefaktem Deepgram) und die neuen szene_steuern-Aktionen.

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest discover -s tests -v   (geht auch mit pytest)
Kein echter Deepgram- oder KI-Aufruf.
"""
import asyncio
import base64
import gzip
import json
import os
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TMP = tempfile.mkdtemp(prefix="jimmy-a1-test-")
os.environ["JIMMY_DATA"] = TMP
os.environ["JIMMY_SECOND_BRAIN"] = TMP
for _k, _d in (("JIMMY_QUEST_DIST", "quest-dist"), ("JIMMY_TABLET_DIST", "tablet-dist"), ("JIMMY_APP_DIST", "app-dist")):
    os.environ[_k] = str(Path(TMP) / _d)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect
    from jimmy import brain, db, main, room, stt
    HAVE_APP = True
except ImportError:
    HAVE_APP = False


def _f32(*v):
    return base64.b64encode(struct.pack(f"<{len(v)}f", *v)).decode()


def _u32(*v):
    return base64.b64encode(struct.pack(f"<{len(v)}I", *v)).decode()


POSE = {"p": [0, 0.74, -0.5], "q": [0, 0, 0, 1]}


def scan(**extra):
    d = {"version": 1, "frame": "local-floor", "erfasst": "2026-12-07T23:30:00Z", "geraet": "Quest 3",
         "ebenen": [{"id": "p1", "label": "table", "orientierung": "horizontal", "pose": POSE,
                     "polygon": [[-0.4, -0.3], [0.4, -0.3], [0.4, 0.3], [-0.4, 0.3]]},
                    {"id": "p2", "label": "Wall", "orientierung": "vertical", "pose": POSE,
                     "polygon": [[-2, -1], [2, -1], [2, 1]]}],
         "meshes": [{"id": "m1", "label": "table", "pose": POSE,
                     "positionen": _f32(0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1), "indizes": _u32(0, 1, 2, 1, 3, 2)}],
         "anker": {"boden_y": 0, "hinweis": "Test"}}
    d.update(extra)
    return d


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class ScanValidateTest(unittest.TestCase):
    def test_gut(self):
        s = room.validate_scan(scan(tiefe={"frames": 0}))
        self.assertEqual((len(s["ebenen"]), len(s["meshes"]), s["punkte"], s["dreiecke"]), (2, 1, 4, 2))
        self.assertEqual(s["ebenen"][1]["label"], "wall")          # klein geschrieben
        self.assertEqual(s["tiefe"], {"frames": 0})                 # Zusatzfeld bleibt
        self.assertEqual(s["anker"]["boden_y"], 0)

    def test_kaputt(self):
        m = scan()["meshes"][0]
        e = scan()["ebenen"][0]
        faelle = [
            [],                                                       # kein Objekt
            scan(version=2),
            scan(ebenen=[], meshes=[]),                               # leer
            scan(ebenen="x"),
            scan(meshes=[{**m, "positionen": "nicht base64!!"}]),
            scan(meshes=[{**m, "positionen": base64.b64encode(b"12345").decode()}]),   # keine 12-Byte-Punkte
            scan(meshes=[{**m, "indizes": _u32(0, 1, 9)}]),           # Index ausserhalb
            scan(meshes=[{**m, "indizes": _u32(0, 1)}]),              # kein Dreieck
            scan(meshes=[{**m, "positionen": _f32(0, 0, float("nan"), 1, 0, 0, 0, 0, 1, 1, 0, 1)}]),
            scan(meshes=[{**m, "positionen": _f32(0, 0, 500, 1, 0, 0, 0, 0, 1, 1, 0, 1)}]),
            scan(ebenen=[{**e, "pose": {"p": [0, 0], "q": [0, 0, 0, 1]}}]),
            scan(ebenen=[{**e, "pose": {"p": [0, 0, 0], "q": [0, 0, 0, 5]}}]),
            scan(ebenen=[{**e, "polygon": [[0, 0]]}]),
            scan(ebenen=[e, e]),                                      # doppelte id
            scan(ebenen=[{**e, "label": "x" * 200}]),
            scan(anker=[1]),
            scan(anker={"x": "y" * (room.MAX_SCAN_EXTRA + 10)}),
        ]
        for i, f in enumerate(faelle):
            with self.assertRaises(room.RoomError, msg=f"Fall {i}"):
                room.validate_scan(f)

    def test_label_saeubern(self):
        s = room.validate_scan(scan(ebenen=[{**scan()["ebenen"][0], "label": "<b>Door Frame</b>"}]))
        self.assertEqual(s["ebenen"][0]["label"], "bdoor frameb")

    def test_mesh_limit(self):
        with mock.patch.object(room, "MAX_MESH_POS_BYTES", 24):
            with self.assertRaises(room.RoomError):
                room.validate_scan(scan())


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class ScanApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()
        from jimmy.auth import create_setup_code
        cls.c = TestClient(main.app)
        r = cls.c.post("/api/pair", json={"code": create_setup_code(), "device_name": "A1", "platform": "test"})
        cls.token = r.json()["token"]
        cls.h = {"Authorization": f"Bearer {cls.token}"}

    def setUp(self):
        for f in (room.SCAN_FILE, room.SCAN_INFO_FILE):
            f.unlink(missing_ok=True)

    def test_ablauf(self):
        c, h = self.c, self.h
        self.assertEqual(c.put("/api/room/scan", json=scan()).status_code, 401)
        self.assertEqual(c.get("/api/room/scan").status_code, 401)
        self.assertEqual(c.get("/api/room/scan", headers=h).status_code, 404)
        self.assertIsNone(c.get("/api/room", headers=h).json()["scan_info"])
        r = c.put("/api/room/scan", json=scan(), headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        d = r.json()
        self.assertEqual((d["ok"], d["ebenen"], d["meshes"]), (True, 2, 1))
        self.assertGreater(d["groesse"], 100)
        info = c.get("/api/room", headers=h).json()["scan_info"]
        self.assertEqual(info["labels"], {"table": 2, "wall": 1})
        self.assertEqual((info["ebenen"], info["meshes"], info["erfasst"], info["geraet"]),
                         (2, 1, "2026-12-07T23:30:00Z", "Quest 3"))
        self.assertTrue(info["empfangen"])
        g = c.get("/api/room/scan", headers=h)
        self.assertEqual(g.status_code, 200)
        self.assertEqual(g.json()["meshes"][0]["indizes"], scan()["meshes"][0]["indizes"])
        if os.name == "posix":
            self.assertEqual(room.SCAN_FILE.stat().st_mode & 0o777, 0o600)
        # PUT /api/room laesst scan_info nicht ins room.json
        room_put = c.put("/api/room", json={**c.get("/api/room", headers=h).json()}, headers=h).json()
        self.assertNotIn("scan_info", room_put)

    def test_fehler(self):
        c, h = self.c, self.h
        self.assertEqual(c.put("/api/room/scan", content=b"{kaputt", headers=h).status_code, 400)
        r = c.put("/api/room/scan", json=scan(version=3), headers=h)
        self.assertEqual(r.status_code, 400)
        self.assertIn("version", r.json()["detail"])
        self.assertFalse(room.SCAN_FILE.exists())

    def test_gzip_und_groesse(self):
        c, h = self.c, self.h
        body = gzip.compress(json.dumps(scan()).encode())
        r = c.put("/api/room/scan", content=body, headers={**h, "Content-Type": "application/json",
                                                             "Content-Encoding": "gzip"})
        self.assertEqual(r.status_code, 200, r.text)
        with mock.patch.object(room, "MAX_SCAN_BYTES", 200):
            self.assertEqual(c.put("/api/room/scan", json=scan(), headers=h).status_code, 413)
            bomb = gzip.compress(b" " * 5000)
            r = c.put("/api/room/scan", content=bomb, headers={**h, "Content-Encoding": "gzip"})
            self.assertEqual(r.status_code, 413)

    def test_gross_geht_durch(self):
        """~6 MB Body (Mesh mit 250k Punkten) kommt durch Router/Starlette."""
        n = 250_000
        pos = base64.b64encode(struct.pack(f"<{n * 3}f", *([0.5] * (n * 3)))).decode()
        idx = base64.b64encode(struct.pack(f"<{(n // 3) * 3}I", *range((n // 3) * 3))).decode()
        s = scan(meshes=[{"id": "g", "label": "global mesh", "pose": POSE, "positionen": pos, "indizes": idx}])
        r = self.c.put("/api/room/scan", json=s, headers=self.h)
        self.assertEqual(r.status_code, 200, r.text[:200])
        self.assertGreater(r.json()["groesse"], 4_000_000)


class FakeDeepgram:
    """Ersetzt die Deepgram-Verbindung: spielt Skript ab, sobald Audio kommt, und merkt sich alles Gesendete."""

    def __init__(self, antworten):
        self.antworten = list(antworten)
        self.gesendet: list = []
        self.q: asyncio.Queue = asyncio.Queue()
        self.zu = False
        self.url = None

    async def send(self, data):
        self.gesendet.append(data)
        if isinstance(data, bytes) and self.antworten:
            for a in self.antworten:
                await self.q.put(json.dumps(a))
            self.antworten = []
        if isinstance(data, str) and json.loads(data).get("type") == "CloseStream":
            await self.q.put(None)

    async def recv(self):
        m = await self.q.get()
        if m is None:
            raise ConnectionError("zu")
        return m

    async def close(self):
        self.zu = True


def _res(text, final=False, speech_final=False):
    return {"type": "Results", "is_final": final, "speech_final": speech_final,
            "channel": {"alternatives": [{"transcript": text}]}}


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class SttLiveTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()
        from jimmy.auth import create_setup_code
        cls.c = TestClient(main.app)
        r = cls.c.post("/api/pair", json={"code": create_setup_code(), "device_name": "A1-ws", "platform": "test"})
        cls.token = r.json()["token"]

    def _mit_fake(self, antworten, key="dg-test-key"):
        fake = FakeDeepgram(antworten)

        async def connect(url, k):
            fake.url, fake.key = url, k
            return fake
        return fake, mock.patch.multiple(stt, _upstream_connect=connect, _key=lambda: key)

    def test_auth_fehler(self):
        fake, p = self._mit_fake([])
        with p:
            with self.c.websocket_connect("/api/stt/live") as ws:
                ws.send_text(json.dumps({"typ": "start", "token": "jmy_falsch"}))
                self.assertEqual(ws.receive_json(), {"typ": "fehler", "msg": "Nicht angemeldet"})
                with self.assertRaises(WebSocketDisconnect) as e:
                    ws.receive_text()
                self.assertEqual(e.exception.code, 4401)
            with self.c.websocket_connect("/api/stt/live") as ws:
                ws.send_text("kein json")
                self.assertEqual(ws.receive_json()["typ"], "fehler")
        self.assertIsNone(fake.url)          # nie zu Deepgram verbunden

    def test_kein_key(self):
        fake, p = self._mit_fake([], key="")
        with p, self.c.websocket_connect("/api/stt/live") as ws:
            ws.send_text(json.dumps({"typ": "start", "token": self.token, "rate": 16000}))
            m = ws.receive_json()
            self.assertEqual(m["typ"], "fehler")
            self.assertIn("Key fehlt", m["msg"])

    def test_upstream_lehnt_ab(self):
        class Abgelehnt(Exception):
            status_code = 401

        async def connect(url, k):
            raise Abgelehnt("server rejected WebSocket connection: HTTP 401 dg-test-key")
        with mock.patch.multiple(stt, _upstream_connect=connect, _key=lambda: "dg-test-key"), \
                self.c.websocket_connect("/api/stt/live") as ws:
            ws.send_text(json.dumps({"typ": "start", "token": self.token}))
            m = ws.receive_json()
            self.assertEqual(m["typ"], "fehler")
            self.assertIn("401", m["msg"])
            self.assertNotIn("dg-test-key", m["msg"])

    def test_protokoll(self):
        skript = [{"type": "SpeechStarted"}, _res("bau mir"), _res("Bau mir ein", final=True),
                  _res("Flugzeug"), _res("Flugzeug.", final=True, speech_final=True),
                  _res("Danke", final=True), {"type": "UtteranceEnd"}, {"type": "Metadata"}]
        fake, p = self._mit_fake(skript)
        with p, self.c.websocket_connect("/api/stt/live") as ws:
            ws.send_text(json.dumps({"typ": "start", "token": self.token, "rate": 16000}))
            self.assertEqual(ws.receive_json(), {"typ": "bereit"})
            ws.send_bytes(b"\x00\x01" * 1600)
            got = [ws.receive_json() for _ in range(8)]
            ws.send_text(json.dumps({"typ": "stop"}))
            with self.assertRaises(WebSocketDisconnect):
                while True:
                    ws.receive_json()
        self.assertEqual(got, [
            {"typ": "spricht"},
            {"typ": "teil", "text": "bau mir", "gesamt": "bau mir"},
            {"typ": "satz", "text": "Bau mir ein", "gesamt": "Bau mir ein"},
            {"typ": "teil", "text": "Flugzeug", "gesamt": "Bau mir ein Flugzeug"},
            {"typ": "satz", "text": "Flugzeug.", "gesamt": "Bau mir ein Flugzeug."},
            {"typ": "ende", "text": "Bau mir ein Flugzeug."},
            {"typ": "satz", "text": "Danke", "gesamt": "Danke"},
            {"typ": "ende", "text": "Danke"},
        ])
        # Deepgram-Parameter + Audio durchgereicht, sauber beendet
        for teil in ("model=nova-3", "language=de", "encoding=linear16", "sample_rate=16000", "interim_results=true",
                     "endpointing=300", "utterance_end_ms=1000", "vad_events=true", "smart_format=true"):
            self.assertIn(teil, fake.url)
        self.assertNotIn("dg-test-key", fake.url)
        self.assertEqual(fake.key, "dg-test-key")
        self.assertIn(b"\x00\x01" * 1600, fake.gesendet)
        self.assertIn(json.dumps({"type": "CloseStream"}), fake.gesendet)
        self.assertTrue(fake.zu)

    def test_keepalive(self):
        fake, p = self._mit_fake([])
        with p, mock.patch.object(stt, "LIVE_KEEPALIVE", 0), self.c.websocket_connect("/api/stt/live") as ws:
            ws.send_text(json.dumps({"typ": "start", "token": self.token}))
            self.assertEqual(ws.receive_json(), {"typ": "bereit"})
            import time
            for _ in range(40):
                if json.dumps({"type": "KeepAlive"}) in fake.gesendet:
                    break
                time.sleep(0.1)
            ws.send_text(json.dumps({"typ": "stop"}))
        self.assertIn(json.dumps({"type": "KeepAlive"}), fake.gesendet)

    def test_unfertiger_satz_beim_schliessen(self):
        fake, p = self._mit_fake([_res("Hallo Jimmy", final=True)])
        with p, self.c.websocket_connect("/api/stt/live") as ws:
            ws.send_text(json.dumps({"typ": "start", "token": self.token}))
            ws.receive_json()
            ws.send_bytes(b"\x00\x00" * 320)
            self.assertEqual(ws.receive_json()["typ"], "satz")
            ws.send_text(json.dumps({"typ": "stop"}))
            self.assertEqual(ws.receive_json(), {"typ": "ende", "text": "Hallo Jimmy"})


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class SzeneTest(unittest.TestCase):
    def _run(self, a):
        ctx: dict = {}
        res = brain.run_tool("szene_steuern", a, ctx)
        return res, ctx.get("events", [])

    def test_neue_aktionen(self):
        self.assertEqual(self._run({"aktion": "physik", "modus": "mond"})[1], [("szene", {"aktion": "physik", "modus": "mond"})])
        self.assertEqual(self._run({"aktion": "fenster", "inhalt": "todos"})[1],
                         [("szene", {"aktion": "fenster", "inhalt": "todos"})])
        self.assertEqual(self._run({"aktion": "wuerfel", "modell_id": 3})[1], [("szene", {"aktion": "wuerfel"})])
        self.assertEqual(self._run({"aktion": "zerlegen", "modell_id": 7})[1],
                         [("szene", {"aktion": "zerlegen", "modell_id": 7})])

    def test_falsch(self):
        for a in ({"aktion": "physik"}, {"aktion": "physik", "modus": "pluto"}, {"aktion": "fenster"},
                  {"aktion": "fenster", "inhalt": "kalender"}, {"aktion": "tanzen"}):
            with self.assertRaises(brain.ToolError, msg=str(a)):
                self._run(a)

    def test_schema_und_kontext(self):
        t = next(x for x in brain.TOOLS if x["name"] == "szene_steuern")
        props = t["input_schema"]["properties"]
        self.assertEqual(set(props["aktion"]["enum"]), set(brain.SZENE_AKTIONEN))
        self.assertEqual(props["modus"]["enum"], list(brain.SZENE_PHYSIK))
        self.assertEqual(props["inhalt"]["enum"], list(brain.SZENE_FENSTER))
        k = brain._quest_context()
        self.assertIn("szene_steuern", k)
        self.assertNotIn("{", k)
        self.assertEqual("modell_suchen" in k, any(x["name"] == "modell_suchen" for x in brain.TOOLS))


if __name__ == "__main__":
    unittest.main()
