# Jimmy auf der Quest 3 (Stufe 2: Hologramm-Labor)

**Link:** https://jarvis-pi.tailbbb2af.ts.net/jimmy/quest/ · Debug: `…/quest/?debug=1`

> Stand 2026-12-08: alles im Emulator getestet (IWER + Playwright, 43/43). **Auf der echten Quest noch nicht getestet** – Punkte mit ⚠ zuerst ausprobieren.

## 1. Loslegen
1. Quest-Browser → Link öffnen → Menü (⋮) → „App installieren“.
2. **Koppeln:** Einmal-Code eingeben (am Pi: `cd ~/jimmy/server && .venv/bin/python einmalcode.py`). Ist die Jimmy-Web-App im selben Browser gekoppelt, geht's ohne Code.
3. **„Jimmy starten“** (Knopf wird aktiv, sobald alles geladen ist) → Mikro erlauben → Mixed Reality.
4. Kein Raummodell? Jimmy startet **einmal** selbst den Raum-Scan (nach ~3 s) ⚠. Sonst zeigt ein HUD-Hinweis, was zu tun ist.

## 2. Gesten (Hände haben Vorrang, kein Handflächen-Menü mehr)
| Was | Hände | Controller |
|---|---|---|
| Greifen | Daumen + Zeigefinger **direkt am Objekt** (≤ 4 cm) | Trigger/Griff, mit Strahl |
| Fallen lassen / werfen | loslassen / mit Schwung loslassen | genauso |
| Größer/kleiner + drehen | **beide** Hände pinchen dasselbe Objekt, ziehen/drehen (kleine Bewegungen/Zittern ändern nichts) | – |
| Zerlegen | beide Hände am Modell schnell auseinanderreißen (Würfel wird dabei nur größer) | B / Y |
| Einzelteil nehmen | zerlegtes Modell: Teil mit Pinch greifen, verschieben, loslassen = bleibt schweben | – |
| Zusammensetzen | je ein Teil in jede Hand, Hände zusammenführen (alle Teile fliegen zurück) | B / Y |
| Knüllen → Papierkugel | beide Hände pinchen + zusammendrücken | – |
| Löschen | Papierkugel in den **Mülleimer** werfen (Punkte!) oder über die Schulter werfen | – |
| Heranholen (Force-Pull) | Arm ausstrecken, **Handfläche** ≥ 0,4 s zum ruhenden Objekt (≥ 40 cm weg); angekommen → Pinch = in der Hand ⚠ | – |
| Würfel/letztes Modell rufen | Handfläche nach oben, dann Faust | – |
| Mit Jimmy reden | Daumen + **Mittel**finger (Gespräch bleibt offen) | A / X halten |
| Menü | aufs **linke Handgelenk** schauen + mit rechtem Zeigefinger tippen ⚠ | linker Stick drücken |
Fingerringe an Daumen/Zeige/Mittel zeigen, was gerade erkannt wird. Mülleimer: mit Pinch am Rand verschieben.

## 3. Uhr-Menü (einziges Menü)
Seiten **System** (Ring/Kugel, Lautstärke, Raum neu scannen, Debug) · **Physik** (Normal, Mond, Mars, Jupiter, Schwerelos, Zeitlupe) · **Regal** (Modell-Bibliothek + eigenes Regal) · **Raum** (was erkannt ist). Wischen = Seite wechseln, Arm wegdrehen = zu.

## 4. Was Jimmy kann (Beispielsätze)
- „Zeig mir ein Atom.“ (Bibliothek, GLB) / „Bau mir ein Flugzeug.“ (eigenes Modell)
- „Zerleg das.“ / „Setz es zusammen.“ / „Räum das weg.“ / „Gib mir den Würfel.“
- „Mondschwerkraft.“ / „Zeitlupe.“ / „Normale Schwerkraft.“ → kurzer HUD-Hinweis
- „Häng mir den Tagesplan an die Wand.“ (auch Todos, Wetter) → mit dem Zeigefinger ein Rechteck an die Wand zeichnen (oder mit Pinch in die Luft). Rahmen = verschieben, Ecke = Größe, mit beiden Händen zusammenknüllen = weg. Bleibt beim nächsten Start an der Stelle ⚠ (local-floor kann pro Sitzung leicht verrutschen).
- Gespräch endet nach 20 s Stille oder mit „Danke Jimmy“. Dazwischenreden geht (Jimmy hört sofort auf).

## 5. Look
Gehalten/schwebend = Hologramm (eisblau, Scanlines), abgelegt = materialisiert sich und wird massiv. Jarvis-Ring am Sichtfeldrand beim Reden (Standard), alternativ die Kugel (Uhr-Menü → System, wird gemerkt).

## 6. Debug
- `?debug=1` → Log am Bildschirm + Tafel in der Brille (oder Uhr-Menü → Debug).
- Alles landet am Pi: `tail -f ~/jimmy/data/quest-log.jsonl`. Raum-Scan: `GET /api/room/scan`.

## 7. Entwickeln & Testen
```
cd quest && npm install
npm run dev     # http://localhost:5173 (API über den Pi)
npm test        # Unit-Tests (Hände, Physik, Raum, Look, UI, Gespräch …)
npm run build   # → quest/dist
npm run e2e     # IWER-Emulator + Playwright gegen e2e/mockserver.mjs, Bilder in e2e/bilder/
```
Kein Playwright-Browser? `JIMMY_CHROME=<Pfad zu chrome-headless-shell.exe>`. Gegen den echten Pi: `JIMMY_BASIS=https://…/jimmy JIMMY_TOKEN=… npm run e2e`.
Konsole: `__jimmy.status()`, `ladeModell(json)`, `ladeGlb(url|ArrayBuffer, info)`, `zerlegen()`, `zusammensetzen()`, `physik('mond')`, `fenster('tag')`, `anzeige('kugel')`, `sage('…')`, `haende({folge,ms})`, `raum({ebenen})` (Details: `STUFE2-BERICHTE.md` Abschnitt F).

**Deploy:** `BUILD_QUEST=1 ./deploy.sh` (im Repo-Hauptordner).

## 8. Aufbau
`main.js` Start/Koppeln/Chat/Gespräch · `szene.js` XR-Schleife + Verdrahtung · `eingabe.js` XR-Hände/Controller · `objekte.js` Würfel/Modelle/GLB/Papierkugel · `wandfenster.js` · `hand/` Gesten · `look/` Hologramm, Ring, Klang · `ui/` Uhr-Menü, Fenster, Müll, Knüllen · `physik.js`/`raum.js`/`tiefe.js` · `gespraech.js`/`sprecher.js`/`audio.js` · `kugel.js`.
