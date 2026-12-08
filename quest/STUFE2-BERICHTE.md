# Stufe 2 – Rückmeldungen der Unteraufträge (für den Zusammenbau F)

Jedes Modul hat oben einen JSDoc-Kopf mit API + Beispiel: **dort zuerst lesen**. Hier nur die Integrations-Hinweise.

## A1 Server (fertig)
- `PUT/GET /api/room/scan` (bis 20 MB, gzip ok), `GET /api/room` → `scan_info`. Zusatzfeld `tiefenpunkte` erlaubt (bis 3 MB Zusatzfelder).
- `WS /api/stt/live`: Client `{"typ":"start","token":"jmy_…","rate":16000}`, dann PCM16-Binär, Ende `{"typ":"stop"}`. Server: `bereit`, `spricht`, `teil{text,gesamt}`, `satz{text,gesamt}`, `ende{text}`, `fehler{msg}`. Close 4401 = nicht angemeldet, 1008 falscher Start, 1011 Deepgram.
- `szene_steuern` neue Aktionen → SSE-Event `szene`: `{aktion:'physik', modus:'normal|mond|mars|jupiter|schwerelos|zeitlupe'}`, `{aktion:'fenster', inhalt:'tag|todos|wetter'}`, `{aktion:'wuerfel'}` (plus alt: zerlegen, zusammensetzen, wegraeumen, alles_wegraeumen).
- Deploy: Dienst `jimmy` neu starten (websockets ist in der venv installiert), danach `bash ~/jimmy/server/selftest.sh` (prüft WS lokal + über Funnel).

## A2 Modell-Bibliothek
- Fertig: 60 Modelle am Pi (`~/jimmy/data/modelle/`, 43,7 MB), `GET /api/models/library` (Liste), `GET /api/models/library/{id}.glb` (Auth, Cache 7 Tage).
- SSE-Event `modell_glb {id, name, url:'models/library/<id>.glb', lizenz, autor, skala_m, teile}` → GLB mit Auth-Header per fetch holen → `GLTFLoader.parse(arrayBuffer)` (keine Draco/Meshopt/WebP, nur Kern-glTF). Auf `skala_m` skalieren (größte Ausdehnung ≈ skala_m, Originale haben wilde Maßstäbe), dann noch auf Tischgröße begrenzen. Zerlegen nach Teil-Meshes, wenn `teile > 1` (gut: Atom, Elektromotor, Getriebe, Sonnensystem, Saturn V, Mondfähre, Teleskop, Perseverance). Bei CC-BY Autor + Lizenz klein im HUD-Label anzeigen.
- Regal im Uhrmenü: Bibliothek + eigenes Regal (`/api/models`) zusammen zeigen.

## B Hände/Gesten (fertig)
- `erstelleHandSystem({zielSuche(ursprung,richtung)→id|null, uhrSeite:'links'})` → `update({links,rechts}, kopf, t)`; Ereignisse per `on(typ,cb)`: pinchStart, pinchEnde(v,w,ueberSchulter,verloren), mittelStart/-Ende, faustStart/-Ende, rufen, uhrTipp, ziehen(id), ueberSchulter, handVerloren/-Gefunden. Pro Hand: pinchPunkt, haltePunkt, griff{p,q}, handflaeche, zeigespitze, unterarm, Zustände.
- `erstelleGreifen({objekte})` mit Objekten `{id, pose(), skala, basisSkala?, zerlegt?, greifRadius(punkt)}` → `update(haende,t)` → `{ziele:[{id,p,q,skala,haende}], ereignisse}`; `halte(seite,id,haende)` für Force-Pull; Ereignisse greifen, loslassen(v,w), loeschen, zweiHandStart/-Ende, zerlegen, zusammensetzen, knuellen.
- Gegriffen wird an der Handgelenk-Pose (Loslassen verschiebt nichts). Hände greifen nur nah (≤ 4 cm). Controller: im selben Format einspeisen (Strahl-Greifen bleibt für Controller).
- Alle Schwellen zentral in `SCHWELLEN` (auf der Quest nachjustierbar). Ellbogen geschätzt.

