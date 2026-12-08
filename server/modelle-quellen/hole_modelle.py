"""Baut Jimmys 3D-Modell-Bibliothek: laedt GLBs nur von offiziellen Quellen mit freier Lizenz, prueft sie,
verkleinert Texturen, bettet externe Texturen ein, baut die eigenen Lernmodelle und schreibt katalog.json + LIZENZEN.md.

Quellen (nur diese):
  - Khronos glTF-Sample-Assets (GitHub)  – Lizenz je Modell aus metadata.json, nur CC0/CC-BY
  - NASA 3D Resources (GitHub nasa/NASA-3D-Resources) – "free and without copyright" (NASA-Medienrichtlinien)
  - Kenney (kenney.nl, CC0) – Asset-Packs als ZIP, nur die einzelne GLB (+ colormap.png) wird uebernommen
  - Poly Pizza (poly.pizza) – Lizenz/Autor je Modell von der Modellseite, nur CC0/CC-BY
  - eigen: prozedural mit glbbau.py (Atom, Molekuele, Elektromotor, Getriebe, Planeten mit NASA-Texturen)

Aufruf:  python -I hole_modelle.py --cache <leerer-ordner-downloads> --ziel <ordner-glbs> --gt <werkzeug-ordner>
  (--gt: Ordner mit node_modules fuer entpacke.mjs: npm i @gltf-transform/core @gltf-transform/extensions
   @gltf-transform/functions draco3dgltf sharp meshoptimizer; braucht Pillow fuer Texturen)
Upload:  cd <ordner-glbs> && cp <repo>/server/modelle-quellen/katalog.json . && tar cf - *.glb katalog.json |
         ssh <pi> 'mkdir -p ~/jimmy/data/modelle && cd ~/jimmy/data/modelle && tar xf -' 
Die GLBs gehoeren NICHT ins Git; ins Repo kommen nur dieses Skript, glbbau.py, pruefe.py, katalog.json, LIZENZEN.md.
"""
import argparse
import io
import json
import os
import re
import struct
import sys
import time
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

HIER = Path(__file__).resolve().parent
sys.path.insert(0, str(HIER))
import glbbau  # noqa: E402
import pruefe  # noqa: E402

UA = {"User-Agent": "Mozilla/5.0 (jimmy-modellbibliothek)"}
MAX_BYTES = 6 * 1024 * 1024
KHR = "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models"
NASA_RAW = "https://raw.githubusercontent.com/nasa/NASA-3D-Resources/master/"
NASA_WEB = "https://github.com/nasa/NASA-3D-Resources/tree/master/"
NASA_LIZENZ = "Public Domain (NASA, frei und ohne Copyright)"
ERLAUBT_POLY = {"CC0 1.0": "CC0 1.0", "CC-BY 3.0": "CC BY 3.0", "CC-BY 4.0": "CC BY 4.0"}
ERLAUBT_SPDX = {"CC0-1.0": "CC0 1.0", "CC-BY-4.0": "CC BY 4.0", "CC-BY-3.0": "CC BY 3.0"}


def M(id, name, kat, de, en, skala, quelle, ref, **kw):
    return {"id": id, "name": name, "kategorie": kat, "schlagworte_de": de, "schlagworte_en": en,
            "skala_m": skala, "quelle": quelle, "ref": ref, **kw}


