# Jimmy – Design-Vorgaben (v5)

Referenz: `prototyp.html` (klickbar, Beispieldaten, Version 5, WebGL). Ältere Stände: `prototyp_v4.html`, `prototyp_v3.html`, `prototyp_v2.html`. Bei Widerspruch gilt der Prototyp.

## Änderungen v5 (Lias hat v4 am iPhone getestet)
- **Leiste größer**: 5 Tabs + Plus. Pille 292 × 64 (Tabs je 56 breit), Icons 29 px, Linse 70 × 72 (größte Fläche, ragt 4 px über die Pille, Icons darin 1,22×), Plus-Kugel 62, Leiste 72 hoch. Trefferflächen ≥ 56 × 64.
- **Leiste wieder Klarglas wie v3**: Pille, Linse und Plus ohne Tönung und Frost (`el._ta = -1` → Shader `refr·.92 + .006`). Alles andere bleibt v4-getönt.
- **Tag-Blöcke kräftiger**: Tonstärke 1,8 (statt .9), Titel #fff, Uhrzeiten .88 Weiß, Notizen .7, vergangene Blöcke .66. Stundenraster heller (.62 / .38).
- **Nacht zugeklappt**: Schlafblöcke (morgens und abends) sind ein 34-px-Streifen „0:00 – 6:30 Schlafen“ mit Pfeil. Antippen klappt federnd auf (k 210, d 17; zu d 24). Die Zeitachse rechnet nicht linear (`yOf(m)`), Stundenlinien im zugeklappten Bereich blenden aus.
- **Neuer Tab „Schule“** (Buch-Icon, Grundton Schul-Indigo): Jetzt-Karte (Fach groß, Raum, Lehrer, Zeit, Restzeit-Balken, „Danach“ mit Entfall-Marke), Hinweis „Vor der Stunde“ + Demo-Push von oben (federt rein, 4,5 s), Vorbereitung (alle Stunden aufklappbar, nächste hervorgehoben und offen, Text „Letzte Stunde“), Knopf „Jimmy, frag mich ab“ (Quiz im Sheet), nächste Klassenarbeiten (Ring %, Themen, Countdown; Antippen öffnet die drehbare Karte im Sheet, die Karten bleiben auch im Mindmaps-Tab), Hausaufgaben (Abhaken wie Todos), Wochen-Stundenplan (Entfall durchgestrichen, V/KA/T markiert, jetzt eisblau), Noten (Schnitt pro Fach + gesamt). Außerhalb der Schulzeit läuft die Ansicht auf „Beispielzeit 9:52“. Daten später aus Schulmanager + OneNote.
- **Mindmaps**: große Karte „Alles über mich“ oben → Mindmap des Second Brain (Mitte „Lias“, 11 Äste, zuerst nur Äste offen, Knoten mit Kurzbeschreibung). Struktur aus dem `TREE`-Block von `Uebersicht.html`, nur Namen + Kurzbeschreibungen. Hinweis „In der echten App live aus dem Second Brain“.