## C Physik/Raum (fertig)
- **XR-Startfehler auf der Quest war „requires user activation“**: `requestSession` direkt im Klick-Handler aufrufen, kein `await` davor (isSessionSupported vorher erledigen). `tiefe.starteSitzung(xr, modus, {log, speicher})` nutzen (Stufen voll → ohne Tiefe → minimal), ersetzt `OPTIONAL` in szene.js.
- Pro Frame: `physik.raumAusDaten(raum.update(frame, ref, t, session))` (billig, jedes Frame ok) statt altem `zimmerAktualisieren`. Ohne Raumdaten: `physik.setzeErsatzBoden(boden.update(kopfY, handYs))`, HUD-Hinweis aus `raum.hinweis()`.
- Halten: `setzeKinematisch(k,true)` + `setzeZiel(k,p,q)`; Loslassen: `wirf(k, v?, w?)` (ohne v aus den letzten Zielen). `onKontakt` → Klang + Controller-Haptik, `onRuhe`.
- `schwerkraft(modus)`, `zeitlupe(an)`. `strahl()` liefert `label`.
- `raum.sendeScan(api, {tiefenpunkte: tiefe.punkte()})` gedrosselt. `initiateRoomCapture` frühestens 2–3 s nach Start, einmal.
- camera-access gibt es im Quest-Browser nicht (Standard aus).

## D1 Look (fertig)
- `renderer.localClippingEnabled = true`; Kamera muss in der Szene hängen (Ring ist Kind der Kamera). Beim XR-Start `klang.entsperren()`, `partikel.setzeAufloesung(Augenhöhe px)`.
- `aktualisiereHolo(zeit, dt)` einmal pro Frame. Ring: `setzeGroesse` ggf. nach Quest-Test anpassen.
- **Schrift**: in `hudtext.js` sehen „E“ wie „F“ aus (zu dünn bei kleiner Größe) → Strichstärke/Font-Weight erhöhen.
- Keine `pow()` mit negativer Basis in Shadern (NaN auf GPU).
- Vorschau: `quest/look-vorschau.html` (nur Dev).

## D2 Bedienteile (fertig)
- `src/ui/stil.js`: jedes Modul nimmt `opt.stil` → D1-Look (holoMaterial, hudtext) einstecken, wo sinnvoll.
- Uhrmenü: `setzeArm({handgelenk:{p,q}, ellbogenRichtung, kopf})`, `beruehre(punkt,t)` → `beruehrt|tipp|wisch|los`, `onAuswahl({seite,id,wert})` mit ids u. a. `lautstaerke`, `modus` (Physik). WebXR-Handgelenk +Y = Handrücken (laut Spec korrekt).
- Fenster: `passeRechteckEin(punkte, ebene, {betrachter})`, `erstelleFenster({inhalt,daten,rechteck})`, `serialisiere/ausDaten` → localStorage + Wand-Ebene. Knüllen eines Fensters: knuellen.js auf `fenster.objekt`.
- Müll: `erstelleMuelleimer({position, speicher})`, `beginneWurf/verfolge/pruefeWurf`.
- Knüllen: `erstelleKnueller(gruppe,{radius:0.04})`, LineSegments (Kanten) selbst ausblenden.
- HUD-Fonts Rajdhani/Orbitron fehlen auf der Quest → Fallback Roboto (ok) oder Webfont lokal einbinden.
- Playwright-Browser: `JIMMY_CHROME=C:/Users/liasm/AppData/Local/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe`

