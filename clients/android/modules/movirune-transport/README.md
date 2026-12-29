# Android provider playback

Watch Now uses the account service for authenticated profile installations,
metadata and checkpoints. The service's normalized stream response omits
torrent identifiers. Standalone Android queries the stream resource of each
compatible installation directly, matching its type and identifier prefixes.
A configured manifest path or query may be saved separately on the phone for
the same HTTPS host. The SecureStore key includes API origin, profile, add-on
ID and installation URL. No provider URLs belong in Expo build variables.

| Result | Playback conditions |
| --- | --- |
| HTTPS MP4, M4V, MKV, WebM | Pinned public HTTPS, exact 206 ranges, strong stable ETag, supported header and Android device codecs |
| HLS and DASH | Supported clear playlists and segments rewritten by the shared Rust adaptive proxy, including nested HTTPS resources |
| Signed and debrid URLs | Existing user entitlement and compatible HTTPS media. Up to three checked redirects. No custom cookies or header injection |
| Torrentio and other compatible add-ons | Same rules as each returned stream. No provider is bundled or enabled by default |
| Public BitTorrent v1 | Per-session consent, DHT discovery, up to 32 public IPv4 peers, unambiguous file or explicit file index, up to 4096 files and 8 GiB total with 512 MiB free reserve |
| Unsupported | Private or tracker-only swarms, external links, YouTube, DRM licenses, arbitrary player headers, sidecar subtitle URLs and codecs absent on the device |

The Kotlin view reuses the Media3 1.9.1 components included with Expo Video.
It confines every request to the current loopback session through OkHttp,
including manifest-relative requests. System codecs choose hardware decoding
when available. Use the native controls to seek, change embedded audio or
captions and enter landscape fullscreen. Closing or backgrounding tears down
the session. The Rust verifier needs its matching JVM classes for Android TLS.
The build hook checks the pinned 0.2.0 AAR digest and extracts the 6,847-byte
classes.jar only, preserving Movirune's network security policy. Review the
digest, ABI and license (MIT or Apache-2.0) when updating the Cargo dependency.

## Separate diagnostic

The Android native diagnostic creates two distinct BitTorrent sessions inside the
same process. It seeds our own bundled silent test clip over loopback, receives
verified pieces in the receiver's private cache, and exposes the receiver
stream to the existing video player via a randomized, loopback-only HTTP
capability with GET/HEAD, byte-range seeking, bounded connections and cleanup.

On supported Android builds, the test is accessible from **About Movirune → Test native peer transport**,
and from **Watch Now** below the normal source list. It is explicitly labeled
as a sample, is not a movie/episode, and cannot write account progress. The
standard Expo Go app still supports the direct bundled-file test but will
explain why this native module requires a standalone app.

## iOS real-title HTTPS acceptance plan

The native preview implements an iOS-only progressive HTTPS MP4 path
without the unsupported iOS peer engine. The original silent-file playback
test remains available on both platforms; the native peer diagnostic is
Android-only. When the Swift bridge reports
`ios-https-mp4-v1`, the adult profile can resolve compatible enabled
providers. The iOS resolver does not accept torrent results, HLS/DASH,
MKV, custom headers, DRM, or opaque extensionless media. Expo Go
continues to use the limited legacy authorized-host path.

The Rust transport uses the existing pinned public HTTPS client, prohibits
redirects and requires stable identity, bounded ranges and a self-contained
MP4 with one H.264 video track and at most one MP4A audio track. The
Swift player receives a generation-scoped loopback capability and verified
length, not an upstream URL. Its AVAssetResourceLoader requests bounded
ranges only for that capability, with no redirects, cache, or cookies.
AVFoundation handles native decoding, seeking and controls. A native
progress event must confirm playback before account history is updated.

The macOS preview CI decodes the repository's original silent clip at
the start and six-second seek using the same Swift resource loader, checks
invalid range/capability rejection, and attempts a Rust/Expo simulator
compile without signing. Native C-ABI tests cover generation cancellation;
the HTTPS fixture tests use owned media and local test certificates.
Do not treat a successful JS export or macOS decoder smoke as proof of a
physical phone build. Before merge, verify the simulator compile and
perform a standalone physical iPhone test: profile/Kids boundaries,
authorized HTTPS MP4, play/seek/resume, loading and network failure,
background teardown, source change, and account checkpoints. No wider
transport is enabled by this implementation.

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

This generates a device/simulator static XCFramework with the iOS HTTPS
transport, linked by CocoaPods. The iOS target excludes the Android peer
engine because its pinned socket dependency lacks Apple support.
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
  signing need macOS/Xcode. This historical peer build result is Android/Linux only.
