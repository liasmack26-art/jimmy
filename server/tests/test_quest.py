"""Tests fuer die Quest-Teile: Modell-JSON v1 pruefen/klemmen, Regal-REST, Debug-Log, /quest-Auslieferung.

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest discover -s tests -v
Kein echter KI-, TTS- oder STT-Aufruf.
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="jimmy-quest-test-")
os.environ["JIMMY_DATA"] = TMP
os.environ["JIMMY_SECOND_BRAIN"] = TMP
os.environ["JIMMY_QUEST_DIST"] = str(Path(TMP) / "quest-dist")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jimmy import config, db, models3d  # noqa: E402

try:
    from fastapi.testclient import TestClient
    from jimmy import auth, main, questlog
    HAVE_APP = True
except ImportError:  # ohne FastAPI/httpx nur die reinen Pruef-Tests
    HAVE_APP = False


class ValidateTest(unittest.TestCase):
    def test_klemmen_und_filtern(self):
        raw = {"name": "x" * 200, "groesse": 99, "teile": [
            {"name": "Rumpf", "form": "zylinder", "pos": [0, 0.1, 0], "rot": [0, 0, 90], "radius": 0.04,
             "hoehe": 0.4, "farbe": "#D0D4DC", "material": "metall", "explosion": [0, 0, 0], "boese": "weg"},
            {"name": "Unbekannt", "form": "teekanne", "radius": 1},
            {"name": "Riesig", "form": "box", "groesse": [1e9, -5, "abc"], "pos": [1e6, float("nan"), 0],
             "farbe": "rot", "material": "gold"},
            {"form": "kugel", "radius": 0.02, "farbe": "#f00"},
            "kein objekt",
        ]}
        m = models3d.validate(raw)
        self.assertEqual(m["version"], 1)
        self.assertEqual(len(m["name"]), 60)
        self.assertEqual(m["groesse"], 2.0)
        self.assertEqual([t["name"] for t in m["teile"]], ["Rumpf", "Riesig", "Teil 4"])
        rumpf, riesig, kugel = m["teile"]
        self.assertNotIn("boese", rumpf)
        self.assertEqual(rumpf["farbe"], "#d0d4dc")
        self.assertEqual(rumpf["gruppe"], "Rumpf")
        self.assertEqual(riesig["groesse"], [models3d.MAX_MASS, models3d.MIN_MASS, 0.05])
        self.assertEqual(riesig["farbe"], models3d.STANDARD_FARBE)
        self.assertEqual(riesig["material"], "matt")
        self.assertEqual(kugel["farbe"], "#ff0000")
        for t in m["teile"]:
            self.assertTrue(all(abs(v) <= models3d.MAX_POS + models3d.MAX_MASS for v in t["pos"]))

    def test_max_80_teile(self):
        m = models3d.validate({"teile": [{"form": "kugel", "radius": 0.01, "pos": [i * 0.01, 0, 0]}
                                         for i in range(150)]})
        self.assertEqual(len(m["teile"]), 80)
        self.assertEqual(m["groesse"], 0.3)

    def test_leer_und_kaputt(self):
        for raw in (None, [], {}, {"teile": []}, {"teile": [{"form": "nix"}]},
                    {"teile": [{"form": "extrusion", "punkte": [[0, 0], [1, 1]], "tiefe": 0.1}]}):
            with self.assertRaises(models3d.ModelError):
                models3d.validate(raw)

    def test_auf_boden_und_mittig(self):
        m = models3d.validate({"teile": [
            {"form": "box", "groesse": [0.2, 0.1, 0.2], "pos": [1, 0.5, -1]},
            {"form": "zylinder", "radius": 0.05, "hoehe": 0.4, "rot": [0, 0, 90], "pos": [1, 0.5, -1]}]})
        lo, hi = models3d.bounds(m["teile"])
        self.assertAlmostEqual(lo[1], 0, places=3)
        self.assertAlmostEqual(lo[0] + hi[0], 0, places=3)
        self.assertAlmostEqual(lo[2] + hi[2], 0, places=3)
        # liegender Zylinder: 0.4 lang in x
        self.assertAlmostEqual(hi[0] - lo[0], 0.4, places=3)

    def test_formen(self):
        m = models3d.validate({"teile": [
            {"form": "kapsel", "radius": 0.05, "hoehe": 0.02},
            {"form": "torus", "radius": 0.05, "rohr": 0.5},
            {"form": "extrusion", "punkte": [[0, 0], [0.1, 0], [0.05, 0.1], "x", [1]], "tiefe": 0.01},
            {"form": "zylinder", "radius": 0.05, "hoehe": 0.1, "radius_oben": 0}]})
        kapsel, torus, ext, zyl = m["teile"]
        self.assertEqual(kapsel["hoehe"], 0.1)
        self.assertEqual(torus["rohr"], 0.05)
        self.assertEqual(len(ext["punkte"]), 3)
        self.assertEqual(zyl["radius_oben"], 0.0)


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()
        cls.c = TestClient(main.app)
        code = auth.create_setup_code()
        r = cls.c.post("/api/pair", json={"code": code, "device_name": "Test", "platform": "test"})
        cls.h = {"Authorization": "Bearer " + r.json()["token"]}

    def setUp(self):
        questlog._hits.clear()

    def test_models_crud(self):
        c, h = self.c, self.h
        self.assertEqual(c.get("/api/models").status_code, 401)
        r = c.post("/api/models", headers=h, json={"name": "Würfel", "teile": [
            {"name": "Würfel", "form": "box", "groesse": [0.1, 0.1, 0.1], "pos": [0, 0.05, 0], "farbe": "#3366ff"}]})
        self.assertEqual(r.status_code, 201, r.text)
        mid = r.json()["id"]
        self.assertEqual(r.json()["teile"], 1)
        self.assertEqual(c.post("/api/models", headers=h, json={"teile": []}).status_code, 400)
        lst = c.get("/api/models", headers=h).json()
        self.assertEqual(lst[0]["id"], mid)
        one = c.get(f"/api/models/{mid}", headers=h).json()
        self.assertEqual(one["modell"]["teile"][0]["form"], "box")
        r = c.patch(f"/api/models/{mid}", headers=h, json={"name": "Blauer Würfel"})
        self.assertEqual(r.json()["name"], "Blauer Würfel")
        self.assertEqual(c.get(f"/api/models/{mid}", headers=h).json()["modell"]["name"], "Blauer Würfel")
        self.assertEqual(models3d.find("blauer")["id"], mid)
        self.assertEqual(c.delete(f"/api/models/{mid}", headers=h).status_code, 200)
        self.assertEqual(c.get(f"/api/models/{mid}", headers=h).status_code, 404)

    def test_log_ohne_und_mit_token(self):
        c, h = self.c, self.h
        body = {"session": "s1", "ua": "Quest", "entries": [
            {"t": 1, "lvl": "error", "msg": "kaputt", "data": {"x": 1}}, {"t": 2, "lvl": "quatsch", "msg": "m"}, 5]}
        r = c.post("/api/quest/log", json=body)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["saved"], 2)
        c.post("/api/quest/log", headers=h, json={"entries": [{"t": 3, "lvl": "info", "msg": "mit"}]})
        self.assertEqual(c.get("/api/quest/log").status_code, 401)
        log = c.get("/api/quest/log?n=3", headers=h).json()
        self.assertEqual([e["msg"] for e in log], ["kaputt", "m", "mit"])
        self.assertEqual([e["auth"] for e in log], [False, False, True])
        self.assertEqual(log[1]["lvl"], "info")
        self.assertEqual(log[0]["data"], {"x": 1})

    def test_log_grenzen(self):
        c = self.c
        big = {"entries": [{"t": 1, "msg": "x" * 70000}]}
        self.assertEqual(c.post("/api/quest/log", json=big).status_code, 413)
        self.assertEqual(c.post("/api/quest/log", content=b"{kaputt", headers={"Content-Type": "application/json"})
                         .status_code, 400)
        self.assertEqual(c.post("/api/quest/log", json={"x": 1}).status_code, 400)
        questlog._hits.clear()
        codes = [c.post("/api/quest/log", json={"entries": []}).status_code for _ in range(questlog.RATE_PER_IP + 1)]
        self.assertEqual(codes[-1], 429)
        self.assertTrue(all(x == 200 for x in codes[:-1]))

    def test_log_rotation(self):
        questlog.MAX_FILE, old = 1000, questlog.MAX_FILE
        try:
            for i in range(10):
                self.c.post("/api/quest/log", json={"entries": [{"t": i, "msg": "y" * 300}]})
            self.assertTrue(config.QUEST_LOG.with_name(config.QUEST_LOG.name + ".1").is_file())
            self.assertLess(config.QUEST_LOG.stat().st_size, 3000)
        finally:
            questlog.MAX_FILE = old

    def test_quest_auslieferung(self):
        c = self.c
        self.assertEqual(c.get("/quest/").status_code, 503)
        dist = config.QUEST_DIST
        (dist / "assets").mkdir(parents=True, exist_ok=True)
        (dist / "index.html").write_text("<html>quest</html>", encoding="utf-8")
        (dist / "sw.js").write_text("//sw", encoding="utf-8")
        (dist / "assets" / "a.wasm").write_bytes(b"\0asm")
        (Path(TMP) / "geheim.txt").write_text("nein", encoding="utf-8")
        r = c.get("/quest", follow_redirects=False)
        self.assertIn(r.status_code, (307, 308))
        self.assertEqual(r.headers["location"], "quest/")
        r = c.get("/quest/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["cache-control"], "no-cache")
        self.assertIn("quest", r.text)
        r = c.get("/quest/sw.js")
        self.assertEqual(r.headers["service-worker-allowed"], "./")
        r = c.get("/quest/assets/a.wasm")
        self.assertEqual(r.headers["content-type"], "application/wasm")
        self.assertIn("immutable", r.headers["cache-control"])
        self.assertIn("quest", c.get("/quest/irgendwas/route").text)
        self.assertNotIn("nein", c.get("/quest/..%2Fgeheim.txt").text)
        self.assertNotIn("nein", c.get("/quest/../geheim.txt").text)

    def test_status_endpunkte(self):
        r = self.c.get("/api/tts/status", headers=self.h).json()
        for k in ("available", "engine", "edge_available", "elevenlabs_available"):
            self.assertIn(k, r)
        r = self.c.get("/api/stt/status", headers=self.h).json()
        self.assertIn("available", r)
        self.assertEqual(self.c.post("/api/stt", headers={**self.h, "Content-Type": "text/plain"},
                                     content=b"x" * 200).status_code, 415)


if __name__ == "__main__":
    unittest.main()
