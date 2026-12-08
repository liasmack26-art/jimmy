# Jimmy Tablet-Panel (Fire HD 10)

Link: **https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/**

Wand-/Bett-Panel im Querformat (1280x800 CSS-px, DPR 1.5) für das Fire HD 10 (2017, Android 5.1) in der eigenen Hülle `../tablet-app/` (Chromium-WebView 84, `window.JimmyPanel`).

## Was es kann (Stand 2026-12-08, Neubau)
Vier Seiten, Wischen oder Tab-Leiste unten (Glaspille mit gleitendem Indikator):
1. **Jimmy**: CSS-Kugel antippen = sprechen (Ende per Stille, nochmal tippen = fertig) → `/api/stt` → `/api/chat` (SSE, `mode: sprache`, `client: tablet`) → Antwort anzeigen + `/api/tts` vorlesen. Schalter „Hey Jimmy“ (Standard an, nachts automatisch aus), roter Punkt oben rechts = Mikro offen.
2. **Tag**: ganzer Wachtag als Zeitachse ohne Scrollen (Blöcke in Kategoriefarbe, Jetzt-Linie), rechts Jetzt mit Ring + nächste Blöcke + Schulstunden. Umschalter Heute/Morgen.
3. **Todo + Mindmaps**: Todos mit Kategorie-Filter (Kreis = abhaken, nochmal = zurück); radiale Mindmap „Alles über mich“, Ast antippen klappt auf (Akkordeon), Notiz antippen öffnet sie als eigene Mindmap.
4. **Zimmer**: 3D-Raum aus `GET /api/room` (three.js r162, WebGL), Finger drehen, zwei Finger zoomen, Gerät antippen (im Raum oder Liste rechts) → Glas-Kärtchen mit Schalten/Helligkeit über `/api/room/devices/{id}/action`, „nicht verbunden“ wird angezeigt. Ohne Server-Raum: eingebauter Platzhalter.

**Standby**: 3 min ohne Berührung → große ruhige Uhr + Datum + Wetter, Helligkeit 0,15, Uhr wandert alle 3 min (Einbrennen). Antippen → **Weck-Ansicht** (Uhr, Wetter, Als Nächstes inkl. „morgen 1. Std …“ und KA, Hausaufgaben bis morgen, Schulmanager-Briefe/Termine, wartende Claude-Fragen mit Ja/Nein/Später). Daten aus `GET /api/panel/summary`, bei 404 aus Einzel-Endpunkten.
**Nacht**: läuft `schlaf.nacht` aus der Übersicht (Rückfall: Schlafen-Block) und 5 min keine Berührung → `wakeAt(Ende der Nacht)` + `screenOff()`. Morgens nach dem Wecken/Entsperren (`onJimmyPanel('resume')`) kommt die Weck-Ansicht. Nachts Helligkeit 0,35, Hey Jimmy aus.
**Akku**: Warnung oben rechts, wenn ≤ 30 % und nicht am Laden.

## Entscheidungen (2026-12-08, beim Neubau, Lias schlief)
- Sprache: ein Weg für Antippen und „Hey Jimmy“: ScriptProcessor (PCM) + Energie-Schwelle mit Grundrauschen, WAV 16 kHz an `/api/stt` (statt MediaRecorder): 0,35 s Vorlauf, Ende per Stille. Hey Jimmy: nur Segmente 0,55–3 s, max. 1 Anfrage je 4 s und **max. 40 pro Stunde** (Deepgram-Kosten bei TV/Musik), Erkennung per Regex (hey/hi/hallo + jimmy/jimmie/…). Rest ≥ 2 Wörter = sofort Befehl, sonst Ton + zuhören.
- Glas ohne backdrop-filter **einfarbig** (`--g` je Kategorie vorgemischt), Rand oben/innen als unscharfe-lose Inset-Schatten, Innenverlauf nur als kleines `:after` unten. Grund (am Gerät gemessen): Die WebView rastert in Software auf einem Thread; Verläufe, große Unschärfe-Schatten und runde `overflow:hidden`-Clips kosteten 200–350 ms pro Seitenwechsel. Einfarbige Flächen = Vollfarb-Kacheln, fast gratis.
- Seiten sind dauerhaft eigene Ebenen (`will-change: transform`) und bleiben **sichtbar** außerhalb des Bildschirms (Sichtbar-Schalten zwang zum Neu-Rastern: ~200 ms → ~30 ms je Wechsel). Wischen: eigener Touch-Handler, Achsen-Sperre, Gummiband, Einrasten als CSS-Übergang mit leichtem Überschwingen.
- Mindmap wird als SVG-`<img>` gezeichnet (einmal als Bitmap gerastert), im DOM nur unsichtbare Trefferkreise.
- Zimmer: kein Render-Loop (nur bei Berührung/Ausrollen/Daten), Pixel-Ratio 1, Lambert, 2 Lichter, Geräte alle 20 s nur solange die Seite offen ist.
- Fels-Hintergrund einmal per Canvas berechnet und als JPEG im localStorage gemerkt.
- Build: `cssTarget: chrome61`, weil die Fire-WebView 84 keine 8-stelligen Hex-Farben (`#rrggbbaa`) kann (Verläufe fielen komplett weg). `check-syntax.mjs` prüft das jetzt, und `.at(` nur noch ohne `this.` (three.js hat `Ray.at()`).
- Aufspielen nur des Tablet-Teils (nicht `deploy.sh`), weil andere Chats gerade am Server arbeiten: siehe unten.

## Koppeln (am Tablet)
1. Einmal-Code am Pi erzeugen (PowerShell am PC):
   `ssh -i ~/.ssh/id_ed25519_jarvispi lias25@jarvis-pi "cd ~/jimmy/server && .venv/bin/python einmalcode.py"` (gilt 15 min)
2. Link in der WebView-Hülle öffnen, Code tippen, „Koppeln“. Gerät heißt „Fire-Tablet“ (platform `android`), Token im localStorage der Hülle.
3. Abmelden: in der Jimmy-App unter Geräte löschen → Panel zeigt beim nächsten 401 wieder die Kopplung.
Ein `?token=` in der URL wird absichtlich nicht benutzt (nur aus der Adresse entfernt).

## Entwickeln
- Plain TypeScript + Vite: `index.html`, `src/main.ts` (Start, Kopplung, Minutentakt), `api.ts`, `data.ts` (Laden alle 60 s, Übersicht alle 2 min), `pager.ts`, `voice.ts`, `day.ts`, `todo.ts`, `room.ts`, `standby.ts`, `bg.ts`, `util.ts`, `style.css`.
- `npm run build` → `dist/` (Ziel chrome84/es2019) + `check-syntax.mjs`.
- Nur Tablet aufspielen (Git Bash, Projektordner):
  `tar -czf - -C tablet/dist . | ssh -i ~/.ssh/id_ed25519_jarvispi lias25@jarvis-pi 'cd ~/jimmy/tablet && rm -rf dist.new && mkdir dist.new && tar -xzf - -C dist.new && rm -rf dist && mv dist.new dist'`
  (oder alles: `BUILD_TABLET=1 ./deploy.sh`, spielt aber auch Server + App auf und startet den Dienst neu).
- Am Gerät: `tablet-app/tools/cdp-forward.sh`, dann `node tablet-app/tools/cdp.mjs "location.reload()"`. Screenshot `adb -s 192.168.1.129:5555 exec-out screencap -p > x.png`.
- Leistung messen: CDP-Tracing (`ProxyImpl::ScheduledActionDraw`, `RasterTask`) um einen Tab-Wechsel; Ziel < 60 ms Raster pro Wechsel.
