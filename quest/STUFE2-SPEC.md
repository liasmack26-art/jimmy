# Stufe 2 – gemeinsame Schnittstellen (für alle Unteraufträge, Stand 2026-12-07 23:20)

Auftrag: `quest/AUFTRAG-STUFE2.md` (Entscheidungen von Lias, gilt immer). Bestehender Code: `quest/src/*` (Stufe 1).
Sprache überall Deutsch (Bezeichner, Kommentare, Logs). Stil wie Stufe 1: ES-Module, three 0.187, Rapier compat 0.21, keine neuen schweren Abhängigkeiten ohne Grund.

## Ursachen aus dem Quest-Log (Test 2026-12-07 20:44, echte Quest 3)
1. **Fern-Greifen per Hand-Strahl** löst ohne Absicht aus (`fern: true` direkt beim Sessionstart). Die zweite Hand greift ebenfalls per Strahl mit → `zweiHaende: true` → Zwei-Hand-Skalieren mit einer Hand, deren Strahl wackelt → **Würfel bewegt sich/skaliert von selbst**. → Hände greifen nur **nah** (Pinch-Punkt ≤ ~4 cm von der Oberfläche/Greifbox). Ferne Objekte holt man per Force-Pull (offene Hand ausstrecken). Controller behalten den Strahl.
2. Viele `Greifen` ohne `Loslassen`, Greifen/Loslassen im selben 100-ms-Takt → **Pinch flackert** (keine Hysterese/Haltezeit).
3. `Physik: Zimmer aktualisiert` alle ~170 ms (133 Kollider) und `Ersatz-Boden` an/aus → **Kollider werden ständig neu gebaut**, der Würfel fällt in der Lücke durch den Tisch. → Raum-Kollider nur bei echter Änderung (lastChangedTime + Geometrie-Hash), neue erst hinzufügen, dann alte entfernen, Ersatz-Boden mit Hysterese.

## Ordnerstruktur (neue Dateien, jeder Unterauftrag nur in seinen Dateien!)
| Bereich | Dateien | Unterauftrag |
|---|---|---|
| Hände/Gesten (reine Logik) | `src/hand/filter.js`, `pinch.js`, `gesten.js`, `zweihand.js`, `wurf.js`, `greifen.js`, `uhr.js` + `test/hand-*.test.js` | B |
| Physik + Raum | `src/physik.js` (neu schreiben), `src/raum.js`, `src/tiefe.js` + `test/physik*.test.js`, `test/raum*.test.js`, `PLAN-OBJEKTE.md` | C |
| Hologramm-Look | `src/look/holo.js`, `materialisieren.js`, `ring.js`, `fingerringe.js`, `partikel.js`, `schatten.js`, `klang.js`, `hudtext.js` + `test/look-*.test.js` | D1 |
| Hologramm-Bedienteile | `src/ui/uhrmenue.js`, `fenster.js`, `muell.js`, `knuellen.js` + `test/ui-*.test.js` | D2 |
| Sprache Vollduplex | `src/gespraech.js`, `src/audio.js` (erweitern), `public/pcm-worklet.js` + `test/gespraech*.test.js` | E |
| Server | `server/jimmy/*.py`, `server/tests/*`, `API.md`, `server/selftest.sh` | A1 (Raum/STT-live/Szene-Werkzeuge), A2 (Modell-Bibliothek) |
| Zusammenbau | `src/szene.js`, `src/main.js`, `src/eingabe.js`, `src/kugel.js` (bleibt), `e2e/*`, `QUEST.md` | F (danach) |

`szene.js`/`main.js` fasst in Phase 1 **niemand** an. Jeder Unterauftrag liefert Module mit klarer API + Unit-Tests (`node --test`, ohne Browser; Three läuft in Node ohne Renderer). Am Ende jedes Moduls kurze JSDoc-Kopfzeile mit der API.

## Koordinaten / Konventionen
- Welt = WebXR `local-floor`, Meter, y oben. Zeit in Sekunden (`dt`), Zeitstempel `t` in ms (performance.now).
- Vektoren in Logik-Modulen als `THREE.Vector3`/`Quaternion` oder `[x,y,z]` – im JSDoc angeben.
- Farbe Eisblau: Haupt `#7fd8ff`, hell `#dff6ff`, tief `#1a6fa0`, Warnung `#ffb347`. Schrift-Look HUD: dünn, Großbuchstaben, gesperrt, leicht leuchtend.

