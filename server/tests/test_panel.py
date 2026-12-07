"""Tests fuer Wetter (Open-Meteo, ersetzt) und die Panel-Uebersicht. Kein echter Netz-Aufruf.

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest discover -s tests -v
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

TMP = tempfile.mkdtemp(prefix="jimmy-panel-test-")
os.environ["JIMMY_DATA"] = TMP
os.environ["JIMMY_SECOND_BRAIN"] = TMP
# nie die echten Builds am Pi beruehren (config wird nur einmal je Testlauf gelesen)
for _k, _d in (("JIMMY_QUEST_DIST", "quest-dist"), ("JIMMY_TABLET_DIST", "tablet-dist"), ("JIMMY_APP_DIST", "app-dist")):
    os.environ[_k] = str(Path(TMP) / _d)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

try:
    import httpx
    from fastapi.testclient import TestClient
    from jimmy import db, main, panel, school, tag, weather
    from jimmy import schulmanager as sm
    from jimmy.util import TZ, now
    HAVE_APP = True
except ImportError:
    HAVE_APP = False


def _open_meteo():
    base = now().replace(minute=0, second=0, microsecond=0) - timedelta(hours=3)
    times = [(base + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(48)]
    d0 = now().date()
    return {"current": {"temperature_2m": 4.6, "weather_code": 0, "is_day": 0},
            "hourly": {"time": times, "temperature_2m": [float(i) for i in range(48)],
                       "weather_code": [61] * 48, "precipitation_probability": [70] * 48, "is_day": [1] * 48},
            "daily": {"time": [(d0 + timedelta(days=i)).isoformat() for i in range(3)], "weather_code": [3, 95, 0],
                      "temperature_2m_max": [7.4, 9.0, 5.0], "temperature_2m_min": [-1.2, 2.0, 0.0],
                      "precipitation_probability_max": [80, 40, 0]}}


class _Resp:
    def __init__(self, data):
        self._d = data

    def raise_for_status(self):
        pass

    def json(self):
        return self._d


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class WeatherTest(unittest.TestCase):
    def setUp(self):
        weather._cache.update(t=0.0, data=None, fail_t=0.0)

    def test_parse_und_cache(self):
        calls = []

        def get(url, params=None, timeout=None):
            calls.append(params)
            return _Resp(_open_meteo())

        with mock.patch.object(weather.httpx, "get", get):
            w = weather.weather()
            weather.weather()
        self.assertEqual(len(calls), 1)                       # 20-min-Cache
        self.assertEqual((calls[0]["latitude"], calls[0]["longitude"]), (47.61, 7.66))
        self.assertTrue(w["ok"])
        self.assertEqual(w["ort"], "Lörrach")
        self.assertEqual(w["jetzt"], {"temp": 5, "code": 0, "text": "Klare Nacht", "icon": "mond"})
        self.assertEqual((w["heute"]["min"], w["heute"]["max"], w["heute"]["regen_prozent"]), (-1, 7, 80))
        self.assertEqual(w["morgen"]["text"], "Gewitter")
        self.assertEqual(len(w["stunden"]), 12)
        self.assertEqual(w["stunden"][0]["zeit"], now().strftime("%H:00"))
        self.assertEqual(w["stunden"][0]["temp"], 3)
        self.assertEqual(w["stunden"][0]["icon"], "regen")

    def test_fehler(self):
        def boom(*a, **k):
            raise httpx.ConnectError("weg")

        with mock.patch.object(weather.httpx, "get", boom):
            self.assertEqual(weather.weather()["ok"], False)
        with mock.patch.object(weather.httpx, "get", lambda *a, **k: _Resp(_open_meteo())):
            weather.weather(force=True)
        with mock.patch.object(weather.httpx, "get", boom):
            w = weather.weather(force=True)
        self.assertTrue(w["ok"])
        self.assertTrue(w["veraltet"])

    def test_wmo_texte(self):
        for code in (0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85,
                     86, 95, 96, 99):
            self.assertIn(code, weather.WMO)
        self.assertEqual(weather.describe(2, False), ("Teilweise bewölkt", "mond_wolke"))
        self.assertEqual(weather.describe("x")[0], "Unbekannt")


@unittest.skipUnless(HAVE_APP, "FastAPI fehlt")
class PanelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init()

    def test_summary(self):
        d0 = now().date()
        morgen = (d0 + timedelta(days=1)).isoformat()
        school.add_homework(school.HomeworkIn(subject="Mathe", text="S. 12 Nr. 3", due=morgen))
        school.add_homework(school.HomeworkIn(subject="Bio", text="ohne Datum"))
        school.add_homework(school.HomeworkIn(subject="Geo", text="spaeter", due=(d0 + timedelta(days=5)).isoformat()))
        with db.db() as con:
            con.execute("INSERT INTO exams(date, subject, source) VALUES(?,?,?)",
                        ((d0 + timedelta(days=3)).isoformat(), "Physik", "app"))
            con.execute("INSERT INTO claude_sessions(id, device, cwd, status, question, started, updated) "
                        "VALUES(?,?,?,?,?,?,?)", ("s1", "pc", "C:\\Users\\x\\Desktop\\jimmy", "braucht_dich",
                                                  "Soll ich deployen?" * 20, "2026-12-07T20:00", "2026-12-07T20:00"))
        sm_raw = {"version": 1, "ok": True, "stand": datetime.now().isoformat(timespec="seconds"), "calls": [
            {"quelle": "direkt", "module": "calendar", "endpoint": "get-events-for-user", "status": 200,
             "data": [{"summary": "Elternabend", "start": f"{morgen}T19:00:00", "end": f"{morgen}T21:00:00"}]},
            {"quelle": "app", "module": None, "endpoint": "get-unread-letters-for-widget", "status": 200,
             "data": [{"title": "Brief A", "id": 5, "sentDate": "2026-12-01T10:00:00.000Z"}]},
            {"quelle": "app", "module": None, "endpoint": "get-new-notifications-count", "status": 200, "data": 2}]}
        sm.CACHE.write_text(json.dumps(sm_raw), encoding="utf-8")
        self.addCleanup(sm.CACHE.unlink, missing_ok=True)
        echt_status = sm.status
        with mock.patch.object(weather.httpx, "get", lambda *a, **k: _Resp(_open_meteo())),                 mock.patch.object(panel.sm, "status", lambda: {**echt_status(), "connected": True}):
            weather._cache.update(t=0.0, data=None, fail_t=0.0)
            s = panel.summary()
        self.assertTrue(s["wetter"]["ok"])
        self.assertEqual(s["wetter"]["max"], 7)
        self.assertEqual([h["subject"] for h in s["hausaufgaben"]["faellig"]], ["Mathe"])
        self.assertEqual(s["hausaufgaben"]["ohne_datum"], 1)
        self.assertEqual(s["klassenarbeit"]["subject"], "Physik")
        self.assertEqual(s["klassenarbeit"]["tage"], 3)
        self.assertEqual(s["claude"]["anzahl"], 1)
        self.assertEqual(s["claude"]["fragen"][0]["titel"], "jimmy")
        self.assertLessEqual(len(s["claude"]["fragen"][0]["frage"]), 140)
        n = s["nachrichten"]
        self.assertEqual(n["briefe_ungelesen"], [{"id": 5, "titel": "Brief A", "datum": "2026-12-01"}])
        self.assertEqual(n["benachrichtigungen_neu"], 2)
        self.assertEqual(n["termine"][0]["title"], "Elternabend")
        # Standard-Vorlage: Schlafen 00:00-06:30 und 22:30-24:00
        self.assertEqual(s["schlaf"]["heute"], [{"start": "00:00", "ende": "06:30"}, {"start": "22:30", "ende": "24:00"}])
        self.assertIsNotNone(s["schlaf"]["nacht"])
        self.assertIn("naechster", s["block"])
        self.assertIn("naechste", s["schulstunde"])

    def test_nacht(self):
        for hm, von, bis in (("03:00", "T00:00", "T06:30"), ("15:00", "T22:30", "T06:30")):
            h, m = map(int, hm.split(":"))
            fake = datetime.now(TZ).replace(hour=h, minute=m)
            with mock.patch.object(panel, "now", lambda: fake):
                n = panel.schlaf()["nacht"]
            self.assertTrue(n["von"].endswith(von), (hm, n))
            self.assertTrue(n["bis"].endswith(bis), (hm, n))

    def test_teil_kaputt(self):
        with mock.patch.object(panel.school, "exams_list", side_effect=RuntimeError("x")), \
                mock.patch.object(weather.httpx, "get", side_effect=httpx.ConnectError("weg")):
            weather._cache.update(t=0.0, data=None, fail_t=0.0)
            s = panel.summary()
        self.assertIsNone(s["klassenarbeit"])
        self.assertEqual(s["wetter"], {"ok": False})
        self.assertIsNotNone(s["schlaf"])

    def test_route(self):
        c = TestClient(main.app)
        self.assertEqual(c.get("/api/panel/summary").status_code, 401)
        self.assertEqual(c.get("/api/weather").status_code, 401)


if __name__ == "__main__":
    unittest.main()
