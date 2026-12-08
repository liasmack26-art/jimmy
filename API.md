# Jimmy API (Vertrag für die iPhone-App)

Stand: 2026-12-07 (umgesetzt und am Pi getestet, `server/selftest.sh`; neu: Edge-Stimme, Spracherkennung, 3D-Regal, Quest-Log, Quest-App). Server: FastAPI am Pi (`~/jimmy`, Dienst `jimmy`, intern `127.0.0.1:8795`).

## Grundlagen

| | |
|---|---|
| **Basis-URL öffentlich** (Tailscale Funnel, ohne VPN am iPhone) | `https://jarvis-pi.tailbbb2af.ts.net/jimmy` |
| Basis-URL im Tailnet (gleicher Server) | `https://jarvis-pi.tailbbb2af.ts.net:8445` |
| Format | JSON, UTF-8. Alle Pfade unten hängen an der Basis-URL, z. B. `…/jimmy/api/todos` |
| Auth | `Authorization: Bearer <geraete_token>` bei allen Endpunkten außer `GET /api/health`, `POST /api/pair` und `POST /api/quest/log` |
| Datum / Zeit | Datum `JJJJ-MM-TT`, Uhrzeit `HH:MM` (lokal, Europe/Berlin). Zeitstempel ISO 8601 mit Offset, z. B. `2026-12-03T17:30:00+01:00` |
| Fehler | HTTP-Status + `{"detail": "Text auf Deutsch"}`. 401 = Token ungültig/fehlt → App zurück zur Kopplung. 429 = zu viele Versuche (`Retry-After`-Header in Sekunden) |
| IDs | ganze Zahlen, außer wo anders angegeben (Claude-Session-IDs und Mindmap-Knoten sind Strings) |

Kategorien für Blöcke (fest): `schule`, `schlafen`, `projekte`, `sport`, `essen`, `freizeit`, `sonstiges`.
Kategorien für Todos (Vorschlag, frei erweiterbar): `schule`, `projekte`, `privat`, `sonstiges`.
Priorität: `1` = hoch, `2` = mittel, `3` = niedrig.

---

## 1. Kopplung / Login

Ablauf: Lias erzeugt am Pi einen Einmal-Code (`einmalcode.py`, 15 min gültig, 5 Fehlversuche). Die App schickt ihn einmal, bekommt ein langes Geräte-Token und legt es im iOS-Keychain ab. Rate-Limit: höchstens 10 Kopplungsversuche pro 15 min pro IP, 30 pro 15 min insgesamt.

### `GET /api/health` (ohne Token)
```json
{"ok": true, "name": "jimmy", "version": "2.0"}
```

### `POST /api/pair` (ohne Token)
```json
{"code": "3F2A-91BC-07DE", "device_name": "iPhone von Lias", "platform": "ios"}
```
Antwort `201`:
```json
{"token": "jmy_9fK3…(64 Zeichen)", "device_id": 3, "device_name": "iPhone von Lias"}
```
Fehler: `403 {"detail": "Code falsch oder abgelaufen"}`, `429`.

### `GET /api/auth/me`
```json
{"device_id": 3, "device_name": "iPhone von Lias", "kind": "geraet", "created": "2026-12-03T18:00:00+01:00"}
```

### `POST /api/auth/logout`
Macht das eigene Token ungültig. `{"ok": true}`

### `GET /api/devices` / `DELETE /api/devices/{id}`
```json
[{"id": 3, "name": "iPhone von Lias", "platform": "ios", "created": "…", "last_used": "…"}]
```

---

## 2. Status

### `GET /api/status`
Für einen Start-Check der App.
```json
{
  "ok": true,
  "now": "2026-12-03T17:30:00+01:00",
  "api_key_set": true,
  "push_topic_set": true,
  "melder_last_seen": {"pc": "2026-12-03T17:29:10+01:00", "laptop": null}
}
```

---

## 3. Tag (Tagesplan)

Block:
```json
{
  "id": 41, "date": "2026-12-03", "start": "07:45", "end": "13:05",
  "title": "Schule", "category": "schule", "note": "WBS-KA in Std. 4",
  "done": false, "source": "stundenplan"
}
```
`source`: `app`, `jimmy`, `stundenplan` (automatisch aus dem Stundenplan), `vorlage`.
Ein Tag wird beim ersten Abruf aus dem Stundenplan (Schulblock, außer in Ferien/Wochenende) und der Wochenvorlage befüllt. Danach sind die Blöcke normale Datensätze.

### `GET /api/day/{date}`
```json
{
  "date": "2026-12-03",
  "weekday": "do",
  "blocks": [ {"id": 40, "date": "2026-12-03", "start": "00:00", "end": "06:30", "title": "Schlafen", "category": "schlafen", "note": null, "done": true, "source": "vorlage"}, … ],
  "current_block_id": 44,
  "current_progress": 0.42,
  "minutes_left": 23,
  "proposals": [ /* offene Umplan-Vorschläge für diesen Tag, Format siehe unten */ ]
}
```

### `GET /api/week?start=2026-11-30`
`start` = Montag (ohne Parameter: aktuelle Woche).
```json
{"start": "2026-11-30", "days": [{"date": "2026-11-30", "weekday": "mo", "blocks": [ … ]}, … 7 Tage]}
```

### `POST /api/blocks`
```json
{"date": "2026-12-03", "start": "16:00", "end": "17:30", "title": "Gym", "category": "sport", "note": null}
```
Antwort `201`: Block.

### `PATCH /api/blocks/{id}`
Nur geänderte Felder, z. B. `{"end": "18:00"}`. Antwort: Block.

### `DELETE /api/blocks/{id}` → `{"ok": true}`

### `POST /api/blocks/{id}/finish`
„Fertig“ (auch früher). Block wird `done`, Ende = jetzt (falls früher). Antwort:
```json
{"block": { … }, "proposal": null}
```
Ist dadurch Zeit frei, kann `proposal` einen Vorschlag enthalten (z. B. nächsten Block vorziehen).

### `POST /api/blocks/{id}/longer`
```json
{"minutes": 30}
```
Antwort: Umplan-Vorschlag (wird **nicht** sofort angewendet):
```json
{
  "proposal": {
    "id": 7, "status": "offen", "date": "2026-12-03",
    "reason": "Projekte dauert 30 min länger, ich schiebe Essen und Freizeit nach hinten.",
    "changes": [
      {"op": "update", "block_id": 44, "before": {"start": "15:00", "end": "16:00"}, "after": {"start": "15:00", "end": "16:30"}},
      {"op": "update", "block_id": 45, "before": {"start": "16:00", "end": "16:30"}, "after": {"start": "16:30", "end": "17:00"}},
      {"op": "delete", "block_id": 46, "before": {"title": "Freizeit", "start": "17:00", "end": "17:30"}, "after": null},
      {"op": "create", "block_id": null, "before": null, "after": {"date": "2026-12-04", "start": "15:00", "end": "15:30", "title": "Freizeit", "category": "freizeit"}}
    ],
    "created": "2026-12-03T15:55:00+01:00",
    "source": "app"
  }
}
```

### Umplan-Vorschläge
- `GET /api/proposals?status=offen` → Liste von Vorschlägen (Format oben). `status`: `offen`, `angenommen`, `abgelehnt`.
- `POST /api/proposals/{id}/accept` → `{"ok": true, "blocks": [ …geänderte Blöcke… ]}`
- `POST /api/proposals/{id}/reject` → `{"ok": true}` (optional Body `{"comment": "lieber morgen"}`, Jimmy bekommt den Kommentar mit)

### Wochenvorlage
- `GET /api/template` → `{"mo": [{"start": "22:30", "end": "24:00", "title": "Schlafen", "category": "schlafen"}, …], "di": [ … ], …, "so": [ … ]}`
- `PUT /api/template` (ganzes Objekt wie oben) → gespeichert, gilt für noch nicht befüllte Tage.

---

## 4. Todos

Todo:
```json
{
  "id": 12, "text": "Lebenslauf für Airbus-Praktikum schreiben", "category": "schule",
  "priority": 1, "due": "2026-12-10", "done": false, "done_at": null,
  "postponed": 3, "source": "claude", "source_detail": "Chat Jimmy-Backend",
  "status": "aktiv", "reject_reason": null,
  "created": "2026-12-03T17:00:00+01:00", "updated": "2026-12-03T17:00:00+01:00"
}
```
`status`: `aktiv` oder `abgelehnt` (von Jimmy abgelehnt, nur zur Ansicht).

