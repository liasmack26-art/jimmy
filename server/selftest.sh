#!/usr/bin/env bash
# Selbsttest fuer Jimmy am Pi: koppelt ein Test-Geraet, prueft alle Endpunkte (lokal + oeffentliche URL),
# Melder, Push, Quest-Teile (Regal, Log, Stimme, Spracherkennung) und die Nachbar-Dienste (Quest, Jarvis, PC-An-Seite). Das Test-Geraet wird am Ende geloescht.
# Aufruf am Pi:  bash ~/jimmy/server/selftest.sh
# Achtung: ersetzt einen gerade offenen Einmal-Code (dann einfach neu erzeugen).
set -u
cd "$(dirname "$0")"
L=http://127.0.0.1:8795
PUB=https://jarvis-pi.tailbbb2af.ts.net/jimmy
HOST=https://jarvis-pi.tailbbb2af.ts.net
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); printf '  ok    %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  FEHLER %s\n' "$1"; }
code() { curl -s -o /dev/null -w '%{http_code}' -m 20 "$@"; }

echo "== Dienst"
systemctl is-active --quiet jimmy && ok "systemd: jimmy laeuft" || bad "systemd: jimmy laeuft nicht"
[ "$(code $L/api/health)" = 200 ] && ok "health lokal" || bad "health lokal"

echo "== Kopplung"
SETUP=$(.venv/bin/python -c 'from jimmy import db; from jimmy.auth import create_setup_code; db.init(); print(create_setup_code())')
[ "$(code -X POST $L/api/pair -H 'Content-Type: application/json' -d '{"code":"FALSCH-0000"}')" = 403 ] && ok "falscher Code -> 403" || bad "falscher Code"
RESP=$(curl -s -m 20 -X POST $L/api/pair -H 'Content-Type: application/json' \
  -d "{\"code\":\"$SETUP\",\"device_name\":\"Selbsttest\",\"platform\":\"test\"}")
TOKEN=$(printf '%s' "$RESP" | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin).get("token",""))' 2>/dev/null)
[ -n "$TOKEN" ] && ok "Kopplung -> Geraete-Token" || { bad "Kopplung: $RESP"; exit 1; }
A=(-H "Authorization: Bearer $TOKEN")
J=(-H "Content-Type: application/json")
[ "$(code $L/api/todos)" = 401 ] && ok "ohne Token -> 401" || bad "ohne Token nicht 401"

echo "== GET-Endpunkte"
TODAY=$(date +%F)
for p in /api/auth/me /api/status /api/devices "/api/day/$TODAY" /api/week /api/template /api/proposals \
         /api/todos "/api/todos?status=abgelehnt" /api/school/timetable /api/school/day /api/school/exams \
         /api/school/homework /api/school/grades /api/school/schulmanager /api/school/sources "/api/school/search?q=Mathe" "/api/school/prep?date=$TODAY" /api/mindmaps /api/mindmaps/about-me \
         "/api/mindmaps/note?path=02_Projekte/Schule/Stundenplan.md" /api/claude/overview /api/claude/sessions /api/claude/costs \
         /api/claude/usage /api/chat/conversations /api/location/latest /api/location/regions /api/push \
         /api/notifications /api/settings; do
  c=$(code "${A[@]}" "$L$p"); [ "$c" = 200 ] && ok "GET $p" || bad "GET $p -> $c"
done

