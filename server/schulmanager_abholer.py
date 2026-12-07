"""Schulmanager-Abholer fuer Jimmy (und spaeter alle): ein Login, ein Profil, ein Zugang - der von Jarvis.

Laeuft mit dem Jarvis-venv (Playwright + Chromium sind dort):
    ~/jarvis/venv/bin/python ~/jimmy/server/schulmanager_abholer.py          # abholen
    ~/jarvis/venv/bin/python ~/jimmy/server/schulmanager_abholer.py status   # nur Cache-Status zeigen
Timer: ~/.config/systemd/user/jimmy-schulmanager.timer (06:05 und alle 2 h bis 20:05).

Was es tut (nur lesen, nie etwas absenden):
- nutzt Jarvis' Browser-Arbeiter (jarvis/schulmanager.py): gleiches Chromium-Profil, gleiche Dateisperre browser.lock,
  gleiche Neuanmeldung ueber secrets/schulmanager.json (max. 1 Versuch / 10 min). Laeuft gerade Jarvis' Browser,
  wird spaeter nochmal versucht.
- nach dem Login fragt es im Browser selbst (fetch auf /api/calls, Token bleibt im Browser) Stundenzeiten,
  Stunden (14 Tage, inkl. Entfall/Vertretung), Hausaufgaben, Klassenarbeiten, Termine und Noten ab. Zusaetzlich
  werden die /api/calls-Antworten mitgeschnitten, die die Web-App beim Oeffnen der Seiten selbst holt (falls sich
  Endpunkt-Namen aendern).
- schreibt ~/jimmy/data/schulmanager.json (chmod 600) mit den rohen Antworten; Jimmy formt sie um
  (server/jimmy/schulmanager.py). Bei Fehlern bleiben die alten Daten drin, nur ok/fehler/geprueft aendern sich.
Nie Zugangsdaten oder Tokens im Cache, Log oder Ausgabe.
"""
import json
import os
import sys
import time
from datetime import date, datetime, timedelta
from pathlib import Path

HOME = Path.home()
JARVIS = HOME / "jarvis"
CACHE = Path(os.environ.get("JIMMY_DATA", HOME / "jimmy" / "data")) / "schulmanager.json"
TAGE_ZURUECK = 2
TAGE_VOR = 14
VERSUCHE = 3
PAUSE = 75      # Sekunden zwischen Versuchen, wenn Jarvis' Browser gerade laeuft

TAGE_VOR_LANG = 42     # Klassenarbeiten/Termine: so weit wie die Web-App selbst (ca. 6 Wochen)

# (module, endpoint, Parameter-Art, Tage zurueck, Tage vor, Extra-Parameter) - wie die Web-App fragt
# (am 2026-12-06 mit echtem Login mitgeschnitten). Noten: fuer Schueler nicht im Menue, kein Aufruf.
DIREKT = [
    ("schedules", "get-class-hours", "leer", 0, 0, {}),
    ("schedules", "get-actual-lessons", "schueler_zeitraum", TAGE_ZURUECK, TAGE_VOR, {}),
    ("classbook", "get-homework", "schueler", 0, 0, {}),
    ("exams", "get-exams", "schueler_zeitraum", 0, TAGE_VOR_LANG, {}),
    ("calendar", "get-events-for-user", "zeitraum", 0, TAGE_VOR_LANG, {"includeHolidays": False}),
]
# Bereiche (aus Jarvis' seiten.json), die geoeffnet werden, wenn ein Teil direkt nichts lieferte
BEREICH_FUER = {"lesson": "stundenplan", "class-hour": "stundenplan", "homework": "hausaufgaben",
                "exam": "klassenarbeiten", "event": "termine", "grade": "noten"}

