"""Neuesten iOS-26+-Simulator (iPhone) finden oder anlegen. Ausgabe: '<udid> <runtime> <name>' oder leer."""
import json
import subprocess
import sys


def sh(*a):
    return subprocess.check_output(list(a)).decode()


def ver(v):
    return [int(x) for x in v.split(".") if x.isdigit()]


rts = json.loads(sh("xcrun", "simctl", "list", "runtimes", "-j"))["runtimes"]
ios = [r for r in rts if (r.get("platform") == "iOS" or ".iOS-" in r.get("identifier", ""))
       and r.get("isAvailable", True) and ver(r.get("version", "0"))[:1] >= [26]]
if not ios:
    sys.exit(0)
ios.sort(key=lambda r: ver(r["version"]))
rt = ios[-1]
devs = json.loads(sh("xcrun", "simctl", "list", "devices", "-j"))["devices"].get(rt["identifier"], [])
iph = [d for d in devs if d.get("isAvailable", True) and d["name"].startswith("iPhone")]
pref = [d for d in iph if d["name"].endswith(" Pro")] or [d for d in iph if "Max" not in d["name"] and " e" not in d["name"]] or iph
if pref:
    d = sorted(pref, key=lambda d: d["name"])[-1]
    print(d["udid"], rt["identifier"], d["name"].replace(" ", "_"))
    sys.exit(0)
types = [t for t in rt.get("supportedDeviceTypes", []) if t.get("productFamily") == "iPhone"]
if not types:
    sys.exit(0)
t = types[-1]
udid = sh("xcrun", "simctl", "create", "Jimmy-iPhone", t["identifier"], rt["identifier"]).strip()
print(udid, rt["identifier"], t["name"].replace(" ", "_"))