echo "== Schreiben (wird wieder geloescht)"
B=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/blocks -d "{\"date\":\"$TODAY\",\"start\":\"23:00\",\"end\":\"23:20\",\"title\":\"Selbsttest\",\"category\":\"sonstiges\"}")
BID=$(printf '%s' "$B" | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin)["id"])' 2>/dev/null)
[ -n "$BID" ] && ok "Block anlegen" || bad "Block anlegen: $B"
P=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/blocks/$BID/longer -d '{"minutes":10}')
PID=$(printf '%s' "$P" | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin)["proposal"]["id"])' 2>/dev/null)
[ -n "$PID" ] && ok "Brauche laenger -> Vorschlag" || bad "Brauche laenger: $P"
[ "$(code "${A[@]}" -X POST $L/api/proposals/$PID/reject)" = 200 ] && ok "Vorschlag ablehnen" || bad "Vorschlag ablehnen"
[ "$(code "${A[@]}" -X DELETE $L/api/blocks/$BID)" = 200 ] && ok "Block loeschen" || bad "Block loeschen"
T=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/todos -d '{"text":"Selbsttest-Todo","category":"sonstiges","priority":3}')
TID=$(printf '%s' "$T" | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin)["todo"]["id"])' 2>/dev/null)
[ -n "$TID" ] && ok "Todo anlegen" || bad "Todo anlegen: $T"
[ "$(code "${A[@]}" "${J[@]}" -X POST $L/api/todos/$TID/postpone -d '{}')" = 200 ] && ok "Todo aufschieben" || bad "Todo aufschieben"
[ "$(code "${A[@]}" -X POST $L/api/todos/$TID/done)" = 200 ] && ok "Todo abhaken" || bad "Todo abhaken"
[ "$(code "${A[@]}" -X DELETE $L/api/todos/$TID)" = 200 ] && ok "Todo loeschen" || bad "Todo loeschen"
H=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/school/homework -d '{"subject":"Test","text":"Selbsttest"}')
HID=$(printf '%s' "$H" | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin)["id"])' 2>/dev/null)
[ -n "$HID" ] && [ "$(code "${A[@]}" -X DELETE $L/api/school/homework/$HID)" = 200 ] && ok "Hausaufgabe an/weg" || bad "Hausaufgabe"
[ "$(code "${A[@]}" "${J[@]}" -X PATCH $L/api/settings -d '{"prep_minutes_before":10}')" = 200 ] && ok "Einstellungen" || bad "Einstellungen"
[ "$(code "${A[@]}" "${J[@]}" -X POST $L/api/location -d '{"points":[{"lat":47.6,"lon":7.66,"accuracy":50}]}')" = 200 ] && ok "Standort" || bad "Standort"
[ "$(code "${A[@]}" "${J[@]}" -X POST $L/api/location/region -d '{"region":"test","event":"enter"}')" = 200 ] && ok "Region" || bad "Region"

echo "== Chat (SSE)"
CID=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/chat/conversations -d '{"title":"Selbsttest"}' \
  | .venv/bin/python -c 'import sys,json; print(json.load(sys.stdin)["id"])')
CHAT=$(curl -s -N -m 120 "${A[@]}" "${J[@]}" -H 'Accept: text/event-stream' -X POST $L/api/chat \
  -d "{\"message\":\"Selbsttest: antworte nur mit OK.\",\"mode\":\"text\",\"conversation_id\":$CID}")
curl -s -o /dev/null -m 20 "${A[@]}" -X DELETE $L/api/chat/conversations/$CID
if printf '%s' "$CHAT" | grep -q '^event: done'; then ok "Chat: Antwort kommt"
elif printf '%s' "$CHAT" | grep -q 'Kein API-Key'; then ok "Chat: sauberer Hinweis 'Kein API-Key'"
else bad "Chat: $(printf '%s' "$CHAT" | tail -3)"; fi

echo "== Push (ntfy)"
[ "$(code "${A[@]}" -X POST $L/api/push/test)" = 200 ] && ok "ntfy-Testnachricht gesendet" || bad "ntfy-Test"

