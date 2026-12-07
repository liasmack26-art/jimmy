# Jimmy Tablet-Panel (Fire HD 10)

Link: **https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/**

Wand-/Bett-Panel im Querformat (1280x800 CSS-px) für das Fire HD 10 (2017, Android 5.1, Chromium-WebView 84).
Seite 1: Uhr, laufender Block mit Fortschritt + nächste Blöcke, Schule (jetzt/danach, Entfall/Vertretung, nächste KA mit Countdown), offene Todos (Kreis antippen = abhaken, nochmal = zurück). Seite 2 (nach links wischen): Platzhalter „Zimmer".
Daten alle 60 s, Uhr jede Minute. Kugel oben rechts wird orange, wenn der Pi nicht erreichbar ist. 22:30–6:00 dunkelt die Seite ab.

## Koppeln (am Tablet)
1. Einmal-Code am Pi erzeugen (PowerShell am PC):
   `ssh -i ~/.ssh/id_ed25519_jarvispi lias25@jarvis-pi "cd ~/jimmy/server && .venv/bin/python einmalcode.py"` (gilt 15 min)
2. Link in der WebView-Hülle öffnen, Code auf dem Tastenfeld tippen, „Koppeln".
   Gerät heißt „Fire-Tablet" (platform `android`), Token liegt im localStorage der Hülle.
3. Abmelden/sperren: in der Jimmy-App unter Geräte löschen → Panel zeigt wieder die Kopplung.
Ein `?token=` in der URL wird absichtlich nicht benutzt (nur aus der Adresse entfernt).

## Entwickeln
- Plain TypeScript + Vite: `index.html`, `src/main.ts`, `src/style.css`. Kein WebGL, kein `backdrop-filter`, keine Dauer-Animationen.
- `npm run build` baut nach `dist/` (Ziel chrome84/es2019) und prüft danach mit `check-syntax.mjs`, dass nichts Neueres als ES2019 / Chrome 84 drin ist (z. B. `inset`, `:is`, `aspect-ratio`, `replaceAll`).
- Aufspielen: `BUILD_TABLET=1 ./deploy.sh` (Git Bash). Server liefert `~/jimmy/tablet/dist` unter `/tablet/` aus.
- Screenshot: `node e2e/shot.mjs <ordner>` (Kopplung). Mit `JIMMY_TEST_TOKEN=…` auch das Panel, mit `JIMMY_FAKE_TIME=2026-12-08T10:20:00+01:00` zu anderer Uhrzeit. Test-Gerät danach in der App/am Pi löschen.