## E Gespräch (fertig)
- `sprecher = erstelleSprecher({audio, tts:(t,signal)=>net.api('tts',{body:{text:t},headers:{Accept:'audio/mpeg'},roh:true,signal}).then(r=>r.arrayBuffer()), log})` (Signatur von `net.api` prüfen/anpassen!).
- `gespraech = erstelleGespraech({audio, api:net, sprecher, log, beiText: frage, beiZustand → ring.setzeModus, beiUnterbrechung: () => chatAbbruch.abort(), …})`.
- Geste Daumen+Mittelfinger: `an ? gespraech.druecken() : gespraech.loslassen()` (startet Gesprächsmodus, der offen bleibt). Damit entfallen hoerStart/hoerEnde/sprecheKette in main.js.
- In `frage()`: `const m = sprecher.neueAntwort()`, delta → `sprecher.text(d.text, m)`, danach immer `sprecher.ende(m)`.
- Render-Takt: `ring.setzePegel(gespraech.pegel())`. Nach Koppeln `sprecher.ladeSchnipsel({mhm:'Mhm.'})`. `__jimmy`-Testhaken umstellen.

## S Server-Abschluss (2026-12-08, deployed, Commit 3c90d2f)
- Live am Pi (Selbsttest 93 ok / 0 Fehler). Quest-App am Pi NICHT ersetzt (lokales `quest/dist` von 23:30 war ein Zwischenstand) → beim Quest-Deploy `BUILD_QUEST=1 ./deploy.sh` nehmen; `NO_QUEST=1 ./deploy.sh` lässt die Quest am Pi unverändert.
- **WS-URL**: `wss://jarvis-pi.tailbbb2af.ts.net/jimmy/api/stt/live` (Funnel leitet WebSockets durch, getestet). Relativ zur Quest-Seite: `new URL('../api/stt/live', location.href)` mit `https:`→`wss:`. Protokoll genau wie in der Spec, plus Feld `gesamt` bei `teil`/`satz`. Echt getestet (TTS-Satz als PCM16 16 kHz, 40-ms-Frames): `bereit → spricht → teil ×2 → satz → ende{"Hallo Jimmy, bau mir bitte ein Flugzeug."}`. Nach `{"typ":"stop"}` schließt der Server selbst (1000). Close 4401 = Token falsch → nicht neu verbinden, sondern auf Push-to-talk zurückfallen.
- Ohne Audio schickt der Server Deepgram alle 4 s KeepAlive: Gesprächsmodus darf die Verbindung in Pausen offen lassen (max. 30 min, dann `fehler` „Zeitlimit“ → neu verbinden).
- **Raum-Scan**: `PUT /api/room/scan` (JSON, optional `Content-Encoding: gzip`), Zusatzfelder (z. B. `tiefenpunkte`) zusammen mit `anker` max. 3 MB; Index-Fehler/leere Scans → 400 mit Grund in `detail`. Aktuell liegt am Pi **kein** Scan (`GET` → 404, `scan_info: null`) → App muss den ersten Scan selbst schicken.
- **modell_suchen** getestet: „Zeig mir ein Atom“ (client quest, sprache) → `tool` start/fertig → `modell_glb {id:"atom", url:"models/library/atom.glb", skala_m:0.4, teile:20, lizenz, autor}` → `done`. Antwort: „Klar, ich hol dir eins. Da ist es, ein Kohlenstoffatom …“.
- GLB: `GET /api/models/library/<id>.glb` mit Bearer, `Cache-Control: private, max-age=604800` (Browser-Cache nutzbar).

## F Zusammenbau (2026-12-08, fertig, nicht deployed)
Neu: `src/eingabe.js` (XR-Hände → Gelenk-Maps, Controller im HandEingabe-Format, Testhaken), `src/objekte.js` (Würfel 6 cm, JSON-Modell, GLB, Papierkugel, Holo↔echt, Zerlegen, Knüllen, Schatten, Labels), `src/wandfenster.js`, `src/szene.js` + `src/main.js` neu. Entfernt: `panel.js`, altes `gesten.js` (+ Test). Schrift-Fix `hudtext.js`: Gewicht 300→500, Glow 14→6, Roboto zuerst (kein Webfont, Quest hat Roboto).
Tests: `npm test` 147/147, `npm run e2e` 43/43 (Bilder `e2e/bilder/`).

