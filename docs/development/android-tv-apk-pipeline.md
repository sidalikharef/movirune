# Android TV APK pipeline

Status: validated locally on Fedora with Android SDK 37, build-tools 37.0.0,
NDK 27.1.12297006, JDK 25 and Rust stable. Artifacts are **debug-signed
validation builds**, not production releases.

## Reproducible command

```sh
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
bash scripts/build-android-tv-apk.sh
```

Default ABIs are `armeabi-v7a,arm64-v8a,x86_64`. Override with
`MOVIRUNE_ANDROID_ABIS=armeabi-v7a` for older 32-bit IRIS televisions.

The script:

1. Runs TypeScript validation and unit tests.
2. Compiles the shared Rust transport for every requested ABI and fails if an
   ELF class, machine or JNI symbol does not match.
3. Runs a clean Expo TV prebuild, injects `local.properties`, and regenerates
   the release JS bundle so public API origin changes are never stale.
4. Builds `:app:assembleRelease` with debug signing.
5. Verifies the APK with `apksigner`, checks the packaged ABIs, native
   libraries, Media3/rustls/TV native classes, bundle origin, Leanback
   launcher, TV banner, touchscreen-not-required feature and blocked
   permissions.
6. Preserves previous APKs under `target/android-tv/` and writes SHA256.

## Verified output

Local build from a clean generated project produced an 89 MB APK containing
all three ABIs and `libmovirune_mobile_transport.so` for each. V2 signature
verification passed with the generated debug key. Manifest inspection
confirmed `cc.sidalikharef.movirune.tv`, MAIN/LAUNCHER and
LEANBACK_LAUNCHER, required Leanback feature, touchscreen not required,
cleartext traffic disabled with the loopback-only network security config,
and only INTERNET, VIBRATE, ACCESS_NETWORK_STATE, WAKE_LOCK and biometric
permissions.

Physical Android TV installation, D-pad navigation, QR sign-in and playback
remain owner acceptance checks. No emulator image is installed on this host.