echo "== Melder"
MT=$(grep -E '^JIMMY_MELDER_TOKEN=' ~/jimmy/jimmy.env 2>/dev/null | head -1 | cut -d= -f2-)
if [ -n "$MT" ]; then
  M=(-H "Authorization: Bearer $MT")
  SID="selftest-$(date +%s)"
  [ "$(code "${M[@]}" "${J[@]}" -X POST $L/api/melder/event -d "{\"session_id\":\"$SID\",\"device\":\"pc\",\"cwd\":\"/tmp\",\"event\":\"Stop\",\"last_message\":\"Selbsttest\"}")" = 200 ] \
    && ok "Melder-Ereignis" || bad "Melder-Ereignis"
  [ "$(code "${A[@]}" -X POST $L/api/claude/sessions/$SID/dismiss)" = 200 ] && ok "Test-Session ausblenden" || bad "Session ausblenden"
  [ "$(code "${M[@]}" "$L/api/melder/replies?device=selftest")" = 200 ] && ok "Melder: Antworten abholen" || bad "Melder: Antworten"
  [ "$(code "${A[@]}" $L/api/melder/replies)" = 401 ] && ok "Geraete-Token darf nicht als Melder" || bad "Melder-Schutz"
else
  bad "JIMMY_MELDER_TOKEN fehlt in jimmy.env"
fi

echo "== Quest: Regal, Log, Stimme, Spracherkennung"
PY=.venv/bin/python
MR=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/models -d '{"name":"Selbsttest-Wuerfel","teile":[{"name":"Wuerfel","form":"box","groesse":[0.1,0.1,0.1],"pos":[0,0.05,0],"farbe":"#3366ff","material":"glanz"},{"form":"teekanne"}]}')
MID=$(printf '%s' "$MR" | $PY -c 'import sys,json; d=json.load(sys.stdin); print(d["id"] if d.get("teile")==1 else "")' 2>/dev/null)
[ -n "$MID" ] && ok "Modell anlegen (unbekannte Form gefiltert)" || bad "Modell anlegen: $MR"
[ "$(code "${A[@]}" $L/api/models)" = 200 ] && ok "GET /api/models" || bad "GET /api/models"
MG=$(curl -s -m 20 "${A[@]}" $L/api/models/$MID | $PY -c 'import sys,json; print(json.load(sys.stdin)["modell"]["teile"][0]["form"])' 2>/dev/null)
[ "$MG" = box ] && ok "GET /api/models/{id}" || bad "GET /api/models/{id} -> $MG"
[ "$(code "${A[@]}" "${J[@]}" -X PATCH $L/api/models/$MID -d '{"name":"Selbsttest-2"}')" = 200 ] && ok "Modell umbenennen" || bad "Modell umbenennen"
[ "$(code "${A[@]}" -X DELETE $L/api/models/$MID)" = 200 ] && ok "Modell loeschen" || bad "Modell loeschen"
[ "$(code "${A[@]}" "${J[@]}" -X POST $L/api/models -d '{"teile":[]}')" = 400 ] && ok "kaputtes Modell -> 400" || bad "kaputtes Modell nicht 400"
# Modell-Bibliothek (fertige GLBs in ~/jimmy/data/modelle): Liste, eine Datei (Magic glTF), ohne Token 401
LB=$(curl -s -m 20 "${A[@]}" $L/api/models/library | $PY -c 'import sys,json; d=json.load(sys.stdin); print(len(d), d[0]["id"] if d else "")' 2>/dev/null)
LN=${LB%% *}; LID=${LB#* }
[ -n "$LN" ] && [ "$LN" -gt 0 ] 2>/dev/null && ok "GET /api/models/library ($LN Modelle)" || bad "GET /api/models/library -> $LB"
if [ -n "$LID" ] && [ "$LID" != "$LB" ]; then
  MAG=$(curl -s -m 30 "${A[@]}" $L/api/models/library/$LID.glb | head -c 4)
  [ "$MAG" = glTF ] && ok "GET /api/models/library/$LID.glb (glTF)" || bad "Bibliothek-GLB $LID -> $MAG"
fi
[ "$(code $L/api/models/library)" = 401 ] && ok "Bibliothek ohne Token -> 401" || bad "Bibliothek ohne Token"
[ "$(code "${A[@]}" $L/api/models/library/gibtsnicht.glb)" = 404 ] && ok "Bibliothek unbekannt -> 404" || bad "Bibliothek unbekannt nicht 404"
LT=$(date +%s)000
[ "$(code "${J[@]}" -X POST $L/api/quest/log -d "{\"session\":\"selftest\",\"entries\":[{\"t\":$LT,\"lvl\":\"info\",\"msg\":\"Selbsttest ohne Token\"}]}")" = 200 ]   && ok "Quest-Log ohne Token" || bad "Quest-Log ohne Token"
LG=$(curl -s -m 20 "${A[@]}" "$L/api/quest/log?n=5" | $PY -c 'import sys,json; print(any(e.get("msg")=="Selbsttest ohne Token" and e.get("auth") is False for e in json.load(sys.stdin)))' 2>/dev/null)
[ "$LG" = True ] && ok "Quest-Log lesen (auth:false)" || bad "Quest-Log lesen -> $LG"
[ "$(code $L/api/quest/log)" = 401 ] && ok "Quest-Log lesen ohne Token -> 401" || bad "Quest-Log lesen ohne Token"
TS=$(curl -s -m 20 "${A[@]}" $L/api/tts/status)
printf '%s' "$TS" | $PY -c 'import sys,json; d=json.load(sys.stdin); assert "edge_available" in d and "engine" in d' 2>/dev/null   && ok "TTS-Status (engine: $(printf '%s' "$TS" | $PY -c 'import sys,json; print(json.load(sys.stdin)["engine"])'))" || bad "TTS-Status: $TS"
TT=$(curl -s -m 40 -o /tmp/jimmy-selftest.mp3 -w '%{http_code} %{content_type} %{size_download}' "${A[@]}" "${J[@]}" -D /tmp/jimmy-selftest.hdr   -X POST $L/api/tts -d '{"text":"Selbsttest.","engine":"edge"}')
case "$TT" in "200 audio/mpeg "*) [ "${TT##* }" -gt 1000 ] && grep -qi '^x-jimmy-voice: edge' /tmp/jimmy-selftest.hdr   && ok "TTS Edge -> MP3 (${TT##* } Bytes)" || bad "TTS Edge: $TT";; *) bad "TTS Edge: $TT";; esac
rm -f /tmp/jimmy-selftest.mp3 /tmp/jimmy-selftest.hdr
SS=$(curl -s -m 20 "${A[@]}" $L/api/stt/status | $PY -c 'import sys,json; print(json.load(sys.stdin)["available"])' 2>/dev/null)
[ "$SS" = True ] && ok "STT-Status: Deepgram-Key da" || { [ "$SS" = False ] && bad "STT-Status: kein Deepgram-Key" || bad "STT-Status -> $SS"; }
[ "$(code "${A[@]}" -H 'Content-Type: text/plain' -X POST $L/api/stt -d 'kein audio')" = 415 ] && ok "STT falscher Typ -> 415" || bad "STT falscher Typ"
# Live-Spracherkennung (WebSocket): falsches Token -> fehler; echtes Token -> bereit, 0,5 s Stille, stop -> zu.
# Lokal und ueber den Funnel (prueft, dass WebSockets durch /jimmy durchgehen).
stt_live() {
  JT="$TOKEN" $PY - "$1" <<'PYEOF' 2>&1
import asyncio, json, os, sys
from websockets.asyncio.client import connect
async def main(url):
    async with connect(url, open_timeout=15) as ws:
        await ws.send(json.dumps({"typ": "start", "token": "jmy_falsch"}))
        if json.loads(await asyncio.wait_for(ws.recv(), 10)).get("msg") != "Nicht angemeldet":
            return "Auth-Fehler fehlt"
    async with connect(url, open_timeout=15) as ws:
        await ws.send(json.dumps({"typ": "start", "token": os.environ["JT"], "rate": 16000}))
        m = json.loads(await asyncio.wait_for(ws.recv(), 15))
        if m.get("typ") != "bereit":
            return f"statt bereit: {m}"
        for _ in range(25):
            await ws.send(b"\x00\x00" * 320)
            await asyncio.sleep(0.02)
        await ws.send(json.dumps({"typ": "stop"}))
        try:
            while True:
                await asyncio.wait_for(ws.recv(), 10)
        except Exception as e:  # noqa: BLE001
            return "ok" if type(e).__name__.startswith("ConnectionClosed") else type(e).__name__
print(asyncio.run(main(sys.argv[1])))
PYEOF
}
R=$(stt_live "ws://127.0.0.1:8795/api/stt/live" | tail -1); [ "$R" = ok ] && ok "STT live (WebSocket lokal)" || bad "STT live lokal: $R"
R=$(stt_live "wss://jarvis-pi.tailbbb2af.ts.net/jimmy/api/stt/live" | tail -1); [ "$R" = ok ] && ok "STT live ueber Funnel (wss)" || bad "STT live ueber Funnel: $R"

