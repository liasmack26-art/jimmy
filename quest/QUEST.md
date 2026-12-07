# Jimmy auf der Quest 3

**Link:** https://jarvis-pi.tailbbb2af.ts.net/jimmy/quest/

## 1. Loslegen (einmalig)
1. Auf der Quest den **Browser** öffnen → Link oben eingeben.
2. **Als App installieren:** im Browser-Menü (⋮) → „App installieren“ / „Zur Startseite“. Danach liegt Jimmy in der App-Bibliothek.
3. **Koppeln:** Einmal-Code holen → eingeben → „Koppeln“.
   - Code am Pi: `cd ~/jimmy/server && .venv/bin/python einmalcode.py` (15 Min. gültig)
   - Ist die Jimmy-Web-App im selben Quest-Browser schon gekoppelt, wird das genommen – kein Code nötig.
4. **„Jimmy starten“** → Mikro erlauben → Mixed Reality startet (Passthrough).

## 2. Bedienung
| Was | Hände | Controller | Ohne Brille |
|---|---|---|---|
| Sprechen | Daumen + **Mittel**finger halten, loslassen = senden | **A** oder **X** halten | Leertaste halten |
| Greifen | Daumen + **Zeige**finger (nah dran oder mit Strahl zielen) | Trigger oder Griff | – |
| Werfen | greifen, schwungvoll loslassen | genauso | – |
| Größer/kleiner | mit **beiden** Händen greifen und auseinanderziehen | beide Controller | – |
| Zerlegen / Zusammensetzen | 2× kurz aufs Modell pinchen, oder Menü | **B** oder **Y** | – |
| Menü (Zerlegen, Regal, Würfel, Weg) | **linke Handfläche** zu dir drehen, mit rechtem Zeigefinger antippen | **Stick drücken**, mit Strahl + Trigger | – |
| Beenden | Quest-Taste (Menü) | Quest-Taste | – |

## 3. Was Jimmy kann (Beispielsätze)
- „Bau mir ein Flugzeug.“ / „Bau mir einen Motor mit Kolben.“ → Modell erscheint vor dir (auf dem Tisch, wenn einer da ist)
- „Zerleg das Modell.“ / „Setz es wieder zusammen.“
- „Zeig mir mein Regal.“ / „Lade das Flugzeug.“
- „Räum das weg.“ / „Räum alles weg.“
- Alles andere wie sonst auch: „Was steht heute an?“
- Unter der Kugel steht als Untertitel, was erkannt wurde und was Jimmy sagt.

## 4. Wenn was nicht geht (Debug)
- Link mit **`?debug=1`** öffnen → Log-Fenster (am Bildschirm und in der Brille links).
- Alle Fehler landen auch am Pi: `tail -f ~/jimmy/data/quest-log.jsonl` (auch ohne Kopplung).
- „Bitte neu koppeln“ → Gerät wurde gelöscht/Token ungültig → neuen Einmal-Code holen.

## 5. Entwickeln & Testen
```
cd quest
npm install
npm run dev          # http://localhost:5173 (API geht über den Pi)
npm test             # Unit-Tests: Modell, Explosion, Gesten, SSE, Physik
npm run build        # → quest/dist
npm run e2e          # Emulator-Test (IWER Quest 3) mit Playwright gegen einen Ersatz-Server
```
- **Emulator im Browser:** `…/quest/?emu=1` (IWER Quest 3, wird nur dann geladen).
- e2e gegen den echten Pi: `JIMMY_BASIS=https://jarvis-pi.tailbbb2af.ts.net/jimmy JIMMY_TOKEN=… JIMMY_MODELL_ID=3 npm run e2e` (`JIMMY_SAGE="…"` = ein echter Chat-Aufruf, kostet Cent). Kein Playwright-Browser? `JIMMY_CHROME=<Pfad zu chrome-headless-shell.exe>`.
- Selbsttest in der Konsole: `__jimmy.status()`, `__jimmy.ladeModell(json)`, `__jimmy.zerlegen()`, `__jimmy.zusammensetzen()`, `__jimmy.sage("…")`, `__jimmy.regal()`.

**Deploy (nur die Quest-App):**
```
cd quest && npm run build
tar -czf - -C dist . | ssh -i ~/.ssh/id_ed25519_jarvispi lias25@jarvis-pi 'mkdir -p ~/jimmy/quest && cd ~/jimmy/quest && rm -rf dist && mkdir dist && tar -xzf - -C dist'
```
Oder alles zusammen: `BUILD_QUEST=1 ./deploy.sh`.

## 6. Aufbau (für später)
`src/main.js` Start/Koppeln/Sprache · `szene.js` XR, Greifen, Zerlegen, Menüs · `physik.js` Rapier + Zimmer-Kollider · `kugel.js` Glas-Kugel + Untertitel · `modell.js` Modell-JSON v1 · `eingabe.js`/`gesten.js` Hände & Controller · `api.js`/`sse.js`/`log.js` Netz · `audio.js` Mikro + Wiedergabe.