# ---------- Die Liste (Reihenfolge = Rang bei gleich guten Treffern) ----------
MODELLE = [
    # Raumfahrt (NASA)
    M("saturn_v", "Saturn-V-Rakete", "Raumfahrt", ["rakete", "mondrakete", "apollo", "saturn v", "trägerrakete"],
      ["rocket", "saturn v", "moon rocket", "apollo", "launch vehicle"], 0.7, "nasa", "Saturn V.glb"),
    M("apollo_mondfaehre", "Apollo-Mondfähre", "Raumfahrt", ["mondfähre", "mondlandefähre", "lunar module", "apollo", "mondlandung"],
      ["lunar module", "lem", "apollo lander", "moon landing"], 0.35, "nasa", "Apollo Lunar Module.glb"),
    M("space_shuttle", "Space Shuttle", "Raumfahrt", ["raumfähre", "shuttle", "orbiter", "raumgleiter"],
      ["space shuttle", "orbiter", "shuttle"], 0.6, "poly", "djxolbz_CYC", uuid="7067075f-1b52-4924-b060-2e5a046df4eb"),
    M("iss", "Internationale Raumstation ISS", "Raumfahrt", ["raumstation", "iss", "weltraumstation"],
      ["space station", "iss", "international space station"], 0.6, "poly", "d3Fq5H6ne8E",
      uuid="f3bbb5ee-e504-49d2-a4a0-43ea4c713968"),
    M("hubble", "Hubble-Weltraumteleskop", "Raumfahrt", ["hubble", "weltraumteleskop", "teleskop im all"],
      ["hubble", "space telescope"], 0.45, "nasa", "Hubble Space Telescope (A).glb"),
    M("james_webb", "James-Webb-Weltraumteleskop", "Raumfahrt", ["james webb", "jwst", "webb teleskop", "weltraumteleskop"],
      ["james webb", "jwst", "webb telescope", "space telescope"], 0.5, "nasa", "James Webb Space Telescope (B).glb",
      simplify=0.5),
    M("perseverance", "Mars-Rover Perseverance", "Raumfahrt", ["marsrover", "rover", "perseverance", "mars-rover"],
      ["mars rover", "rover", "perseverance"], 0.4, "nasa", "Mars 2020 Perseverance Rover.glb"),
    M("ingenuity", "Mars-Hubschrauber Ingenuity", "Raumfahrt", ["ingenuity", "marshubschrauber", "mars helikopter", "drohne"],
      ["ingenuity", "mars helicopter", "drone"], 0.3, "nasa", "Ingenuity Mars Helicopter.glb"),
    M("voyager", "Raumsonde Voyager", "Raumfahrt", ["voyager", "raumsonde", "sonde"],
      ["voyager", "space probe", "probe"], 0.45, "nasa", "Voyager Probe (B).glb"),
    M("cassini", "Raumsonde Cassini-Huygens", "Raumfahrt", ["cassini", "huygens", "saturnsonde", "raumsonde"],
      ["cassini", "huygens", "saturn probe", "space probe"], 0.45, "nasa", "Cassini-Huygens (A).glb"),
    M("parker_sonde", "Parker-Sonnensonde", "Raumfahrt", ["parker", "sonnensonde", "parker solar probe"],
      ["parker solar probe", "sun probe"], 0.35, "nasa", "Parker Solar Probe.glb"),
    M("astronaut", "Astronaut", "Raumfahrt", ["astronaut", "raumfahrer", "kosmonaut"],
      ["astronaut", "spaceman", "cosmonaut"], 0.4, "nasa", "Astronaut.glb"),
    M("spielzeugrakete", "Rakete (Comic)", "Raumfahrt", ["rakete", "spielzeugrakete", "comicrakete", "raumschiff"],
      ["rocket", "rocketship", "toy rocket", "spaceship"], 0.4, "poly", "a5ChWS6uW0y",
      uuid="91bf0470-070c-4eec-9c50-30be911facd6"),

    # Weltraum (eigen, Texturen NASA)
    M("sonnensystem", "Sonnensystem", "Weltraum", ["sonnensystem", "planeten", "sonne und planeten", "planetensystem"],
      ["solar system", "planets"], 0.9, "eigen", "sonnensystem"),
    M("erde", "Erde", "Weltraum", ["erde", "erdkugel", "planet erde", "welt"], ["earth", "planet earth", "world"],
      0.35, "eigen", "planet:Erde:Earth (A).jpg"),
    M("mond", "Mond", "Weltraum", ["mond", "erdmond"], ["moon", "luna"], 0.3, "eigen", "planet:Mond:Moon.jpg"),
    M("mars", "Mars", "Weltraum", ["mars", "roter planet"], ["mars", "red planet"], 0.3, "eigen", "planet:Mars:Mars.jpg"),
    M("jupiter", "Jupiter", "Weltraum", ["jupiter", "gasriese"], ["jupiter", "gas giant"], 0.4, "eigen",
      "planet:Jupiter:Jupiter.jpg"),
    M("saturn", "Saturn", "Weltraum", ["saturn", "ringplanet", "planet mit ringen"], ["saturn", "ringed planet"], 0.45,
      "eigen", "planet:Saturn:Saturn.jpg:ring"),
    M("venus", "Venus", "Weltraum", ["venus"], ["venus"], 0.3, "eigen", "planet:Venus:Venus.jpg"),
    M("neptun", "Neptun", "Weltraum", ["neptun", "eisriese"], ["neptune", "ice giant"], 0.3, "eigen",
      "planet:Neptun:Neptune.jpg"),
    M("sonne", "Sonne", "Weltraum", ["sonne", "stern"], ["sun", "star"], 0.4, "eigen", "planet:Sonne:"),

    # Chemie / Physik / Technik (eigen + Poly Pizza)
    M("atom", "Atom (Kohlenstoff, Bohrsches Modell)", "Chemie", ["atom", "atommodell", "kohlenstoffatom", "bohr", "elektronen", "atomkern"],
      ["atom", "atomic model", "carbon atom", "bohr model", "electron", "nucleus"], 0.4, "eigen", "atom"),
    M("wassermolekuel", "Wassermolekül H₂O", "Chemie", ["wassermolekül", "molekül", "wasser", "h2o"],
      ["water molecule", "molecule", "h2o", "water"], 0.3, "eigen", "wasser"),
    M("methan", "Methanmolekül CH₄", "Chemie", ["methan", "ch4", "molekül", "tetraeder"],
      ["methane", "ch4", "molecule", "tetrahedron"], 0.3, "eigen", "methan"),
    M("dna", "DNA-Doppelhelix", "Biologie", ["dna", "dns", "doppelhelix", "erbgut", "gene"],
      ["dna", "double helix", "genome", "gene"], 0.5, "poly", "0e5xgkdcuEW", uuid="3bd92894-a0a4-4cc5-ad02-29d29341944f"),
    M("elektromotor", "Elektromotor (Gleichstrom)", "Technik", ["elektromotor", "motor", "gleichstrommotor", "e-motor", "anker", "kommutator", "spule"],
      ["electric motor", "motor", "dc motor", "armature", "commutator", "coil"], 0.4, "eigen", "motor"),
    M("getriebe", "Zahnradgetriebe", "Technik", ["getriebe", "zahnräder", "zahnrad", "übersetzung", "untersetzung"],
      ["gearbox", "gears", "gear", "transmission", "gear train"], 0.4, "eigen", "getriebe"),
    M("gluehbirne", "Glühbirne", "Technik", ["glühbirne", "glühlampe", "lampe", "birne", "licht"],
      ["light bulb", "bulb", "lamp"], 0.2, "poly", "eKaX3HRxj58", uuid="ac2bccab-0f7c-4794-887c-97b91f55566b"),
    M("batterie", "Batterie", "Technik", ["batterie", "akku", "monozelle"], ["battery", "cell"], 0.15, "poly",
      "9gnjbN0VUUn", uuid="af1eb69c-b8bf-4751-9bef-bf0a97aa3432"),
    M("magnet", "Hufeisenmagnet", "Technik", ["magnet", "hufeisenmagnet", "magnetismus"], ["magnet", "horseshoe magnet"],
      0.2, "poly", "dD2RIIea6WR", uuid="d1c37470-d7e6-46da-a6f2-ea623ca6fdab"),
    M("windrad", "Windkraftanlage", "Technik", ["windrad", "windkraftanlage", "windkraft", "windturbine"],
      ["wind turbine", "windmill", "wind power"], 0.5, "poly", "3JKnKecvdMI", uuid="e2cb636f-0964-41a1-bc67-a64ce770ed2b"),
    M("solarpanel", "Solarmodul", "Technik", ["solarmodul", "solarpanel", "solarzelle", "photovoltaik"],
      ["solar panel", "solar cell", "photovoltaic"], 0.35, "poly", "ah89Y79JdT", uuid="7a7d151e-b40a-4f5f-9372-7d5c9fb18072"),
    M("mikroskop", "Mikroskop", "Technik", ["mikroskop", "lichtmikroskop"], ["microscope"], 0.3, "poly", "05VXLT8kN4k",
      uuid="2debe8db-afb7-4a19-9693-b7246554a9b9"),
    M("teleskop", "Linsenteleskop", "Technik", ["teleskop", "fernrohr", "linsenteleskop", "refraktor"],
      ["telescope", "refractor", "refracting telescope"], 0.4, "poly", "7QMEqafOyI4", uuid="03e15ddf-c78c-4285-b446-51223eb9d3a3"),
    M("vulkan", "Vulkan", "Erde", ["vulkan", "lava", "ausbruch"], ["volcano", "lava", "eruption"], 0.4, "poly",
      "dwSigTeSMCo", uuid="8801c52d-2572-432d-816b-61a7efc5dc26"),

    # Biologie (Poly Pizza)
    M("herz", "Herz (Anatomie)", "Biologie", ["herz", "menschliches herz", "anatomie", "organ"],
      ["heart", "human heart", "anatomy", "organ"], 0.25, "poly", "5POtMKIT_Ze", uuid="a82a0fd9-24dc-429c-ae5b-f894b0778171"),
    M("gehirn", "Gehirn", "Biologie", ["gehirn", "hirn", "anatomie"], ["brain", "anatomy"], 0.25, "poly", "5mPRPZkI3qt",
      uuid="f16b3b74-1fdd-47a6-b7cd-cdf0d6f10058"),
    M("skelett", "Skelett", "Biologie", ["skelett", "knochen", "knochengerüst"], ["skeleton", "bones"], 0.5, "poly",
      "frU5VxsCGZJ", uuid="0bfb69d5-6d3e-48cc-a768-ada9d3218452"),
    M("schaedel", "Schädel", "Biologie", ["schädel", "totenkopf", "kopf knochen"], ["skull"], 0.2, "poly", "7clFQGz5jH",
      uuid="609fe90a-933c-437c-a883-2598b71a243d"),
    M("blutkoerperchen", "Weißes Blutkörperchen", "Biologie", ["weißes blutkörperchen", "blutkörperchen", "leukozyt", "zelle", "immunzelle"],
      ["white blood cell", "leukocyte", "cell", "immune cell"], 0.25, "poly", "aoZ4DjiO35h",
      uuid="d85e26a9-cc20-4b41-a69e-6ce0d4e4c481"),

    # Luftfahrt
    M("kleinflugzeug", "Kleinflugzeug (Cessna-Typ)", "Luftfahrt", ["kleinflugzeug", "flugzeug", "cessna", "sportflugzeug", "propellerflugzeug", "flugschein"],
      ["small airplane", "airplane", "cessna", "light aircraft", "propeller plane"], 0.45, "poly", "7cvx6ex-xfL",
      uuid="077afae1-24b7-4bac-a31d-53d367002a04"),
    M("verkehrsflugzeug", "Verkehrsflugzeug", "Luftfahrt", ["flugzeug", "verkehrsflugzeug", "passagierflugzeug", "jet", "airliner"],
      ["airplane", "airliner", "plane", "passenger jet", "jet"], 0.5, "poly", "8ciDd9k8wha",
      uuid="4754ce4b-40ec-4089-8be4-98ce7230bfe4"),
    M("hubschrauber", "Hubschrauber", "Luftfahrt", ["hubschrauber", "helikopter", "heli"], ["helicopter", "heli", "chopper"],
      0.45, "poly", "eb7b31pjGtQ", uuid="7899f9de-bd5d-452f-9248-a96d447ff133"),
    M("haengegleiter", "Hängegleiter", "Luftfahrt", ["hängegleiter", "drachen", "drachenflieger", "gleitschirm", "paragliding"],
      ["hang glider", "glider", "paraglider"], 0.5, "poly", "4WmEAyjrvW5", uuid="ae8f7a4d-1160-46c3-acbb-cade09788834"),

    # Fahrzeuge
    M("milchlaster", "Lastwagen (Milchlaster)", "Fahrzeuge", ["lastwagen", "lkw", "laster", "milchlaster"],
      ["truck", "milk truck", "lorry"], 0.4, "khronos", "CesiumMilkTruck"),
    M("feuerwehrauto", "Feuerwehrauto", "Fahrzeuge", ["feuerwehrauto", "feuerwehr", "löschfahrzeug", "auto"],
      ["fire truck", "firetruck", "fire engine"], 0.35, "kenney", "car-kit:firetruck"),
    M("dampflok", "Dampflok", "Fahrzeuge", ["dampflok", "lokomotive", "zug", "eisenbahn", "dampfmaschine"],
      ["steam locomotive", "locomotive", "train", "steam engine"], 0.45, "poly", "8si3z2CBUuc",
      uuid="f98f61e5-4bf4-45c2-9c4c-946925c304e5"),
    M("fahrrad", "Fahrrad", "Fahrzeuge", ["fahrrad", "rad", "velo"], ["bicycle", "bike"], 0.4, "poly", "19VoUuA2pcN",
      uuid="6048701b-fa87-426b-9242-c786ca25fa3a"),

    # Tiere
    M("fuchs", "Fuchs", "Tiere", ["fuchs"], ["fox"], 0.35, "khronos", "Fox"),
    M("t_rex", "Tyrannosaurus Rex", "Tiere", ["t-rex", "tyrannosaurus", "dinosaurier", "dino"],
      ["t-rex", "tyrannosaurus", "dinosaur", "dino"], 0.45, "poly", "UYtneO5FpF", uuid="34eed102-48f0-43dd-bc6f-ef7a6dfddfbb"),
    M("triceratops", "Triceratops", "Tiere", ["triceratops", "dinosaurier", "dino"], ["triceratops", "dinosaur"], 0.4,
      "poly", "IGvrUqGrRM", uuid="6aa1f3ff-b9b3-4bb5-9d85-b2ffa514f0cc"),
    M("pferd", "Pferd", "Tiere", ["pferd", "ross"], ["horse"], 0.4, "poly", "qvTrSG9pZF",
      uuid="d37dbc87-ca61-4b2c-a2da-d2f0c4240bef"),
    M("elefant", "Elefant", "Tiere", ["elefant"], ["elephant"], 0.4, "poly", "a27MA0rXyyj",
      uuid="b8ca84f2-02b2-4c84-92c0-b5f8b0eee90e"),

    # Werkzeuge
    M("hammer", "Hammer", "Werkzeuge", ["hammer"], ["hammer"], 0.3, "nasa", "Hammer.glb"),
    M("schraubenschluessel", "Schraubenschlüssel", "Werkzeuge", ["schraubenschlüssel", "maulschlüssel", "schlüssel"],
      ["wrench", "spanner"], 0.25, "nasa", "Wrench.glb"),
    M("akkuschrauber", "Akkuschrauber", "Werkzeuge", ["akkuschrauber", "bohrmaschine", "bohrer"], ["drill", "power drill", "cordless drill"],
      0.25, "poly", "93nEcwogYE0", uuid="e25466ab-5829-4483-a7a1-f7f1b11a7e64"),

    # Moebel
    M("sessel", "Sessel", "Möbel", ["sessel", "stuhl", "polsterstuhl"], ["armchair", "chair"], 0.4, "khronos", "SheenChair"),
    M("schreibtisch", "Schreibtisch", "Möbel", ["schreibtisch", "tisch", "arbeitstisch"], ["desk", "table"], 0.4, "kenney",
      "furniture-kit:desk"),
    M("bett", "Bett", "Möbel", ["bett"], ["bed"], 0.45, "kenney", "furniture-kit:bedSingle"),
]