## Änderungen v4 (Feedback Lias zu v3)
- Fels nur noch angedeutet: fast schwarz (#030304 bis #07080a), Struktur und Lichtkanten im Fels stark gedämpft.
- Glas leicht getönt und leicht milchig: Brechung bleibt, dazu Kategorie-Tönung und ein Hauch Frost (4 versetzte Abtastungen gemischt, Milch-Anhebung).
- Neue Kategorien im Tag: Schule (inkl. Lernen), Schlafen, Projekte, Sport, Essen, Freizeit, Sonstiges.
- Keine Glaspille mehr oben beim Scrollen (auch nicht in Todo/Mindmaps/Claude). Der große Titel scrollt normal mit. Nur der Chat behält seine Kopf-Glasleiste.
- Mindmap-Detail: keine Kopfzeile, nur ein runder Glas-Zurück-Knopf oben links.
- Claude-Tab: Clawd (Claude-Code-Maskottchen) als Pixel-Art, Claude-Tab-Icon = Claude-Funkeln als Linien-Icon (aktiv dicker + Kern).
- Leiste: nur Symbole, kompakte Pille (226 × 56), Plus 56, große Linse 64 × 64 (ragt 4 px über die Pille, Hauch Eisblau, Icons 1,3× vergrößert).

## Grundidee
Matt schwarz Liquid Glass. Hintergrund ist fast schwarz mit nur angedeuteter Felsstruktur, darauf Glas: leicht in der Kategoriefarbe getönt, ein Hauch milchig, verzerrt am Rand (Linse), dünne Lichtkanten statt weißer Ränder. Text liegt nur mit leichtem Schatten auf dem Glas. Ein Akzent: Eisblau. Kategorien haben dezente eigene Töne. Sprache Deutsch, keine Erklärtexte, nur Daten und Aktionen.

## Technik (Glas-Rezept WebGL)
Ein Vollbild-Canvas (`#gl`, WebGL 1, läuft in Safari) liegt unter dem DOM. Text und Knöpfe sind DOM darüber.
1. **Fels**: einmal pro Größe in eine Textur gerendert (Shader `FSR`): Domain-Warp-fbm + Ridged-Noise + zwei Voronoi-Rissnetze. Textur speichert Normalen (rg), Albedo (b), Höhe/AO (a). Pro Frame nur noch beleuchtet (Licht aus `uLight`). v4: Albedo .010–.026, Normale flach (z 1,6), Licht nur ±25 %, kein Glanz.
2. **Glasflächen**: Jedes Element mit `data-g="<art>"` ist ein Platzhalter. Jedes Frame werden die Rechtecke per `getBoundingClientRect` gesammelt (auch beim Scrollen, Federn, 3D-Drehen) und als Uniform-Arrays (max. 44) an den Shader gegeben: `uR` = x,y,w,h; `uP` = Radius, Art + Ebene×10, Kantenbreite, Alpha; `uQ` = Ton (RGB gepackt), Tonstärke, Füllung, Brechung.
3. **Shader pro Pixel**: Abstandsfeld (abgerundetes Rechteck / Kugel / Ring) → Normale am Rand. Kreisförmiges Kantenprofil `1 − √(1 − (1−e/T)²)` verschiebt die Abtastung des Felses nach innen (Linsenrand), RGB leicht versetzt (Dispersion). Licht: 1-px-Lichtkante auf der Lichtseite, schwache Innenreflexion gegenüber, Fase-Glühen, weicher Schatten 6–8 px darunter. Kugeln vergrößern zusätzlich zur Mitte und haben einen Glanzpunkt. Glaskörper v4: `refr·.82 + (.026,.028,.032) + Ton·Stärke·(.11 + .07·Rand²)`, `refr` zu 55 % mit 4 Abtastungen (±3 px) gemischt (Frost).
4. **Ebenen**: 0 = Inhalt (Karten, Blöcke, Blasen, Perlen), 1 = Chrome (Leiste, Kopf, Eingabe), 2 = Overlays (Sheet, Menü, Toast, Sprache). Chrome und Overlays brechen die Inhaltsebene darunter, d. h. Glas läuft sichtbar unter dem Kopf und der Leiste durch.
5. **Sauber darunter durch**: Seiten haben eine CSS-Maske (`--mt` oben, `--mb` unten). Text verschwindet am Rand der Glasleiste, das Inhaltsglas bleibt im Shader mit 42 % sichtbar (`uFade`). Unter Sheets wandert `--mb` mit dem Sheet mit.
6. **Abdunkeln** (Sheet/Menü) passiert im Shader (`uDim`) plus `--dimO`/`--dockO` für den DOM-Text.
7. **Leistung**: Zeichnen nur bei Änderung (Hash über alle Rechtecke), laufender Block mit max. 30 fps, Kugel mit 60 fps. DPR max. 2; ist ein Frame > 9 ms, automatisch 1,5 bzw. 1,25. Ohne WebGL: CSS-Ersatzglas (`.no-gl`).
8. Kein SVG-`backdrop-filter`. Die Tab-Linse zeigt eine vergrößerte DOM-Kopie der Icons (1,3×, plus Stretch), Original-Icons darunter per Maske ausgespart.

### Glasarten (`data-g`)
| Art | Form | Kante T | Brechung | Einsatz |
|---|---|---|---|---|
| card | Rechteck | 16 | 10 | Karten, Gruppen, Kalender, Klassenarbeits-Karte |
| bar | Rechteck | 9 | 6 | Tag-Blöcke (Glasbarren), Ton .9 |
| pill | Rechteck | 12 | 8 | Chips, Segment-Umschalter, Demo-Knöpfe, Toast |
| bubble | Rechteck | 13 | 8 | Chat-Blasen (Lias: Ton Eisblau) |
| chrome | Rechteck | 18 | 13 | Leiste, Kopf-Leiste, Eingabe |
| lens | dicke Linse | 30 | 18 + Zoom .14 | Tab-Linse (Ton Eisblau .5), Wochen-Daumen, Segment-Daumen |
| sphere | Kugel | r | 13 + Zoom .22 | Plus, runde Knöpfe, Mindmap-Perlen |
| ring | Ring | 9 | 7 | Usage-Ringe |
| sheet / menu | Rechteck | 22 / 18 | 14 / 12 | Ebene 2 |

Innenknöpfe auf Glas sind kein eigenes WebGL-Glas, sondern `.ig` (Hauch Weiß + 1-px-Innenkante). Hauptaktion: `.btn-ice` (Eisblau gefüllt).

## Tokens
```css
--bg:#060708; --fg:#f3f6f9;
--fg-2:rgba(233,241,248,.70); --fg-3:rgba(233,241,248,.44); --hair:rgba(255,255,255,.09);
--ice:#9cdcff; --ice-hi:#dcf3ff; --ice-d:#46b2f2;   /* Akzent: aktiv, jetzt, läuft, fertig */
--amber:#ffbf5e;  /* braucht dich, aufgeschoben, zu schnell */
--red:#ff7a6b;    /* heute/morgen fällig */
/* Kategorien (RGB), im Glas Tonstärke .9 → Shader: refr·.92 + Ton·.035 + refr·Ton·.22 */
--c-schule:128,142,255; --c-schlafen:104,118,168; --c-essen:236,178,112; --c-gym:126,214,170 (Sport); --c-projekte:196,156,255; --c-privat:255,152,170; --c-sonst:178,172,162;
--ts:0 1px 2px rgba(0,0,0,.55),0 0 14px rgba(0,0,0,.3);  /* Textschatten überall */
```
Fels: Albedo ca. #030304 → #07080a (nur angedeutet), Licht von links oben `(-.35,-.9)`, Vignette. Pixel-Art (Schnecke): Haus `#f5b942`/`#b86e1f`, Körper `#c9e7c0`, Augen `#fff`, `crispEdges`, 2 px pro Pixel. Clawd (Claude-Code-Maskottchen): 18 × 5 Pixel aus dem Terminal-Logo (Viertelblöcke), Pixel 3 × 6 px wie eine Terminalzelle, Körper #d97757, Augen #111, blinzelt.

## Form
- Schrift: Apple-Systemschrift. Großer Titel 34/700, Kopf-Leiste 16/650, Abschnitt 20/700, Text 16, Neben 12,5–13, Mini 10,5–11. Zahlen `tabular-nums`.
- Radien: Karten 24, Braucht-dich-Karte 30, Klassenarbeit 28, Tag-Blöcke 16 (kurz 10), Sheet 34, Leiste/Knöpfe/Pillen voll rund.
- Abstände: Rand 16, Karten-Gap 12–16, Listenzeilen ≥ 50. Layout 390 pt, Safe-Area beachten.
- Icons: dünne Linien (1,5); aktiver Tab gefüllt + Eisblau mit leichtem Glühen.

## Bewegung (nur Federn, kein Einblenden)
Federn mit echter Physik, feste Unterschritte 1/120 s (`Spr`, Masse 1). `prefers-reduced-motion` → alles springt sofort ans Ziel.
| Preset | k | d | Dämpfung ζ | Einsatz |
|---|---|---|---|---|
| press (runter) | 600 | 42 | .86 | Antippen: `scale` .95 (Tabs .88) |
| press (zurück) | 330 | 12 | .33 | Loslassen, federt nach |
| lens | 210 | 19 | .66 | Tab-Linse, Wochen-/Segment-Daumen; Stretch scaleX bis 1,36, scaleY bis .83 aus der Geschwindigkeit |
| page | 230 | 27 | .89 | Seitenwechsel als Karussell (volle Breite) |
| soft | 200 | 22 | .78 | Sheet von unten, Kopf, Menüs (300/20) |
| todo fly | 120 | 14 | .64 | Abhaken: Start 420 px/s nach rechts aus dem Bild, kippt bis 6° |
| todo collapse | 300 | 15 | .43 | Zeile schrumpft, darf negativ überschwingen → nächste rutscht federnd nach |
| mindmap | 200 | 21 | .74 | Perlen fließen aus dem Elternknoten (Start Skala .2, 38 ms versetzt) |
| orb lobes | 280 | 11 | .33 | 6 Zugrichtungen der Kugel |
| orb / island | 200 | 17 | .6 | Kugel ↔ Pille (SDF-Mischung) |

Haptik: `navigator.vibrate` (Android). iOS-Safari kann das nicht; Versuch über einen versteckten `<input type="checkbox" switch>` (iOS 18, unsicher).

## Komponenten
- **Leiste**: kompakte Glaspille (226 × 56) mit 4 Symbolen ohne Beschriftung + Plus als eigene Glaskugel (56). Große Linse (64 × 64, ragt über die Pille, Hauch Eisblau) gleitet zum aktiven Tab (auch aufs Plus), streckt sich, vergrößert die Icons darunter. Pixel-Schnecke sitzt auf der Linse, kippt mit der Geschwindigkeit, kriecht. Start: Leiste federt hoch, Schnecke kriecht in < 1 s rein. Tabs Todo/Mindmaps 0,5 s halten → Filter-Glasmenü (Finger kann direkt auf einen Eintrag gleiten). Plus antippen → Text-Chat, 1 s halten (Ladering) → Sprach-Ansicht.
- **Kopf**: großer Titel scrollt normal mit, keine Glaspille oben. Text verschwindet weich an der Statusleiste. Nur der Chat hat eine Kopf-Glasleiste.
- **Tag**: Wochenleiste mit Glas-Daumen + Pfeil-Kugeln. Zeitachse 0–24 Uhr, 1,1 px/Min., Halbstunden blass. Blöcke als Glasbarren (Höhe = Dauer, Kategorie-Ton). Laufender Block füllt sich von oben eisblau (schimmernd, Meniskus-Linie bei jetzt). Jetzt-Linie = leuchtender Eisfaden mit Perle und wandernder Lichtwelle. Sheet wie v2 (Fertig / Brauche länger / Jimmy-Vorschlag).
- **Todo**: Umschalter Kategorie/Priorität/Kalender (Glas-Daumen). Jimmy-Nudge (Ton Amber). Abhaken: Haken füllt eisblau, Text wird mit leuchtender Linie durchgestrichen, Zeile federt nach rechts aus dem Bild, Rest rutscht federnd nach.
- **Mindmaps**: Karten mit Glasperle. Klassenarbeiten als 3D-Wischkarten wie v2 (Glas folgt der Drehung). Detail ohne Kopfzeile, nur runder Glas-Zurück-Knopf oben links. Glasperlen + leuchtende Fäden in Kategoriefarbe (Faden 1,4 px + Glow 6 px, 15 %), Baum-Layout ohne Überschneidung (Spalten nach breitestem Knoten, Fäden starten rechts vom Label). Halten → Glasmenü → „Mit Jimmy besprechen“.
- **Claude (Kontrollzentrum)**: große Glaskarte „Braucht dich“ (Frage groß, Ja/Nein, Antwortfeld, „1 von 2“); Antwort → Karte fliegt raus, nächste federt rein, zuletzt schrumpft sie zu „Alles ruhig“. Zwei Glasringe (Pro-Usage, API-Kosten) mit eisblauem Bogen (Amber bei zu schnell) und weißer Zeitmarke. Sessions als schmale Zeilen mit Status-Punkt (läuft pulsiert eisblau, fertig grau). Einstellungen über den Regler-Knopf oben rechts.
- **Einstellungen**: „Licht folgt dem Neigen“ (Standard an, iOS fragt beim ersten Tippen nach Bewegungs-Erlaubnis, Desktop folgt der Maus), Vibration, App-Icon-Vorschau (Pixel-Schnecke auf Fels, Glaskante, Hauch Eisblau).
- **Text-Chat**: Kopf als Glasleiste mit kriechender Schnecke, beide Seiten Glasblasen (Lias mit Eis-Ton), federn rein. Keine Kugel.
- **Sprach-Ansicht**: nur die Jimmy-Kugel (Klarglas, eisblaues Licht innen, starke Linse), darunter klein der Text. Kugel verzieht sich in 6 Richtungen gleichzeitig (Mikro: `getUserMedia` + `AnalyserNode`, 6 Frequenzbänder → 6 Zugrichtungen; ohne Mikro synthetische Silben), in Ruhe rund. Öffnet aus dem Plus heraus, schließt zurück hinein. Demo-Knöpfe: Mikro, „Jimmy redet“, „Jimmy zeigt etwas“ → Kugel wird zur dunklen Glas-Pille oben (Dynamic-Island-Platz, nur solange er zeigt) mit eisblauen Sprech-Linien, darunter federt der Inhalt (Mini-Mindmap + Datei) heraus. Pille antippen → Kugel wieder groß, Inhalt weg.
