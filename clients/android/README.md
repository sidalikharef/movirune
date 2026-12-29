# Movirune mobile (Expo)

Development preview for Android and iOS phones/tablets, isolated from the desktop and
VIDAA pnpm workspace so Expo's React Native dependency versions do not alter
the existing desktop/TV lock. The native UI uses the existing Movirune
branding and dark cinematic palette.

## What is implemented

- Cinematic animated startup and sign-in (native-driver ambient motion, OS reduced-motion respect, no artificial wait), show/hide password, keyboard focus, optional secure remembered
  sign-in, owned profile selection and explicit PIN unlock for locked profiles.
- Cinematic phone-sized login and profile tiles, dedicated Discover, Movies, Series, Anime, TV, Search and Library navigation using the original desktop icon paths, responsive virtualized poster grid and a single bounded search request per category (two for anime). Install and enable account add-ons on desktop. Android accepts a device-specific configuration for an enabled add-on.
- Movie/series trending metadata, Japanese animation (anime) film and series browsing/search through the existing Go API, details, seasons and released
  episode selection using the existing Go discovery endpoint. Mobile anime requests use the server's actual genre/original-language filter and the explicit Anime flag; no new backend endpoint. Artwork is from
  the fixed metadata image origin and is not bundled entertainment content.
- Server Continue Watching with metadata hydration (first 15 distinct titles)
  and exact movie/episode IDs. Watch Now reloads existing profile-enabled compatible sources. Source URLs are never persisted.
- Android Media3 playback through the Rust transport, fullscreen native
  controls, background pause, resume from compatible checkpoint, explicit
  save-and-close with the observed server entry revision and unique
  idempotency key. A conflicting write requires reloading rather than
  automatically overwriting another device. Offline sync is not implemented.
- Watch Now resolves enabled profile add-ons on standalone Android. See the
  [native playback boundary](modules/movirune-transport/README.md) for formats,
  server requirements and device-only configuration. No DRM or entitlement
  bypass, unreviewed default provider, account media relay or Live TV fetch.
  Kids uses server-filtered discovery,
  clears remembered credentials on entry, disables external playback/history,
  and requires reauthentication to leave Kids mode. No guest route or
  registration bypass is shipped in this preview.

## Local Android validation APK

From the repository root, set `ANDROID_HOME` and use a JDK supported by the
Gradle wrapper, Node 22.23+, rustup stable, curl, unzip and Python 3. Install
Android SDK 37, build tools 37.0.0 and NDK 27.1.12297006 first.

    bash scripts/build-android-apk.sh

The script verifies a local release-variant APK with the Expo development
signing key, Hermes bundle, Media3, Android certificate verifier and both
64-bit Rust libraries. It prints the exact path, SHA-256 and update command.
No EAS credits, store signing, installation, Metro server or backend changes
are involved. If Android rejects a different signing certificate, request a
build signed with the original key to retain the app's data.

## Expo Build configuration

The same phone application has a committed `eas.json` in this directory
(`clients/android`), not the monorepo root. Use the existing npm lockfile
and the SDK 58 build images. The native Rust loopback diagnostic is bundled
into the same binary; it is not a separate app or a hosted video relay.
Expo Go cannot load this custom native module.

| Profile | Android | iOS | Use |
| --- | --- | --- | --- |
| development | debug APK | registered-device development build | Connect to Metro and iterate |
| development-simulator | debug APK | unsigned simulator .app | Test in Xcode Simulator |
| preview | release APK | internal-distribution IPA | Physical-device QA without Metro |
| production | AAB | App Store archive | Only after separate release/signing approval |

Initialize this project once under your own Expo account, from this directory:

    cd clients/android
    npm ci
    npx eas-cli@28.5.0 login
    npx eas-cli@28.5.0 init
    npx expo config --type public

