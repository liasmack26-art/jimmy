"""Mindmaps aus Second-Brain-Notizen: Ueberschriften/Listen = Aeste. Bearbeiten schreibt in die Notiz zurueck."""
import hashlib
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import config
from .auth import require_login
from .util import PathError, contains_secret, sb_path

router = APIRouter(prefix="/api/mindmaps", tags=["mindmaps"], dependencies=[Depends(require_login)])

HEAD = re.compile(r"^(#{1,6})\s+(.*)$")
ITEM = re.compile(r"^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$")


def version_of(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


# ---------- Uebersicht (TREE-Block) ----------

def parse_tree_block() -> list[dict]:
    try:
        html = (config.SECOND_BRAIN / "Uebersicht.html").read_text(encoding="utf-8")
    except OSError:
        return []
    m = re.search(r"const TREE\s*=\s*\[(.*?)\n\];", html, re.S)
    if not m:
        return []
    groups: list[dict] = []
    pat = re.compile(r'\{\s*name:\s*"([^"]+)",\s*color:\s*"([^"]+)"|\{\s*n:\s*"([^"]+)",\s*f:\s*"([^"]+)",\s*d:\s*"([^"]*)"')
    for mm in pat.finditer(m.group(1)):
        if mm.group(1):
            groups.append({"name": mm.group(1), "color": mm.group(2), "leaves": []})
        elif groups:
            groups[-1]["leaves"].append({"n": mm.group(3), "f": mm.group(4), "d": mm.group(5)})
    return groups


@router.get("")
def list_maps():
    out = []
    for g in parse_tree_block():
        for leaf in g["leaves"]:
            out.append({"path": leaf["f"], "title": leaf["n"], "group": g["name"], "color": g["color"],
                        "desc": leaf["d"]})
    return out


@router.get("/about-me")
def about_me():
    children = []
    for gi, g in enumerate(parse_tree_block()):
        children.append({"id": f"g{gi}", "text": g["name"], "color": g["color"], "kind": "group", "children": [
            {"id": f"g{gi}n{li}", "text": leaf["n"], "kind": "note", "path": leaf["f"], "desc": leaf["d"],
             "children": []} for li, leaf in enumerate(g["leaves"])]})
    return {"id": "root", "text": "Lias", "kind": "root", "children": children}


# ---------- Notiz -> Baum ----------

def _clean(s: str) -> str:
    return s.strip()


def parse_note(text: str, title: str) -> dict:
    """Baum aus Markdown. Knoten-ID = Zeilennummer (L1 = erste Zeile)."""
    root = {"id": "root", "text": title, "kind": "root", "level": 0, "children": []}
    heads = [(0, root)]          # (level, node)
    items: list[tuple[int, dict]] = []  # (indent, node) unter der aktuellen Ueberschrift
    in_code = False
    first_h1 = True
    for i, line in enumerate(text.splitlines(), start=1):
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code or not line.strip():
            continue
        h = HEAD.match(line)
        if h:
            level = len(h.group(1))
            if level == 1 and first_h1 and not root["children"]:
                root["text"] = _clean(h.group(2))
                root["id_line"] = i
                first_h1 = False
                continue
            node = {"id": f"L{i}", "text": _clean(h.group(2)), "kind": "heading", "level": level, "children": []}
            while heads and heads[-1][0] >= level:
                heads.pop()
            (heads[-1][1] if heads else root)["children"].append(node)
            heads.append((level, node))
            items = []
            continue
        it = ITEM.match(line)
        if it:
            indent = len(it.group(1).replace("\t", "    "))
            node = {"id": f"L{i}", "text": _clean(it.group(4)), "kind": "item", "level": None, "children": []}
            if it.group(3):
                node["checked"] = it.group(3).strip().lower() == "[x]"
            while items and items[-1][0] >= indent:
                items.pop()
            parent = items[-1][1] if items else heads[-1][1]
            parent["children"].append(node)
            items.append((indent, node))
            continue
        if line.lstrip().startswith("|") or line.strip().startswith(("<", "---")):
            continue
        node = {"id": f"L{i}", "text": _clean(line), "kind": "text", "level": None, "children": []}
        (items[-1][1] if items and line.startswith((" ", "\t")) else heads[-1][1])["children"].append(node)
    root.pop("id_line", None)
    return root


def load(path: str):
    try:
        p = sb_path(path)
    except PathError as e:
        raise HTTPException(status_code=400, detail=str(e))
    text = p.read_bytes().decode("utf-8")
    return p, text


def note_view(path: str) -> dict:
    p, text = load(path)
    return {"path": path, "version": version_of(text), "tree": parse_note(text.replace("\r\n", "\n"), p.stem)}


@router.get("/note")
def get_note(path: str):
    return note_view(path)


# ---------- Bearbeiten ----------

class NodeEdit(BaseModel):
    path: str
    version: str
    id: str
    text: str


class NodeAdd(BaseModel):
    path: str
    version: str
    parent_id: str
    text: str


class NodeDel(BaseModel):
    path: str
    version: str
    id: str


_crlf: dict[str, bool] = {}


def _check(path: str, version: str, new_text: str | None = None):
    p, text = load(path)
    if version_of(text) != version:
        raise HTTPException(status_code=409, detail="Notiz wurde inzwischen geaendert, bitte neu laden")
    if new_text is not None:
        if contains_secret(new_text):
            raise HTTPException(status_code=400, detail="Sieht nach Key/Token aus, wird nicht gespeichert")
        if "\n" in new_text:
            raise HTTPException(status_code=400, detail="Nur eine Zeile pro Knoten")
    _crlf[str(p)] = "\r\n" in text
    return p, text, text.replace("\r\n", "\n").split("\n")


def _line_no(node_id: str, lines: list[str]) -> int:
    if not re.fullmatch(r"L\d+", node_id or ""):
        raise HTTPException(status_code=400, detail="Knoten unbekannt")
    n = int(node_id[1:]) - 1
    if not (0 <= n < len(lines)):
        raise HTTPException(status_code=400, detail="Knoten unbekannt")
    return n


def _subtree_end(lines: list[str], n: int) -> int:
    """Index nach dem letzten Kind von Zeile n."""
    h = HEAD.match(lines[n])
    if h:
        level = len(h.group(1))
        j = n + 1
        while j < len(lines):
            hh = HEAD.match(lines[j])
            if hh and len(hh.group(1)) <= level:
                break
            j += 1
        while j > n + 1 and not lines[j - 1].strip():
            j -= 1
        return j
    it = ITEM.match(lines[n])
    indent = len(it.group(1).replace("\t", "    ")) if it else 0
    j = n + 1
    while j < len(lines):
        ln = lines[j]
        if not ln.strip():
            break
        ii = ITEM.match(ln)
        cur = len(ln) - len(ln.lstrip())
        if HEAD.match(ln) or (ii and len(ii.group(1).replace("\t", "    ")) <= indent) or (not ii and cur <= indent):
            break
        j += 1
    return j


def _write(p, lines: list[str], path: str) -> dict:
    sep = "\r\n" if _crlf.get(str(p)) else "\n"
    p.write_bytes(sep.join(lines).encode("utf-8"))
    return note_view(path)


@router.patch("/node")
def edit_node(e: NodeEdit):
    p, _text, lines = _check(e.path, e.version, e.text)
    n = _line_no(e.id, lines)
    ln = lines[n]
    h, it = HEAD.match(ln), ITEM.match(ln)
    if h:
        lines[n] = f"{h.group(1)} {e.text.strip()}"
    elif it:
        lines[n] = f"{it.group(1)}{it.group(2)} {it.group(3) or ''}{e.text.strip()}"
    else:
        lead = ln[:len(ln) - len(ln.lstrip())]
        lines[n] = lead + e.text.strip()
    return _write(p, lines, e.path)


@router.post("/node")
def add_node(a: NodeAdd):
    p, _text, lines = _check(a.path, a.version, a.text)
    if a.parent_id == "root":
        insert_at, prefix = len(lines), "- "
        while insert_at > 0 and not lines[insert_at - 1].strip():
            insert_at -= 1
        # vor der ersten Unter-Ueberschrift einfuegen, wenn es welche gibt
        for idx, ln in enumerate(lines):
            if HEAD.match(ln) and len(HEAD.match(ln).group(1)) >= 2:
                insert_at = idx
                while insert_at > 0 and not lines[insert_at - 1].strip():
                    insert_at -= 1
                break
    else:
        n = _line_no(a.parent_id, lines)
        insert_at = _subtree_end(lines, n)
        it = ITEM.match(lines[n])
        prefix = (it.group(1) + "  - ") if it else "- "
        if not it and insert_at == n + 1:
            lines.insert(insert_at, "")
            insert_at += 1
    lines.insert(insert_at, prefix + a.text.strip())
    return _write(p, lines, a.path)


@router.delete("/node")
def delete_node(d: NodeDel):
    p, _text, lines = _check(d.path, d.version)
    n = _line_no(d.id, lines)
    end = _subtree_end(lines, n)
    del lines[n:end]
    return _write(p, lines, d.path)