### `GET /api/todos`
Parameter (alle optional): `done=false|true`, `category=schule`, `status=aktiv|abgelehnt` (Standard `aktiv`). Sortierung: offen vor erledigt, dann Priorität, dann Fälligkeit.
```json
[ { …Todo… }, … ]
```

### `POST /api/todos`
```json
{"text": "…", "category": "projekte", "priority": 2, "due": null, "source": "app"}
```
- `source: "app"` (oder `jimmy`) → wird direkt angelegt.
- Jede andere Quelle (`claude`, `claude-laptop`, …) → **Jimmy prüft**, ob es wichtig genug ist und nur Lias es tun kann. Optional `source_detail` (z. B. Chat-Name).

Antwort `201` (angenommen) oder `200` (abgelehnt):
```json
{"accepted": true, "reason": "Frist und nur du kannst das.", "todo": { …Todo… }}
{"accepted": false, "reason": "Erledigt Claude selbst, kein Todo für dich.", "todo": { …Todo mit status abgelehnt… }}
```
Ohne API-Key wird alles angenommen (`reason`: „Prüfung aus, kein API-Key“).

### `PATCH /api/todos/{id}`
Felder: `text`, `category`, `priority`, `due`, `done`. Antwort: Todo.

### `POST /api/todos/{id}/done` → Todo (erledigt). `POST /api/todos/{id}/undone` → Todo.
### `POST /api/todos/{id}/postpone`
```json
{"due": "2026-12-05"}
```
`due` optional (Standard: morgen). Zähler `postponed` +1. Antwort: Todo.
### `DELETE /api/todos/{id}` → `{"ok": true}`

---

## 5. Schule

### `GET /api/school/timetable`
Aus `SecondBrain/02_Projekte/Schule/Stundenplan.md` (wird bei Änderung neu eingelesen). Zeiten der Stunden kommen aus den Einstellungen (`period_times`).
```json
{
  "stand": "Woche 09.–13.11.2026",
  "periods": [{"n": 1, "start": "07:45", "end": "08:30"}, …],
  "days": {
    "mo": [{"period": 1, "subject": "Mathe", "room": "A2.23", "teacher": "RTH"}, …],
    "di": [ … ], "mi": [ … ], "do": [ … ], "fr": [ … ]
  }
}
```

### `GET /api/school/day?date=2026-12-03`
Alle Stunden des Tages mit Vorbereitung, die jetzige Stunde und Hausaufgaben/KAs.
```json
{
  "date": "2026-12-03",
  "holiday": null,
  "current_period": 4,
  "lessons": [
    {"period": 1, "start": "07:45", "end": "08:30", "subject": "Bio", "room": "A2.03", "teacher": "SCH",
     "prep": {"text": "Letzte Stunde: Zellatmung …", "source": "jimmy", "updated": "…"}},
    …
  ],
  "homework_due": [ …Hausaufgaben… ],
  "exams_soon": [ …KAs in den nächsten 14 Tagen… ]
}
```
`holiday`: z. B. `"Weihnachtsferien"` oder `"Wochenende"`, dann `lessons: []`.