Review the generated `extra.eas.projectId` and owner/slug; do not copy one
from another app. Commit the non-secret project linkage on an approved
branch (the build configuration requires a clean Git worktree). Do not reset
or reuse another project's signing keys. Both Android and iOS identifiers
remain `cc.sidalikharef.movirune`; development and preview builds do not
install side-by-side with a released build using that same identifier. Use
a test device/account or separate simulator; never uninstall an existing
app just to resolve a conflicting signing key, because local data may be lost.

First build Android preview to test the standalone app without Metro:

    npx eas-cli@28.5.0 build --platform android --profile preview

Keep internal build URLs private. For a development client that connects to Metro, use:

    npx eas-cli@28.5.0 build --platform android --profile development
    npm run start:dev-client

For the limited Expo Go JS-only preview, explicitly run `npx expo start --go`.

For iPhone, an internally distributed native build needs the correct Apple
Developer membership, signing credentials and registered test device.
When those are available under your own account:

    npx eas-cli@28.5.0 build --platform ios --profile preview

An iOS simulator build can be made without provisioning a physical iPhone,
but running it requires macOS/Xcode:

    npx eas-cli@28.5.0 build --platform ios --profile development-simulator

Do not submit to either store or start a paid build/upgrade automatically.
Check your Expo account's remaining free build allocation before requesting
cloud builds. The production profile is only configuration, not approval
to build/upload/release. The owner increments Android versionCode/iOS
buildNumber in app.json when preparing subsequent release builds.

The native pre-install hook compiles the locked Rust workspace for Android
arm64/x86_64 or the iOS device/simulator XCFramework **before** Expo
prebuild and CocoaPods. The build upload must include root Cargo.toml,
Cargo.lock and crates/, as well as this folder. EAS SDK 58 Android uses
NDK 27.1.12297006; missing SDK/NDK/Apple toolchain or compilation error
fails the build, never silently omits the library. On the ephemeral EAS
worker the hook installs official rustup if missing (verifies the HTTPS
download checksum), selects stable as in existing CI, and compiles using
`cargo build --locked`. On local machines it requires an installed rustup.
No credential, media URL, release certificate, APK or IPA is committed.

The account API defaults to `https://movirune-server.sidalikharef.cc`.
Set `EXPO_PUBLIC_MOVIRUNE_API_ORIGIN` and optionally
`EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN` per EAS environment if a different
authorized HTTPS origin is needed (development/preview should use isolated test
accounts). HTTP opt-in is disabled in every cloud profile. These are public
bundle values, never secrets; keep signing files in the Expo credential
manager or private ignored storage. The default API does not establish
native transport compatibility with real-title sources.

Validation of this configuration: all eight platform/profile combinations
parsed using the official @expo/eas-json 28.5.0 schema; TypeScript, all
24 tests, Android and iOS Hermes exports, both native prebuilds, Android
loopback/permission and iOS ATS assertions, and both-platform native
module autolinking passed. npm production audit reported 0 known
vulnerabilities. Android Hermes remains 1,679,309 bytes (767,168 gzip);
iOS remains 1,674,641 bytes (764,151 gzip); the mobile application code
did not change. The SDK-aligned dev-client dependency and six transitive
packages are MIT licensed. Native binaries, Expo cloud build, Rust hook
on a worker, Apple signing and physical device acceptance are **not**
verified by these checks.