_JS_AUFRUFE = r"""async ({anfragen, bundle}) => {
  const jwt = localStorage.getItem('jwt');
  const h = {'Content-Type': 'application/json', 'Accept': 'application/json'};
  if (jwt) h['Authorization'] = 'Bearer ' + jwt;
  let bv = bundle;
  if (!bv) {
    try {
      for (const s of document.querySelectorAll('script[src]')) {
        if (!/main|app|index/i.test(s.src) || !s.src.startsWith(location.origin)) continue;
        const t = await (await fetch(s.src)).text();
        const m = t.match(/bundleVersion\s*[:=]\s*["']([\w.\-]+)["']/);
        if (m) { bv = m[1]; break; }
      }
    } catch (e) {}
  }
  let user = null, st = 0;
  for (const methode of ['POST', 'GET']) {
    try {
      const r = await fetch('/api/login-status', {method: methode, headers: h, body: methode === 'POST' ? '{}' : undefined});
      st = r.status;
      if (r.ok) { const j = await r.json(); user = j.user || j; if (user) break; }
    } catch (e) {}
  }
  const schueler = user ? (user.associatedStudent ||
      ((user.associatedParents || [])[0] || {}).student ||
      ((user.associatedChildren || [])[0] || null)) : null;
  const ergebnisse = [];
  for (const a of anfragen) {
    const p = {};
    if (a.art.includes('schueler')) { if (!schueler) { ergebnisse.push({status: -1, fehler: 'kein Schueler'}); continue; } p.student = schueler; }
    if (a.art.includes('zeitraum')) { p.start = a.start; p.end = a.end; }
    Object.assign(p, a.extra || {});
    try {
      const r = await fetch('/api/calls', {method: 'POST', headers: h,
        body: JSON.stringify({bundleVersion: bv || undefined, requests: [{moduleName: a.module, endpointName: a.endpoint, parameters: p}]})});
      if (!r.ok) { ergebnisse.push({status: r.status}); continue; }
      const j = await r.json();
      const e = (j.results || [])[0] || {};
      ergebnisse.push({status: e.status || r.status, data: e.data === undefined ? null : e.data});
    } catch (e) { ergebnisse.push({status: -2, fehler: String(e).slice(0, 120)}); }
  }
  const sk = schueler ? {id: schueler.id, vorname: schueler.firstname, klasse: (schueler.classId || schueler.className || null)} : null;
  return {bundle: bv || null, login_status: st, schueler: sk, ergebnisse};
}"""


def _jetzt():
    return datetime.now().isoformat(timespec="seconds")