# ---------- Netz ----------

def hole(url: str, cache: Path, name: str, headers=None) -> bytes:
    p = cache / name
    if p.is_file() and p.stat().st_size > 0:
        return p.read_bytes()
    host = urllib.parse.urlparse(url).hostname or ""
    if not (host.endswith("githubusercontent.com") or host in ("api.github.com", "kenney.nl", "static.poly.pizza", "poly.pizza")):
        raise ValueError(f"Host nicht erlaubt: {host}")
    req = urllib.request.Request(url, headers=headers or UA)
    data = urllib.request.urlopen(req, timeout=120).read()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return data


_nasa_baum = None


def nasa_pfad(datei: str, cache: Path) -> str:
    global _nasa_baum
    if _nasa_baum is None:
        d = json.loads(hole("https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/master?recursive=1",
                            cache, "nasa-tree.json"))
        _nasa_baum = {x["path"].rsplit("/", 1)[-1]: x["path"] for x in d["tree"] if x["type"] == "blob"}
    return _nasa_baum[datei]


def kenney_zip(slug: str, cache: Path) -> zipfile.ZipFile:
    p = cache / f"kenney-{slug}.zip"
    if not p.is_file():
        import http.cookiejar
        cj = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        op.addheaders = [("User-Agent", "Mozilla/5.0")]
        html = op.open(f"https://kenney.nl/assets/{slug}", timeout=60).read().decode("utf8", "replace")
        if "CC0" not in html:
            raise ValueError(f"Kenney {slug}: keine CC0-Angabe gefunden")
        did = re.search(r"data-download-id='([0-9a-f]+)'", html).group(1)
        req = urllib.request.Request(f"https://kenney.nl/download-link/{did}",
                                     headers={"Referer": f"https://kenney.nl/assets/{slug}", "User-Agent": "Mozilla/5.0"})
        url = json.loads(op.open(req, timeout=60).read())["url"]
        if not url.startswith("https://kenney.nl/"):
            raise ValueError("Kenney-Link zeigt woandershin")
        p.write_bytes(op.open(url, timeout=300).read())
    return zipfile.ZipFile(p)


