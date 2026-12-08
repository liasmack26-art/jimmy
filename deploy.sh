#!/usr/bin/env bash
# Spielt den Server, die Web-App (app/dist), die Quest-App (quest/dist) und das Tablet-Panel (tablet/dist), wenn gebaut, auf den Pi (~/jimmy).
# Daten (~/jimmy/data) bleiben.
# Aufruf (Git Bash am PC):  ./deploy.sh   (neu bauen: BUILD_APP=1, BUILD_QUEST=1 und/oder BUILD_TABLET=1 ./deploy.sh)
# Quest-App am Pi unveraendert lassen (nur Server/App/Tablet): NO_QUEST=1 ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
SSH="ssh -i $HOME/.ssh/id_ed25519_jarvispi lias25@jarvis-pi"

if [ "${BUILD_APP:-0}" = 1 ]; then (cd app && npm run build); fi
if [ "${BUILD_QUEST:-0}" = 1 ]; then (cd quest && npm run build); fi
if [ "${BUILD_TABLET:-0}" = 1 ]; then (cd tablet && npm run build); fi

PARTS="server app/dist"
QUEST=0
if [ "${NO_QUEST:-0}" = 1 ]; then echo "Hinweis: NO_QUEST=1, Quest-App am Pi bleibt wie sie ist.";
elif [ -f quest/dist/index.html ]; then PARTS="$PARTS quest/dist"; QUEST=1; else echo "Hinweis: quest/dist fehlt, Quest-App wird nicht aufgespielt."; fi
TABLET=0
if [ -f tablet/dist/index.html ]; then PARTS="$PARTS tablet/dist"; TABLET=1; else echo "Hinweis: tablet/dist fehlt, Tablet-Panel wird nicht aufgespielt."; fi

tar -czf - --exclude='__pycache__' --exclude='.venv' $PARTS | $SSH "QUEST=$QUEST; TABLET=$TABLET;" '
  set -e
  mkdir -p ~/jimmy/data
  cd ~/jimmy && rm -rf app/dist
  if [ "$QUEST" = 1 ]; then rm -rf quest/dist; fi
  if [ "$TABLET" = 1 ]; then rm -rf tablet/dist; fi
  tar -xzf -
  cd server
  chmod +x selftest.sh
  [ -d .venv ] || python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
  if ! cmp -s jimmy.service /etc/systemd/system/jimmy.service; then
    sudo cp jimmy.service /etc/systemd/system/jimmy.service
    sudo systemctl daemon-reload
    sudo systemctl enable jimmy
  fi
  # Schulmanager-Abholer (User-Timer wie die Jarvis-Timer, laeuft mit dem Jarvis-venv)
  mkdir -p ~/.config/systemd/user
  for u in jimmy-schulmanager.service jimmy-schulmanager.timer; do
    cmp -s $u ~/.config/systemd/user/$u || { cp $u ~/.config/systemd/user/$u; SMNEU=1; }
  done
  if [ "${SMNEU:-0}" = 1 ]; then systemctl --user daemon-reload; systemctl --user enable --now jimmy-schulmanager.timer; fi
  sudo systemctl restart jimmy
  sleep 3
  systemctl is-active jimmy
  curl -s http://127.0.0.1:8795/api/health; echo
'
