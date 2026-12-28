# Embedded mobile peer transport preview

One Movirune app: Expo/React Native UI, expo-video (AVPlayer/Media3), and a
local Expo native module wrapping Rust librqbit. No second application, account
service video relay, public provider or add-on installation.

## What actually works in this milestone

The native diagnostic creates two distinct BitTorrent sessions inside the
same process. It seeds our own bundled silent test clip over loopback, receives
verified pieces in the receiver's private cache, and exposes the receiver
stream to the existing video player via a randomized, loopback-only HTTP
capability with GET/HEAD, byte-range seeking, bounded connections and cleanup.

The test is accessible from **About Movirune → Test native peer transport**,
and from **Watch Now** below the normal source list. It is explicitly labeled
as a sample, is not a movie/episode, and cannot write account progress. The
standard Expo Go app still supports the direct bundled-file test but will
explain why this native module requires a standalone app.

This milestone deliberately does **not** connect to outside torrent trackers or
peers, fetch provider metadata or change the account API. The desktop provider
list/HTTPS playback remains independent. A real authorized title provider must
be implemented, reviewed and tested before enabling public peer networking;
that includes authenticated source metadata, path/file selection, resource
limits, peer discovery boundaries, informed user consent, and mobile device
QA. Do not bundle unreviewed third-party providers or credentials.

## Developer build (not an extra app for end users)

From the repository root on Fedora/Linux, with Rust stable, Java 21 and the
Android SDK/NDK installed and appropriate SDK license already accepted:

```sh
cd clients/android
npm ci --legacy-peer-deps
export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
./scripts/build-peer-android.sh
npx expo run:android --device
```

The script compiles pinned Rust transport for arm64-v8a and x86_64 and puts
the shared libraries inside the local Expo module. Gradle fails if either
library is missing rather than installing a broken APK.

On macOS with Xcode and Rust stable:

```sh
cd clients/android
npm ci --legacy-peer-deps
./scripts/build-peer-ios.sh
npx expo run:ios --device
```

This generates a device/simulator static XCFramework, linked by CocoaPods.
Use the Xcode signing configuration appropriate for the test device. Native
iOS compilation/device signing is not possible from Linux alone.

For a normal Expo Go preview without the native diagnostic:

```sh
npx expo start --go --lan --clear
```

## Validation

From repository root: `cargo test --locked -p movirune-mobile-transport`.
The test asserts exact bytes received over the torrent engine; full and
partial reads from the capability, invalid-range/wrong-capability rejection,
single active session and cache/socket cleanup. From clients/android run
`npm run typecheck && npm test && npm run export:android && npm run export:ios`.
Native phone tests must still verify startup/seek, app background/foreground,
back and cleanup; a passing host test or JS export is not physical playback.

No third-party content or audio is bundled. The engine reuses librqbit already
pinned by the desktop application. The module adds no npm dependencies.

### Developer validation (2026-12-28)

- Linux x86_64 Rust 1.101.0: focused cargo check, fmt, clippy and two Rust
  tests passed; the integration test transfers the real diagnostic torrent,
  checks exact full/partial response bytes and HEAD, rejects invalid ranges
  and capabilities, then stops/restarts and removes the cache.
- Linux C-ABI smoke: FFprobe identified H.264 640×360, 12 seconds over the
  native capability URL; FFmpeg decoded the whole clip and a six-second
  seek. Startup was 59 ms on this isolated host, not a phone benchmark.
- Android NDK r27b: arm64-v8a and x86_64 release JNI libraries compiled;
  ELF architecture and JNI start/stop symbols verified. The APK itself was
  not assembled here (full Android SDK not installed).
- TypeScript/21 JS tests, Android/iOS Hermes export, Android and iOS no-install
  prebuild and both Expo autolinking discovery checks passed.
- Android JS bundle 1,667,434 → 1,673,582 bytes; iOS 1,662,753 →
  1,668,893 bytes. Native library size is about 11 MB ARM64 / 13 MB x86_64
  stripped; only the target ABI is loaded. No engine runtime starts until
  the diagnostic is tapped. Phone cold-start/idle memory/CPU/actual FPS
  and physical playback remain unmeasured. Apple XCFramework build and
  signing need macOS/Xcode.

The account service currently publishes HTTPS and informational stream entries
rather than torrent identifiers. This preview does not change that contract;
integration of an authorized real-title source is a distinct next milestone.
