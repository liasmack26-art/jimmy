# Jimmy-Panel (Fire HD 10, 2017)

Eigene WebView-Hülle `de.lias.jimmypanel`, zeigt https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/ (Ordner `../tablet/`) im Vollbild, quer.

## Warum eigene Hülle
- Fire OS 5.3.7.3 lässt ohne Root **nichts** deaktivieren (`pm disable-user`, `pm hide`, `pm uninstall --user 0` sind gesperrt). Amazon-Apps bleiben also drauf.
- Android 5 kennt die Let's-Encrypt-Wurzel (ISRG Root X1/X2) nicht. `CertCheck.java` prüft den Pi selbst (System-Wurzeln + `assets/*.der`), merkt sich das Blatt-Zertifikat und lässt die WebView nur bei genau diesem Zertifikat weiter.
- WebView ist Chromium 84, die Tablet-Seite ist darauf gebaut (ES2019).

## Was sie kann
- Startbildschirm (HOME) + Bedienungshilfe-Dienst `HomeWatcher`: sobald der Amazon-Launcher aufgeht, holt er Jimmy zurück (kurzer Blitz).
- Bildschirm bleibt an, Vollbild (immersive), Zurück verlässt die App nie, fremde Seiten werden nicht geöffnet.
- Nach Neustart: Amazon-Sperrbildschirm einmal wegwischen (lässt sich ohne Root nicht abschalten), dann Jimmy.
- **Notfall-Menü:** 5x schnell oben links in die Ecke tippen → Neu laden / Android-Einstellungen / Amazon-Startseite (10 min Pause).
- Für die Seite: `window.JimmyPanel.version()`, `.reload()`, `.setBrightness(0..1, -1 = System)`, `.screenOff()` (Bildschirm wirklich aus, braucht Geräteadmin), `.wakeAt(ms)` (Wecker, 0 = löschen), `.info()` → `{battery, charging, admin}`. Nach Wecken/Entsperren ruft die Hülle `window.onJimmyPanel('resume')`.
- Bildschirm aus → Wecken nur per Power-Taste oder `wakeAt`; danach kommt Amazons Sperrbildschirm (Uhr), einmal wischen. Über Amazons Sperrbildschirm darf sich ohne Root keine App legen (getestet 2026-12-07).
- Mikro/Kamera-Freigabe nur für die eigene Seite (für später „Hey Jimmy").
- Debuggen: `tools/cdp-forward.sh`, dann `node tools/cdp.mjs "JS"` (oder `chrome://inspect`).

## Bauen / Aufspielen
Braucht `~/android-sdk/bt/android-14` (build-tools 34) und `~/android-sdk/pf/android-34` (android.jar), JDK.
```
./build.sh install          # baut out/jimmy-panel.apk und installiert per ADB
```
Signier-Schlüssel: `~/.android/jimmy-panel.keystore` (nicht im Repo; neue Signatur = vorher deinstallieren).
Andere Adresse: `adb shell am start -n de.lias.jimmypanel/.MainActivity --es url https://...`

## Einrichtung am Tablet (einmalig, per ADB)
```
adb shell content insert --uri content://settings/secure --bind name:s:enabled_accessibility_services --bind value:s:de.lias.jimmypanel/de.lias.jimmypanel.HomeWatcher
adb shell content insert --uri content://settings/secure --bind name:s:accessibility_enabled --bind value:i:1
adb shell settings put global stay_on_while_plugged_in 3
adb shell settings put global wifi_sleep_policy 2      # WLAN (und ADB) bleibt bei Bildschirm aus
adb shell dpm set-active-admin de.lias.jimmypanel/.AdminReceiver
```
(`settings put secure …` wird von Fire OS still ignoriert, `content insert` geht.)

## ADB über WLAN
`adb tcpip 5555` + `adb connect <IP>:5555` (Tablet zuletzt 192.168.1.129). Hält ohne Root nur bis zum nächsten Neustart, danach einmal per USB wieder `adb tcpip 5555`.
