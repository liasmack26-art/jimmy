"""Erzeugt die SideStore-Quelle (apps.json) für ein Release.
Aufruf: python3 tools/make_source.py <version> <build> <ipa> <owner/repo>
Die Quelle hängt als Asset am Release; SideStore-Adresse:
https://github.com/<owner/repo>/releases/latest/download/apps.json
"""
import json
import os
import sys
from datetime import datetime, timezone

version, build, ipa, repo = sys.argv[1:5]
base = f"https://github.com/{repo}"
src = {
    "name": "Jimmy",
    "identifier": "de.lias.jimmy.source",
    "subtitle": "Jimmy für das iPhone",
    "sourceURL": f"{base}/releases/latest/download/apps.json",
    "iconURL": f"https://raw.githubusercontent.com/{repo}/main/ios/Jimmy/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png",
    "tintColor": "#9CDCFF",
    "apps": [
        {
            "name": "Jimmy",
            "bundleIdentifier": "de.lias.jimmy",
            "developerName": "Jimmy",
            "subtitle": "Tag, Todo, Schule, Mindmaps, Claude",
            "localizedDescription": "Persönlicher Assistent mit Tagesplan, Todos, Schule, Mindmaps und Claude-Kontrollzentrum.",
            "iconURL": f"https://raw.githubusercontent.com/{repo}/main/ios/Jimmy/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png",
            "tintColor": "#9CDCFF",
            "category": "productivity",
            "versions": [
                {
                    "version": version,
                    "buildVersion": build,
                    "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "localizedDescription": f"Build {build}",
                    "downloadURL": f"{base}/releases/download/v{version}/Jimmy.ipa",
                    "size": os.path.getsize(ipa),
                    "minOSVersion": "26.0",
                }
            ],
            "appPermissions": {
                "entitlements": ["com.apple.security.application-groups"],
                "privacy": {
                    "NSLocationAlwaysAndWhenInUseUsageDescription": "Orte (Zuhause, Schule, Gym) für die Tagesplanung.",
                    "NSMicrophoneUsageDescription": "Mit Jimmy sprechen.",
                    "NSSpeechRecognitionUsageDescription": "Spracherkennung.",
                },
            },
        }
    ],
    "news": [],
}
print(json.dumps(src, ensure_ascii=False, indent=2))