**Hände simulieren** (Playwright, siehe `e2e/emu.mjs`): Posen in Node mit `test/handposen.js` bauen (`erzeugeHand({art:'offen'|'locker'|'pinch'|'mittel'|'faust'|'zeigen', seite, p, q, jitter, rnd})`, `handgelenkFuer(ziel,{art, gelenk})`), serialisieren als `{gelenkname:[x,y,z,qx,qy,qz,qw,r]}` und einspeisen:
`await page.evaluate((q) => __jimmy.haende(q), {folge:[{links, rechts, kopf?:{p:[0,1.6,0],q:[0,0,0,1]}}, …], ms:20})` – wird nach Echtzeit abgespielt, letzter Frame bleibt stehen; `__jimmy.haende(null)` = aus (dann wieder echte XR-Eingaben). Statisch: `{links, rechts}`; im Seitenkontext auch `fn(t)`. Mit `kopf` die Kopfpose fürs Hand-System festlegen (sonst IWER-Kopf).
Tisch/Wände: `__jimmy.raum({ebenen:[{label:'table', p:[0,0.74,-0.55], breite:1, tiefe:0.7}, {label:'wall', orientierung:'vertical', p:[0,1.3,-1.6], q:[0.7071,0,0,0.7071], breite:3, tiefe:2.6}]})` VOR dem XR-Start (Würfel wartet auf den Raum, max. 4 s).

**Testhaken `window.__jimmy`:** `status()` → `{xr, merkmale, kopf, anzeige, ring{modus,sichtbar,anKamera}, kugel{sichtbar,…}, untertitel, hud{text,unter,sichtbar}, physik{modus,zeitlupe,g,kollider,ersatzBoden,labels…}, raum{zustand,ebenen,meshes,labels}, haende{links/rechts:{getrackt,pinch,mittel,faust,offen,oben,gesicht,pinchPunkt,griff,haelt}, test, ereignisse[letzte 12]}, objekte[{id,art,name,pos,skala,zustand:'holo'|'echt',gehalten,flug,ruht,knuellt,zerlegt,teile,lizenz}], menue{offen,seite}, fenster[], zeichnet, eimer{pos,highscore,gesamt,treffer}, gespraech{zustand,modus,pegel}, token, mikro}`; `ladeModell(json,id)`, `ladeVomServer(id)`, `ladeGlb(url|ArrayBuffer, info)`, `zerlegen(id?)`, `zusammensetzen(id?)`, `wegraeumen(id?)`, `szene(aktion, extra)` (wie SSE), `physik(modus)`, `fenster(inhalt, {punkte|rechteck}?)` (ohne 2. Arg = Zeichen-Modus), `anzeige('ring'|'kugel')`, `sage(text)`, `wuerfel()`, `rufeWuerfel()`, `regal()`, `haende(q)`, `raum(daten)`, `hoeren(an)`, `gespraechStopp()`, `tts(text)`, `log(msg)`, `_szene` (Interna: `objekte`, `greifen`, `handSystem`, `menue`, `eimer`, `wand`, `physik`).
Mock: `e2e/mockserver.mjs` kann jetzt Bibliothek + GLB (`testturm`, 3 Teile), `room/scan`, `day/…`, `todos`, `weather`, Chat-Events `modell_glb`/`physik`/`fenster` und WS `/api/stt/live` (`mock.liveText = 'Satz'` → nach 0,6 s Audio `spricht/teil/satz/ende`).