def poly_info(pid: str) -> dict:
    h = urllib.request.urlopen(urllib.request.Request("https://poly.pizza/m/" + pid, headers=UA), timeout=30).read()
    h = h.decode("utf8", "replace")
    m = re.search(r"window.__SERVER_APP_STATE__ =\s*(\{.*?\})\s*</script>", h, re.S)
    d = json.loads(m.group(1))["initialData"]["model"]
    return {"lizenz": d["Licence"], "autor": d["Creator"]["Username"], "uuid": d["ResourceID"], "titel": d["Title"]}


# ---------- Ein Modell holen ----------

def baue(e: dict, cache: Path) -> tuple[bytes, dict]:
    q, ref = e["quelle"], e["ref"]
    if q == "khronos":
        meta = json.loads(hole(f"{KHR}/{ref}/metadata.json", cache, f"khr-{ref}.json"))
        liz = []
        for l in meta.get("legal", []):
            lic = l.get("license", "")
            if lic.startswith("LicenseRef-LegalMark"):
                continue   # Logo-Hinweis, kein Urheberrecht
            if lic not in ERLAUBT_SPDX:
                raise ValueError(f"Lizenz nicht erlaubt: {lic}")
            liz.append((l.get("artist", ""), ERLAUBT_SPDX[lic]))
        data = hole(f"{KHR}/{ref}/glTF-Binary/{ref}.glb", cache, f"khr-{ref}.glb")
        lizenzen = sorted({x[1] for x in liz})
        info = {"lizenz": " + ".join(lizenzen), "autor": ", ".join(dict.fromkeys(x[0] for x in liz)),
                "quelle_url": f"https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/{ref}"}
        return data, info
    if q == "nasa":
        pfad = nasa_pfad(ref, cache)
        data = hole(NASA_RAW + urllib.parse.quote(pfad), cache, "nasa-" + ref.replace(" ", "_"))
        return data, {"lizenz": NASA_LIZENZ, "autor": "NASA",
                      "quelle_url": NASA_WEB + urllib.parse.quote(pfad.rsplit("/", 1)[0])}
    if q == "kenney":
        slug, name = ref.split(":")
        z = kenney_zip(slug, cache)
        kand = [n for n in z.namelist() if n.lower().endswith("/" + name.lower() + ".glb")]
        kand.sort(key=lambda n: ("GLB format" not in n, len(n)))
        if not kand:
            raise ValueError(f"{name}.glb nicht im Kenney-Paket")
        glb_name = kand[0]
        data = z.read(glb_name)
        ordner = glb_name.rsplit("/", 1)[0]

        def loese(uri):
            ziel = os.path.normpath(ordner + "/" + urllib.parse.unquote(uri)).replace("\\", "/")
            if not ziel.lower().endswith((".png", ".jpg", ".jpeg")):
                raise ValueError(f"Textur-Typ nicht erlaubt: {uri}")
            return z.read(ziel)
        data = pruefe.bette_bilder_ein(data, loese)
        return data, {"lizenz": "CC0 1.0", "autor": "Kenney (kenney.nl)", "quelle_url": f"https://kenney.nl/assets/{slug}"}
    if q == "poly":
        inf = poly_info(ref)
        if inf["lizenz"] not in ERLAUBT_POLY:
            raise ValueError(f"Lizenz nicht erlaubt: {inf['lizenz']}")
        if e.get("uuid") and inf["uuid"] != e["uuid"]:
            raise ValueError("Poly-Pizza-ResourceID hat sich geaendert")
        data = hole(f"https://static.poly.pizza/{inf['uuid']}.glb", cache, f"poly-{ref}.glb")
        return data, {"lizenz": ERLAUBT_POLY[inf["lizenz"]], "autor": inf["autor"] + " (via Poly Pizza)",
                      "quelle_url": f"https://poly.pizza/m/{ref}", "titel_quelle": inf["titel"]}
    if q == "eigen":
        eigen = {"lizenz": "CC0 1.0", "autor": "Jimmy-Projekt (prozedural, glbbau.py)",
                 "quelle_url": "server/modelle-quellen/glbbau.py"}
        if ref == "atom":
            return glbbau.atom_kohlenstoff(), eigen
        if ref == "wasser":
            return glbbau.wassermolekuel(), eigen
        if ref == "methan":
            return glbbau.methan(), eigen
        if ref == "motor":
            return glbbau.elektromotor(), eigen
        if ref == "getriebe":
            return glbbau.getriebe(), eigen
        tex = {}
        for k, f in (("erde", "Earth (A).jpg"), ("venus", "Venus.jpg"), ("mars", "Mars.jpg"), ("jupiter", "Jupiter.jpg"),
                     ("saturn", "Saturn.jpg"), ("neptun", "Neptune.jpg"), ("mond", "Moon.jpg")):
            tex[k] = nasa_textur(f, cache)
        eigen_tex = dict(eigen, lizenz="CC0 1.0 (Modell) + Public Domain (NASA-Textur)",
                         autor="Jimmy-Projekt (glbbau.py), Textur: NASA",
                         quelle_url=NASA_WEB + "Images%20and%20Textures")
        if ref == "sonnensystem":
            return glbbau.sonnensystem(tex), eigen_tex
        _, name, datei, *rest = ref.split(":")
        if not datei:
            return glbbau.planet(name, 0.15, farbe=(1.0, 0.72, 0.25), leuchten=(1.0, 0.55, 0.12)), eigen
        return glbbau.planet(name, 0.15, nasa_textur(datei, cache), ring=bool(rest)), eigen_tex
    raise ValueError(f"unbekannte Quelle {q}")


