# Jimmy aufs iPhone (SideStore)

Voraussetzung: SideStore läuft (siehe `SIDESTORE.md`).

1. **Quelle hinzufügen (einmal, dann siehst du Updates direkt in SideStore):** iPhone im WLAN, LocalDevVPN an → SideStore → „Sources“ → **+** → diese Adresse einfügen:
   `https://github.com/liasmack26-art/jimmy/releases/latest/download/apps.json` → Jimmy → **Install**.
   *Ohne Quelle:* in Safari https://github.com/liasmack26-art/jimmy/releases/latest öffnen → `Jimmy.ipa` laden → SideStore → „My Apps“ → **+** oben links → `Jimmy.ipa` wählen.
2. **Code holen:** Am PC Claude sagen „Mach mir einen Jimmy-Code“ (oder selbst `einmalcode.py` am Pi starten, siehe `INSTALLIEREN.md`). Der Code sieht aus wie `3F2A-91BC-07DE` und gilt 15 Minuten.
3. **Koppeln:** Jimmy öffnen → Code eintippen → „Koppeln“. Mitteilungen **erlauben**.
4. **Standort „Immer“:** Claude-Tab → Regler-Knopf oben rechts → „Standort ‚Immer‘ erlauben“. iOS fragt erst „Beim Verwenden“, später (oder unter Einstellungen → Jimmy → Standort) auf **Immer** stellen. Dann zu Hause, in der Schule und im Gym je einmal „Aktuellen Ort speichern“ tippen.
5. **Push über ntfy:** App **ntfy** aus dem App Store laden und Mitteilungen erlauben. In Jimmys Einstellungen „In ntfy abonnieren“ tippen. Klappt der Sprung nicht, ist das Thema schon kopiert: in ntfy **+** → einfügen → Abonnieren. Mit „Test-Push schicken“ prüfen.
6. **Widget:** Home-Bildschirm lange drücken → „Bearbeiten“ → „Widget hinzufügen“ → **Jimmy** (klein oder mittel). Auch für den Sperrbildschirm da.
7. **Sprechen:** Plus unten rechts **1 Sekunde halten** → Mikrofon und Spracherkennung erlauben. Tipp für eine bessere Stimme: Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → Deutsch → eine „Premium“-Stimme laden. Jimmy nimmt automatisch die beste.
8. **Updates:** Neue Version kommt über die Quelle (Schritt 1) oder als neue `Jimmy.ipa`. **Nie vorher löschen**, sonst ist die Kopplung weg.

Gut zu wissen: Jimmy belegt in SideStore 1 der 3 App-Plätze und 2 App-IDs (App + Widget).
