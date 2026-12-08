"""Text-Report aus dem xcresult-Export (summary/tests/metrics JSON + xcodebuild.log).
Benennt außerdem die exportierten Screenshots sprechend um (Test__Name.png)."""
import json
import os
import re
import sys

out, sim, xcode = sys.argv[1], sys.argv[2], sys.argv[3]
shots = os.path.join(out, "screenshots")


def load(name):
    try:
        with open(os.path.join(out, name), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


lines = []
p = lines.append
p("Jimmy – Simulator-UI-Tests")
p(f"Simulator: {sim}")
p(f"Xcode: {os.path.basename(xcode)}")
p("")

# --- Zusammenfassung
s = load("summary.json")
if isinstance(s, dict):
    p("== Zusammenfassung")
    for k in ("result", "totalTestCount", "passedTests", "failedTests", "skippedTests", "expectedFailures"):
        if k in s:
            p(f"{k}: {s[k]}")
    if s.get("startTime") and s.get("finishTime"):
        p(f"Dauer: {s['finishTime'] - s['startTime']:.0f} s")
    fails = s.get("testFailures") or []
    if fails:
        p("")
        p("== Fehler (wörtlich)")
        for f in fails:
            p(f"- {f.get('testName', f.get('testIdentifierString', '?'))}: {f.get('failureText', '')}")
    p("")

# --- Einzelne Tests
t = load("tests.json")


def walk(n, depth=0):
    if isinstance(n, dict):
        typ = n.get("nodeType", "")
        if typ == "Test Case":
            p(f"[{n.get('result', '?'):8}] {n.get('nodeIdentifier', n.get('name'))}  ({n.get('duration', '')})")
            for c in n.get("children", []) or []:
                if c.get("nodeType") == "Failure Message":
                    p(f"           ✗ {c.get('name', '')}")
            return
        for c in n.get("children", []) or []:
            walk(c, depth + 1)
        for k in ("testNodes",):
            for c in n.get(k, []) or []:
                walk(c, depth + 1)
    elif isinstance(n, list):
        for c in n:
            walk(c, depth)


if t is not None:
    p("== Tests")
    walk(t)
    p("")

# --- Metriken
m = load("metrics.json")
p("== Performance (xcresult-Metriken)")


def mwalk(n, test=""):
    if isinstance(n, dict):
        test = n.get("testIdentifier", test)
        if "displayName" in n and "measurements" in n:
            vals = [v for v in n["measurements"] if isinstance(v, (int, float))]
            avg = sum(vals) / len(vals) if vals else float("nan")
            unit = n.get("unitOfMeasurement", "")
            p(f"{test:55} {n['displayName']:45} Ø {avg:.4f} {unit}   Werte: {', '.join(f'{v:.4f}' for v in vals)}")
            return
        for v in n.values():
            mwalk(v, test)
    elif isinstance(n, list):
        for c in n:
            mwalk(c, test)


if m is not None:
    mwalk(m)
p("")

# --- Log-Zeilen "measured [...] average: ..."
p("== Performance (Log)")
try:
    with open(os.path.join(out, "xcodebuild.log"), encoding="utf-8", errors="replace") as f:
        for line in f:
            mm = re.search(r"Test Case '-\[(\S+) (\w+)\]' measured \[(.+?)\] average: ([\d.]+), relative standard deviation: ([\d.]+%)", line)
            if mm:
                p(f"{mm.group(1).split('.')[-1]}.{mm.group(2):28} {mm.group(3):45} Ø {mm.group(4)}  (RSD {mm.group(5)})")
except FileNotFoundError:
    pass
p("")

# --- Screenshots umbenennen
man = None
try:
    with open(os.path.join(shots, "manifest.json"), encoding="utf-8") as f:
        man = json.load(f)
except Exception:
    pass
count = 0
if isinstance(man, list):
    for entry in man:
        test = (entry.get("testIdentifier") or "Test").split("/")[-1].replace("()", "")
        for a in entry.get("attachments", []):
            src = os.path.join(shots, a.get("exportedFileName", ""))
            if not os.path.exists(src):
                continue
            human = a.get("suggestedHumanReadableName") or a["exportedFileName"]
            human = re.sub(r"_\d+_[0-9A-F-]{36}", "", human)
            human = re.sub(r"[^\w.\-äöüÄÖÜß]", "_", human)
            dst = os.path.join(shots, f"{test}__{human}")
            if os.path.exists(dst):
                base, ext = os.path.splitext(dst)
                dst = f"{base}_{count}{ext}"
            os.rename(src, dst)
            count += 1
n_png = len([f for f in os.listdir(shots) if f.lower().endswith((".png", ".jpg", ".jpeg", ".heic"))]) if os.path.isdir(shots) else 0
p(f"== Screenshots: {n_png} Dateien (umbenannt: {count})")

print("\n".join(lines))
