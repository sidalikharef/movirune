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

## iOS real-title HTTPS acceptance plan

The Swift module currently exports only `startDiagnostic` and
`stopDiagnostic`; the C header exposes only the bundled peer-sample
functions. The real-title HTTPS resolver and player bridge exist only on
Android: JNI uses `movirune_mpv::provider_json` and `Stream::for_player`,
and the Media3 view permits requests only inside the current randomized
loopback capability. The shared Rust HTTPS crate itself is compiled only
for Linux/Android. An iOS standalone installation therefore does not yet
turn an enabled provider into a real-title native playback capability.

A separate owner-reviewed implementation should begin with an original or
otherwise authorized progressive HTTPS MP4 test fixture only:

1. Make the narrowly scoped HTTPS resolver/transport portable to iOS and
   validate Apple trust/TLS, public DNS/IP pinning, redirects, byte ranges,
   stable media identity and size limits. Keep provider configuration in
   profile-scoped device SecureStore; never forward account/refresh tokens.
2. Expose typed C-ABI session start/stop and provider-fetch operations to
   Swift with cancellation, serialized lifetime, opaque loopback-only
   capabilities and fixed sanitized errors. A new method's presence alone
   is not enough to advertise supported playback.
3. Add an iOS native AVFoundation player restricted to that specific local
   session. Verify actual network isolation rather than passing remote
   provider URLs directly to a player; keep ATS for remote traffic and
   deny external redirects or nested requests outside the capability.
   Initially support the chosen progressive MP4 fixture, not DRM, adaptive
   playback, arbitrary headers, redirects or peer transports.
4. Verify sign-in/profile/Kids boundaries, token-safe logs, teardown on
   background/source change, cancellation, seeking, resume checkpoints,
   network errors, and unsupported format handling on macOS/Xcode and a
   signed standalone physical iPhone. Use only owned/authorized fixtures.
   Expo JavaScript export and the local silent-sample test do not prove
   real-title iOS playback.

No real-title iOS implementation or expanded playback permission is added by
the source-diagnosis change.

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
