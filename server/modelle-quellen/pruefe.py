"""GLB pruefen und Quest-tauglich machen (ohne Kompressions-Erweiterungen).

  lies(glb)                  -> (json, bin)   prueft Magic 'glTF', Version 2, Laengen, Chunks
  pruefe(glb)                -> Bericht       nur eingebettete Daten, keine Draco/Meshopt/Basisu/WebP, Bilder PNG/JPG
  bette_bilder_ein(glb, f)   -> glb           externe Bild-URIs per f(uri)->bytes in den BIN-Chunk holen
  mache_tauglich(glb, max)   -> (glb, bericht) Texturen schrittweise verkleinern (2048 -> 1024 -> 512), bis <= max

Auch als Kommandozeile: python -I pruefe.py <ordner-mit-glbs>  (prueft alle *.glb, Exit 1 bei Fehler)
"""
import io
import json
import struct
import sys
from pathlib import Path

VERBOTEN = {"KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression",
            "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif"}


class GlbFehler(ValueError):
    pass


def lies(data: bytes):
    if len(data) < 20 or data[:4] != b"glTF":
        raise GlbFehler("keine GLB-Datei (Magic 'glTF' fehlt)")
    ver, total = struct.unpack("<II", data[4:12])
    if ver != 2:
        raise GlbFehler(f"glTF-Version {ver} statt 2")
    if total != len(data):
        raise GlbFehler("Laenge im Kopf stimmt nicht")
    jl, jt = struct.unpack("<I4s", data[12:20])
    if jt != b"JSON":
        raise GlbFehler("erster Chunk ist nicht JSON")
    gj = json.loads(data[20:20 + jl].decode("utf8"))
    bin_ = b""
    o = 20 + jl
    if o + 8 <= len(data):
        bl, bt = struct.unpack("<I4s", data[o:o + 8])
        if bt != b"BIN\x00":
            raise GlbFehler("zweiter Chunk ist nicht BIN")
        bin_ = data[o + 8:o + 8 + bl]
    return gj, bin_


def schreibe(gj: dict, bin_: bytes) -> bytes:
    js = json.dumps(gj, separators=(",", ":"), ensure_ascii=False).encode("utf8")
    js += b" " * ((4 - len(js) % 4) % 4)
    bin_ = bytes(bin_) + b"\x00" * ((4 - len(bin_) % 4) % 4)
    teile = [struct.pack("<I4s", len(js), b"JSON"), js]
    if bin_:
        teile += [struct.pack("<I4s", len(bin_), b"BIN\x00"), bin_]
    body = b"".join(teile)
    return struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body


def _views(gj, bin_):
    return [bytes(bin_[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]) for v in gj.get("bufferViews", [])]


def _neu_packen(gj, stuecke):
    """bufferViews neu hintereinanderlegen (4-Byte-Ausrichtung)."""
    out = bytearray()
    for v, s in zip(gj["bufferViews"], stuecke):
        while len(out) % 4:
            out.append(0)
        v["buffer"] = 0
        v["byteOffset"] = len(out)
        v["byteLength"] = len(s)
        out.extend(s)
    while len(out) % 4:
        out.append(0)
    gj["buffers"] = [{"byteLength": len(out)}]
    return bytes(out)


def zaehle_teile(gj) -> int:
    """Anzahl Knoten mit Mesh, die von der Szene aus erreichbar sind (= Teile fuers Zerlegen)."""
    nodes = gj.get("nodes", [])
    szene = gj.get("scenes", [{}])[gj.get("scene", 0)] if gj.get("scenes") else {"nodes": list(range(len(nodes)))}
    n, stapel, gesehen = 0, list(szene.get("nodes", [])), set()
    while stapel:
        i = stapel.pop()
        if i in gesehen or i >= len(nodes):
            continue
        gesehen.add(i)
        if "mesh" in nodes[i]:
            n += 1
        stapel += nodes[i].get("children", [])
    return n


