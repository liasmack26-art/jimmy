"""Tests fuer Schul-Wissen (Suche, KA-Material) und die KA-Uebersicht (ohne echten KI-Aufruf)."""
import json
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

os.environ.setdefault("JIMMY_DATA", tempfile.mkdtemp(prefix="jimmy-w-data-"))
os.environ.setdefault("JIMMY_SECOND_BRAIN", tempfile.mkdtemp(prefix="jimmy-w-sb-"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jimmy import config, wissen  # noqa: E402

SB = Path(tempfile.mkdtemp(prefix="jimmy-w-sb2-"))
KA = (date.today() + timedelta(days=3)).isoformat()


def w(rel, text):
    p = SB / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


w("02_Projekte/Schule/Klassenarbeiten.md", "## Klassenarbeiten\n| Datum | Fach |\n|---|---|\n")
w("02_Projekte/Schule/Schule.md", "# Schule\n- Physik: KA zu Kinematik, gleichmäßig beschleunigte Bewegung.\n- Mathe: Funktionen.\n")
w("02_Projekte/Schule/Merkzettel/Physik.md", "# Physik\nBeschleunigung a = Δv/Δt. Weg-Zeit-Gesetz s = 1/2 a t².\n")
w("02_Projekte/Schule/Merkzettel/Geographie-Klausur.html", "<html><style>x{}</style><h1>Coltan</h1><p>Abbau im Kongo</p></html>")
w("06_Schule/Physik/Kinematik_Spickzettel.html", "<h1>Kinematik</h1><p>freier Fall g = 9,81 m/s²</p>")
w("06_Schule/Bio/_buch/text/pdf0010.txt", "Stammbaum und Erbgang")
w("06_Schule/Bio/_buch/index.json", json.dumps({"seiten": {"7": 10}}))
w("06_Schule/_Schuljahr/_Lernplan/Lernplan.md", "# Lernplan\n## Physik\n- Kinematik wiederholen\n## Englisch\n- Vokabeln\n")
w("06_Schule/_OneNote/2026-Eb--Ph-WIE-Notizbuch/Mechanik/Gleichmaessig-abc.md", "# Stunde\nDiagramme v-t lesen")
w("06_Schule/_OneNote/_index.json", json.dumps({"stand": "x", "seiten": [
    {"id": "1", "fach": "Physik", "notizbuch": "2026-Eb--Ph-WIE-Notizbuch", "abschnitt": "Mechanik", "titel": "v-t",
     "geaendert": (date.today() - timedelta(days=5)).isoformat() + "T10:00:00Z",
     "datei": "2026-Eb--Ph-WIE-Notizbuch/Mechanik/Gleichmaessig-abc.md", "zeichen": 20}]}))


class WissenTest(unittest.TestCase):
    def setUp(self):
        self._old = config.SECOND_BRAIN
        config.SECOND_BRAIN = SB
        wissen._idx.update(t=0.0, sig=None, docs=[])

    def tearDown(self):
        config.SECOND_BRAIN = self._old
        wissen._idx.update(t=0.0, sig=None, docs=[])

    def test_index(self):
        st = wissen.stats()
        self.assertEqual(st["by_kind"]["onenote"], 1)
        self.assertEqual(st["by_kind"]["buch"], 1)
        docs = {d["id"]: d for d in wissen.documents()}
        geo = docs["02_Projekte/Schule/Merkzettel/Geographie-Klausur.html"]
        self.assertEqual(geo["fach"], "Geo")
        self.assertNotIn("<p>", geo["text"])
        self.assertIn("Buch S. 7", docs["06_Schule/Bio/_buch/text/pdf0010.txt"]["title"])

    def test_search(self):
        r = wissen.search("Beschleunigung")
        self.assertTrue(r and r[0]["fach"] == "Physik")
        self.assertEqual(wissen.search("Stammbaum", kinds=["buch"])[0]["kind"], "buch")
        self.assertEqual(wissen.search("Kinematik", fach="Mathe"), [x for x in wissen.search("Kinematik", fach="Mathe")
                                                                     if x["fach"] in (None, "Mathe")])
        self.assertIsNotNone(wissen.read_doc(r[0]["id"]))

    def test_material(self):
        m = wissen.exam_material("Physik", KA, None)
        kinds = {x["kind"] for x in m}
        self.assertTrue({"onenote", "merkzettel", "unterlage", "lernplan", "notiz"} <= kinds)
        lp = next(x for x in m if x["kind"] == "lernplan")
        self.assertIn("Kinematik", lp["text"])
        self.assertNotIn("Vokabeln", lp["text"])


class BriefTest(unittest.TestCase):
    def setUp(self):
        try:
            import fastapi  # noqa: F401
        except ImportError:
            self.skipTest("FastAPI fehlt (nur am Pi)")
        self._old = config.SECOND_BRAIN
        config.SECOND_BRAIN = SB
        wissen._idx.update(t=0.0, sig=None, docs=[])
        from jimmy import db
        db.init()
        with db.db() as con:
            con.execute("INSERT OR IGNORE INTO exams(date, subject, source) VALUES(?,?,'app')", (KA, "Physik"))
            self.eid = con.execute("SELECT id FROM exams WHERE date=? AND subject='Physik'", (KA,)).fetchone()[0]

    def tearDown(self):
        config.SECOND_BRAIN = self._old

    def test_brief_flow(self):
        from jimmy import brain, ka_brief
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            b = ka_brief.brief(self.eid)
            self.assertEqual(b["status"], "kein_key")
            self.assertTrue(b["sources"])
        fake = {"topics": [{"text": "Kinematik", "detail": "Bewegung", "sure": True}], "overview": "Es geht um ...",
                "key_points": ["a = Δv/Δt"], "questions": [{"q": "?", "choices": None, "answer": None, "explain": "!"}],
                "gaps": ""}
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "test"}), \
                mock.patch.object(brain, "_json_call", return_value=fake) as jc, \
                mock.patch.object(brain, "budget_ok", return_value=True):
            self.assertEqual(ka_brief.brief(self.eid)["status"], "fehlt")
            b = ka_brief.generate(self.eid)
            self.assertEqual(b["status"], "fertig")
            self.assertEqual(b["brief"]["overview"], "Es geht um ...")
            ka_brief.generate(self.eid)                  # unveraendert -> kein zweiter Aufruf
            self.assertEqual(jc.call_count, 1)
        from jimmy import school
        ex = next(e for e in school.exams_list(True) if e["id"] == self.eid)
        self.assertTrue(ex["brief_ready"])
        self.assertEqual(ex["topics"][0]["text"], "Kinematik")


if __name__ == "__main__":
    unittest.main(verbosity=2)
