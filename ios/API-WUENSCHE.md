# Wünsche der iPhone-App an die API

Stand 2026-12-03. Die App baut schon mit den Annahmen unten, nichts davon ist Pflicht.

1. **Entfall / Vertretung im Stundenplan.** Die App zeigt Marken, wenn es sie gibt:
   `lessons[].mark` (in `GET /api/school/day`) und `days.*[].mark` (in `GET /api/school/timetable`),
   Werte `entfall`, `vertretung`, `ka`, `test`. Fehlt das Feld, wird nichts markiert.
2. **Chat-Ereignis `proposal`.** Die App nimmt beides: `data` ist direkt der Vorschlag oder `{"proposal": {...}}`.
3. **Regionen-Namen.** Die App speichert genau `zuhause`, `schule`, `gym` (Radius 100 / 150 / 80 m) über `PUT /api/location/regions`.
4. **Push-Tags.** Die App lädt nach einem Push den passenden Tab neu, wenn `tags[1]` einer von `briefing`, `block`, `prep`, `todo`, `claude`, `proposal` ist.
5. **`DELETE /api/mindmaps/node` mit JSON-Body** wird so geschickt wie in API.md beschrieben.
6. **Pro-Usage.** Der Ring zeigt `week_pct` (sonst `five_hour_pct`); die weiße Zeitmarke kommt aus `resets_at` (Woche = 7 Tage).
7. Schön wäre in `GET /api/claude/overview` pro Session ein Feld `reply` auch bei `running`, damit „Antwort läuft“ angezeigt wird (wird schon ausgewertet, falls da).
