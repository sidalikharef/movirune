# Android TV native playback update

This app now shares the phone's existing native Rust transport and Media3
view. It resolves only enabled account installations. The same account
manifest is used; provider configuration and management remain on desktop.
Account manifests that still declare configuration required cannot be played
until they are configured. A device-only override is not copied between devices.

Use only media you own or have authorization to access. No media provider,
credentials, stream links or video catalog are bundled. The separate original
silent local diagnostic verifies the TV decoder; the native peer diagnostic
verifies the existing loopback transport independently of third-party streams.
No external movie or provider has been tested in CI.

## Build native TV APK on Fedora

Check the TV ABI first: `adb shell getprop ro.product.cpu.abilist`. This
version targets **armeabi-v7a, arm64-v8a and x86_64**. From a clean repository
checkout (with Android SDK 37, NDK 27.1.12297006, rustup stable and JDK 21):

```sh
cd clients/android-tv
npm ci --legacy-peer-deps
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
# IRIS TV owner test: 32-bit ARM only. Omit for a multi-ABI build.
export MOVIRUNE_ANDROID_ABIS=armeabi-v7a
npm run native:android
EXPO_TV=1 npx expo prebuild --clean --platform android --no-install
cd android
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties
EXPO_TV=1 ./gradlew :app:assembleRelease
unzip -l app/build/outputs/apk/release/app-release.apk | grep "lib/armeabi-v7a/libmovirune_mobile_transport.so"
adb install -r app/build/outputs/apk/release/app-release.apk
```

Use the same signing identity as your existing test app. The native
Rust transport builds in the phone's shared module and is autolinked into the TV.
The Rust build asserts that each requested library is the correct ELF architecture; Gradle requires all selected libraries. Verify the APK includes lib/armeabi-v7a/libmovirune_mobile_transport.so for a 32-bit IRIS TV. Physical playback is a separate test. No backend rebuild is required for this TV-only change.

## Older setup and compatibility notes

# Movirune Android TV — isolated development preview

Dedicated Android TV / Google TV client for the existing Movirune account service. The phone Expo app, desktop, and VIDAA clients are unchanged. The root pnpm workspace is unchanged; use this independent npm lock and SDK-matched React Native TV fork.

## Local Fedora / Android TV setup

Requires Node 22.13+ or 24.3+, JDK/Android Studio, Android SDK and build tools required by Expo SDK 58 / RN 0.88, an actual TV or Android TV emulator. Expo Go is not the supported target; install your own local development build.

```sh
cd clients/android-tv
npm ci
cp -n .env.example .env
# Edit only approved public API/optional operator-owned media origin.
npm run prebuild:android
npm run android -- --device
# On later JS development sessions with the local development build installed:
npm start
```

The package alias `react-native: npm:react-native-tvos@0.88.2-0` matches the phone app's Expo 58 / RN 0.88.2 version. `@react-native-tvos/config-tv@0.1.7` is pinned; EXPO_TV enabled in scripts. Isolated Android package ID `cc.sidalikharef.movirune.tv` is a development identity, not a Play Store registration. No EAS project ID, signing, release, or paid build. Android SDK37/Gradle availability remains your native build prerequisite; do not downgrade SDK settings. TV launcher supports Leanback, required TV feature, no required touchscreen, TV banner and official icon, optional device-local remembered refresh credential. No camera, microphone, or external media permissions. No registration, provider install, manifest editor, administration or payment features.

## Experience

- Phone QR sign-in uses first-party device pairing when the server supports it; scan the expiring QR, approve on your phone and then select an actual profile. Password login stays as explicit fallback. The QR only contains the first-party verification URL and human code, never the private device token or account credentials. Until the paired backend endpoints are deployed, password fallback is required. Select actual profiles, unlock PIN-protected profiles through the account API. Kids and restricted profiles cannot access playback/providers or switch profiles without fresh sign-in; remembered session is removed for those profiles.
- D-pad native focus, large selected/focused controls, Back navigation, profile avatars. Discover, Movies, Series, Anime, Search, Library/Continue Watching/History. Detail pages, seasons/released episodes, Watch Now. Continue entries use the profile's actual saved checkpoint and explicit Save progress & close; no overwrite if checkpoint unverifiable.
- Read-only enabled provider names. Existing account service resolves source candidates after Watch Now, even when no media origin is configured, and shows informational/blocked results without pretending they are playable. An operator-owned media origin is required for actual remote playback. A candidate is playable **only** if the direct HTTPS MP4 matches that exact configured origin, adult profile, and affirmative permission confirmation. No arbitrary media URLs, provider configuration, manifests, torrent/peer engine, DRM or external-host playback. Do not place passwords, keys, bearer tokens or private provider settings in .env. Remote playback uses the dedicated protected Android Media3 module: exact configured origin, checked public IPv4 DNS and no redirects, proxies, credentials or unsupported manifests. Native module changes require the owner to rebuild and reinstall the APK; see [PLAYBACK.md](PLAYBACK.md). Never treat this as arbitrary-provider playback or guaranteed streaming compatibility.
- The profile’s **About Movirune** page includes the version/build, developer links, and the exact original silent-owned local H.264 diagnostic clip already in the phone client. It requires no provider media or network transfer, writes no history, and exercises Play/Pause, ±10 s seek, replay, Back. Owner can test TV remote and controls independently.

## Provenance and verification

Official [Expo TV guide](https://docs.expo.dev/guides/building-for-tv/) describes the supported TV fork and configuration plugin. The account/discovery/episode/source/focus helpers below were copied byte-for-byte into the isolated project from exact develop `c3f2322ba07ca68b99603e696ba905d65666f031` to avoid loading the phone's native dependencies. Only the TV-specific source policy and screens are new. Keep the shared contracts synchronized through review rather than editing phone files from this branch.

- `src/shared/api.ts` ← `clients/android/src/api.ts` (62f78f8d6aad)
- `src/shared/contracts.ts` ← `clients/android/src/contracts.ts` (e43872f65f13)
- `src/shared/browse.ts` ← `clients/android/src/browse.ts` (1aae5b1fc9e1)
- `src/shared/episodes.ts` ← `clients/android/src/episodes.ts` (4ed9c823346a)
- `src/shared/sources.ts` ← `clients/android/src/sources.ts` (ade0d9c5a0c7)
- `src/shared/tv-navigation.ts` ← `packages/tv-navigation/index.ts` (abb3919043ae)

Logo, icon, avatar assets and original diagnostic are exact existing Git blobs (no third-party media bundled); the TV 320×180 banner is composed from the original brand artwork. The reviewed source policy deliberately blocks unverified external media and no protected media/provider calls were executed during validation.

Actual local verification: pinned npm lock installed 504 packages via npm ci --ignore-scripts; TypeScript passed; 41 focused synthetic source/focus/config checks passed; npm audit --omit=dev returned zero known vulnerabilities at the time; Expo SDK58 Android prebuild --no-install passed. Inspected generated manifest: Leanback MAIN launcher, required leanback feature, touchscreen not required, android:allowBackup=false, correct .tv app ID, official TV banner resources. Native Gradle/APK, remote-focus actual hardware, keyboard, decode/network and physical playback are **not verified**, and no SDK license/signing action was taken. Validate with your actual Android TV or emulator. Keep this branch separate from desktop release and mobile paused PRs. Responsive TV safe-area/focus layout and first-party pairing parser tests cover representative density-independent screen sizes and malicious QR URL rejection. Actual phone-camera scanning and native TV remote/overscan remain physical checks. No pairing endpoint was contacted in local tests.

```sh
npm run typecheck
npm test
```