### Schulmanager (seit 2026-12-06, alles additiv)
Quelle: Cache `~/jimmy/data/schulmanager.json`, geschrieben vom Abholer `server/schulmanager_abholer.py` (Timer `jimmy-schulmanager.timer`, 06:05 und alle 2 h bis 20:05, nutzt Jarvis' Schulmanager-Login). Ohne Daten bleibt alles wie oben (Notizen, geschätzte `period_times`).
- `GET /api/school/timetable`: zusätzlich `source` (`notiz`|`schulmanager`), `schulmanager` (Status, s. u.), bei Schulmanager-Daten `week_start` und je Stunde `mark`, `note`, `original`, `date`. `periods` sind dann die echten Stundenzeiten.
- `GET /api/school/day`: Stunden sind die echten des Datums inkl. entfallener; je Stunde `mark` (`entfall`|`vertretung`|`ka`|`test`|null), `note` (Kommentar), `original` (`{subject, teacher, room}` vor der Änderung). Neu: `changes` (Stunden mit Entfall/Vertretung), `events` (Termine des Tages `{date, end_date, time, title, place}`), `schulmanager`.
- `GET /api/school/schulmanager` → `{"connected": false, "state": "nicht verbunden"|"verbunden"|"veraltet", "stand", "age_hours", "last_check", "last_ok", "error", "has_credentials", "parts": {...}, "changes": [{date, period, subject, mark, ...}], "events": [...]}` (Entfall/Vertretung 7 Tage, Termine 14 Tage).
- Hausaufgaben, Klassenarbeiten und Noten aus dem Schulmanager landen automatisch in den normalen Listen (`source: "schulmanager"`); abhaken geht wie gewohnt.
- Push-Art `schule` (`tags[1] = "schule"`): neue Entfall/Vertretung für heute/morgen, je Änderung einmal.
- Ferien/Feiertage (`holiday`) kommen dann aus dem Schulmanager. Hausaufgaben: Schulmanager liefert nur das Aufgabe-Datum, `due` ist die nächste Stunde des Fachs (geschätzt). `GET /api/school/grades` hat zusätzlich `schulmanager` (z. B. „nicht verfügbar …“, Noten sind für Schüler nicht freigeschaltet).

### Vorbereitung je Stunde
- `GET /api/school/prep?date=2026-12-03` → `[{"date": "2026-12-03", "period": 1, "subject": "Bio", "text": "…", "source": "jimmy", "updated": "…"}]`
- `PUT /api/school/prep` → Body `{"date": "2026-12-03", "period": 1, "subject": "Bio", "text": "…"}` → gespeicherter Eintrag.
Quelle: zunächst leer bzw. von Jimmy geschrieben, später Schulmanager/OneNote.

### Klassenarbeiten
Aus `Klassenarbeiten.md`, Themen und Bereitschaft werden in Jimmys Datenbank gespeichert.
- `GET /api/school/exams?upcoming=true`
```json
[{"id": 5, "date": "2026-12-07", "subject": "Physik", "days_left": 4,
  "topics": [{"text": "Elektrische Leistung", "ready": true}, {"text": "Wirkungsgrad", "ready": false}],
  "readiness": 50, "note": null}]
```
`readiness` (0–100) wird aus den Themen berechnet, wenn Themen da sind, sonst manuell.
- `PATCH /api/school/exams/{id}` → Body z. B. `{"topics": [{"text": "…", "ready": true}], "readiness": 60, "note": "…"}` → KA.
- `POST /api/school/exams` → `{"date": "2027-02-01", "subject": "Chemie"}` (eigene KA, falls nicht in der Notiz) → KA.

### Hausaufgaben
- `GET /api/school/homework?done=false` → `[{"id": 1, "subject": "Mathe", "text": "S. 52 Nr. 3", "due": "2026-12-04", "done": false, "created": "…"}]`
- `POST /api/school/homework` → `{"subject": "Mathe", "text": "S. 52 Nr. 3", "due": "2026-12-04"}`
- `PATCH /api/school/homework/{id}` → z. B. `{"done": true}`
- `DELETE /api/school/homework/{id}`

### Noten
- `GET /api/school/grades`
```json
{"grades": [{"id": 1, "subject": "Mathe", "grade": 2.3, "kind": "ka", "date": "2026-11-18", "note": null}],
 "averages": {"Mathe": 2.3}}
```
`kind`: `ka`, `test`, `muendlich`, `sonstiges`.
- `POST /api/school/grades` → `{"subject": "Mathe", "grade": 2.3, "kind": "ka", "date": "2026-11-18"}`
- `DELETE /api/school/grades/{id}`

### `POST /api/school/quiz`
Jimmy erstellt ein Quiz (braucht API-Key).
```json
{"subject": "Physik", "topic": "Elektrische Leistung", "exam_id": 5, "count": 5}
```
`topic`/`exam_id` optional. Antwort:
```json
{"subject": "Physik", "questions": [
  {"q": "Was ist die Einheit der Leistung?", "choices": ["Joule", "Watt", "Volt", "Ampere"], "answer": 1, "explain": "P = W/t, also J/s = Watt."},
  {"q": "Erkläre in eigenen Worten den Wirkungsgrad.", "choices": null, "answer": null, "explain": "Nutzen geteilt durch Aufwand …"}
]}
```
`answer` = Index in `choices` (bei offenen Fragen `null`, dann Musterlösung in `explain`).

### Klassenarbeit: Worum geht's (seit 2026-12-06)
In `GET /api/school/exams` hat jede KA zusätzlich `source` (`notiz`|`schulmanager`|`app`) und `brief_ready` (bool). Hat eine KA noch keine Themen, trägt Jimmy nach der ersten Übersicht seine Themen als `topics` ein (abhakbar wie sonst).

- `GET /api/school/exams/{id}/brief` (schnell, ohne KI-Aufruf)
```json
{"exam_id": 9, "subject": "Physik", "date": "2026-12-07", "days_left": 1,
 "status": "fertig",
 "brief": {
   "topics": [{"text": "Gleichmäßig beschleunigte Bewegung", "detail": "v = a·t, s = ½·a·t²", "sure": true}],
   "overview": "3–6 Sätze: worum es geht …",
   "key_points": ["a = Δv/Δt", "t-v-Diagramm lesen"],
   "questions": [{"q": "…", "choices": ["…", "…", "…", "…"], "answer": 2, "explain": "…"},
                 {"q": "Erkläre …", "choices": null, "answer": null, "explain": "Musterlösung …"}],
   "gaps": "Was im Material fehlt (oder leer)"},
 "generated": "2026-12-06T22:40:11", "error": null,
 "known_topics": ["…Themen/Hinweise aus App, Notiz, Schulmanager…"], "since": "2026-10-12",
 "sources": [{"id": "06_Schule/_OneNote/…/….md", "kind": "onenote", "title": "Mechanik: …", "date": "2026-11-30"}],
 "source_counts": {"onenote": 30, "merkzettel": 1, "unterlage": 5, "lernplan": 1, "notiz": 3}}
```
`status`: `fertig` | `veraltet` (Material hat sich geändert, alte `brief` wird weiter mitgeschickt) | `fehlt` | `laeuft` | `kein_key` | `kein_material`. `brief` ist `null`, solange nichts erzeugt wurde. `sure: false` = Thema nur vermutet. `questions` hat dasselbe Format wie das Quiz.
- `POST /api/school/exams/{id}/brief?refresh=false` → startet das Erzeugen im Hintergrund (ca. 30–90 s), Antwort wie GET mit `status: "laeuft"`; danach GET abfragen (z. B. alle 5 s). `refresh=true` erzwingt neu.
- Automatisch: Für KAs in den nächsten 14 Tagen erzeugt Jimmy die Übersicht selbst (06–22 Uhr), bei geändertem Material höchstens einmal am Tag neu.
- Quellen: `GET /api/school/source?id=<id aus sources>` → `{"id", "kind", "fach", "title", "date", "text", "truncated"}` (Text bis 40 000 Zeichen).
- Suche: `GET /api/school/search?q=Beschleunigung&fach=Physik&kind=onenote,merkzettel&limit=12` → `[{"id", "kind", "fach", "title", "date", "score", "snippet"}]`.
- Überblick: `GET /api/school/sources` → `{"documents": 630, "by_kind": {"onenote": 205, …}, "onenote_export": "2026-12-06T22:22:14"}`.

`kind` der Quellen: `notiz` (Schule.md, Klassenarbeiten.md, Stundenplan.md), `merkzettel` (Lias' Zusammenfassungen), `unterlage` (06_Schule/<Fach>), `lernplan`, `schuljahr` (Buchseiten-Zusammenfassungen aus dem Schuljahr-Ordner), `onenote` (Kursnotizbücher), `buch` (Schulbuch-Seiten). OneNote und Schuljahr-Ordner kommen über den Export am PC (`06_Schule/_werkzeug/schule-export.ps1`).

---

## 6. Mindmaps

Ein Knoten:
```json
{"id": "L12", "text": "Stand", "kind": "heading", "level": 2, "children": [ … ]}
```
`id` = Zeilennummer in der Notiz (`L12`), Wurzel `root`. `kind`: `root`, `heading`, `item`, `text`.

### `GET /api/mindmaps`
Liste der Notizen (aus dem `TREE`-Block in `Uebersicht.html`).
```json
[{"path": "02_Projekte/Jimmy/Jimmy.md", "title": "Jimmy", "group": "Projekte", "color": "#1c7ed6", "desc": "Neuer Assistent …"}, …]
```

### `GET /api/mindmaps/about-me`
„Alles über mich“: Wurzel „Lias“, Äste = Gruppen aus `TREE`, Blätter = Notizen.
```json
{"id": "root", "text": "Lias", "kind": "root", "children": [
  {"id": "g0", "text": "Über mich", "color": "#e8590c", "kind": "group", "children": [
    {"id": "g0n0", "text": "Profil", "kind": "note", "path": "01_Ueber-mich/Profil.md", "desc": "Wer Lias ist …", "children": []}
  ]}
]}
```

### `GET /api/mindmaps/note?path=02_Projekte/Jimmy/Jimmy.md`
Überschriften und Listen werden zu Ästen (Einrückung = Unterast).
```json
{"path": "02_Projekte/Jimmy/Jimmy.md", "version": "a3f9c0…", "tree": {"id": "root", "text": "Jimmy", "kind": "root", "children": [ … ]}}
```

### Bearbeiten (schreibt in die Notiz zurück)
`version` mitschicken; hat sich die Datei inzwischen geändert → `409` (neu laden).
- `PATCH /api/mindmaps/node` → `{"path": "…", "version": "a3f9c0…", "id": "L12", "text": "neuer Text"}`
- `POST /api/mindmaps/node` → `{"path": "…", "version": "…", "parent_id": "L12", "text": "neuer Unterast"}` (als letzter Unterpunkt)
- `DELETE /api/mindmaps/node` → `{"path": "…", "version": "…", "id": "L14"}` (mit Unterästen)
Antwort jeweils wie `GET /api/mindmaps/note` (neue `version`). Nur `.md`-Dateien im Second Brain, keine Keys/Tokens (sonst `400`).

---

## 7. Claude-Tab

Session:
```json
{
  "id": "6f0c2c1e-…", "device": "pc", "cwd": "C:\\Users\\liasm\\Desktop\\jimmy", "project": "jimmy",
  "status": "braucht_dich", "question": "Darf ich deploy.sh ausführen?",
  "last_prompt": "Bau das Backend …", "last_message": "…",
  "started": "…", "updated": "2026-12-03T17:20:00+01:00",
  "reply": {"id": 4, "status": "wartet", "text": "Ja, mach", "result": null}
}
```
`status`: `laeuft`, `fertig`, `braucht_dich`, `beendet`. `reply.status`: `wartet` (Melder hat sie noch nicht abgeholt), `laeuft`, `fertig`, `fehler`.

### `GET /api/claude/overview`
Alles für den Tab in einem Aufruf.
```json
{
  "needs_you": [ …Sessions mit status braucht_dich… ],
  "running": [ … ],
  "done": [ …fertig der letzten 24 h… ],
  "costs": {"today_usd": 0.42, "month_usd": 12.80, "budget_usd": 100.0},
  "pro_usage": {"five_hour_pct": null, "week_pct": null, "resets_at": null, "updated": null}
}
```
`pro_usage`-Felder sind `null`, wenn nicht verfügbar.

### `GET /api/claude/sessions?status=braucht_dich&limit=50` → Liste von Sessions
### `GET /api/claude/sessions/{id}` → Session
### `POST /api/claude/sessions/{id}/reply`
```json
{"text": "Ja, mach weiter"}
```
Antwort `202`: `{"reply": {"id": 4, "status": "wartet", "text": "Ja, mach weiter", "result": null}}`
Der Melder am PC/Laptop holt die Antwort ab und führt `claude --resume <id> -p "<text>"` im Ordner der Session aus.

### `POST /api/claude/sessions/{id}/dismiss` → Status auf `beendet` (aus der Liste nehmen).

### `GET /api/claude/costs`
Eigener Zähler (alle Jimmy-API-Aufrufe).
```json
{"today_usd": 0.42, "month_usd": 12.8, "budget_usd": 100.0,
 "days": [{"date": "2026-12-01", "usd": 3.1}, …],
 "by_purpose": {"chat": 10.2, "todo_check": 0.3, "quiz": 1.1, "push": 1.2}}
```

### Melder-Endpunkte (nur Melder-Token, nicht für die App)
- `POST /api/melder/event` → `{"session_id": "…", "device": "pc", "cwd": "…", "event": "Stop|Notification|UserPromptSubmit|SessionStart|SessionEnd", "message": "…", "prompt": "…", "last_message": "…"}`
- `GET /api/melder/replies?device=pc` → `[{"id": 4, "session_id": "…", "cwd": "…", "text": "…"}]` (setzt sie auf `laeuft`)
- `POST /api/melder/replies/{id}/result` → `{"ok": true, "output": "…"}`
- `PUT /api/melder/usage` → `{"five_hour_pct": 41, "week_pct": 63, "resets_at": "…"}` (optional)
- `POST /api/todos` mit `source: "claude"` (Claude-Chats tragen so Todos ein)

---

## 8. Chat mit Jimmy

### `POST /api/chat` (Server-Sent Events)
Request (Header `Accept: text/event-stream`):
```json
{"message": "Was steht heute an?", "conversation_id": null, "mode": "text", "client": null}
```
- `conversation_id`: `null` = aktuelles Hauptgespräch (wird angelegt, falls keins da).
- `mode`: `text` oder `sprache` (Sprache: Jimmy antwortet kürzer, ohne Markdown, damit die App es vorlesen kann. Spracherkennung und Vorlesen macht die App selbst oder über `/api/stt` und `/api/tts`, der Chat bekommt nur Text).
- `client` (optional, seit 2026-12-07, max. 20 Zeichen): welche App fragt, z. B. `ios`, `web`, `quest`. Bei `quest` bekommt Jimmy einen Quest-Kontext (seit Stufe 2, 2026-12-07): locker und menschlich, sehr kurz, erst ein kurzer Satz, dann Werkzeuge, Aufträge kurz bestätigen („Okay, mach ich.“), Modelle erst aus der Bibliothek (`modell_suchen`, falls vorhanden), sonst `modell_bauen`, Szene per `szene_steuern`, Gesten kurz erklären können (Text: `QUEST_CONTEXT` in `server/jimmy/brain.py`).

Antwort `200`, `Content-Type: text/event-stream`. Ereignisse (je `event:` + `data:` als JSON):
```
event: start
data: {"conversation_id": 2}

event: delta
data: {"text": "Heute hast du "}

event: tool
data: {"name": "tagesplan_lesen", "status": "start", "label": "Schaue in deinen Tagesplan"}

event: tool
data: {"name": "tagesplan_lesen", "status": "fertig", "label": "Schaue in deinen Tagesplan"}

event: proposal
data: { …Umplan-Vorschlag wie in Abschnitt 3… }

event: modell
data: {"id": 7, "name": "Flugzeug", "teile": 34}

event: szene
data: {"aktion": "zerlegen", "modell_id": 7}

event: done
data: {"message_id": 119, "user_message_id": 118, "cost_usd": 0.031, "input_tokens": 5210, "output_tokens": 240, "cache_read_tokens": 4800}

event: error
data: {"detail": "Kein API-Key: Lias muss ANTHROPIC_API_KEY in ~/jimmy/jimmy.env eintragen."}
```
Alle 15 s kommt ein Kommentar `: ping` (Verbindung halten). Nach `done` oder `error` ist der Stream zu.

Neue Events (seit 2026-12-07, für die Quest-App; andere Apps ignorieren unbekannte Events):
- `modell` `{id, name, teile}` – nach `modell_bauen` oder `modell_laden`. Die Quest holt `GET /api/models/{id}` und stellt das Modell vor Lias.
- `szene` `{aktion, modell_id?, modus?, inhalt?}` – `aktion`: `zerlegen` (Explosionsansicht), `zusammensetzen`, `wegraeumen` (ein Modell; ohne `modell_id` das zuletzt gezeigte), `alles_wegraeumen`; seit Stufe 2 außerdem:
  - `physik` mit `modus`: `normal`, `mond`, `mars`, `jupiter`, `schwerelos`, `zeitlupe` → `{"aktion": "physik", "modus": "mond"}` (Quest blendet weich über + HUD-Hinweis)
  - `fenster` mit `inhalt`: `tag` (Tagesplan), `todos`, `wetter` → `{"aktion": "fenster", "inhalt": "tag"}` (nur auf ausdrücklichen Befehl; Lias zeichnet dann ein Rechteck an die Wand, Daten holt die Quest aus `/api/day`, `/api/todos`, `/api/weather`)
  - `wuerfel` → `{"aktion": "wuerfel"}` (Würfel zu Lias herbeirufen; ohne `modell_id`)
Beide kommen direkt nach dem `tool`-Event mit `status: "fertig"` des jeweiligen Werkzeugs.

Werkzeuge für 3D (Jimmy wählt sie selbst, in allen Apps verfügbar; Modelle landen im Regal, Abschnitt 14):

| Werkzeug | Eingabe | Wirkung |
|---|---|---|
| `modell_bauen` | `{beschreibung, name?}` | Claude erzeugt Modell-JSON v1 (strukturierte Ausgabe, effort medium), Server prüft/klemmt, speichert (`source: "jimmy"`), Event `modell`. Kosten im Zähler als `purpose: "modell"`. Dauert ca. 10–60 s. |
| `modelle_lesen` | `{}` | Regal (neueste 50) |
| `modell_laden` | `{id?}` oder `{name?}` | Modell aus dem Regal → Event `modell` (Name: erst genau, dann „enthält“, neuestes) |
| `szene_steuern` | `{aktion, modell_id?, modus?, inhalt?}` | Event `szene` (`physik` braucht `modus`, `fenster` braucht `inhalt`, sonst Werkzeug-Fehler) |

Labels (`tool`-Event): „Baue ein 3D-Modell“, „Schaue ins Regal“, „Hole ein Modell“, „Bewege die 3D-Szene“.

### `GET /api/chat/conversations`
```json
[{"id": 2, "title": "Heute", "created": "…", "updated": "…", "message_count": 14}]
```
### `POST /api/chat/conversations` → neues Gespräch `{"id": 3, …}`
### `GET /api/chat/conversations/{id}/messages?before=118&limit=50`
```json
[{"id": 117, "role": "user", "text": "…", "created": "…"},
 {"id": 118, "role": "assistant", "text": "…", "tools": ["tagesplan_lesen"], "created": "…"}]
```
### `DELETE /api/chat/conversations/{id}` → `{"ok": true}`

---

## 9. Standort

Die App schickt Positionen (z. B. bei deutlicher Änderung) und Regionen-Ereignisse (CLCircularRegion).

### `POST /api/location`
```json
{"points": [{"lat": 47.61, "lon": 7.66, "accuracy": 12, "ts": "2026-12-03T17:31:00+01:00", "speed": 1.2}]}
```
→ `{"ok": true, "stored": 1}`

### `POST /api/location/region`
```json
{"region": "gym", "event": "exit", "ts": "2026-12-03T17:45:00+01:00"}
```
`event`: `enter` / `exit`. Antwort: `{"ok": true, "proposal": null | { …Umplan-Vorschlag… }}` (z. B. Gym früher verlassen → Vorschlag + Push).

### `GET /api/location/latest` → `{"lat": …, "lon": …, "accuracy": …, "ts": "…", "region": "zuhause"}`
### `GET /api/location/regions` / `PUT /api/location/regions`
```json
[{"name": "zuhause", "lat": 47.61, "lon": 7.66, "radius_m": 100},
 {"name": "schule", "lat": …, "lon": …, "radius_m": 150},
 {"name": "gym", "lat": …, "lon": …, "radius_m": 80}]
```
Die App überwacht diese Regionen (iOS max. 20).

---

## 10. Push (ntfy)

Push läuft über ntfy (`https://ntfy.sh`), Thema mit zufälligem, geheimem Namen. Die App abonniert das Thema (z. B. JSON-Stream `GET {server}/{topic}/json` oder WebSocket `wss://ntfy.sh/{topic}/ws`, im Hintergrund alternativ über die ntfy-App).

### `GET /api/push`
```json
{"server": "https://ntfy.sh", "topic": "jimmy-k3J9x…", "subscribe_url": "https://ntfy.sh/jimmy-k3J9x…", "ws_url": "wss://ntfy.sh/jimmy-k3J9x…/ws"}
```
### `POST /api/push/rotate` → neues Thema (gleiches Format), altes geht nicht mehr.
### `POST /api/push/test` → `{"ok": true}` (schickt „Test von Jimmy“).

Eine ntfy-Nachricht von Jimmy:
```json
{"topic": "jimmy-…", "title": "Block-Wechsel", "message": "Jetzt: Projekte bis 17:30", "tags": ["jimmy", "block"],
 "click": "jimmy://tag/2026-12-03", "actions": [{"action": "view", "label": "Öffnen", "url": "jimmy://proposal/7"}]}
```
Deep-Links (`click`/`actions[].url`): `jimmy://tag/{date}`, `jimmy://proposal/{id}`, `jimmy://todo/{id}`, `jimmy://schule/{date}/{period}`, `jimmy://claude/{session_id}`, `jimmy://chat`. Keine Tokens in Push-Nachrichten.

Push-Arten (`tags[1]`): `briefing`, `block`, `prep`, `todo`, `claude`, `proposal`, `test`.

### `GET /api/notifications?limit=50`
Verlauf aller gesendeten Pushes (auch für einen In-App-Verlauf):
```json
[{"id": 9, "kind": "block", "title": "Block-Wechsel", "message": "…", "click": "jimmy://tag/2026-12-03", "created": "…"}]
```

---

## 11. Einstellungen

### `GET /api/settings`
```json
{
  "morning_briefing_time": "06:30",
  "quiet_hours": {"from": "22:00", "to": "06:00"},
  "push": {"briefing": true, "block": true, "prep": true, "todo": true, "claude": true, "proposal": true},
  "prep_minutes_before": 10,
  "period_times": [{"n": 1, "start": "07:45", "end": "08:30"}, …],
  "budget_usd": 100.0,
  "todo_reminder_after_postpones": 3
}
```
### `PATCH /api/settings`
Nur geänderte Felder (verschachtelte Objekte werden zusammengeführt). Antwort: ganze Einstellungen.
Reine App-Sachen (Neigen = Licht, Vibration) speichert die App selbst.

---

## 12. Sprachausgabe (ElevenLabs, sonst Microsoft Edge)

Jimmys Stimme. Erst ElevenLabs; wenn dort kein Key, Konto gesperrt/Zahlung/Kontingent, Tageslimit oder ein Fehler → kostenlose Microsoft-Edge-Neural-Stimme (Python-Paket `edge-tts`, kein Key nötig). `503` nur, wenn beides nicht geht.

ElevenLabs-Key nur am Pi in `~/jimmy/jimmy.env` (`ELEVENLABS_API_KEY`, legt Lias selbst ab). Optional: `ELEVENLABS_VOICE_ID` (Standard „George“, mehrsprachig), `ELEVENLABS_MODEL` (Standard `eleven_flash_v2_5`, schnellstes mehrsprachiges; Qualität: `eleven_multilingual_v2`), `ELEVENLABS_MAX_CHARS` (pro Aufruf, gilt für beide Stimmen, Standard 1500, längerer Text wird am Satzende gekürzt), `ELEVENLABS_DAY_CHARS` (pro Tag, nur ElevenLabs, Standard 30000), `ELEVENLABS_USD_PER_1K` (Schätzung für den Kostenzähler, Standard 0,10).
Edge: `JIMMY_EDGE_VOICE` (Standard `de-DE-ConradNeural`), `JIMMY_EDGE_DAY_CHARS` (Missbrauchsschutz, Standard 300000). Edge zählt nicht ins ElevenLabs-Tageslimit (eigener Zähler `purpose: "tts_edge"`, 0 $).

### `GET /api/tts/status`
```json
{"available": true, "engine": "edge", "elevenlabs_available": false, "edge_available": true,
 "edge_voice": "de-DE-ConradNeural", "reason": "Kein ELEVENLABS_API_KEY", "edge_reason": null,
 "max_chars": 1500, "chars_today": 820, "chars_day_limit": 30000, "edge_chars_today": 300, "edge_chars_day_limit": 300000}
```
- `available`: irgendeine Server-Stimme geht. `engine`: was `POST /api/tts` ohne `engine` gerade benutzen würde (`elevenlabs`, `edge` oder `null`).
- `reason`: warum ElevenLabs nicht geht (oder `null`), `edge_reason` dito für Edge (Edge wird nach einem Fehler 2 min ausgesetzt).

### `POST /api/tts`
```json
{"text": "Heute hast du um vier Gym.", "voice": null, "engine": null}
```
- `engine`: `null`/`"auto"` = ElevenLabs, sonst Edge. `"edge"` = nur Edge. `"elevenlabs"` = nur ElevenLabs (kein Ausweichen, alte Fehlercodes).
- `voice`: ElevenLabs-Stimmen-ID, oder eine Edge-Stimme wie `de-DE-KatjaNeural` (wird dann nur für Edge benutzt).

Antwort `200`, `Content-Type: audio/mpeg` (gestreamt; ElevenLabs MP3 44,1 kHz 128 kbit/s, Edge MP3 24 kHz 48 kbit/s mono), Header `X-Jimmy-Voice: elevenlabs|edge`. Fehler: `400` leerer Text / ungültige Stimme oder engine, `429` beide Tageslimits erreicht, `503` keine Server-Stimme (Apps nehmen dann ihre lokale Stimme), bei `engine:"elevenlabs"` zusätzlich `502` ElevenLabs-Fehler. Jeder Aufruf landet im Kostenzähler (`purpose: "tts"` bzw. `"tts_edge"`, Zeichen in `input`).

---

## 13. Spracherkennung (Deepgram, seit 2026-12-07)

Key: Env `DEEPGRAM_API_KEY`, sonst Datei `JIMMY_DEEPGRAM_KEY_FILE` (Standard `~/jarvis/secrets/deepgram.key`, gleiche wie Jarvis). Wird nur zur Laufzeit gelesen, nie ausgegeben. Optional: `JIMMY_DEEPGRAM_MODEL` (Standard `nova-3`), `JIMMY_DEEPGRAM_LANGUAGE` (Standard `de`), `JIMMY_DEEPGRAM_USD_PER_MIN` (Schätzung, Standard 0,0077).

### `GET /api/stt/status`
```json
{"available": true, "reason": null, "model": "nova-3", "language": "de", "max_bytes": 10485760}
```

### `POST /api/stt`
Body = rohes Audio, `Content-Type`: `audio/webm`, `audio/ogg`, `audio/wav`, `audio/mp4` (auch `audio/mpeg`, `audio/x-m4a`, `audio/aac`, `audio/flac`; Parameter wie `;codecs=opus` erlaubt). Max. 10 MB.
```json
{"text": "Bau mir ein kleines Flugzeug.", "dauer_ms": 2140, "verarbeitung_ms": 610}
```
`dauer_ms` = Länge des Audios, `verarbeitung_ms` = Zeit bei Deepgram. Deepgram: `model=nova-3`, `language=de`, `smart_format`, `punctuate`. Leerer `text` = nichts verstanden.
Fehler: `400` kein/zu kurzes Audio, `413` zu groß, `415` falscher Content-Type, `503` kein Key oder Deepgram lehnt Key/Konto ab, `502` Deepgram-Fehler/nicht erreichbar. Kostenzähler: `purpose: "stt"`, `input` = Audio-ms.

### `WS /api/stt/live` (Live-Spracherkennung, Vollduplex, seit 2026-12-07)
WebSocket-Proxy zu Deepgram live. URL über den Funnel: `wss://jarvis-pi.tailbbb2af.ts.net/jimmy/api/stt/live` (lokal `ws://127.0.0.1:8795/api/stt/live`). Deepgram-Parameter (fest): `model=nova-3`, `language=de`, `encoding=linear16`, `sample_rate=<rate>`, `channels=1`, `interim_results`, `endpointing=300`, `utterance_end_ms=1000`, `vad_events`, `smart_format`, `punctuate`. Der Key bleibt am Pi.

Client → Server:
1. Erste Nachricht (Text, innerhalb 10 s): `{"typ": "start", "token": "jmy_…", "rate": 16000}` – `token` = Geräte-Token wie beim Bearer-Header (ohne Token geht auch das Session-Cookie der alten PWA, dann nur vom eigenen Origin). `rate` optional (Standard 16000; erlaubt 8000, 16000, 22050, 24000, 32000, 44100, 48000).
2. Danach Binär-Frames: PCM16 little endian, mono, `rate` Hz, 20–100 ms je Frame (max. 256 KB).
3. `{"typ": "stop"}` beendet: Server schickt Deepgram `CloseStream`, liefert die letzten Ergebnisse und schließt (Code 1000).

Server → Client (Text-JSON):
```
{"typ": "bereit"}                                              Deepgram verbunden, Audio schicken
{"typ": "spricht"}                                             Deepgram hört Sprache (SpeechStarted) – für Barge-in
{"typ": "teil", "text": "Flugzeug", "gesamt": "Bau mir ein Flugzeug"}   Zwischenstand (interim) des aktuellen Stücks; gesamt = ganze Äußerung bisher
{"typ": "satz", "text": "Bau mir ein", "gesamt": "Bau mir ein"}         Stück ist final (is_final)
{"typ": "ende", "text": "Bau mir ein Flugzeug."}               Äußerung fertig (speech_final oder UtteranceEnd), ganzer Text → an /api/chat
{"typ": "fehler", "msg": "Nicht angemeldet"}                   danach wird meist geschlossen
```
`ende` kommt pro Äußerung genau einmal (nur wenn Text da ist), auch beim Schließen für einen angefangenen Satz. Fehler: `Nicht angemeldet` (Close-Code 4401), falsche Start-Nachricht/`rate` (1008), `Keine Spracherkennung: Deepgram-Key fehlt am Pi.` / `Deepgram lehnt ab (401) …` / `Deepgram nicht erreichbar` (1011), `Zeitlimit (30 min), bitte neu verbinden`. Der Server schickt Deepgram alle 4 s ohne Audio ein `KeepAlive`, die Verbindung darf also Pausen haben. Kostenzähler wie oben (`purpose: "stt"`, Audio-ms aus den gesendeten Bytes).
Beispiel (Browser):
```js
const ws = new WebSocket('wss://jarvis-pi.tailbbb2af.ts.net/jimmy/api/stt/live');
ws.onopen = () => ws.send(JSON.stringify({ typ: 'start', token, rate: 16000 }));
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.typ === 'ende') frageJimmy(m.text); };
// AudioWorklet liefert Int16Array → ws.send(pcm.buffer)
```

---

## 14. 3D-Modelle (Regal, für die Quest-App, seit 2026-12-07)

### Modell-JSON v1
Einheiten Meter, y nach oben, das Modell steht auf y=0, Mitte bei x=z=0 (der Server richtet jedes Modell beim Speichern so aus). Winkel in Grad, Euler XYZ (three.js-Reihenfolge `XYZ`). Flache Teile-Liste, max. 80 Teile.
```json
{ "version": 1, "name": "Flugzeug", "beschreibung": "kurz", "groesse": 0.4,
  "teile": [
    { "name": "Rumpf", "gruppe": "Rumpf", "form": "zylinder", "pos": [0,0.1,0], "rot": [0,0,90],
      "radius": 0.04, "hoehe": 0.4, "farbe": "#d0d4dc", "material": "metall", "explosion": [0,0,0] }
  ] }
```

| Feld | Typ | Regel (Server prüft/klemmt) |
|---|---|---|
| `version` | Zahl | immer `1` (Server setzt) |
| `name` | Text | max. 60 Zeichen, Standard „Modell“ |
| `beschreibung` | Text | max. 300 Zeichen, Standard leer |
| `groesse` | Zahl | größte Ausdehnung, die die Quest beim Hinstellen anpeilt; 0,05–2, Standard 0,3 |
| `teile[]` | Liste | 1–80 gültige Teile (mehr werden abgeschnitten); ungültige Teile fliegen raus; keins übrig → Fehler |
| `teile[].name` | Text | max. 40, Standard „Teil N“ |
| `teile[].gruppe` | Text | max. 40, Standard = `name` (zum gemeinsamen Zerlegen/Einfärben) |
| `teile[].form` | Text | `box`, `zylinder`, `kegel`, `kugel`, `torus`, `kapsel`, `extrusion` – andere → Teil fliegt raus |
| `teile[].pos` | [x,y,z] | Mittelpunkt des Teils, je −10…10 m, Standard [0,0,0] |
| `teile[].rot` | [x,y,z] | Grad, je −360…360, Standard [0,0,0] |
| `teile[].farbe` | Text | `#rrggbb` (auch `#rgb`, wird erweitert, kleingeschrieben), sonst `#b0b4bc` |
| `teile[].material` | Text | `matt`, `glanz`, `metall`, `glas`, `leuchtend`, `gummi`, sonst `matt` |
| `teile[].explosion` | [x,y,z] | optional, Richtung fürs Zerlegen (sonst Mitte → Teil), je −10…10 |

Maße je Form (Meter, je 0,001–10, fehlend → Standard 0,05; die Form-Mitte liegt im Ursprung wie bei three.js):

| Form | Felder | Ausrichtung |
|---|---|---|
| `box` | `groesse: [b, h, t]` | b = x, h = y, t = z |
| `zylinder` | `radius`, `hoehe` (Std. 0,1), `radius_oben?` (0–10, für Kegelstumpf) | Achse y |
| `kegel` | `radius`, `hoehe` (Std. 0,1) | Achse y, Spitze oben |
| `kugel` | `radius` | – |
| `torus` | `radius` (Ring), `rohr` (Dicke, max. = radius, Std. radius/4) | liegt in der XY-Ebene, Achse z |
| `kapsel` | `radius`, `hoehe` (= gesamt, mind. 2 × radius) | Achse y |
| `extrusion` | `punkte: [[x,y], …]` (3–64, je −10…10; ungültige Punkte fliegen raus, < 3 → Teil fliegt raus), `tiefe` (Std. 0,02) | Umriss in XY, entlang z extrudiert, zentriert |

Unbekannte Felder werden entfernt, nicht benötigte Maße der Form ebenso.

### `GET /api/models` → Regal, neueste zuerst
```json
[{"id": 7, "name": "Flugzeug", "beschreibung": "Kleines Propellerflugzeug", "teile": 34, "created": "…", "updated": "…"}]
```
### `GET /api/models/{id}`
```json
{"id": 7, "name": "Flugzeug", "beschreibung": "…", "created": "…", "updated": "…", "modell": { …Modell-JSON v1… }}
```
### `POST /api/models` Body = Modell-JSON → `201` `{id, name, beschreibung, teile, created, updated}` (geprüft wie beim Werkzeug; `400` wenn unbrauchbar)
### `PATCH /api/models/{id}` `{"name": "Mein Flieger"}` → wie Listeneintrag (Name auch im Modell-JSON)
### `DELETE /api/models/{id}` → `{"ok": true}` (`404` wenn unbekannt)

### Modell-Bibliothek (fertige GLB-Modelle, seit 2026-12-07)
60 fertige Modelle (Raumfahrt, Planeten, Atom/Moleküle, Elektromotor, Getriebe, Organe, Flugzeuge, Fahrzeuge, Tiere, Werkzeuge, Möbel) aus Quellen mit freier Lizenz (CC0, CC BY, NASA Public Domain) bzw. eigene prozedurale Modelle. Dateien am Pi in `~/jimmy/data/modelle/` (`<id>.glb` + `katalog.json`), nicht im Git; Skripte, Katalog und `LIZENZEN.md` in `server/modelle-quellen/`. GLBs enthalten nur Kern-glTF 2.0 (keine Draco/Meshopt/WebP/Basisu, Texturen PNG/JPG eingebettet), max. ~6 MB. Einheiten der GLBs sind **nicht** einheitlich (Originalmaßstab der Quelle) → die Quest skaliert auf `skala_m`.

#### `GET /api/models/library` → Liste (nur Einträge, deren Datei da ist)
```json
[{"id": "saturn_v", "name": "Saturn-V-Rakete", "kategorie": "Raumfahrt",
  "schlagworte_de": ["rakete", "mondrakete"], "schlagworte_en": ["rocket", "saturn v"],
  "lizenz": "Public Domain (NASA, frei und ohne Copyright)", "autor": "NASA",
  "quelle_url": "https://github.com/nasa/NASA-3D-Resources/tree/master/…", "groesse": 731992, "teile": 22,
  "skala_m": 0.7, "datei": "saturn_v.glb"}]
```
| Feld | Bedeutung |
|---|---|
| `id` | `[a-z0-9_]`, zugleich Dateiname |
| `groesse` | Dateigröße in Bytes |
| `teile` | Anzahl Knoten mit Mesh (zum Zerlegen; `1` = nicht zerlegbar) |
| `skala_m` | sinnvolle größte Ausdehnung beim Hinstellen (Meter) |
| `lizenz`, `autor`, `quelle_url` | Namensnennung – bei CC BY in der Quest beim Modell anzeigen |

#### `GET /api/models/library/{id}.glb` → GLB (`model/gltf-binary`, `Cache-Control: private, max-age=604800`, ETag)
Nur ids aus dem Katalog (`404` sonst, keine Pfade). Auth wie alle App-Endpunkte (Bearer/Session).

#### Werkzeug `modell_suchen(suchbegriff)` + SSE-Event `modell_glb`
Jimmy sucht zuerst in der Bibliothek (unscharf, Deutsch/Englisch, Tippfehler, Teilwörter wie „Motor“ → Elektromotor) und nimmt nur ohne Treffer `modell_bauen`. Bei Treffer kommt im Chat-Stream (wie `modell`):
```
event: modell_glb
data: {"id": "elektromotor", "name": "Elektromotor (Gleichstrom)", "url": "models/library/elektromotor.glb",
       "lizenz": "CC0 1.0", "autor": "Jimmy-Projekt (prozedural, glbbau.py)", "skala_m": 0.4, "teile": 20}
```
`url` ist relativ zu `/api/` (wie die anderen Endpunkte, also `…/jimmy/api/models/library/elektromotor.glb`). Die Quest lädt das GLB mit Token, skaliert auf `skala_m`, stellt es vor Lias (Hologramm-Look, greifbar, Physik) und zerlegt bei `teile > 1` nach Mesh-Knoten.

---

## 15. Quest-Debug-Log (seit 2026-12-07)

### `POST /api/quest/log` (auch ohne Token)
```json
{"entries": [{"t": 1765124000000, "lvl": "error", "msg": "WebXR-Session abgebrochen", "data": {"code": 3}}],
 "session": "a1b2c3", "ua": "Mozilla/5.0 … OculusBrowser/…"}
```
- `t` = ms seit 1970 (Gerätezeit), `lvl` = `debug|info|warn|error` (sonst `info`), `msg` max. 2000 Zeichen, `data` beliebiges JSON (max. ~8000 Zeichen, sonst gekürzt als Text). Max. 200 Einträge und 64 KB pro Aufruf (`413`), Rate-Limit 60 Aufrufe/min pro IP und 300/min insgesamt (`429` mit `Retry-After`).
- Mit gültigem Token/Session bekommt jeder Eintrag `auth: true` und `device` (Gerätename), sonst `auth: false`. Der Server ergänzt `ts` (Serverzeit).
- Antwort: `{"ok": true, "saved": 1}`. Datei am Pi: `~/jimmy/data/quest-log.jsonl` (eine JSON-Zeile pro Eintrag, rotiert bei 2 MB → `quest-log.jsonl.1`). Mitlesen: `tail -f ~/jimmy/data/quest-log.jsonl`.

### `GET /api/quest/log?n=200` (mit Token) → letzte `n` Einträge (1–2000), älteste zuerst
```json
[{"ts": "2026-12-07T17:30:00+01:00", "t": 1765124000000, "lvl": "error", "msg": "…", "session": "a1b2c3", "ua": "…", "auth": false}]
```

---

## 16. Quest-App ausliefern

- Die Quest-App (`quest/`, vite) liegt gebaut am Pi in `~/jimmy/quest/dist` (Server: `config.QUEST_DIST`, Env `JIMMY_QUEST_DIST`). Öffentlich: `https://jarvis-pi.tailbbb2af.ts.net/jimmy/quest/`.
- `GET/HEAD /quest/{pfad}`: Datei aus dem dist (kein Ausbruch aus dem Ordner), sonst `index.html` (SPA). Ohne Build → `503 {"detail": "Quest-App nicht gebaut"}`. `/quest` ohne Schrägstrich → `308` auf `quest/` (relativ, passt hinter dem Funnel-Präfix `/jimmy`).
- `index.html`, `sw.js`, `manifest.webmanifest`: `Cache-Control: no-cache`; `assets/…`: `public, max-age=31536000, immutable`; `sw.js` mit `Service-Worker-Allowed: ./`; `.wasm` als `application/wasm`.
- Aufspielen: `./deploy.sh` nimmt `quest/dist` mit, wenn gebaut (`BUILD_QUEST=1 ./deploy.sh` baut vorher). Nur die Quest-App: `tar -czf - -C quest/dist . | ssh … 'mkdir -p ~/jimmy/quest && cd ~/jimmy/quest && rm -rf dist && mkdir dist && tar -xzf - -C dist'`.
- Login wie die Web-App: Einmal-Code (`cd ~/jimmy/server && .venv/bin/python einmalcode.py`) → `POST /api/pair {code, device_name: "Quest 3", platform: "quest"}`.

---

## 17. Zimmer (Tablet-Panel + Quest-App, seit 2026-12-07)

### Raummodell
Meter, y oben, Ursprung = Raumecke am Boden (`"ursprung": "ecke_boden"`), x/z im Raum positiv. Datei am Pi: `~/jimmy/data/room.json`; fehlt sie, liefert der Server ein Platzhalter-Jugendzimmer (4 × 2,5 × 3,5 m: Bett, Schreibtisch mit 2 Monitoren, Tastatur, PC, Regal, Fenster, Tür, Bambu P2S auf Tisch, 3 Hue-Lichter, Fire TV).
```json
{ "version": 1, "name": "Zimmer", "groesse": [4.0, 2.5, 3.5], "ursprung": "ecke_boden",
  "items": [
    { "id": "licht_decke", "name": "Deckenlicht", "typ": "licht", "pos": [2.0, 2.5, 1.75], "rot": [0, 0, 0],
      "teile": [ { "name": "Leuchte", "form": "zylinder", "radius": 0.22, "hoehe": 0.06, "pos": [0, -0.03, 0], "…": "…" } ],
      "geraet": { "art": "hue", "ref": "Decke" } }
  ],
  "scan": { "source": "quest", "mesh": "…", "planes": [{ "label": "wall" }], "frame": {} },
  "anchors": [] }
```

| Feld | Regel (Server prüft/klemmt) |
|---|---|
| `groesse` | [b, h, t] = x, y, z, je 0,5–30 m |
| `items[]` | max. 150; ungültige fliegen raus |
| `items[].id` | `[a-z0-9_-]{1,40}`, sonst aus dem Namen; doppelte bekommen `_2`, `_3` … |
| `items[].typ` | `licht`, `drucker`, `monitor`, `tastatur`, `tv`, `moebel`, `wand` (sonst `moebel`) |
| `items[].pos` / `rot` | Bezugspunkt des Items im Raum (meist Mitte unten), je −30…30 m; Grad Euler XYZ |
| `items[].teile` | Teile genau wie Modell-JSON v1 (Abschnitt 14), aber **relativ zum Item und nicht neu ausgerichtet**; max. 80, darf leer sein |
| `items[].model_id` | optional, Verweis auf `/api/models/{id}` (statt/zusätzlich zu `teile`) |
| `items[].glb` | optional, Pfad in der künftigen Bibliothek `~/jimmy/data/modelle/` (`…/name.glb`, kein `..`) |
| `items[].geraet` | `{"art": "hue|bambu|pc|openrgb|firetv", "ref": "…"}` oder `null`. Hue-`ref` = Licht-ID oder Lichtname an der Bridge |
| `scan`, `anchors` | optional, Objekt bzw. Liste, werden unverändert gespeichert (Raum-Abgleich der Quest: local-floor → Raum-Frame); zusammen max. 5 MB. Der volle Raum-Scan der Quest gehört nach `PUT /api/room/scan` (unten). |

### `GET /api/room` → Raummodell
Seit 2026-12-07 zusätzlich `scan_info` (nur lesen, wird bei `PUT /api/room` ignoriert): `null` ohne Raum-Scan, sonst
```json
"scan_info": { "erfasst": "2026-12-07T23:30:00Z", "empfangen": "2026-12-07 23:31:02", "geraet": "Quest 3",
  "frame": "local-floor", "ebenen": 9, "meshes": 14, "punkte": 48211, "dreiecke": 90112,
  "labels": { "wall": 5, "table": 2, "floor": 1, "couch": 1 }, "groesse": 2481233 }
```

### Raum-Scan der Quest: `PUT /api/room/scan` / `GET /api/room/scan`
Die Quest schickt ihr Raum-Mesh + Ebenen (WebXR `mesh-detection`/`plane-detection`) mit semantischen Labels, damit Jimmy das Zimmer kennt. Datei am Pi: `~/jimmy/data/room-scan.json` (chmod 600, ein Scan, der neue ersetzt den alten). Koordinaten im WebXR-Frame `local-floor` (Meter, y oben), nicht im Raum-Frame oben; zum Umrechnen dient `anker`.
```json
{ "version": 1, "frame": "local-floor", "erfasst": "2026-12-07T23:30:00Z", "geraet": "Quest 3",
  "ebenen": [{ "id": "p1", "label": "table", "orientierung": "horizontal",
               "pose": { "p": [0.1, 0.74, -0.5], "q": [0, 0, 0, 1] }, "polygon": [[-0.4, -0.3], [0.4, -0.3], [0.4, 0.3]] }],
  "meshes": [{ "id": "m1", "label": "table", "pose": { "p": [0, 0, 0], "q": [0, 0, 0, 1] },
               "positionen": "<base64 Float32 x,y,z …>", "indizes": "<base64 Uint32, Dreiecke>" }],
  "anker": { "boden_y": 0, "hinweis": "…" } }
```
Body bis 20 MB, darf mit `Content-Encoding: gzip` kommen (entpackt ebenfalls max. 20 MB). Prüfung (`400` mit Grund, sonst nichts gespeichert):
- `version` = 1; `ebenen`/`meshes` Listen (je max. 500, nicht beide leer); `id` je `[A-Za-z0-9_.:-]{1,64}` (fehlt sie: `p1`/`m1` …), keine doppelten.
- `label` kurzer Text, wird klein geschrieben und auf `a-z 0-9 _ -` und Leerzeichen gekürzt (max. 40, leer → `unbekannt`), z. B. `table`, `wall`, `floor`, `ceiling`, `couch`, `door frame`, `global mesh`.
- `pose.p` 3 Zahlen (±100 m), `pose.q` 4 Zahlen, Einheits-Quaternion; `polygon` 3–1000 Punkte `[x,z]` (Ebenen-lokal).
- `positionen` gültiges base64, Vielfaches von 12 Bytes, alle Werte endlich und ±100 m, max. 12 MB je Mesh; `indizes` gültiges base64 Uint32, Anzahl durch 3 teilbar, jeder Index < Punktzahl, max. 16 MB je Mesh. Byte-Reihenfolge little endian (wie JS-TypedArrays).
- `frame` (max. 30 Zeichen, Standard `local-floor`), `erfasst` (max. 40), `geraet` (max. 60) optional; `anker` Objekt; unbekannte Zusatzfelder (z. B. `tiefenpunkte`) bleiben erhalten, zusammen mit `anker` max. 3 MB.

Antwort `200`:
```json
{ "ok": true, "groesse": 2481233, "ebenen": 9, "meshes": 14, "punkte": 48211, "dreiecke": 90112, "labels": { "wall": 5, "table": 2 } }
```
Fehler: `400` kaputt (z. B. `{"detail": "meshes[0].indizes: Index ausserhalb der Punkte"}`), `413` zu groß, `415` anderes Content-Encoding als gzip.
`GET /api/room/scan` → der gespeicherte Scan (geprüftes JSON wie oben, plus `empfangen`, `punkte`, `dreiecke`), `404` wenn noch keiner da ist.

### `PUT /api/room` Body = ganzes Raummodell → gespeichertes (geprüftes) Modell; `400` wenn kaputt (z. B. `items` keine Liste)

### `GET /api/room/devices`
```json
[{ "id": "licht_decke", "art": "hue", "name": "Deckenlicht", "typ": "licht", "online": false,
   "zustand": {}, "aktionen": ["umschalten", "an", "aus", "helligkeit"] }]
```
`zustand` (wenn verbunden): `{"an": true, "helligkeit": 0–100, "farbe": "#rrggbb"?, "erreichbar": true}`. Aktionen je Art: hue/openrgb `umschalten, an, aus, helligkeit`; bambu (Kammerlicht)/firetv `umschalten, an, aus`; pc (Monitore) `aus`.

### `POST /api/room/devices/{id}/action` `{"aktion": "umschalten|an|aus|helligkeit", "wert": 0–100}`
→ `{"ok": true, "zustand": {…}}` oder `{"ok": false, "detail": "nicht verbunden"}` (beides HTTP 200). `404` Gerät unbekannt, `400` Aktion geht bei diesem Gerät nicht.
Verbunden ist bisher nur Hue. bambu (LAN-MQTT mit Zugangscode), pc (Befehl an die Windows-App), openrgb (OpenRGB-SDK am PC, Port 6742), firetv (ADB) sind vorbereitet und melden „nicht verbunden“.

### Hue (Bridge API v1, lokal)
- `POST /api/room/hue/pair` → `{"ok": true, "detail": "Gekoppelt"}` oder `{"ok": false, "detail": "Knopf an der Bridge drücken und nochmal"}` / „Keine Hue-Bridge gefunden …“. Bridge: Env `JIMMY_HUE_BRIDGE`, sonst `hue.json`, sonst `discovery.meethue.com`. Der Benutzername landet in `~/jimmy/data/hue.json` (chmod 600) und wird nie ausgegeben.
- `GET /api/room/hue/lights` → `{"ok": true, "lights": [{"id": "1", "name": "Decke", "typ": "Extended color light", "zustand": {…}}]}`, ohne Kopplung `{"ok": false, "detail": "nicht verbunden", "lights": []}`.

---

## 18. Wetter (seit 2026-12-07)

### `GET /api/weather`
Open-Meteo (gratis, kein Key), feste gerundete Koordinaten Lörrach (47.61, 7.66), 20 min Cache. Bei Fehler: letzte Daten mit `"veraltet": true`, ohne Daten `{"ok": false, "ort": "Lörrach", "detail": "…"}` (immer HTTP 200).
```json
{ "ok": true, "ort": "Lörrach", "stand": "2026-12-07T23:10:00+01:00", "veraltet": false,
  "jetzt": { "temp": 4, "code": 3, "text": "Bedeckt", "icon": "wolke" },
  "heute": { "datum": "2026-12-07", "min": -1, "max": 7, "regen_prozent": 80, "code": 61, "text": "Leichter Regen", "icon": "regen" },
  "morgen": { "…": "wie heute" },
  "stunden": [ { "zeit": "23:00", "datum": "2026-12-07", "temp": 4, "regen_prozent": 30, "code": 3, "text": "Bedeckt", "icon": "wolke" } ] }
```
`stunden` = 12 Einträge ab der laufenden Stunde. Temperaturen gerundet (°C). `icon`: `sonne`, `mond`, `sonne_wolke`, `mond_wolke`, `wolke`, `nebel`, `niesel`, `regen`, `schauer`, `schnee`, `gewitter` (Tag/Nacht nur bei `jetzt` und `stunden`). `text` = deutscher Text zum WMO-Code.

---

## 19. Tablet-Panel: Übersicht (seit 2026-12-07)

### `GET /api/panel/summary`
Alles für den Weck-Bildschirm in einem Request. Fällt ein Teil aus, ist nur dieses Feld `null`.
```json
{ "stand": "2026-12-07T23:10:00+01:00",
  "wetter": { "ok": true, "veraltet": false, "temp": 4, "code": 3, "text": "Bedeckt", "icon": "wolke", "min": -1, "max": 7, "regen_prozent": 80 },
  "hausaufgaben": { "faellig": [{ "id": 3, "subject": "Mathe", "text": "S. 12 Nr. 3", "due": "2026-12-08" }], "ohne_datum": 1 },
  "block": { "aktuell": { "id": 5, "date": "2026-12-07", "start": "22:30", "end": "24:00", "title": "Schlafen", "category": "schlafen", "minuten_uebrig": 50 },
             "naechster": { "id": 9, "date": "2026-12-08", "start": "07:45", "end": "13:00", "title": "Schule", "category": "schule" } },
  "schulstunde": { "aktuell": null, "naechste": { "date": "2026-12-08", "period": 1, "subject": "Mathe", "room": "R12", "start": "07:45", "end": "08:30", "mark": null } },
  "klassenarbeit": { "id": 4, "date": "2026-12-10", "subject": "Physik", "tage": 3, "readiness": 40 },
  "nachrichten": { "briefe_ungelesen": [{ "id": 2559698, "titel": "…", "datum": "2026-10-22" }], "benachrichtigungen_neu": 0,
                   "termine": [{ "date": "2026-12-08", "end_date": "2026-12-08", "time": "19:00", "title": "Elternabend", "place": null }], "stand": "…" },
  "claude": { "anzahl": 1, "fragen": [{ "id": "abc", "titel": "jimmy", "frage": "Soll ich deployen?" }] },
  "schlaf": { "heute": [{ "start": "00:00", "ende": "06:30" }, { "start": "22:30", "ende": "24:00" }], "morgen": [ … ],
              "nacht": { "von": "2026-12-07T22:30", "bis": "2026-12-08T06:30" } } }
```
- `hausaufgaben.faellig`: offen und fällig bis Ende morgen (nur mit Datum); `ohne_datum` = Anzahl offener ohne Datum.
- `block.naechster`: nächster Block heute, sonst der erste (Nicht-Schlaf-)Block morgen. `schulstunde.naechste`: sucht bis 14 Tage voraus (Entfall zählt nicht).
- `nachrichten`: `null`, wenn der Schulmanager nicht verbunden ist. `briefe_ungelesen`/`benachrichtigungen_neu` kommen aus dem Mitschnitt der Schulmanager-Startseite (Abholer, nur lesend) und sind `null`, wenn sie beim letzten Abholen nicht dabei waren. `termine` = nächste 7 Tage.
- `claude`: Sessions mit Status `braucht_dich` (max. 5 Fragen, je max. 140 Zeichen).
- `schlaf.nacht`: die laufende Nacht (wenn gerade im Morgen-Schlafblock) oder die kommende (Abendblock heute bis Ende Morgenblock morgen); `null`, wenn es heute keinen Abend-Schlafblock gibt.