def pruefe(data: bytes) -> dict:
    gj, bin_ = lies(data)
    ext = set(gj.get("extensionsUsed", [])) | set(gj.get("extensionsRequired", []))
    schlecht = ext & VERBOTEN
    if schlecht:
        raise GlbFehler("Erweiterung nicht erlaubt: " + ", ".join(sorted(schlecht)))
    bufs = gj.get("buffers", [])
    if len(bufs) > 1 or any("uri" in b for b in bufs):
        raise GlbFehler("externe Buffer")
    for b in bufs:
        if b["byteLength"] > len(bin_):
            raise GlbFehler("BIN-Chunk zu kurz")
    for v in gj.get("bufferViews", []):
        if v.get("byteOffset", 0) + v["byteLength"] > len(bin_):
            raise GlbFehler("bufferView ausserhalb des Buffers")
    views = _views(gj, bin_) if gj.get("bufferViews") else []
    for im in gj.get("images", []):
        if "uri" in im:
            raise GlbFehler("externes Bild: " + str(im["uri"])[:60])
        d = views[im["bufferView"]]
        if not (d[:3] == b"\xff\xd8\xff" or d[:8] == b"\x89PNG\r\n\x1a\n"):
            raise GlbFehler("Bild ist kein PNG/JPG")
    if not gj.get("meshes"):
        raise GlbFehler("keine Meshes")
    return {"teile": zaehle_teile(gj), "meshes": len(gj["meshes"]), "bilder": len(gj.get("images", [])),
            "erweiterungen": sorted(ext)}


def bette_bilder_ein(data: bytes, lade) -> bytes:
    gj, bin_ = lies(data)
    if not any("uri" in im for im in gj.get("images", [])):
        return data
    gj.setdefault("bufferViews", [])
    stuecke = _views(gj, bin_)
    for im in gj["images"]:
        uri = im.pop("uri", None)
        if uri is None:
            continue
        if uri.startswith("data:"):
            raise GlbFehler("data-URI-Bilder nicht unterstuetzt")
        d = lade(uri)
        im["mimeType"] = "image/png" if d[:4] == b"\x89PNG" else "image/jpeg"
        gj["bufferViews"].append({"buffer": 0, "byteOffset": 0, "byteLength": len(d)})
        stuecke.append(d)
        im["bufferView"] = len(gj["bufferViews"]) - 1
    return schreibe(gj, _neu_packen(gj, stuecke))


def verkleinere_texturen(data: bytes, max_kante: int) -> bytes:
    from PIL import Image
    gj, bin_ = lies(data)
    if not gj.get("images"):
        return data
    stuecke = _views(gj, bin_)
    for im in gj["images"]:
        d = stuecke[im["bufferView"]]
        bild = Image.open(io.BytesIO(d))
        if max(bild.size) <= max_kante and len(d) < 400_000:
            continue
        f = min(1.0, max_kante / max(bild.size))
        if f < 1.0:
            bild = bild.resize((max(1, int(bild.width * f)), max(1, int(bild.height * f))), Image.LANCZOS)
        out = io.BytesIO()
        alpha = bild.mode in ("RGBA", "LA") or (bild.mode == "P" and "transparency" in bild.info)
        if alpha:
            bild.save(out, "PNG", optimize=True)
            im["mimeType"] = "image/png"
        else:
            bild.convert("RGB").save(out, "JPEG", quality=85, optimize=True)
            im["mimeType"] = "image/jpeg"
        neu = out.getvalue()
        if len(neu) < len(d):
            stuecke[im["bufferView"]] = neu
        else:
            im["mimeType"] = "image/png" if d[:4] == b"\x89PNG" else "image/jpeg"
    return schreibe(gj, _neu_packen(gj, stuecke))


def mache_tauglich(data: bytes, max_bytes: int):
    bericht = pruefe(data)
    notiz = ""
    for kante in (2048, 1024, 512):
        if len(data) <= max_bytes:
            break
        data = verkleinere_texturen(data, kante)
        notiz = f"Texturen <= {kante}px"
    if len(data) > max_bytes:
        raise GlbFehler(f"zu gross ({len(data) / 1e6:.1f} MB) auch nach Textur-Verkleinerung")
    bericht = pruefe(data)
    bericht["notiz"] = notiz
    return data, bericht


if __name__ == "__main__":
    ok = True
    for p in sorted(Path(sys.argv[1]).glob("*")):
        if p.suffix.lower() != ".glb":
            print("FREMD", p.name)
            ok = False
            continue
        try:
            b = pruefe(p.read_bytes())
            print(f"ok  {p.name:<28} {p.stat().st_size / 1e6:5.2f} MB teile={b['teile']}")
        except Exception as e:  # noqa: BLE001
            ok = False
            print(f"ERR {p.name}: {e}")
    sys.exit(0 if ok else 1)
