#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Local standalone validation build. Expo's generated development signing key
# is retained for adb install -r. No Metro server, EAS, upload or installation.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/clients/android"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/27.1.12297006}"
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 EXPO_PUBLIC_MOVIRUNE_DEV_HTTP=0
export EXPO_PUBLIC_MOVIRUNE_API_ORIGIN=https://movirune-server.sidalikharef.cc
unset EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN
out="$root/target/android"
mkdir -p "$out"
signer="$ANDROID_HOME/build-tools/37.0.0/apksigner"
test -x "$signer" || { echo 'Install Android build tools 37.0.0 and set ANDROID_HOME.' >&2; exit 1; }
if [[ ! -x node_modules/.bin/expo || ! -x node_modules/.bin/tsc ]]; then npm ci --include=dev; fi
npm run typecheck
npm test
bash scripts/build-peer-android.sh
export NODE_ENV=production
npx --no-install expo prebuild --platform android --no-install
# Gradle does not track Expo public environment variables as task inputs.
rm -f android/app/build/generated/assets/react/release/index.android.bundle
(cd android && ./gradlew --console=plain --max-workers="${GRADLE_WORKERS:-3}" :app:assembleRelease \
  -PreactNativeArchitectures=arm64-v8a,x86_64 -Pandroid.enableMinifyInReleaseBuilds=false)
apk=android/app/build/outputs/apk/release/app-release.apk
"$signer" verify "$apk"
python3 - "$apk" <<'PY'
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as apk:
    js = apk.read("assets/index.android.bundle")
    if os.environ["EXPO_PUBLIC_MOVIRUNE_API_ORIGIN"].encode() not in js or b"movirune.test" in js:
        sys.exit("Unexpected bundled API origin")
    for abi, machine in (("arm64-v8a",183),("x86_64",62)):
        lib = apk.read(f"lib/{abi}/libmovirune_mobile_transport.so")
        if lib[:4] != b"\x7fELF" or int.from_bytes(lib[18:20],"little") != machine or b"MoviruneTransportModule_nativeStart" not in lib:
            sys.exit("Missing or incompatible native transport for " + abi)
    dex = b"".join(apk.read(n) for n in apk.namelist() if n.endswith(".dex"))
    for name in (b"movirunetransport/ProviderPlayer;",b"rustls/platformverifier/CertificateVerifier;",b"media3/exoplayer/ExoPlayer;"):
        if name not in dex: sys.exit("Missing native component " + name.decode())
    print("Hermes bundle:",len(js),"bytes")
PY
dest="$out/movirune-android-$(git rev-parse --short HEAD).apk"
install -m 644 "$apk" "$dest"
sha256sum "$dest" | tee "$dest.sha256"
printf 'adb install -r "%s"\n' "$dest"
