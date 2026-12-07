"""Schul-Wissen: alle Text-Quellen zu Lias' Schule an einem Ort, durchsuchbar, plus "Worum geht's" je Klassenarbeit.

Quellen (alles nur lesen, am Pi im Second Brain per Syncthing):
- notiz       02_Projekte/Schule/{Schule,Klassenarbeiten,Stundenplan}.md
- merkzettel  02_Projekte/Schule/Merkzettel/*.md|*.html (Lias' eigene Zusammenfassungen)
- unterlage   06_Schule/<Fach>/*.md|*.html|*.txt (Lernseiten, Spickzettel, KA-Themen)
- lernplan    06_Schule/_Schuljahr/_Lernplan/*.md  (Kopie von Desktop\\Schule 2026_2027, Export am PC)
- schuljahr   06_Schule/_Schuljahr/<Fach>/**.md     (Buchseiten-Zusammenfassungen, Export am PC)
- onenote     06_Schule/_OneNote/**.md              (Kursnotizbuecher, Export am PC ueber OneNote-Desktop)
- buch        06_Schule/<Fach>/_buch/text/*.txt     (Schulbuch-Text je Seite, von buch.ps1)
- schulmanager  Klassenarbeiten/Termine aus dem Schulmanager-Cache (in school.py)

Export am PC: 06_Schule/_werkzeug/schule-export.ps1 (Schuljahr-Ordner + OneNote). Graph geht an der Schule nicht
(Admin-Freigabe noetig), deshalb der Weg ueber die OneNote-Desktop-App.
"""
import hashlib
import html
import json
import re
import time
from datetime import date, datetime, timedelta
from pathlib import Path

from . import config
from . import schulmanager as sm

SCHULE = "02_Projekte/Schule"
FACH_DIR = "06_Schule"
TEXT_EXT = {".md", ".html", ".htm", ".txt"}
MAX_DOC = 200_000

_idx: dict = {"t": 0.0, "sig": None, "docs": []}


def fach_of(name: str | None) -> str | None:
    """Ordner-/Dateiname -> Jimmy-Fachname (Mathe, Bio, Geo, Französisch ...), sonst None."""
    if not name:
        return None
    first = re.split(r"[-_ .]", name.strip(), maxsplit=1)[0]
    for cand in (name.strip(), first):
        s = sm.subject_name(cand)
        if s in KNOWN:
            return s
    return None


KNOWN = {"Mathe", "Deutsch", "Englisch", "Französisch", "Physik", "Chemie", "Bio", "NWT", "Geo", "Geschichte", "GK",
         "WBS", "Religion", "BK", "Sport"}


def strip_html(t: str) -> str:
    t = re.sub(r"(?is)<(script|style|svg|head)\b.*?</\1>", " ", t)
    t = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h\d|tr|section)>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html.unescape(t)
    t = re.sub(r"[ \t\r\f\v]+", " ", t)
    return re.sub(r"\n\s*\n+", "\n", t).strip()


def _fold(s: str) -> str:
    s = s.lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    return s


def _files() -> list[tuple[Path, str, str | None]]:
    """(Pfad, Art, Fach) aller Quellen."""
    root = config.SECOND_BRAIN
    out = []
    sch = root / SCHULE
    for n in ("Schule.md", "Klassenarbeiten.md", "Stundenplan.md"):
        if (sch / n).is_file():
            out.append((sch / n, "notiz", None))
    mz = sch / "Merkzettel"
    if mz.is_dir():
        for p in sorted(mz.iterdir()):
            if p.suffix.lower() in TEXT_EXT and p.name.lower() != "readme.md":
                out.append((p, "merkzettel", fach_of(p.stem)))
    fd = root / FACH_DIR
    if fd.is_dir():
        for sub in sorted(fd.iterdir()):
            if not sub.is_dir() or sub.name.startswith("."):
                continue
            if sub.name == "_Schuljahr":
                for p in sorted(sub.rglob("*.md")):
                    rel = p.relative_to(sub).parts
                    if rel[0] == "_Lernplan":
                        out.append((p, "lernplan", None))
                    else:
                        out.append((p, "schuljahr", fach_of(rel[0])))
            elif sub.name == "_OneNote":
                continue          # ueber den Index (mit Fach + Datum)
            elif not sub.name.startswith("_"):
                fach = fach_of(sub.name)
                for p in sorted(sub.iterdir()):
                    if p.is_file() and p.suffix.lower() in TEXT_EXT:
                        out.append((p, "unterlage", fach))
                bt = sub / "_buch" / "text"
                if bt.is_dir():
                    for p in sorted(bt.glob("*.txt")):
                        out.append((p, "buch", fach))
    return out