echo "== Zimmer, Wetter, Panel"
RM=$(curl -s -m 20 "${A[@]}" $L/api/room | $PY -c 'import sys,json; d=json.load(sys.stdin); print(d["ursprung"], len(d["items"]))' 2>/dev/null)
case "$RM" in "ecke_boden "*) ok "GET /api/room ($RM Items)";; *) bad "GET /api/room -> $RM";; esac
# Raum-Scan: nur lesend bzw. mit kaputtem Scan pruefen (ein echter Scan der Quest wird nie ueberschrieben)
SI=$(curl -s -m 20 "${A[@]}" $L/api/room | $PY -c 'import sys,json; d=json.load(sys.stdin); print("scan_info" in d, (d.get("scan_info") or {}).get("ebenen"))' 2>/dev/null)
case "$SI" in "True "*) ok "GET /api/room: scan_info ($SI)";; *) bad "GET /api/room: scan_info fehlt -> $SI";; esac
c=$(code "${A[@]}" $L/api/room/scan); [ "$c" = 200 ] || [ "$c" = 404 ] && ok "GET /api/room/scan -> $c" || bad "GET /api/room/scan -> $c"
[ "$(code "${A[@]}" "${J[@]}" -X PUT $L/api/room/scan -d '{"version":1,"ebenen":[],"meshes":[]}')" = 400 ] && ok "PUT /api/room/scan leer -> 400" || bad "PUT /api/room/scan leer nicht 400"
[ "$(code -X PUT $L/api/room/scan -d '{}')" = 401 ] && ok "PUT /api/room/scan ohne Token -> 401" || bad "PUT /api/room/scan ohne Token"
DV=$(curl -s -m 20 "${A[@]}" $L/api/room/devices | $PY -c 'import sys,json; print(len(json.load(sys.stdin)))' 2>/dev/null)
[ -n "$DV" ] && [ "$DV" -gt 0 ] && ok "GET /api/room/devices ($DV Geraete)" || bad "GET /api/room/devices -> $DV"
DA=$(curl -s -m 20 "${A[@]}" "${J[@]}" -X POST $L/api/room/devices/tv/action -d '{"aktion":"umschalten"}')
printf '%s' "$DA" | $PY -c 'import sys,json; assert "ok" in json.load(sys.stdin)' 2>/dev/null && ok "Geraete-Aktion (Fire TV) -> $DA" || bad "Geraete-Aktion: $DA"
[ "$(code "${A[@]}" $L/api/room/hue/lights)" = 200 ] && ok "GET /api/room/hue/lights" || bad "GET /api/room/hue/lights"
WT=$(curl -s -m 30 "${A[@]}" $L/api/weather | $PY -c 'import sys,json; d=json.load(sys.stdin); print(d.get("ok"), (d.get("jetzt") or {}).get("temp"), (d.get("jetzt") or {}).get("text"), len(d.get("stunden") or []))' 2>/dev/null)
case "$WT" in "True "*" 12") ok "Wetter: $WT";; *) bad "Wetter -> $WT";; esac
PS=$(curl -s -m 40 "${A[@]}" $L/api/panel/summary | $PY -c 'import sys,json; d=json.load(sys.stdin); print(",".join(k for k in ("wetter","hausaufgaben","block","schulstunde","claude","schlaf") if d.get(k) is None) or "alle")' 2>/dev/null)
[ "$PS" = alle ] && ok "Panel-Uebersicht (alle Teile da)" || bad "Panel-Uebersicht, fehlt: $PS"

