#!/usr/bin/env bash
# Leitet localhost:9222 auf die WebView-DevTools des Tablets um (nach jedem App-Neustart neu aufrufen).
A="$HOME/platform-tools/adb.exe -s ${ADB_SERIAL:-192.168.1.129:5555}"
P=$($A shell ps | grep jimmypanel | awk '{print $2}' | head -1)
$A forward tcp:9222 localabstract:webview_devtools_remote_$P >/dev/null && echo "DevTools: localhost:9222 (pid $P)"