def _onenote_index() -> dict:
    p = config.SECOND_BRAIN / FACH_DIR / "_OneNote" / "_index.json"
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}


def _book_pages(fach_dir: Path) -> dict[int, int]:
    """pdf-Index -> gedruckte Seite."""
    try:
        d = json.loads((fach_dir / "_buch" / "index.json").read_text(encoding="utf-8"))
        return {int(v): int(k) for k, v in (d.get("seiten") or {}).items()}
    except (OSError, ValueError):
        return {}


def documents(max_age: float = 60.0) -> list[dict]:
    """Alle Dokumente {id, kind, fach, title, date, text}. Neu eingelesen, wenn sich Dateien aendern."""
    now = time.time()
    if _idx["docs"] and now - _idx["t"] < max_age:
        return _idx["docs"]
    files = _files()
    on = _onenote_index()
    on_dir = config.SECOND_BRAIN / FACH_DIR / "_OneNote"
    sig_parts = []
    for p, _, _ in files:
        try:
            sig_parts.append(f"{p}:{p.stat().st_mtime_ns}")
        except OSError:
            pass
    sig_parts.append(str(on.get("stand")))
    sig = hashlib.sha1("|".join(sig_parts).encode()).hexdigest()
    if sig == _idx["sig"]:
        _idx["t"] = now
        return _idx["docs"]
    root = config.SECOND_BRAIN
    docs = []
    books: dict[Path, dict[int, int]] = {}
    for p, kind, fach in files:
        try:
            raw = p.read_text(encoding="utf-8", errors="replace")[:MAX_DOC]
            mtime = p.stat().st_mtime
        except OSError:
            continue
        text = strip_html(raw) if p.suffix.lower() in (".html", ".htm") else raw
        title = p.stem
        if kind == "buch":
            fdir = p.parent.parent.parent
            if fdir not in books:
                books[fdir] = _book_pages(fdir)
            m = re.search(r"(\d+)", p.stem)
            pg = books[fdir].get(int(m.group(1))) if m else None
            title = f"{fach or fdir.name} Buch S. {pg}" if pg else f"{fach or fdir.name} Buch (PDF {p.stem})"
        else:
            m = re.search(r"^#\s+(.+)$", text, re.M)
            if m and kind != "notiz":
                title = m.group(1).strip()[:120]
        docs.append({"id": p.relative_to(root).as_posix(), "kind": kind, "fach": fach, "title": title,
                     "date": datetime.fromtimestamp(mtime).date().isoformat(), "text": text})
    for e in on.get("seiten") or []:
        p = on_dir / e.get("datei", "")
        try:
            text = p.read_text(encoding="utf-8", errors="replace")[:MAX_DOC]
        except OSError:
            continue
        d = str(e.get("geaendert") or "")[:10] or None
        docs.append({"id": p.relative_to(root).as_posix(), "kind": "onenote", "fach": e.get("fach"),
                     "title": f"{e.get('abschnitt')}: {e.get('titel')}", "date": d, "text": text})
    _idx.update(t=now, sig=sig, docs=docs)
    return docs


def stats() -> dict:
    docs = documents()
    kinds: dict[str, int] = {}
    for d in docs:
        kinds[d["kind"]] = kinds.get(d["kind"], 0) + 1
    on = _onenote_index()
    return {"documents": len(docs), "by_kind": kinds, "onenote_export": on.get("stand")}


def _terms(q: str) -> list[str]:
    return [t for t in re.findall(r"\w{2,}", _fold(q)) if t not in {"der", "die", "das", "und", "oder", "im", "in", "zu"}]


