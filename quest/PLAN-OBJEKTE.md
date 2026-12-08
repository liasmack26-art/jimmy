# Plan: Raum dauerhaft mitscannen + Objekte erkennen (Stand 2026-12-07)

Ziel (Lias, Punkt 9): Das Zimmer wird beim Tragen nebenbei genauer, einzelne Gegenstände (Flasche, Tablet, Schachfiguren)
werden als eigene Objekte erkannt und wiedererkannt, auch wenn sie verschoben werden. Erkennung **lokal am PC mit GPU**, nichts in die Cloud.

## Was der Quest-Browser hergibt (Recherche + Quest-Log)

| Fähigkeit | Stand | Für uns |
|---|---|---|
| `plane-detection` | geht (Log 2026-12-07: aktiv, Browser 157). Ebenen mit `semanticLabel` (floor, table, wall, …) | Kollider + Scan, eingebaut (`raum.js`, `physik.js`) |
| `mesh-detection` | geht (Log: aktiv). Liefert die Meshes aus der **Raumeinrichtung** (Möbel-Boxen mit Label + ggf. globales Raum-Mesh). Wird **nicht** live während der Sitzung verfeinert, nur nach neuer Raumeinrichtung | Trimesh-Kollider + Scan, eingebaut |
| `XRSession.initiateRoomCapture()` | Meta-Erweiterung: startet die Raumeinrichtung aus der Sitzung, **nur einmal pro Sitzung**, erst 2–3 s nach Start entscheiden (Ebenen kommen verzögert). Spec-Bug: kann statt Promise-Reject synchron werfen | eingebaut, einmal pro Gerät automatisch (Merker in localStorage), sonst über Uhr-Menü |
| `depth-sensing` | Quest 3/3S: ja, aber praktisch nur `gpu-optimized` (Tiefe als Textur, uint16). `cpu-optimized` (`getDepthInMeters`) bietet der Quest-Browser laut Entwicklerberichten nicht an | angefragt (optional, gestufter Fallback). Punkte per gedrosseltem `readPixels` aus der Tiefentextur (experimentell, schaltet sich bei Fehler ab), 4-cm-Voxel, gehen als `tiefenpunkte` mit in den Scan. Außerdem nutzbar für Verdeckung (Hand vor Hologramm) |
| `camera-access` (Rohkamera-Pixel) | **nein**: Quest-Browser lehnt ab („not supported for mode: immersive-ar“). Meta sagt selbst: an die Passthrough-Pixel kommt man im Browser nicht. Es gibt eine Website-Berechtigung „Headset-Kameras“, im WebXR aber nicht nutzbar bestätigt | nur per Schalter `mitKamera` (Standard aus). `getUserMedia` als Notlösung ungetestet |
| Hit-Test | läuft seit Browser 40.4 über die Depth-API (auch ohne Raum-Scan) | Fallback zum Platzieren |

Fazit: **Geometrie** (Raum genauer machen) geht im Browser teilweise (Depth-Punkte), **Bilderkennung** im Browser nicht, weil keine Kamerabilder.

## Plan

1. **Jetzt drin (Stufe 2):** Raum-Scan (Ebenen + Meshes + Labels) und Depth-Punkte gehen gedrosselt (max. 1×/min, nur bei Änderung) per `PUT /api/room/scan` an den Pi. Jimmy kennt damit Möbel als Boxen mit Label.
2. **Geometrie verdichten (am PC, GPU):** Depth-Punkte aus mehreren Sitzungen im Raum-Frame sammeln (Anker/Boden als Referenz), am PC zu einer Punktwolke/TSDF fusionieren (Open3D, CUDA). Änderungen gegenüber dem Raum-Mesh = „neue/bewegte Dinge“: Cluster über der Tischplatte (Höhe 2–40 cm) werden Objekt-Kandidaten mit Position + Größe. Das geht **ohne Kamerabild**, aber nur grob (4-cm-Raster, Quest-Tiefe ist niedrig aufgelöst) → Flasche/Tablet als Klotz ja, Schachfigur nein.
3. **Bilderkennung (am PC, GPU):** braucht Kamerabilder. Wege, beste zuerst:
   - a) Quest-Browser bekommt `camera-access` → Bild + Pose pro Frame an den PC (lokales Netz/Tailscale), dort Open-Vocabulary-Detektor (z. B. YOLO-World / Grounding-DINO + SAM) → 2D-Boxen mit Tiefe zu 3D-Objekten, Wiedererkennung über Bild-Embeddings (DINOv2/CLIP) + Ort. Schalter `mitKamera` ist vorbereitet.
   - b) Native Quest-App (Unity/Android) mit Metas Passthrough-Camera-API (geht nativ, nicht im Browser) streamt Kamera + Pose an den PC. Mehr Aufwand, aber heute machbar.
   - c) Handy/Tablet-Kamera scannt den Tisch, PC erkennt, Ergebnisse landen im selben Raum-Frame (Ausrichtung über Tischkante/Marker).
4. **Wiedererkennen beim Verschieben:** Objekt-Datenbank am Pi (`room.json` → `items`): id, Label, Größe, Embedding, letzter Ort. Neue Sichtung = nächster Nachbar im Embedding-Raum, Ort ist nur Hinweis. Die Quest zeigt erkannte Objekte als Hologramm-Label und kann sie in die Physik übernehmen (Konvex-Kollider aus der Box).
5. **Datenschutz:** Bilder verlassen das Heimnetz nie; nur Labels/Boxen gehen an den Pi. Keine Cloud-Dienste.

## Offen / Risiken
- Depth-Readback (`readPixels` aus Textur-Array, Format `luminance-alpha`/uint16) ist auf der echten Quest ungetestet; wenn das Framebuffer-Format nicht lesbar ist, schaltet sich `tiefe.js` still ab (ein Log-Eintrag).
- `local-floor` ist pro Sitzung leicht anders → für Scans über mehrere Sitzungen braucht es einen gemeinsamen Anker (Boden + Wandecken oder persistenter WebXR-Anker).
- Ohne Raumeinrichtung gibt es keine Meshes; die Raumeinrichtung bleibt der wichtigste Schritt.

Quellen: Meta „WebXR Mixed Reality“ (initiateRoomCapture), Meta Community Forum (camera-access abgelehnt, Depth nur gpu-optimized), UploadVR (Hit-Test über Depth-API, Browser 40.4), W3C WebXR Depth Sensing Module.