def _lesen() -> dict:
    try:
        d = json.loads(CACHE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _schreiben(d: dict) -> None:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix(".tmp")
    old = os.umask(0o077)
    try:
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    finally:
        os.umask(old)
    os.chmod(tmp, 0o600)
    os.replace(tmp, CACHE)


def _zustand_merken(**kw) -> None:
    d = _lesen()
    d.update(kw, geprueft=_jetzt(), version=1)
    _schreiben(d)


def _ohne_schueler(params):
    if isinstance(params, dict):
        return {k: v for k, v in params.items() if k != "student"}
    return params


def _job(sm, a):
    """Laeuft in Jarvis' Browser-Thread. Gibt {calls, schueler, zeitraum} zurueck oder wirft LoginFehler."""
    page = a.seite()
    mitschnitt = []
    roh = []

    def bei_antwort(resp):          # im Handler nur merken, Inhalt spaeter lesen (sync-API im Handler vermeiden)
        if "/api/calls" in resp.url:
            roh.append(resp)

    def ernten():
        while roh:
            resp = roh.pop(0)
            try:
                if resp.request.method != "POST":
                    continue
                body = json.loads(resp.request.post_data or "{}")
                res = (resp.json() or {}).get("results") or []
                for req, r in zip(body.get("requests") or [], res):
                    mitschnitt.append({"quelle": "app", "module": req.get("moduleName"),
                                       "endpoint": req.get("endpointName"),
                                       "params": _ohne_schueler(req.get("parameters")), "status": r.get("status"),
                                       "data": r.get("data"), "_bundle": body.get("bundleVersion")})
            except Exception:  # noqa: BLE001
                pass

    page.on("response", bei_antwort)
    try:
        sm._gehe(page, sm.BASIS)
        sm._sicher_drin(page)                       # LoginFehler -> nach aussen
        if sm._art(page) != "drin":
            raise sm.LoginFehler("Nach der Anmeldung nicht im Schulmanager.")
        sm._gehe(page, sm.BASIS + "#/dashboard")
        ernten()
        bundle = next((m["_bundle"] for m in mitschnitt if m.get("_bundle")), None)
        heute = date.today()
        start, ende = (heute - timedelta(days=TAGE_ZURUECK)).isoformat(), (heute + timedelta(days=TAGE_VOR)).isoformat()
        anfragen = [{"module": m, "endpoint": e, "art": art, "start": (heute - timedelta(days=zur)).isoformat(),
                     "end": (heute + timedelta(days=vor)).isoformat(), "extra": extra}
                    for m, e, art, zur, vor, extra in DIREKT]
        r = page.evaluate(_JS_AUFRUFE, {"anfragen": anfragen, "bundle": bundle}) or {}
        calls = []
        for q, e in zip(anfragen, r.get("ergebnisse") or []):
            calls.append({"quelle": "direkt", "module": q["module"], "endpoint": q["endpoint"],
                          "params": ({"start": q["start"], "end": q["end"]} if "zeitraum" in q["art"] else {}) | q["extra"],
                          "status": e.get("status"), "data": e.get("data"), "fehler": e.get("fehler")})

        # Fehlende Teile: die passende Seite der Web-App oeffnen und deren eigene Aufrufe mitschneiden
        def hat(stich):
            return any(stich in f"{c['module']}/{c['endpoint']}".lower() and c.get("status") == 200 and c.get("data")
                       for c in calls + mitschnitt)
        seiten = (sm.C.read_json(sm.SEITEN, {}) or {}).get("bereiche") or {}
        offen = []
        for stich, bereich in BEREICH_FUER.items():
            if not hat(stich) and bereich in seiten and bereich not in offen:
                offen.append(bereich)
        for bereich in offen:
            try:
                sm._gehe(page, seiten[bereich]["url"])
                ernten()
                if sm._art(page) != "drin":
                    break
            except Exception:  # noqa: BLE001
                continue
        for m in mitschnitt:
            m.pop("_bundle", None)
        return {"calls": calls + mitschnitt, "schueler": r.get("schueler"), "bundle": r.get("bundle"),
                "login_status": r.get("login_status"), "zeitraum": {"start": start, "end": ende},
                "geoeffnet": offen}
    finally:
        try:
            page.remove_listener("response", bei_antwort)
        except Exception:  # noqa: BLE001
            pass


def abholen() -> int:
    sys.path.insert(0, str(JARVIS))
    from jarvis import schulmanager as sm

    if not sm.ZUGANG.exists() and not (sm.C.read_json(sm.ZUSTAND, {}) or {}).get("angemeldet"):
        _zustand_merken(ok=False, zugang=False, fehler="Nicht verbunden: Zugangsdaten fehlen. Lias legt sie am Pi an mit "
                        "~/jarvis/venv/bin/python ~/jarvis/schulmanager-zugang.py")
        sm._log("Jimmy-Abholer: Zugangsdaten fehlen")
        print("nicht verbunden (Zugangsdaten fehlen)")
        return 0
    letzter = None
    for versuch in range(VERSUCHE):
        try:
            try:
                erg = sm._A.ausfuehren(lambda a: _job(sm, a), 300)
            finally:
                try:                      # Browser gleich schliessen, Sperre frei fuer Jarvis
                    sm._A.ausfuehren(lambda a: a._zu(), 30)
                except Exception:  # noqa: BLE001
                    pass
            ok_calls = [c for c in erg["calls"] if c.get("status") == 200 and c.get("data") is not None]
            if not ok_calls:
                raise RuntimeError("Angemeldet, aber keine Antwort der Schulmanager-API (login-status %s)."
                                   % erg.get("login_status"))
            d = {"version": 1, "ok": True, "fehler": None, "zugang": sm.ZUGANG.exists(), "stand": _jetzt(),
                 "geprueft": _jetzt(), **erg}
            _schreiben(d)
            teile = sorted({"%s/%s" % (c["module"], c["endpoint"]) for c in ok_calls})
            sm._log("Jimmy-Abholer: ok, %d Antworten (%s)" % (len(ok_calls), ", ".join(teile)[:250]))
            print("ok: " + ", ".join(teile))
            return 0
        except sm.LoginFehler as ex:
            letzter = str(ex)
            break                         # kein Wiederholen (Kontosperre-Schutz)
        except Exception as ex:  # noqa: BLE001
            letzter = (str(ex).splitlines() or [type(ex).__name__])[0][:200]
            if "anderer Schulmanager-Browser" in letzter or "anderen Auftrag" in letzter:
                time.sleep(PAUSE)
                continue
            break
    _zustand_merken(ok=False, zugang=sm.ZUGANG.exists(), fehler=letzter)
    sm._log("Jimmy-Abholer: " + str(letzter))
    print("Fehler: " + str(letzter))
    return 1


def status() -> int:
    d = _lesen()
    if not d:
        print("Noch kein Cache (%s)." % CACHE)
        return 0
    calls = d.get("calls") or []
    print("ok=%s stand=%s geprueft=%s fehler=%s" % (d.get("ok"), d.get("stand"), d.get("geprueft"), d.get("fehler")))
    for c in calls:
        n = len(c["data"]) if isinstance(c.get("data"), (list, dict)) else 0
        print("  %-6s %s/%s status=%s eintraege=%s" % (c.get("quelle"), c.get("module"), c.get("endpoint"), c.get("status"), n))
    return 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "abholen"
    sys.exit(status() if cmd == "status" else abholen())
