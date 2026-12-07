"""Erzeugt einen Einmal-Code zum Koppeln der iPhone-App (oder fuer einen Passkey der alten PWA).
15 Minuten gueltig, 5 Fehlversuche. Ein neuer Code ersetzt den alten.

Am Pi:  cd ~/jimmy/server && .venv/bin/python einmalcode.py
"""
from jimmy import config, db
from jimmy.auth import create_setup_code

db.init()
code = create_setup_code()
print()
print(f"  Einmal-Code:  {code}")
print(f"  Gueltig {config.SETUP_CODE_MINUTES} Minuten. In der Jimmy-App beim Koppeln eingeben.")
print()