## B – Hand-Eingabe pro Frame
```js
// eingabe pro Hand (von F aus XRFrame gebaut): null wenn Hand nicht getrackt
hand = { seite:'links'|'rechts', t, gelenke: Map<string,{p:Vector3,q:Quaternion,r:number}> } // WebXR-Gelenknamen ('wrist','thumb-tip','index-finger-tip',...)
kopf = { p:Vector3, q:Quaternion }
```
`erstelleHandSystem(opt)` → `update(hands:{links,rechts}, kopf, t)` liefert pro Hand gefilterte Punkte (`pinchPunkt`, `handflaeche{p,normale}`, `zeigespitze`) + Zustände (`pinch`, `mittelPinch`, `faust`, `offen`, `handflaecheOben`, `handgelenkZumGesicht`) mit Hysterese + Haltezeit und Ereignisse (`pinchStart/pinchEnde`, `mittelStart/mittelEnde`, `faustStart`, `rufen` (Handfläche oben → Faust), `uhrTipp` (rechter Zeigefinger tippt aufs linke Handgelenk, während es zum Gesicht gedreht ist), `ziehen` (offene Hand zeigt ≥0,4 s auf ein Objekt → Force-Pull, Ziel via Callback), Wurfgeschwindigkeit beim Loslassen (lineare Regression über ~100 ms), `ueberSchulter`).
`greifen.js`: Greif-Zustandsmaschine mit abstrakten Objekten `{id, pose(): {p,q}, skala, greifRadius(punkt)->abstand}`; Zwei-Hand nur wenn **beide** Pinch-Punkte nah am **selben** Objekt; Skalieren/Drehen mit Totzone (erst ab ±8 % Abstandsänderung bzw. 6°, dann weich), Skala 0,3–8 × Basis; Auseinanderreißen (schnell > Schwelle) → `zerlegen`, zusammenführen bei zerlegtem Modell → `zusammensetzen`, zusammendrücken (Abstand < 40 % und < 6 cm) → `knuellen`. Gehaltenes Objekt folgt der Hand mit festem Greif-Offset (ohne Filter-Nachlauf > 30 ms). **Tests:** verrauschte Gelenkdaten (±3 mm Jitter, Tracking-Aussetzer) → Objekt bleibt in Ruhe, kein Greifen ohne Pinch, kein Zwei-Hand mit einer Hand.

## C – Physik (`erstellePhysik(log)` async, ersetzt Stufe 1, API kompatibel halten + erweitern)
Bestehende Nutzung in `szene.js` lesen und kompatibel bleiben (`neuerKoerper`, `strahl`, …). Neu: `neuerKoerper(obj, halb|{form:'box'|'kugel'|'konvex', punkte}, {masse|dichte, reibung, abprall, ccd:true})`, `setzeKinematisch(k, an)`, `setzeZiel(k, p, q)` (kinematisch beim Halten), `wirf(k, v, w)`, `schwerkraft(modus)` mit `'normal'|'mond'|'mars'|'jupiter'|'schwerelos'` + `zeitlupe(an)` (Zeitfaktor 0,25), weicher Übergang über 0,6 s, `onKontakt(cb({a,b,impuls,punkt}))` für Klang/Haptik, `onRuhe(cb(k))` (Sleeping), `raumAusFrame(frame, refSpace)` (planes+meshes, nur bei Änderung), Ersatz-Boden mit Hysterese, `schritt(dt)` mit festem Takt 1/90 s + Substeps. Kollider: Ebenen als dünne Quader (2 cm) **unter** der Fläche, Meshes als Trimesh, semantisches Label merken (`table`, `floor`, `wall`, …). `raum.js`: `initiateRoomCapture` falls keine Raumdaten (nur einmal pro Gerät, merken in localStorage), Raum-Export im Format unten, `tiefe.js`: depth-sensing optional (prüfen, Daten sammeln soweit machbar). **Tests:** Würfel 6 cm fällt auf Tisch-Ebene und bleibt liegen (auch nach 300 `raumAusFrame`-Aufrufen mit unveränderten Daten und mit leicht verrauschten Daten), schneller Wurf (8 m/s) tunnelt nicht durch 2-cm-Fläche.