Reference: [Expo Build profiles](https://docs.expo.dev/build/eas-json/),
[monorepos](https://docs.expo.dev/build-reference/build-with-monorepos/),
[build hooks](https://docs.expo.dev/build-reference/npm-hooks/),
[build images](https://docs.expo.dev/build-reference/infrastructure/).

## Local build (no paid service)

Prerequisites: Node 24, npm, JDK 21 (available free on Fedora), Android
Studio or official Android command-line SDK tools, an Android device with
USB debugging enabled or an emulator. No EAS account or subscription is
needed. The SDK versions come from the installed React Native 0.88.2
version catalog, and should be checked if dependencies are changed.

    # Fedora, install the JDK if not already present
    sudo dnf install java-21-openjdk-devel
    # Install Android Studio/command-line tools through the official Android SDK setup.
    export ANDROID_HOME="$HOME/Android/Sdk"
    export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
    sdkmanager "platform-tools" "platforms;android-37" "build-tools;37.0.0" "ndk;27.1.12297006"

Review Android SDK licenses locally. Then from this repository:

    cd clients/android
    npm ci --legacy-peer-deps
    cp .env.example .env.local
    npm run typecheck
    npm test
    npm run export:android
    npm run export:ios
    npm run native:android
    npx expo prebuild --clean --platform android --no-install
    npm run android -- --device

The Expo Android export produces a Hermes bundle and assets in dist/, not an
APK. Native prebuild generates android/ (ignored). The local run script
builds/installs the Android debug app and launches Metro. On a USB device:

    adb devices
    # If Metro cannot be reached through USB:
    adb reverse tcp:8081 tcp:8081

To create a debug APK manually after prebuild:

    cd android
    ./gradlew assembleDebug
    adb install -r app/build/outputs/apk/debug/app-debug.apk
    cd ..
    npm start

The debug APK may require Metro. Do not treat it as signed production or
store-ready. No production credentials, signing keys, or installable
artifacts are committed. No Android SDK/emulator available in validation
environment, so APK generation and physical-device visual/playback acceptance
remain to be performed by the owner. JDK21 was present; native Expo prebuild
and actual Hermes Android export were verified, rather than only a syntax
check. The app is not published.

For a local standalone Android QA APK that bundles JavaScript and the
native Rust transport without Metro, use the generated, debug-signed
release variant (not a store release):

    npm run native:android
    npx expo prebuild --clean --platform android --no-install
    cd android
    ./gradlew --no-daemon :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
    apk=app/build/outputs/apk/release/app-release.apk
    test -s "$apk"
    unzip -l "$apk" | grep 'assets/index.android.bundle'
    unzip -l "$apk" | grep 'lib/arm64-v8a/libmovirune_mobile_transport.so'
    unzip -l "$apk" | grep 'lib/x86_64/libmovirune_mobile_transport.so'
    "$ANDROID_HOME/build-tools/37.0.0/apksigner" verify "$apk"
    adb install -r "$apk"

Do not overwrite a production installation or distribute the generated
debug-signed APK. The actual Gradle build and device installation must be
verified on the owner's SDK-enabled workstation.

## iPhone / iPad preview

The same Expo codebase and official icon are configured for both platforms.
`npm run export:ios` verifies the iOS Hermes bundle without an Apple account.
A native simulator/device build requires Xcode on macOS and the normal Apple
development setup:

    cd clients/android
    npm ci --legacy-peer-deps
    cp .env.example .env.local
    npm run native:ios
    npx expo prebuild --platform ios --no-install
    npm run ios

No iOS IPA, Apple signing, App Store publication, physical playback or
simulator acceptance is claimed. Existing Android application ID is preserved;
the iOS bundle ID is cc.sidalikharef.movirune.

## Free GitHub Actions preview

The Android preview workflow runs on Android-specific PR/push changes (and
manual dispatch when the workflow is present on the default branch). It uses
the isolated npm lock, Node 24, TypeScript, unit tests, production dependency
audit, Android and iOS Hermes exports and Android native prebuild with manifest assertions.

Select the optional `build_debug_apk` input on manual dispatch to attempt the
separate native job. It uses the hosted Linux Android SDK and JDK21 to assemble
a debug APK for arm64 and x86_64, explicitly bundling JavaScript. A physical-device startup check is still required;
the debug runtime may request Metro.
It requires the SDK runner's already accepted licenses; it never accepts
licenses on your behalf. A missing SDK package/license can fail this native
job independently of the Expo validation. The hosted runner's SDK manager was tested and reported that `platforms;android-37`
was not available; this is the pinned native toolchain's required compile SDK.
No APK was produced, and the native job remains opt-in until that SDK is
available. Do not downgrade the compile SDK or bypass license checks merely to
produce an APK. Normal Expo CI still verifies the native project generation.
No EAS, paid runner, store release,
release signing key, production credential or live backend test is used.

If the native job passes, download the short-retention
`movirune-android-debug-<commit>` artifact from that exact workflow run,
verify `sha256sum -c SHA256SUMS` and use `adb install -r movirune-debug.apk`.
This is an ephemeral runner debug-signed development build, **not** a release;
a subsequent runner may use a different debug signing key. Use a disposable
device/account and do not uninstall an existing app with important data just
to replace its signing key. Never treat a failed/skipped job as an APK.
The app requires an authorized test account and a compatible trusted media origin, configured by the operator at build time. No media credentials are embedded.

## API and media settings

Default account/discovery origin and the committed `.env.example` are https://movirune-server.sidalikharef.cc. Copy the example to a private ignored `.env.local` only if you need to override it; the default works without a settings screen.
Set EXPO_PUBLIC_MOVIRUNE_API_ORIGIN at export/build time to your own trusted
bare *HTTPS origin*; no passwords, tokens, or provider keys belong in
EXPO_PUBLIC variables. These values are embedded in the client, not secret
storage. Use a disposable API/database and account for tests instead of a
production session.

For an emulator development-only HTTP backend you operate, set
EXPO_PUBLIC_MOVIRUNE_API_ORIGIN=http://10.0.2.2:8080 and
EXPO_PUBLIC_MOVIRUNE_DEV_HTTP=1 (use your actual exposed API port).
Only debug JavaScript accepts this opt-in; Android debug network policy must
also permit it. Do not use production credentials over HTTP. Use a trusted
HTTPS endpoint for phones, release builds and all normal use; never disable
TLS certificate verification. Environment changes require restarting Metro
and re-exporting/rebuilding a bundled app.

Discovery returns metadata. Watch Now reads the authenticated profile’s
enabled stream manifests and requests the chosen movie or released episode
from compatible providers. Use **Configure … on this device** to supply a
configured HTTPS manifest from the same provider host. The value stays in
SecureStore and can be removed there. Desktop vault credentials never sync.
Select only authorized sources. BitTorrent additionally requires permission
to share pieces and explicit confirmation each session.

Expo Go and iOS builds without the native MP4 capability retain the account
resolver's limited direct MP4 path. A linked iOS verified MP4 preview can
resolve enabled compatible adult-profile sources and open authorized,
self-contained progressive H.264 MP4 in its native AVFoundation player. Watch Now now reports the runtime's actual resolver capability
separately from its local player test. A provider badge means enabled in the
account, not supported by this device. An empty normalized stream response
does not establish that the original provider had no results: unsupported
transports can be omitted before they reach the phone. Returned but rejected
rows are distinguished from zero rows; provider labels and errors avoid
showing raw URLs or credentials. Only use an authorized, non-redirecting
HTTPS MP4 on the operator's trusted media host. If not explicitly set,
`EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN` defaults to the account host. A different
trusted host requires rebuilding the preview, not disabling validation.
The Android standalone player validates media and nested requests in Rust.
The iOS native path validates stable HTTPS ranges and MP4 structure in
Rust; Swift decodes via a bounded private resource loader. iOS peer playback,
adaptive streams and DRM remain unsupported. The Android native peer diagnostic is separate and cannot record account
progress; iOS retains the original direct silent-file test, excluding the
incompatible native peer engine. Expo Go cannot load the native module. See the [native transport boundary and iOS
acceptance plan](modules/movirune-transport/README.md#ios-real-title-https-acceptance-plan).

Live TV is a dedicated view but currently has no channel sync: desktop live
sources and sensitive playlist configuration are local. The phone tells
the user when live channels cannot be loaded rather than inventing data.

Choose Watch Now and a compatible authorized source. Save checkpoint and
close to update your account history. Use the same authorized media on the
next device. Changing sources carries the current position in memory. Save
progress explicitly to sync a checkpoint. Backgrounding closes the native
transport and allows a retry when the app returns.

## Security/QA

Access and password are not written to persistent storage. The rotating
refresh credential only uses Expo SecureStore with Android Keystore backing
when the user opts in. Session refresh is serialized. The secure key is scoped
to the configured API origin and the Android backup exclusion is configured.
When leaving Kids mode, the user must sign out and reauthenticate. Unnecessary
camera, microphone, overlay and external media-library permissions are blocked.
If sign-out cannot reach the server, local credentials are cleared and the
user is warned; revoke the remote session from an authorized connected client.

Validation commands are above. Mock fixture tests do not make external
requests: authorization/URL checks, metadata path validation, serialized
refresh, secure refresh-only store, Kids persisted credential removal, exact
discovery/history/checkpoint request contracts. Test the actual device:
startup/splash, login/rotating refresh, PIN and child restrictions, media
details and episodes, unauthorized/invalid source errors, supported owned
MP4 playback and fullscreen, background pause, checkpoint sync and actual
server conflict. No protected music/media is included. Verify dependency
and platform security again before any installable public release.

Dependency audit at validation time: the scoped @expo/fingerprint minimatch override to 11.0.10 removed the original build-time audit findings. Production npm audit reports 0 known vulnerabilities (0 low/moderate/high/critical). The override passed native prebuild, TypeScript, tests and actual Android export; native Gradle/device acceptance still pending.

## Phone UI validation (2026-12-28)

The default public API origin returned HTTP 200 for /healthz and /readyz.
A public Japanese-animation TV filter request (genre 16, originalLanguage ja)
returned 20 metadata items, all with the Anime flag, and More=true. No real
account login, credential, media source or profile was used.

On the Linux cloud test host (Node 24.24.0, npm 11.21.3), `npm ci --legacy-peer-deps`,
`npm run typecheck`, `npm test` (8 tests), Android and iOS Hermes exports,
Android native prebuild/manifest checks and production dependency audit
(0 reported vulnerabilities) passed. Before/after Android Hermes bytes:
1,594,988 → 1,602,792 (+0.49%); gzip -9 bytes: 719,657 → 724,107 (+0.62%).
iOS Hermes: 1,598,147 bytes, gzip -9 720,675 bytes. No CSS bundle is used.
The single 26 KB branding asset is unchanged. Preview bundles are not APKs/IPAs.
Build/Metro timings are not cold app startup measurements, and cloud host
results do not establish FPS, real-device startup, idle CPU, memory or
playback performance. Those need physical phone tests. No dependencies or
backend changes were necessary.

### Owner-feedback polish pass

Motion uses the native animation driver only during the authentication flow,
stops when backgrounded and respects reduced motion. The navigation glyphs
are generated from the desktop SVG paths and locally tinted; no icon-font
dependency was added. Discover defaults to interleaved movie/TV metadata and
anime retains its own category. The library now loads one server page at a
time and hydrates at most 12 titles per page with two workers. The recurring
React Native raw-text error is covered by a JSX type/whitespace regression
test. Locked profiles continue to require their existing PIN.

Polish-pass Android Hermes bundle: 1,627,438 bytes (736,378 bytes gzip -9);
iOS: 1,622,776 bytes (733,083 gzip -9). The original app mark and eight tiny
icon assets add no external font or network requests. Compared with the
pre-feature Android baseline, the bundle is +2.03% raw and +2.32% gzip,
while lists now virtualize and page their data. This is not measured device
FPS or memory; use hardware acceptance for those. TypeScript, 14 unit/contract
and JSX text safety tests, and Android/iOS Hermes exports were rerun. Actual
profile source resolution and playback require owner testing with compatible
authorized sources; no production account was used in validation.

### Mobile device feedback pass (19:22 Algeria)

- First unauthenticated launch has a three-page swipeable tour (Discover,
  Library, app credits), Skip/Continue, and a minimal branded loading screen.
  Seen-state is a nonsecret locally persisted flag. Login has a single logo,
  show/hide password, and an App tour action to replay the intro. Startup
  still never waits for an artificially timed splash.
- Both header logo and selected avatar open a compact account page with
  profile change, explicit sign-out and About Movirune/Sid-Ali credits.
  The 25 desktop avatar assets retain their identifiers and artwork; mobile
  uses 128 px JPEG copies (~76 KB file bytes). Unknown/legacy IDs use the
  initial fallback. Kids profile change continues to require reauthentication.
- Immersive title hero, concise expandable overview, primary Watch action,
  automatic first suitable season, actual released episode cards and one
  next upcoming episode (not playable), cast portrait rail. Rapid navigation
  cancels metadata requests rather than letting stale episodes appear.
- Source chooser shows existing synced provider state and compatible/direct
  versus desktop-only results, with retry; it does not add arbitrary URL
  entry, P2P, local-vault credential export, or an unsecured proxy. The
  mobile native player has a dedicated buffering state and change-source
  recovery without discarding server checkpoints. Device playback must be
  tested with authorized compatible media; a provider being enabled does not
  guarantee it produces an Expo Go playable stream.

Local final pass: TypeScript, 17 tests (including season availability, raw
JSX safety and provider diagnostics), Android/iOS Hermes exports passed.
Android Hermes 1,663,685 bytes vs baseline 1,594,988 (+4.31% raw), gzip
754,612 vs 719,657 (+4.86%). iOS 1,659,011 bytes, gzip 751,216. Desktop
avatar/brand assets are local. Device startup/idle CPU/process-tree RAM/FPS
and actual account playback remain unmeasured. Expo Go's own developer
overlay is not a Movirune screen. No backend or dependency change.

### Mobile browsing polish

Search now keeps the field and category filters fixed above the virtualized
results, with a lightweight native-driver ambient background only on the
empty, unfocused search screen. The animation stops for app backgrounding,
reduced motion, typing, results and overlays. No additional artwork or
dependency is introduced. Poster cells are memoized with a stable open-title
callback and immediate press feedback.

Up to three recently visited catalogue tabs keep successful results in
memory for two minutes (120 titles maximum per tab), including the chosen
category, search query, page and best-effort scroll offset. Returning to a
cached first page avoids its one or two discovery requests; changing the
query/category or refreshing invalidates the snapshot. Switching profile or
signing out clears all snapshots and invalidates late callbacks from the old profile. Nothing is persisted or cached across
accounts. Search page-one debounce remains 260 ms; later pages have no
extra debounce. All metadata still uses the existing profile-scoped API.

Validation on Linux x86_64 cloud (Node 24.24.0, npm 11.21.3):
`npm ci --no-audit --no-fund`, `npm run typecheck`, `npm test` (22 passed),
`npm run export:android`, and `npm run export:ios`. Hermes output measured
with `wc -c <bundle>` and `gzip -c <bundle> | wc -c` (default compression).
Android baseline at 6afdc59: 1,673,581 raw / 764,261 gzip bytes;
updated: 1,679,309 raw / 767,170 gzip bytes (+0.34% / +0.38%).
Updated iOS: 1,674,641 raw / 764,150 gzip bytes; baseline iOS was not rebuilt
for this pass. No CSS or new asset bundle. These are JS export sizes, not
a measured startup, FPS, idle CPU or phone process-tree RAM improvement.
No physical Android/iOS runner was available; confirm the following on
device with authorized accounts/metadata before claiming acceptance:
Search idle animation / OS reduced motion, uninterrupted keyboard entry,
rapid query cancellation, scroll results, return from another catalogue
tab, switch profile, resume the original sample player, and check native
peer diagnostic separately. No production account or media was used.
