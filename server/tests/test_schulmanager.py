"""Tests fuer die Schulmanager-Anbindung (ohne echten Login, mit Beispiel-Antworten).

Aufruf am Pi:  cd ~/jimmy/server && .venv/bin/python -m unittest discover -s tests -v
Die Teile mit school.py brauchen FastAPI (Pi-venv); die reinen Parser-Tests laufen ueberall.
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="jimmy-sm-test-")
os.environ["JIMMY_DATA"] = TMP
os.environ["JIMMY_SECOND_BRAIN"] = TMP           # keine echten Notizen
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jimmy import schulmanager as sm  # noqa: E402

# naechster Schultag (Mo-Fr) ab morgen, damit die Tests an jedem Tag gleich laufen
D1 = date.today() + timedelta(days=1)
while D1.weekday() >= 5:
    D1 += timedelta(days=1)
D1S = D1.isoformat()
D0S = date.today().isoformat()


def ch(n, a, b):
    return {"id": n, "number": str(n), "from": a + ":00", "until": b + ":00"}


def les(subj_abbr, subj_name, teacher, room):
    return {"subject": {"abbreviation": subj_abbr, "name": subj_name}, "subjectLabel": subj_abbr,
            "teachers": [{"abbreviation": teacher, "lastname": "X"}], "room": {"name": room}}


SAMPLE = {
    "version": 1, "ok": True, "fehler": None, "zugang": True, "stand": "2026-12-06T06:05:00",
    "geprueft": "2026-12-06T06:05:00", "zeitraum": {"start": D0S, "end": (D1 + timedelta(days=13)).isoformat()},
    "calls": [
        {"quelle": "direkt", "module": "schedules", "endpoint": "get-class-hours", "status": 200,
         "data": [ch(1, "07:40", "08:25"), ch(2, "08:25", "09:10"), ch(3, "09:30", "10:15"), ch(4, "10:15", "11:00")]},
        {"quelle": "direkt", "module": "schedules", "endpoint": "get-actual-lessons", "status": 200, "data": [
            {"date": D1S, "classHour": ch(1, "07:40", "08:25"), "type": "regularLesson",
             "actualLesson": les("M", "Mathematik", "RTH", "A2.23"), "originalLessons": []},
            {"date": D1S, "classHour": ch(2, "08:25", "09:10"), "type": "cancelledLesson",
             "originalLessons": [les("BIO", "Biologie", "SCH", "A2.03")]},
            {"date": D1S, "classHour": ch(3, "09:30", "10:15"), "type": "changedLesson",
             "actualLesson": les("D", "Deutsch", "MUE", "B1.01"),
             "originalLessons": [les("D", "Deutsch", "KRA", "A2.23")], "comment": "Vertretung"},
            {"date": D1S, "classHour": ch(4, "10:15", "11:00"),
             "actualLesson": les("CH", "Chemie", "LAN", "C0.11"), "originalLessons": [les("CH", "Chemie", "LAN", "C0.11")]},
        ]},
        {"quelle": "direkt", "module": "classbook", "endpoint": "get-homework", "status": 200, "data": [
            {"date": D0S, "subject": "Mathematik", "homework": "S. 52 Nr. 3"},
            {"date": "2020-01-01", "subject": "Deutsch", "homework": "uralt"},
        ]},
        {"quelle": "direkt", "module": "exams", "endpoint": "get-exams", "status": 200, "data": [
            {"date": D1S, "subject": {"abbreviation": "CH", "name": "Chemie"}, "type": {"name": "Klassenarbeit"},
             "startClassHour": {"number": "4"}},
        ]},
        {"quelle": "app", "module": "calendar", "endpoint": "get-events-for-user", "status": 200, "data": {
            "nonRecurringEvents": [{"summary": "Elternabend", "start": D1S + "T19:00:00", "end": D1S + "T20:30:00",
                                    "allDay": False}], "recurringEvents": []}},
        {"quelle": "direkt", "module": "calendar", "endpoint": "get-events-for-user", "status": 500, "data": None},
        {"quelle": "app", "module": None, "endpoint": "get-all-holidays", "status": 200, "data": [
            {"name": "Weihnachtsferien", "start": "2026-12-23", "end": "2027-01-09", "id": 1}]},
        {"quelle": "direkt", "module": "grades", "endpoint": "get-grades", "status": 404, "data": None},
    ],
}


class ParserTest(unittest.TestCase):
    def setUp(self):
        self.n = sm.normalize(SAMPLE)

    def test_period_times(self):
        self.assertEqual(self.n["period_times"][0], {"n": 1, "start": "07:40", "end": "08:25"})
        self.assertEqual(len(self.n["period_times"]), 4)

    def test_lessons_marks(self):
        day = {x["period"]: x for x in self.n["lessons"][D1S]}
        self.assertEqual(day[1]["subject"], "Mathe")
        self.assertIsNone(day[1]["mark"])
        self.assertEqual(day[2]["mark"], "entfall")
        self.assertEqual(day[2]["subject"], "Bio")
        self.assertEqual(day[3]["mark"], "vertretung")
        self.assertEqual(day[3]["teacher"], "MUE")
        self.assertEqual(day[3]["original"]["teacher"], "KRA")
        self.assertEqual(day[4]["mark"], "ka")          # KA aus exams in die Stunde uebernommen
        self.assertEqual(day[1]["start"], "07:40")

    def test_homework_exams_events(self):
        self.assertEqual(self.n["homework"][0]["subject"], "Mathe")
        self.assertTrue(self.n["homework"][0]["ext_id"].startswith("sm:"))
        self.assertEqual(self.n["exams"][0]["subject"], "Chemie")
        self.assertEqual(self.n["events"][0]["time"], "19:00")
        self.assertEqual(self.n["grades"], [])

    def test_empty(self):
        e = sm.normalize(None)
        self.assertFalse(e["has_data"])
        self.assertEqual(e["lessons"], {})
        e = sm.normalize({"ok": False, "fehler": "x", "calls": []})
        self.assertFalse(e["has_data"])

    def test_variants(self):
        raw = {"calls": [{"module": "schedules", "endpoint": "get-actual-lessons", "status": 200, "data": {"lessons": [
            {"date": "01.02.2027", "period": 5, "subject": "Physik", "isSubstitution": True,
             "teacher": "ABC", "room": "R1"}]}}]}
        n = sm.normalize(raw)
        x = n["lessons"]["2027-02-01"][0]
        self.assertEqual((x["subject"], x["mark"], x["teacher"]), ("Physik", "vertretung", "ABC"))

    def test_tausch_holidays_due(self):
        raw = {"calls": [
            {"module": "schedules", "endpoint": "get-actual-lessons", "status": 200, "data": [
                {"date": "2027-02-01", "classHour": {"number": "5"}, "type": "cancelledLesson", "isCancelled": True,
                 "originalLessons": [les("E", "Englisch", "AAA", "R1")]},
                {"date": "2027-02-01", "classHour": {"number": "5"}, "type": "specialLesson", "isNew": True,
                 "isSubstitution": False, "comment": "Stundentausch", "actualLesson": les("PH", "Physik", "BBB", "R2")},
                {"date": "2027-02-03", "classHour": {"number": "1"}, "type": "regularLesson",
                 "actualLesson": les("M", "Mathematik", "RTH", "A2.23")}]},
            {"module": "classbook", "endpoint": "get-homework", "status": 200,
             "data": [{"date": "2027-02-01", "subject": "Mathematik", "homework": "x"}]},
            {"module": None, "endpoint": "get-all-holidays", "status": 200,
             "data": [{"name": "Fasnet", "start": "2027-02-08", "end": "2027-02-12"}]}]}
        n = sm.normalize(raw)
        x = n["lessons"]["2027-02-01"][0]
        self.assertEqual((x["subject"], x["mark"], x["original"]["subject"]), ("Physik", "vertretung", "Englisch"))
        self.assertEqual(n["homework"][0]["due"], "2027-02-03")
        self.assertTrue(n["homework"][0]["due_guess"])
        self.assertEqual(n["holidays"][0]["name"], "Fasnet")
        self.assertFalse(n["grades_available"])

    def test_subject_names(self):
        self.assertEqual(sm.subject_name({"abbreviation": "F", "name": "Französisch"}), "Französisch")
        self.assertEqual(sm.subject_name("Gemeinschaftskunde"), "GK")
        self.assertEqual(sm.subject_name(None, "M1"), "Mathe")
        self.assertEqual(sm.subject_name("Astronomie"), "Astronomie")


def _school():
    try:
        import fastapi  # noqa: F401
    except ImportError:
        return None
    from jimmy import db, school
    db.init()
    return school


class SchoolTest(unittest.TestCase):
    """Jimmy-Endpunkt-Funktionen: erst ohne Cache (nicht verbunden), dann mit Beispiel-Cache."""

    def setUp(self):
        self.school = _school()
        if not self.school:
            self.skipTest("FastAPI fehlt (nur am Pi)")
        if sm.CACHE.exists():
            sm.CACHE.unlink()

    def test_1_not_connected(self):
        st = sm.status()
        self.assertFalse(st["connected"])
        self.assertEqual(st["state"], "nicht verbunden")
        tt = self.school.timetable()
        self.assertEqual(tt["source"], "notiz")
        self.assertEqual(tt["periods"][0]["start"], "07:45")       # Schaetzwerte bleiben
        day = self.school.school_day(D1)
        self.assertEqual(day["changes"], [])
        self.assertFalse(day["schulmanager"]["connected"])
        self.assertEqual(self.school.schulmanager_overview()["changes"], [])

    def test_2_connected(self):
        sm.CACHE.write_text(json.dumps(SAMPLE), encoding="utf-8")
        self.assertTrue(sm.status()["connected"])
        self.assertEqual(self.school.periods()[0]["start"], "07:40")
        les = self.school.lessons_for(D1)
        self.assertEqual([x["period"] for x in les], [1, 3, 4])           # Entfall raus
        les_all = self.school.lessons_for(D1, include_cancelled=True)
        self.assertEqual(len(les_all), 4)
        day = self.school.school_day(D1)
        self.assertEqual({x["mark"] for x in day["changes"]}, {"entfall", "vertretung"})
        self.assertEqual(day["events"][0]["title"], "Elternabend")
        self.assertIsNone(day["holiday"])
        self.assertEqual(self.school.holiday_for(date(2026, 12, 28)), "Weihnachtsferien")
        self.assertIn("nicht verfügbar", self.school.grades_overview()["schulmanager"])
        hw = self.school.homework_list(False)
        self.assertEqual([h["text"] for h in hw if h.get("source") == "schulmanager"], ["S. 52 Nr. 3"])
        self.school.homework_list(False)                                   # kein Doppel
        self.assertEqual(len([h for h in self.school.homework_list(False) if h.get("source") == "schulmanager"]), 1)
        ex = self.school.exams_list(True)
        self.assertTrue(any(e["subject"] == "Chemie" and e["date"] == D1S for e in ex))
        ov = self.school.schulmanager_overview()
        self.assertTrue(any(c["date"] == D1S and c["mark"] == "entfall" for c in ov["changes"]))
        tt = self.school.timetable()
        if (D1 - timedelta(days=D1.weekday())) == self.school._sm_week()[0]:
            self.assertEqual(tt["source"], "schulmanager")
        self.school.grades_overview()


if __name__ == "__main__":
    unittest.main(verbosity=2)