def entpacke_falls_noetig(data: bytes, cache: Path, mid: str, gt: str, simplify: float = 0.0) -> bytes:
    """NASA-GLBs sind Draco+WebP-komprimiert: mit entpacke.mjs (gltf-transform) in Kern-glTF umwandeln."""
    gj, _ = pruefe.lies(data)
    ext = set(gj.get("extensionsUsed", [])) | set(gj.get("extensionsRequired", []))
    if not ext & pruefe.VERBOTEN and not simplify:
        return data
    if not gt:
        raise ValueError("braucht --gt (Draco/WebP entfernen)")
    import subprocess
    ein, aus = cache / f"_ein-{mid}.glb", cache / f"_aus-{mid}.glb"
    ein.write_bytes(data)
    subprocess.run(["node", str(HIER / "entpacke.mjs"), str(ein), str(aus)], check=True, capture_output=True,
                   env={**os.environ, "GT_DIR": gt, "SIMPLIFY": str(simplify)}, timeout=300)
    out = aus.read_bytes()
    ein.unlink(); aus.unlink()
    return out


def nasa_textur(datei: str, cache: Path) -> Path:
    pfad = nasa_pfad(datei, cache)
    hole(NASA_RAW + urllib.parse.quote(pfad), cache, "nasa-tex-" + datei.replace(" ", "_"))
    p = cache / ("nasa-tex-" + datei.replace(" ", "_"))
    with open(p, "rb") as f:
        kopf = f.read(4)
    if not (kopf[:3] == b"\xff\xd8\xff" or kopf == b"\x89PNG"):
        raise ValueError(f"Textur {datei} ist kein JPG/PNG")
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--ziel", required=True)
    ap.add_argument("--gt", default="", help="Ordner mit node_modules fuer entpacke.mjs (Draco/WebP entfernen)")
    ap.add_argument("--nur", default="", help="nur diese ids (Komma)")
    a = ap.parse_args()
    cache, ziel = Path(a.cache), Path(a.ziel)
    cache.mkdir(parents=True, exist_ok=True)
    ziel.mkdir(parents=True, exist_ok=True)
    nur = {x for x in a.nur.split(",") if x}
    alt = {}
    kat_pfad = HIER / "katalog.json"
    if kat_pfad.is_file() and nur:
        alt = {x["id"]: x for x in json.loads(kat_pfad.read_text(encoding="utf8"))}
    katalog, fehler = [], []
    for e in MODELLE:
        if nur and e["id"] not in nur:
            if e["id"] in alt:
                katalog.append(alt[e["id"]])
            continue
        try:
            data, info = baue(e, cache)
            data = entpacke_falls_noetig(data, cache, e["id"], a.gt, e.get("simplify", 0.0))
            data, bericht = pruefe.mache_tauglich(data, MAX_BYTES)
            (ziel / f"{e['id']}.glb").write_bytes(data)
            eintrag = {"id": e["id"], "name": e["name"], "kategorie": e["kategorie"],
                       "schlagworte_de": e["schlagworte_de"], "schlagworte_en": e["schlagworte_en"],
                       "datei": f"{e['id']}.glb", "lizenz": info["lizenz"], "quelle_url": info["quelle_url"],
                       "autor": info["autor"], "groesse": len(data), "teile": bericht["teile"],
                       "skala_m": e["skala_m"]}
            katalog.append(eintrag)
            print(f"ok  {e['id']:<22} {len(data) / 1e6:5.2f} MB  teile={bericht['teile']:<3} {bericht['notiz']}")
        except Exception as ex:  # noqa: BLE001
            fehler.append((e["id"], str(ex)))
            print(f"ERR {e['id']:<22} {ex}")
        time.sleep(0.2)
    kat_pfad.write_text(json.dumps(katalog, ensure_ascii=False, indent=1), encoding="utf8")
    schreibe_lizenzen(katalog)
    print(f"\n{len(katalog)} Modelle, {sum(x['groesse'] for x in katalog) / 1e6:.1f} MB, Fehler: {len(fehler)}")
    for f in fehler:
        print("  ", *f)


