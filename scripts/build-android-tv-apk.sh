#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Local standalone validation build for Android TV. Uses Expo's generated
# debug signing key so the APK can only be installed for testing. No Metro
# server, EAS upload, store publishing or production signing is performed.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tv="$root/clients/android-tv"
cd "$tv"

export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
  for candidate in "$ANDROID_HOME/ndk/27.1.12297006" "$ANDROID_HOME/ndk/"*; do
    if [[ -d "$candidate/toolchains/llvm/prebuilt" ]]; then export ANDROID_NDK_HOME="$candidate"; break; fi
  done
fi
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_MOVIRUNE_DEV_HTTP=0
export EXPO_PUBLIC_MOVIRUNE_API_ORIGIN="${EXPO_PUBLIC_MOVIRUNE_API_ORIGIN:-https://movirune-server.sidalikharef.cc}"
export NODE_ENV=production

abis="${MOVIRUNE_ANDROID_ABIS:-armeabi-v7a,arm64-v8a,x86_64}"
case "$abis" in ''|,*|*,|*,,*) echo 'Invalid MOVIRUNE_ANDROID_ABIS list' >&2; exit 1;; esac
IFS=',' read -r -a requested <<< "$abis"
if [[ -z "${ANDROID_HOME:-}" || ! -d "$ANDROID_HOME" ]]; then
  echo 'Set ANDROID_HOME to an installed Android SDK 37.' >&2; exit 1
fi
build_tools="$ANDROID_HOME/build-tools/37.0.0"
[[ -x "$build_tools/apksigner" && -x "$build_tools/aapt2" ]] || {
  echo 'Install Android SDK build-tools 37.0.0 and set ANDROID_HOME.' >&2; exit 1
}
if [[ ! -d "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt" ]]; then
  echo 'Set ANDROID_NDK_HOME to Android NDK 27.1.12297006.' >&2; exit 1
fi
export ANDROID_NDK_HOME

if [[ ! -x node_modules/.bin/expo || ! -x node_modules/.bin/tsc ]]; then npm ci --legacy-peer-deps; fi
npm run typecheck
npm test
MOVIRUNE_ANDROID_ABIS="$abis" bash ../android/scripts/build-peer-android.sh

EXPO_TV=1 npx --no-install expo prebuild --platform android --no-install --clean
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > android/local.properties
# Expo public variables are compiled into the bundle and Gradle does not
# track them as inputs, so always regenerate the release bundle.
rm -f android/app/build/generated/assets/react/release/index.android.bundle
(cd android && EXPO_TV=1 ./gradlew --console=plain --max-workers="${GRADLE_WORKERS:-3}" :app:assembleRelease \
  -PreactNativeArchitectures="$abis" -Pandroid.enableMinifyInReleaseBuilds=false)

apk=android/app/build/outputs/apk/release/app-release.apk
"$build_tools/apksigner" verify "$apk"
python3 - "$apk" "$build_tools/aapt2" "$EXPO_PUBLIC_MOVIRUNE_API_ORIGIN" "$abis" <<'PY'
import os, subprocess, sys, zipfile
apk_path, aapt2, api_origin, abi_list = sys.argv[1:]
requested = abi_list.split(",")
machines = {"armeabi-v7a": 40, "arm64-v8a": 183, "x86_64": 62}
with zipfile.ZipFile(apk_path) as apk:
    names = set(apk.namelist())
    js = apk.read("assets/index.android.bundle")
    if api_origin.encode() not in js or b"movirune.test" in js:
        sys.exit("Unexpected bundled API origin")
    libs = sorted({n.split("/")[1] for n in names if n.startswith("lib/") and n.endswith("/libmovirune_mobile_transport.so")})
    if libs != sorted(requested):
        sys.exit(f"Unexpected packaged ABIs: {libs}, expected {requested}")
    for abi in requested:
        lib = apk.read(f"lib/{abi}/libmovirune_mobile_transport.so")
        if lib[:4] != b"\x7fELF" or int.from_bytes(lib[18:20], "little") != machines[abi] or b"MoviruneTransportModule_nativeStart" not in lib:
            sys.exit("Missing or incompatible native transport for " + abi)
    dex = b"".join(apk.read(n) for n in apk.namelist() if n.endswith(".dex"))
    for name in (b"movirunetransport/ProviderPlayer;", b"rustls/platformverifier/CertificateVerifier;", b"movirunetvmedia/MoviruneTVMediaModule;"):
        if name not in dex:
            sys.exit("Missing native component " + name.decode())
    print("Hermes bundle:", len(js), "bytes; ABIs:", ",".join(libs))

badging = subprocess.check_output([aapt2, "dump", "badging", apk_path], text=True)
required = [
    "package: name='cc.sidalikharef.movirune.tv'",
    "leanback-launchable-activity: name='cc.sidalikharef.movirune.tv.MainActivity'",
    "uses-feature-not-required: name='android.hardware.touchscreen'",
    "uses-feature: name='android.software.leanback'",
    "application: label='Movirune TV'",
]
for line in required:
    if line not in badging:
        sys.exit("Missing manifest requirement: " + line)
manifest = subprocess.check_output([aapt2, "dump", "xmltree", apk_path, "--file", "AndroidManifest.xml"], text=True)
for value in ("android.intent.category.LAUNCHER", "android.intent.category.LEANBACK_LAUNCHER", "android:usesCleartextTraffic", "android:networkSecurityConfig"):
    if value not in manifest:
        sys.exit("Missing manifest declaration: " + value)
for blocked in ("android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.READ_EXTERNAL_STORAGE"):
    if f"name='{blocked}'" in badging:
        sys.exit("Unexpected permission: " + blocked)
print("Manifest, launcher, Leanback banner and permission checks passed")
PY

out="$root/target/android-tv"
mkdir -p "$out"
dest="$out/movirune-tv-0.1.2-debug-signed-$(git rev-parse --short HEAD).apk"
if [[ -f "$dest" ]]; then
  echo "Preserving existing artifact $dest"
else
  install -m 644 "$apk" "$dest"
fi
sha256sum "$dest" | tee "$dest.sha256"
printf 'Debug-signed validation artifact only, not a production release.\n'
printf 'adb install -r "%s"\n' "$dest"
