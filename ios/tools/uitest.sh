#!/bin/bash
# Simulator-UI-Tests für Jimmy (GitHub Actions, macOS-Runner).
# Ergebnis in ios/uitest-out/: screenshots/, report.txt, testlog-kurz.txt, xcodebuild.log, Jimmy.xcresult
# Exit-Codes: 0 = alles grün, 1 = Tests rot, 2 = kein iOS-26-Simulator, 3 = Build kaputt
set -uo pipefail
cd "$(dirname "$0")/.."
OUT="$PWD/uitest-out"
rm -rf "$OUT"; mkdir -p "$OUT/screenshots"
R="$OUT/Jimmy.xcresult"
TOOLS="$PWD/tools"

echo "::group::Xcode wählen"
ls -d /Applications/Xcode*.app || true
X=$(ls -d /Applications/Xcode_2[6-9]*.app 2>/dev/null | sort -V | tail -1)
if [ -z "$X" ]; then X=$(ls -d /Applications/Xcode*.app | sort -V | tail -1); fi
echo "Nehme $X"
sudo xcode-select -s "$X/Contents/Developer"
xcodebuild -version
echo "::endgroup::"

echo "::group::Simulator finden"
xcrun simctl list runtimes
SIM=$(python3 "$TOOLS/pick_sim.py")
echo "Simulator: $SIM"
if [ -z "$SIM" ]; then
  echo "Kein iOS-26-Simulator auf diesem Runner."
  [ -n "${GITHUB_OUTPUT:-}" ] && echo "nosim=true" >> "$GITHUB_OUTPUT"
  echo "Kein iOS-26-Simulator auf $(sw_vers -productVersion) / $X" > "$OUT/report.txt"
  exit 2
fi
UDID=$(echo "$SIM" | cut -d' ' -f1)
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
echo "::endgroup::"

echo "::group::Projekt erzeugen"
command -v xcodegen >/dev/null || brew install xcodegen
xcodegen generate
echo "::endgroup::"

echo "::group::xcodebuild test"
START=$(date +%s)
xcodebuild test \
  -project Jimmy.xcodeproj -scheme JimmyUITests \
  -destination "id=$UDID" \
  -derivedDataPath build-uitest \
  -resultBundlePath "$R" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  2>&1 | tee "$OUT/xcodebuild.log" | grep -E "error:|Test Case|measured \[|\*\* (BUILD|TEST)|Executed" || true
RC=${PIPESTATUS[0]}
echo "xcodebuild Exit $RC nach $(( $(date +%s) - START )) s"
echo "::endgroup::"

# Kurzlog: nur die wichtigen Zeilen
grep -E "error:|warning: .*deprecated|Test Case|Test Suite|measured \[|XCTAssert|failed|\*\* (BUILD|TEST)|Executed|Fehler|FEHLT|NICHT" "$OUT/xcodebuild.log" > "$OUT/testlog-kurz.txt" || true

if [ ! -d "$R" ]; then
  echo "Kein xcresult – Build kaputt." | tee "$OUT/report.txt"
  grep -E "error:" "$OUT/xcodebuild.log" | sort -u | head -80 | tee -a "$OUT/report.txt"
  exit 3
fi

echo "::group::Screenshots + Report"
xcrun xcresulttool export attachments --path "$R" --output-path "$OUT/screenshots" || echo "export attachments fehlgeschlagen"
xcrun xcresulttool get test-results summary --path "$R" --compact > "$OUT/summary.json" 2>/dev/null || true
xcrun xcresulttool get test-results tests --path "$R" --compact > "$OUT/tests.json" 2>/dev/null || true
xcrun xcresulttool get test-results metrics --path "$R" --compact > "$OUT/metrics.json" 2>/dev/null || true
python3 "$TOOLS/uitest_report.py" "$OUT" "$SIM" "$X" > "$OUT/report.txt" || echo "Report-Skript fehlgeschlagen" >> "$OUT/report.txt"
cat "$OUT/report.txt"
echo "::endgroup::"

(cd "$OUT" && zip -qry Jimmy.xcresult.zip Jimmy.xcresult) || true

if [ "$RC" -ne 0 ]; then
  grep -q "\*\* TEST FAILED \*\*\|Executed .* with [1-9][0-9]* failure" "$OUT/xcodebuild.log" && exit 1
  grep -q "\*\* BUILD FAILED \*\*\|\*\* TEST BUILD FAILED \*\*" "$OUT/xcodebuild.log" && exit 3
  exit 1
fi
exit 0