def schreibe_lizenzen(katalog):
    z = ["# Lizenzen der 3D-Modell-Bibliothek", "",
         "Alle Modelle stammen aus offiziellen Quellen mit freier Lizenz (CC0, CC BY, Public Domain) oder sind eigene "
         "prozedurale Modelle (glbbau.py, CC0). CC-BY-Modelle verlangen Namensnennung: Autor + Quelle stehen unten und im "
         "Katalog (Felder `autor`, `quelle_url`, `lizenz`); die Quest zeigt sie beim Modell an.", "",
         "Erzeugt von `hole_modelle.py`. Die GLB-Dateien liegen am Pi unter `~/jimmy/data/modelle/` (nicht im Git).", "",
         "| Datei | Name | Lizenz | Autor | Quelle |", "|---|---|---|---|---|"]
    for k in katalog:
        z.append(f"| {k['datei']} | {k['name']} | {k['lizenz']} | {k['autor']} | {k['quelle_url']} |")
    z += ["", "Lizenztexte: CC0 1.0 https://creativecommons.org/publicdomain/zero/1.0/ · CC BY 3.0 "
          "https://creativecommons.org/licenses/by/3.0/ · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ · "
          "NASA-Medienrichtlinien https://www.nasa.gov/nasa-brand-center/images-and-media/", ""]
    (HIER / "LIZENZEN.md").write_text("\n".join(z), encoding="utf8")


if __name__ == "__main__":
    main()