**Im e2e schon abgedeckt:** XR-Start im Klick, Würfel ruhig auf Tisch (0 mm), verrauschte Hände ohne Pinch (0 mm), Pinch greifen/anheben/loslassen/fällt auf Tisch, Modell + GLB zerlegen/zusammensetzen, Physik-Modi (direkt + SSE), Gespräch live + Ring, Kugel-Umschaltung, Fenster zeichnen, Uhr-Menü öffnen (Tipp), Rufen, Knüllen → Papierkugel. **Noch offen für den Gesten-Unterauftrag:** Zwei-Hand-Skalieren/Drehen in der App, Auseinanderreißen/Zusammenführen, Werfen + Mülleimer-Treffer/Punkte, über die Schulter, Force-Pull, Uhr-Menü bedienen (Tippen/Wischen auf Physik-Seite), Fenster verschieben/Ecken/knüllen, Controller-Strahl (IWER-Controller).

**Bekannte Schwächen / Risiken (echte Quest):**
- Uhr-Menü-Achsen (Handgelenk +Y = Handrücken), Schwellen in `hand/gesten.js SCHWELLEN` und Ring-Größe sind nur simuliert – auf der Quest nachjustieren.
- Zerlegte Modelle: einzelne Teile sind nicht einzeln greifbar (nur das ganze Modell).
- Rufen/Force-Pull: Objekt schwebt kinematisch zur Hand (6 s bzw. solange die Hand offen bleibt), dann fällt es.
- Wand-Fenster: Position in localStorage (local-floor), kein persistenter WebXR-Anker → kann zwischen Sitzungen verrutschen.
- Mikro: wird im Klick NACH `requestSession` angefragt (sonst „requires user activation“); falls die Mikro-Abfrage in der Brille nicht erscheint: einmal Desktop-Vorschau starten oder Web-App-Erlaubnis nutzen.
- Controller-Menü: Uhr-Menü hängt am linken Controller, Tippen mit dem rechten Controller (Spitze), ungetestet.
- Bundle: physik-Chunk 4,3 MB (Rapier-WASM eingebettet), szene 546 kB.

## G Gesten-Härtung (2026-12-08, fertig, nicht deployed, nicht committet)
Tests: `npm test` 157/157 (+10 in `test/haertung.test.js`), `npm run e2e` = Build + `e2e/emu.mjs` 43/43 + **neu `e2e/gesten.mjs` 82/82** (11 Szenarien, je frische XR-Sitzung, ~4 min; einzeln: `node e2e/gesten.mjs <Teil des Namens>`). Wichtig: der Mock liefert `dist/` aus → `npm run e2e` baut jetzt vorher (vorher liefen e2e gegen einen alten Build!).
Simulation: Quest-Gelenkposen mit ±3 mm Jitter je Gelenk, ±1° Handgelenk, Tracking-Aussetzer 20–80 ms (1–2 %/Frame); Ereignisse werden in der Seite direkt an greifen.js/gesten.js abgegriffen (`window.__ev`), Objektbahn per Probe (16 ms).
Abgedeckt: Würfel 30 s ruhig (0,0 mm) mit Hand 10 s daneben + 300 Raum-Updates (gleiche XRPlane-Objekte, ±3 mm, neue lastChangedTime) + 2 s ganz ohne Ebenen; Zwei-Hand Totzone (±2,5 mm → Skala exakt 1), ×2 skalieren, 40° drehen, Skala bleibt nach Loslassen, Kollider mit neuer Größe liegt korrekt; zweite Hand pincht in der Luft → nichts; Werfen (v ≈ 2 m/s gemessen, landet, ruht, nie unter 2,5 cm); Knüllen → Mülleimer-Treffer (Punkte, gelöscht), daneben bleibt liegen, Force-Pull → Pinch → in der Hand, über die Schulter = gelöscht; Daumen+Mittel startet Gespräch (Mikro beim XR-Start abgelehnt → bei der Geste neu angefragt, HUD „MIKROFON“, Log), Zeige-Pinch währenddessen greift nicht und umgekehrt; Rufen (nur Faust ohne Handfläche oben → nichts; danach fällt es sauber); Uhr-Menü (Tipp ohne Handgelenk-zum-Gesicht → zu, Tipp → auf, Wischen → PHYSIK, MARS tippen, zurückwischen, Ring→Kugel, Arm wegdrehen → zu); Tracking-Verlust beim Halten (300 ms an Ort, dann senkrecht runter, kein Sprung; Hand kehrt pinchend zurück → nichts); Pinch-Flackern → ≤ 1 Greifen; Zerlegen per Reißen, Einzelteil greifen/verschieben, zwei Teile zusammenführen → zusammengesetzt (auch GLB); Fenster verschieben/Ecke/wegknüllen; Controller Strahl+Trigger, A/X reden, B/Y zerlegen.