def _snippet(text: str, terms: list[str], width: int = 220) -> str:
    f = _fold(text)
    pos = min((f.find(t) for t in terms if f.find(t) >= 0), default=0)
    a = max(0, pos - width // 3)
    s = text[a:a + width].replace("\n", " ").strip()
    return ("…" if a else "") + s + ("…" if a + width < len(text) else "")


def search(query: str, fach: str | None = None, kinds: list[str] | None = None, limit: int = 12) -> list[dict]:
    terms = _terms(query)
    if not terms:
        return []
    fach_n = sm.subject_name(fach) if fach else None
    out = []
    for d in documents():
        if kinds and d["kind"] not in kinds:
            continue
        if fach_n and d["fach"] and d["fach"] != fach_n:
            continue
        ft, ftitle = _fold(d["text"]), _fold(d["title"])
        score = 0.0
        hit_terms = 0
        for t in terms:
            c = ft.count(t)
            if c or t in ftitle:
                hit_terms += 1
            score += min(c, 20) + (8 if t in ftitle else 0)
        if not score:
            continue
        score *= hit_terms / len(terms)                       # alle Woerter getroffen -> besser
        if fach_n and d["fach"] == fach_n:
            score *= 1.5
        if d["kind"] in ("merkzettel", "onenote", "unterlage"):
            score *= 1.2
        out.append({"id": d["id"], "kind": d["kind"], "fach": d["fach"], "title": d["title"], "date": d["date"],
                    "score": round(score, 1), "snippet": _snippet(d["text"], terms)})
    out.sort(key=lambda x: -x["score"])
    return out[:limit]


def read_doc(doc_id: str, max_chars: int = 12000) -> dict | None:
    for d in documents():
        if d["id"] == doc_id:
            t = d["text"]
            return {**{k: d[k] for k in ("id", "kind", "fach", "title", "date")},
                    "text": t[:max_chars], "truncated": len(t) > max_chars}
    return None


# ---------- Material fuer eine Klassenarbeit ----------

def _lines_about(text: str, fach: str, around: int = 2) -> str:
    """Zeilen (mit etwas Umgebung), die das Fach nennen."""
    names = {_fold(fach)} | {_fold(k) for k, v in sm.LONG.items() if v == fach} | \
            {_fold(k) for k, v in sm.ABBR.items() if v == fach and len(k) > 2}
    lines = text.splitlines()
    keep = set()
    for i, ln in enumerate(lines):
        fl = _fold(ln)
        if any(re.search(r"\b" + re.escape(n) + r"\b", fl) for n in names):
            keep.update(range(max(0, i - around), min(len(lines), i + around + 1)))
    return "\n".join(lines[i] for i in sorted(keep))


def exam_material(fach: str, exam_date: str, since: str | None, budget: int = 60000) -> list[dict]:
    """Passende Quellen fuer eine KA: OneNote seit der letzten KA im Fach, Merkzettel, Unterlagen, Lernplan, Notizen.
    Gibt [{id, kind, title, date, text}] zurueck (Text gekuerzt, Summe ca. budget Zeichen)."""
    fach = sm.subject_name(fach)
    start = since or (date.fromisoformat(exam_date) - timedelta(days=70)).isoformat()
    docs = documents()
    picked: list[dict] = []

    def add(d, text, cap):
        t = text.strip()
        if t:
            picked.append({"id": d["id"], "kind": d["kind"], "title": d["title"], "date": d["date"], "text": t[:cap]})

    # 1. Lernplan + Schul-Notizen: nur die Stellen zum Fach
    for d in docs:
        if d["kind"] in ("lernplan", "notiz"):
            add(d, _lines_about(d["text"], fach), 4000)
    # 2. Merkzettel + Unterlagen des Fachs (neuere zuerst, KA-Dateien bevorzugt)
    own = [d for d in docs if d["kind"] in ("merkzettel", "unterlage") and d["fach"] == fach]
    own.sort(key=lambda d: (("ka" in _fold(d["title"])) or ("klausur" in _fold(d["title"])), d["date"] or ""),
             reverse=True)
    mz = [d for d in own if d["kind"] == "merkzettel"][:3]          # Lias' eigene Merkzettel immer dabei
    for d in mz + [d for d in own if d["kind"] == "unterlage"][:5]:
        add(d, d["text"], 5000)
    # 3. OneNote-Seiten des Fachs im Zeitraum (neueste zuerst)
    on = sorted([d for d in docs if d["kind"] == "onenote" and d["fach"] == fach and (d["date"] or "") >= start
                 and (d["date"] or "") <= exam_date], key=lambda d: d["date"] or "", reverse=True)
    for d in on[:30]:
        add(d, d["text"], 5000)
    # Budget einhalten (Reihenfolge = Wichtigkeit)
    out, total = [], 0
    for p in picked:
        if total + len(p["text"]) > budget:
            rest = budget - total
            if rest > 800:
                out.append({**p, "text": p["text"][:rest]})
            break
        out.append(p)
        total += len(p["text"])
    return out