### Raum-Scan-Format (C erzeugt, A1 speichert)
```json
{ "version": 1, "frame": "local-floor", "erfasst": "ISO-Zeit", "geraet": "Quest 3",
  "ebenen": [{ "id":"p1", "label":"table", "orientierung":"horizontal", "pose":{"p":[x,y,z],"q":[x,y,z,w]}, "polygon":[[x,z],...] }],
  "meshes": [{ "id":"m1", "label":"table", "pose":{"p":[..],"q":[..]}, "positionen":"<base64 Float32>", "indizes":"<base64 Uint32>" }],
  "anker": { "boden_y": 0, "hinweis":"…" } }
```
Gesendet per `PUT /api/room/scan` (A1), max. 20 MB, gzip egal. Antwort `{ok, groesse, ebenen, meshes}`. `GET /api/room/scan` liefert ihn zurück, `GET /api/room` enthält nur `scan_info` (Zeit, Anzahl, Labels).

## D1 – Look
- `holo.js`: `holoMaterial(opts)` ShaderMaterial (Fresnel-Rand, Scanlines in Welt-y, leichtes Flackern, additive Kanten), `macheHolo(obj3d)` / `macheEcht(obj3d)` (merkt Original-Materialien), `kantenUeberlagerung(obj3d)`. Funktioniert auch für GLB-Gruppen.
- `materialisieren.js`: Übergang Holo→massiv (Scan-Front läuft von unten nach oben, Funken, ~0,7 s) und zurück, `update(dt)`.
- `ring.js`: kopffester HUD-Ring am Rand des Sichtfelds (Ellipse/abgerundetes Rechteck nahe am Sichtrand, in der Mitte frei), Modi `aus|zuhoeren|lias|denkt|jimmy`, `setzePegel(0..1)` – Lias = Wellen gleichmäßig rundum, Jimmy = Pulse laufen entlang des Rands; ein-/ausblenden weich. `objekt` wird von F an die Kamera gehängt.
- `fingerringe.js`: kleine Ringe an Daumen/Zeige-/Mittelfingerspitze, zeigen Pinch-Fortschritt (0..1) und Zustand (bereit/greift/Sprechen).
- `partikel.js` (GPU-Points, Funken/Staub), `schatten.js` (Kontakt-Schatten-Scheibe auf Fläche unter Objekt, weich, Größe ~Abstand), `klang.js` (WebAudio synthetisch: Kontakt nach Impuls, dezentes Hologramm-Summen, Ein/Aus-Töne, Treffer-Jingle; ohne Dateien), `hudtext.js` (Canvas-Text-Sprites/Labels im HUD-Stil mit Linie zum Objekt).

## D2 – Bedienteile
- `uhrmenue.js`: Hologramm-Menü entlang des linken Unterarms (Pose von Handgelenk+Ellbogen-Schätzung kommt von F), Seiten: `Einstellungen` (Ring/Kugel, Lautstärke, Raum neu scannen, Debug), `Physik` (Normal, Mond, Mars, Jupiter, Schwerelos, Zeitlupe), `Regal` (Liste aus Daten), `Raum` (Infos). Wischen mit Fingerspitze (`beruehre(punkt)` → Treffer/Wischen), Auf-/Zuklapp-Animation, `onAuswahl(cb({seite,id}))`.
- `fenster.js`: Wand-Fenster (Inhalt `tag|todos|wetter`, Daten von F übergeben), Rechteck aus gezeichneten Punkten an Ebene einpassen, verschieben, Ecken ziehen, Holo-Rahmen, `serialisiere()` für Speicherung (localStorage + optional Anker-UUID).
- `muell.js`: Holo-Mülleimer (Boden, verschiebbar), Treffer-Erkennung für fallende Kugel (oben rein), Punkte nach Entfernung/Höhe, Treffer-Effekt, Highscore (localStorage), Punktanzeige über dem Eimer.
- `knuellen.js`: Verformung einer beliebigen Gruppe zu Papierkugel (Fortschritt 0..1, Falten-Rauschen, Endform Kugel r≈4 cm), liefert am Ende ein Kugel-Objekt für die Physik.