**Gefundene + behobene Fehler**
1. Würfel/Papierkugel schnell auseinanderziehen löste „zerlegen“ aus → Zwei-Hand gesperrt, Skala sprang 250 ms zurück. Jetzt nur bei zerlegbaren Modellen (`zerlegbar` in greifen/zweihand).
2. Nach dem Skalieren/Drehen folgte die Größe/Drehung dem Hand-Zittern (außerhalb der Start-Totzone) → „wird von selbst größer/kleiner“. Neu: Spiel-Filter `skalaSpiel` 4 mm / `drehSpiel` 2,5° (ZWEIHAND_STANDARD).
3. Force-Pull: dünner Strahl (6 cm) – in 2 m praktisch nie zu treffen. Jetzt Zielkegel ±10° (`ziehKegel`), Handfläche muss ±25° zum Objekt zeigen (`ziehFlaecheKegel`), Ziel ≥ 40 cm (`ziehMinAbstand`) und ruhend, 1,5 s Sperre nach Loslassen (`ziehNachLosMs`). Ohne die letzten drei holte die nach dem Wurf ausgestreckte Hand den Würfel sofort zurück.
4. Force-Pull endete nie in der Hand (schwebte vor der Handfläche, fiel nach dem Schließen runter). Jetzt: angekommen + Pinch → `greifen.halte` (fester Offset, kein Sprung).
5. Leerer Raum-Snapshot (Quest liefert kurz keine Ebenen, z. B. Neu-Scan) entfernte nach 10 Frames alle Kollider → Würfel fiel durch den Tisch; außerdem kippte die Boden-Hysterese. Jetzt: leerer Snapshot = keine Information, `FEHLT_MAX` 10 → 45.
6. Ersatz-Boden: ein einzelner Hand-Ausreißer nach unten senkte den Boden dauerhaft (liegender Würfel fiel). Jetzt erst nach 15 Frames am Stück.
7. Uhr-Menü: Finger, der beim Knopfdruck bis zur Uhr durchrutscht, klappte das Menü zu → Uhr-Tipp zählt nicht, solange ein Knopf gedrückt ist (`menue.drueckt`).
8. Mikro: XR-Klick und erste Sprech-Geste fragten parallel doppelt an; bei der Geste kein HUD. Jetzt eine gemeinsame Anfrage, HUD „MIKROFON“/„KEIN MIKROFON“, Log-Einträge.
9. Bekannte Schwäche aus F: Einzelteile zerlegter Modelle (JSON + GLB) sind jetzt einzeln greifbar (`<modell>#<i>`, schweben beim Loslassen), je ein Teil pro Hand + Hände zusammen = zusammensetzen, alle Teile kehren zurück.
Testhaken neu: `raum()` behält die Ebenen-Objekte (wie XRPlane), `{leer:true}`/`{neu:true}`; `menue.knopfPunkt(id, wert, tiefe)`; Status `teile[].mitte/gehalten`.

**Nur auf der echten Quest prüfbar:** echte Gelenk-Rauschwerte und Pinch-Abstände (Schwellen in `SCHWELLEN`/`ZWEIHAND_STANDARD`), Force-Pull-Kegel/Handflächen-Richtung im Gefühl, Uhr-Menü-Achsen und Tipp-Tiefe, Wurf-Gefühl (Regression über 100 ms), Verhalten der echten `detectedPlanes` bei Neu-Scan, Mikro-Abfrage im Quest-Browser während XR, Controller-Haptik.
