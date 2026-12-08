"""Tests fuer die 3D-Modell-Bibliothek (Katalog, Suche DE/EN, Pfad-Schutz, Werkzeug modell_suchen).

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest tests.test_modellbib -v   (oder pytest)
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TMP = tempfile.mkdtemp(prefix="jimmy-modellbib-test-")
os.environ.setdefault("JIMMY_DATA", TMP)
os.environ.setdefault("JIMMY_SECOND_BRAIN", TMP)
for _k, _d in (("JIMMY_QUEST_DIST", "quest-dist"), ("JIMMY_TABLET_DIST", "tablet-dist"), ("JIMMY_APP_DIST", "app-dist")):
    os.environ.setdefault(_k, str(Path(TMP) / _d))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jimmy import modellbib  # noqa: E402

try:
    from fastapi.testclient import TestClient
    from jimmy import db, main
    HAVE_APP = True
except ImportError:
    HAVE_APP = False

KATALOG = [
    {"id": "saturn_v", "name": "Saturn-V-Rakete", "kategorie": "Raumfahrt", "schlagworte_de": ["rakete", "mondrakete"],
     "schlagworte_en": ["rocket", "moon rocket"], "datei": "saturn_v.glb", "lizenz": "Public Domain (NASA)",
     "quelle_url": "https://github.com/nasa/NASA-3D-Resources", "autor": "NASA", "groesse": 20, "teile": 22, "skala_m": 0.7},
    {"id": "elektromotor", "name": "Elektromotor (Gleichstrom)", "kategorie": "Technik",
     "schlagworte_de": ["elektromotor", "motor", "gleichstrommotor"], "schlagworte_en": ["electric motor", "motor"],
     "datei": "elektromotor.glb", "lizenz": "CC0 1.0", "quelle_url": "x", "autor": "Jimmy", "groesse": 20, "teile": 20,
     "skala_m": 0.4},
    {"id": "herz", "name": "Herz (Anatomie)", "kategorie": "Biologie", "schlagworte_de": ["herz", "organ"],
     "schlagworte_en": ["heart", "organ"], "datei": "herz.glb", "lizenz": "CC BY 3.0", "quelle_url": "x",
     "autor": "Poly by Google (via Poly Pizza)", "groesse": 20, "teile": 1, "skala_m": 0.25},
    {"id": "saturn", "name": "Saturn", "kategorie": "Weltraum", "schlagworte_de": ["saturn", "ringplanet"],
     "schlagworte_en": ["saturn", "ringed planet"], "datei": "saturn.glb", "lizenz": "CC0 1.0", "quelle_url": "x",
     "autor": "Jimmy", "groesse": 20, "teile": 2, "skala_m": 0.45},
    {"id": "fehlt", "name": "Ohne Datei", "schlagworte_de": [], "schlagworte_en": [], "datei": "fehlt.glb"},
    {"id": "../boese", "name": "Boese", "datei": "../boese.glb"},
]


class BibTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="modelle-", dir=TMP))
        (self.dir / "katalog.json").write_text(json.dumps(KATALOG), encoding="utf-8")
        for e in KATALOG[:4]:
            (self.dir / e["datei"]).write_bytes(b"glTF\x02\x00\x00\x00" + b"\x00" * 12)
        (self.dir.parent / "geheim.glb").write_bytes(b"geheim")
        self.p = mock.patch.object(modellbib, "ordner", return_value=self.dir)
        self.p.start()
        modellbib._cache["key"] = None

    def tearDown(self):
        self.p.stop()

    def test_katalog_nur_mit_datei_und_gueltiger_id(self):
        ids = [e["id"] for e in modellbib.katalog()]
        self.assertEqual(ids, ["saturn_v", "elektromotor", "herz", "saturn"])
        self.assertEqual(modellbib.katalog()[0]["skala_m"], 0.7)

    def test_suche_deutsch_englisch(self):
        self.assertEqual(modellbib.suche("Rakete")[0]["id"], "saturn_v")
        self.assertEqual(modellbib.suche("rocket")[0]["id"], "saturn_v")
        self.assertEqual(modellbib.suche("heart")[0]["id"], "herz")
        self.assertEqual(modellbib.suche("zeig mir ein Herz")[0]["id"], "herz")
        self.assertEqual(modellbib.suche("Saturn")[0]["id"], "saturn")   # Name genau vor Teilwort "saturn v"

    def test_suche_tippfehler_und_teilwort(self):
        self.assertEqual(modellbib.suche("Elektromoter")[0]["id"], "elektromotor")
        self.assertEqual(modellbib.suche("Motor")[0]["id"], "elektromotor")
        self.assertEqual(modellbib.suche("Rackete")[0]["id"], "saturn_v")
        self.assertEqual(modellbib.suche("electric motor")[0]["id"], "elektromotor")

    def test_suche_ohne_treffer(self):
        self.assertEqual(modellbib.suche("Kühlschrank"), [])
        self.assertEqual(modellbib.suche(""), [])

    def test_werkzeug_event(self):
        from jimmy import brain
        ctx = {}
        res = brain.run_tool("modell_suchen", {"suchbegriff": "Elektromotor"}, ctx)
        self.assertIn("Steht jetzt vor Lias", res["hinweis"])
        ev, data = ctx["events"][0]
        self.assertEqual(ev, "modell_glb")
        self.assertEqual(data, {"id": "elektromotor", "name": "Elektromotor (Gleichstrom)",
                                "url": "models/library/elektromotor.glb", "lizenz": "CC0 1.0", "autor": "Jimmy",
                                "skala_m": 0.4, "teile": 20})
        ctx = {}
        res = brain.run_tool("modell_suchen", {"suchbegriff": "Kühlschrank"}, ctx)
        self.assertIn("modell_bauen", res)
        self.assertNotIn("events", ctx)
        self.assertIn("modell_suchen", [t["name"] for t in brain.TOOLS])
        self.assertIn("modell_suchen", brain.TOOL_LABELS)

    @unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
    def test_rest_und_pfad_schutz(self):
        db.init()
        from jimmy.auth import create_setup_code
        c = TestClient(main.app)
        self.assertEqual(c.get("/api/models/library").status_code, 401)
        self.assertEqual(c.get("/api/models/library/herz.glb").status_code, 401)
        r = c.post("/api/pair", json={"code": create_setup_code(), "device_name": "Test", "platform": "test"})
        h = {"Authorization": f"Bearer {r.json()['token']}"}
        r = c.get("/api/models/library", headers=h)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.json()), 4)
        r = c.get("/api/models/library/herz.glb", headers=h)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content[:4], b"glTF")
        self.assertEqual(r.headers["content-type"], "model/gltf-binary")
        self.assertIn("max-age", r.headers["cache-control"])
        for boese in ("../geheim.glb", "..%2Fgeheim.glb", "%2e%2e%2fgeheim.glb", "fehlt.glb", "herz", "HERZ.glb",
                      "katalog.json", "herz.glb%00.json"):
            self.assertIn(c.get("/api/models/library/" + boese, headers=h).status_code, (404, 400, 422), boese)
        # Regal (/api/models/{id}) geht weiter
        self.assertEqual(c.get("/api/models", headers=h).status_code, 200)


if __name__ == "__main__":
    unittest.main()