## E – Gespräch (Vollduplex)
Server-Protokoll (A1 baut): `wss://…/jimmy/api/stt/live` – erste Nachricht Text-JSON `{"typ":"start","token":"…","rate":16000}`, danach Binär-Frames PCM16 mono 16 kHz (20–100 ms). Server sendet JSON: `{"typ":"bereit"}`, `{"typ":"teil","text"}` (interim), `{"typ":"satz","text"}` (is_final), `{"typ":"ende","text"}` (Äußerung fertig: speech_final/UtteranceEnd, ganzer Text), `{"typ":"spricht"}` (SpeechStarted), `{"typ":"fehler","msg"}`. Client-`{"typ":"stop"}` beendet.
`gespraech.js`: `erstelleGespraech({audio, api, log, beiText(text), beiZustand(z), beiPegel})` – Zustände `aus|zuhoeren|lias|denkt|jimmy`; Mikro mit `echoCancellation/noiseSuppression/autoGainControl`, AudioWorklet → 16 kHz PCM16 → WS; Barge-in: spricht Lias, während Jimmy spricht (Server `spricht`/`teil` mit ≥ 2 Zeichen oder lokaler VAD > Schwelle 250 ms), Jimmys Audio sofort stoppen + laufende Antwort abbrechen (Callback `beiUnterbrechung`); Gesprächsmodus bleibt offen, endet nach 20 s Stille nach Jimmys letzter Antwort oder bei „danke Jimmy“/„tschüss Jimmy“; Fallback auf alten Push-to-talk (`/api/stt` POST) wenn WS nicht geht. Satzweise TTS-Warteschlange (vorhandenes `sprecheKette`-Prinzip in main.js lesen) als Modul `sprecher.js` (vorab nächsten Satz holen).

## A1 – Server
`room.py` erweitern (nicht neu): `PUT/GET /api/room/scan` (Datei `~/jimmy/data/room-scan.json`, max 20 MB, Validierung), `scan_info` in `GET /api/room`. `stt.py`: WebSocket `/api/stt/live` (Proxy zu Deepgram live, Key wie bisher über vorhandene Funktion, nie ausgeben; Auth-Token in erster Nachricht prüfen wie Bearer; Deepgram-Parameter: `model=nova-3, language=de, interim_results, endpointing=300, utterance_end_ms=1000, vad_events, smart_format`). Brain: `szene_steuern` erweitern um `physik` (`modus`), `fenster` (`inhalt`: tag|todos|wetter), `wuerfel`; QUEST_CONTEXT: locker, natürlich, kurze Rückmeldungen, Aufträge kurz bestätigen. Selbsttest + pytest grün. Prüfen, ob Tailscale-Funnel/Proxy am Pi WebSockets durchlässt (nur lesen, nichts umkonfigurieren ohne Not).

## A2 – Modell-Bibliothek
Ordner `~/jimmy/data/modelle/` (lokal vorbereiten in `server/modelle-quellen/` nur das Skript + Katalog, nicht die GLBs ins Git). Katalog `katalog.json`: `[{id, name, schlagworte_de[], schlagworte_en[], datei, lizenz, quelle_url, autor, groesse, teile}]`. Endpunkte: `GET /api/models/library` (Liste), `GET /api/models/library/{id}.glb` (Datei, Auth wie üblich). Werkzeug `modell_suchen(suchbegriff)` im Brain: Bibliothek zuerst (Fuzzy DE/EN), Treffer → SSE-Event `modell_glb` `{id, name, url, lizenz, autor}`; sonst Hinweis „mit modell_bauen bauen“. 30–60 Modelle, Lern/Technik zuerst, nur CC0/CC-BY/Public Domain, nur GLB/glTF/Texturen, Dateien prüfen (Magic `glTF`), max. ~6 MB pro Modell (Quest).

## Gemeinsame Regeln
- Keine Keys lesen/ausgeben/ändern. Nicht committen (macht der Hauptchat). Nicht deployen (macht F/Hauptchat), außer A2 lädt Modelle in `~/jimmy/data/modelle/` am Pi hoch.
- Im Repo arbeitet evtl. parallel der Tablet-Chat (`tablet/`, `server/jimmy/weather.py`, `panel.py` …): fremde Änderungen nie zurücksetzen; bei gemeinsamen Dateien (`brain.py`, `main.py`, `API.md`) nur gezielte kleine Edits mit dem Edit-Werkzeug, vorher frisch lesen.
- Rückmeldung an den Hauptchat: kurz (max. ~25 Zeilen): Dateien, öffentliche API, Testergebnis, Offenes/Risiken.