echo "== Oeffentliche URL (Funnel)"
[ "$(code $PUB/api/health)" = 200 ] && ok "oeffentlich: health" || bad "oeffentlich: health"
[ "$(code $PUB/api/todos)" = 401 ] && ok "oeffentlich: ohne Token 401" || bad "oeffentlich: ohne Token"
[ "$(code "${A[@]}" $PUB/api/claude/overview)" = 200 ] && ok "oeffentlich: mit Token 200" || bad "oeffentlich: mit Token"
[ "$(code https://jarvis-pi.tailbbb2af.ts.net:8445/api/health)" = 200 ] && ok "Tailnet :8445" || bad "Tailnet :8445"
c=$(code $PUB/quest/)
if [ "$c" = 200 ]; then ok "oeffentlich: Quest-App /jimmy/quest/ -> 200"
elif [ "$c" = 503 ]; then ok "oeffentlich: /jimmy/quest/ -> 503 (Hinweis: Quest-App noch nicht gebaut/aufgespielt)"
else bad "oeffentlich: /jimmy/quest/ -> $c"; fi

echo "== Nachbarn (duerfen nicht kaputt sein)"
c=$(code $HOST/); [ "$c" = 200 ] || [ "$c" = 302 ] && ok "Quest (443 /) -> $c" || bad "Quest -> $c"
c=$(code $HOST:8443/); [ "$c" = 200 ] && ok "Jarvis (8443) -> $c" || bad "Jarvis -> $c"
c=$(code $HOST:10000/); [ "$c" = 200 ] && ok "PC-An-Seite (10000) -> $c" || bad "PC-An-Seite -> $c"

echo "== Aufraeumen"
[ "$(code "${A[@]}" -X POST $L/api/auth/logout)" = 200 ] && ok "Test-Geraet geloescht" || bad "Test-Geraet loeschen"
[ "$(code "${A[@]}" $L/api/auth/me)" = 401 ] && ok "Token danach ungueltig" || bad "Token noch gueltig"

echo
echo "Ergebnis: $PASS ok, $FAIL Fehler"
[ "$FAIL" = 0 ]
