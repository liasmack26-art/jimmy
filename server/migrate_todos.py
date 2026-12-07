"""Uebernimmt die offenen Todos aus SecondBrain/Todo.md in Jimmys Datenbank (einmalig, doppelt-sicher).

Am Pi:  cd ~/jimmy/server && .venv/bin/python migrate_todos.py [pfad/zu/Todo.md] [--trocken]
Todo.md selbst wird NICHT geaendert.
"""
import re
import sys
from pathlib import Path

from jimmy import config, db
from jimmy.todos import TodoIn, insert_todo

AREA_TO_CATEGORY = {
    "schule": "schule", "privat": "privat", "ziele": "privat", "vivi": "privat", "ideen": "sonstiges",
    "smart home": "sonstiges", "sonstiges": "sonstiges",
}
LINE = re.compile(r"^- \[ \] (.+?)\s*\(([^()]*?),\s*seit (\d{4}-\d{2}-\d{2})\)\s*$")


def parse(text: str) -> list[dict]:
    out = []
    in_open = False
    for ln in text.splitlines():
        if ln.startswith("## "):
            in_open = ln.strip().lower() == "## offen"
            continue
        if not in_open or not ln.startswith("- [ ]"):
            continue
        m = LINE.match(ln.strip())
        if m:
            text_, area, since = m.groups()
        else:
            text_, area, since = ln[5:].strip(), "Sonstiges", None
        out.append({"text": text_.strip(), "area": area.strip(), "since": since})
    return out


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--trocken" in sys.argv
    path = Path(args[0]) if args else config.SECOND_BRAIN / "Todo.md"
    items = parse(path.read_text(encoding="utf-8"))
    db.init()
    with db.db() as con:
        existing = {r["text"] for r in con.execute("SELECT text FROM todos")}
    added = 0
    for it in items:
        if it["text"] in existing:
            continue
        cat = AREA_TO_CATEGORY.get(it["area"].lower(), "projekte")
        if dry:
            print(f"[{cat}] {it['text'][:90]} ({it['area']})")
        else:
            insert_todo(TodoIn(text=it["text"], category=cat, priority=2, source="umzug", source_detail=it["area"]),
                        created=f"{it['since']}T00:00:00+01:00" if it["since"] else None)
        added += 1
    print(f"{len(items)} offene Todos in {path.name}, {added} {'wuerden' if dry else 'wurden'} uebernommen, "
          f"{len(items) - added} waren schon da.")


if __name__ == "__main__":
    main()
