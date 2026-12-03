# SideStore einrichten (für Jimmy)

Einmal ca. 30 Minuten. Danach erneuert sich alles von selbst.
Geprüft am 2026-12-03 gegen die offizielle Anleitung: https://docs.sidestore.io/docs/installation/install

## A. Zweite Apple-ID (5 min)
1. Am PC https://account.apple.com öffnen → „Apple Account erstellen“.
2. Eine **andere E-Mail** als deine normale nehmen (z. B. neue Gmail). Handynummer darf deine sein.
3. Passwort merken (in deinen Passwort-Manager, nirgends sonst).
> Warum: SideStore meldet sich mit dieser Apple-ID an. So bleibt dein Haupt-Account sicher.

## B. Am PC vorbereiten (10 min)
4. **iTunes** installieren, am besten direkt von Apple: https://www.apple.com/de/itunes/ (Microsoft-Store-Version geht notfalls auch).
5. **iloader** installieren (nur von hier, sonst Fake): https://github.com/nab138/iloader/releases/latest/download/iloader-windows-x64.msi

## C. Am iPhone vorbereiten (2 min)
6. App **LocalDevVPN** aus dem App Store laden: https://apps.apple.com/app/localdevvpn/id6755608044
7. Öffnen → „Connect“ → „VPN-Konfiguration erlauben“ → Code eingeben.

## D. SideStore installieren (10 min)
8. iPhone per **USB-Kabel** an den PC. Auf dem iPhone „Vertrauen“ tippen + Code.
9. iloader öffnen → mit der **zweiten Apple-ID** anmelden (Groß-/Kleinschreibung beachten).
10. Dein iPhone auswählen → **„Install SideStore (Stable)“**. iloader legt die Pairing-Datei automatisch aufs iPhone.
11. iPhone: Einstellungen → Allgemein → **VPN & Geräteverwaltung** → unter „Entwickler-App“ deine zweite Apple-ID → **Vertrauen**.
12. iPhone: Einstellungen → Datenschutz & Sicherheit → ganz unten **Entwicklermodus** an → iPhone startet neu → nach dem Neustart „Aktivieren“ + Code.
13. **WLAN an** (mobile Daten reichen nicht!) → LocalDevVPN „Connect“ → **SideStore** öffnen → mit der zweiten Apple-ID anmelden.
14. In SideStore „My Apps“ → auf **„7 DAYS“** neben SideStore tippen → bei Nachfrage „Refresh Now“. Fertig.

## E. Tägliches Auto-Erneuern (5 min)
Wichtig: iOS kann nur **ein VPN gleichzeitig**. LocalDevVPN wirft Tailscale raus. Darum schaltet der Kurzbefehl Tailscale danach wieder an.

15. App **Kurzbefehle** → unten „Automation“ → **+** → **Tageszeit** → z. B. **03:00**, täglich → **„Sofort ausführen“** an, „Bei Ausführung benachrichtigen“ aus → Weiter.
16. Aktionen in dieser Reihenfolge:
    1. **VPN festlegen** → LocalDevVPN → **Verbinden**
    2. **Warten** → 3 Sekunden
    3. **URL öffnen** → `sidestore://`
    4. **Warten** → 2 Sekunden
    5. SideStore-Aktion **„Refresh All Apps“** (in der Aktionssuche „SideStore“ eintippen)
    6. **Warten** → 30 Sekunden
    7. **VPN festlegen** → LocalDevVPN → **Trennen**
    8. **VPN festlegen** → Tailscale → **Verbinden** (nur wenn du Tailscale am iPhone nutzt)
17. Einmal von Hand testen (▶). Danach in SideStore schauen: steht bei den Apps wieder „7 DAYS“?
> Läuft nur, wenn das iPhone nachts im WLAN ist. Fällt ein Tag aus, egal: das Zertifikat hält 7 Tage. Jimmy warnt dich später zusätzlich per ntfy, wenn es knapp wird.
> Die Aktion „Refresh All Apps“ steht nicht in der offiziellen Anleitung, wird aber von vielen so genutzt. Fehlt sie bei dir: sag Claude Bescheid.

## F. Jimmy installieren (später)
18. Die Datei `Jimmy.ipa` aufs iPhone holen (Claude sagt dir, woher, z. B. Download in die Dateien-App).
19. WLAN + LocalDevVPN an → SideStore → „My Apps“ → **+** oben links → `Jimmy.ipa` wählen.
20. Update später genauso. **Nie vorher löschen**, sonst sind die Daten weg.

## Gut zu wissen
- Höchstens **3 Apps** über SideStore (SideStore zählt mit) und 10 neue App-IDs pro Woche.
- Nach einem iOS-Update kann die Pairing-Datei kaputt sein: iPhone an den PC, iloader → „Manage Pairing File“ → bei SideStore „Place“.
- Hilfe: https://docs.sidestore.io/docs/troubleshooting/common-issues
