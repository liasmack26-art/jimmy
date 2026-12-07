#!/usr/bin/env bash
# Baut die Jimmy-Panel-APK ohne Gradle (nur build-tools 34 + android-34 + JDK).
# Aufruf (Git Bash):  ./build.sh            -> out/jimmy-panel.apk
#                     ./build.sh install    -> zusaetzlich per ADB aufs Tablet
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_SDK:-$HOME/android-sdk}"
BT="$SDK/bt/android-14"
JAR="$SDK/pf/android-34/android.jar"
ADB="${ADB:-$HOME/platform-tools/adb.exe}"
KS="$HOME/.android/jimmy-panel.keystore"

rm -rf out && mkdir -p out/classes out/res

# Icon einmal erzeugen (falls fehlt)
[ -f res/drawable/icon.png ] || python tools/icon.py res/drawable/icon.png

"$BT/aapt2.exe" compile --dir res -o out/res.zip
"$BT/aapt2.exe" link -o out/base.apk -I "$JAR" --manifest AndroidManifest.xml -A assets out/res.zip \
  --java out/gen --min-sdk-version 22 --target-sdk-version 22
javac -nowarn -parameters --release 8 -Xlint:-options -encoding UTF-8 -classpath "$JAR" -d out/classes \
  $(find src out/gen -name '*.java')
jar cf out/classes.jar -C out/classes .
"$BT/d8.bat" --min-api 22 --lib "$(cygpath -w "$JAR")" --output "$(cygpath -w out)" "$(cygpath -w out/classes.jar)"
cp out/base.apk out/unsigned.apk
python -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'a'); z.write(sys.argv[2],'classes.dex'); z.close()" out/unsigned.apk out/classes.dex
"$BT/zipalign.exe" -f 4 out/unsigned.apk out/aligned.apk

if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass jimmypanel -keypass jimmypanel -alias panel \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Jimmy Panel" >/dev/null
fi
"$BT/apksigner.bat" sign --ks "$KS" --ks-pass pass:jimmypanel --ks-key-alias panel \
  --min-sdk-version 22 --out out/jimmy-panel.apk out/aligned.apk
echo "fertig: out/jimmy-panel.apk"

if [ "${1:-}" = install ]; then
  "$ADB" ${ADB_SERIAL:+-s $ADB_SERIAL} install -r out/jimmy-panel.apk
fi
