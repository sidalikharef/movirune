# Android native player lifecycle acceptance

Scope: Android-only provider Media3 view and JNI lifecycle. Existing trusted source resolution, Kids policies, Rust HTTPS/peer transport, iOS and API remain unchanged. No bundled external sources, no new permission, no account or signing change.

## Actual local evidence

Base develop `858360e7c34b3e6fb3f414c72aa5324f1d746ade`.

- The pure production Kotlin classes compile with the checksum-verified Kotlin JVM 2.1.21 compiler and JDK 21. All 61 deterministic capability, generation, cancellation, pause and malicious-address cases pass. The test asserts actual production helper behavior, not a replicated JavaScript model.
- The actual Kotlin compiler PSI parser reports zero syntax errors on all three native candidate files and the host test. Exact Expo Modules Core 58.2.4 npm lock integrity was verified; checked its ExpoView, Promise and view/module lifecycle callback declarations. This is not Android/Gradle typecheck.
- The repository-owned silent calibration MP4 (Git blob `2ea83eab6b86f00bad9f9869552a75056feffcf7`) is H.264 640x360, YUV420P, 24 fps, 288 frames, 12 seconds, video stream only. Complete FFmpeg software decode and forward-to-8-seconds/backward-to-0.5-seconds frame decode succeeded. No third-party video or provider endpoint fetched. Software decode is not native Media3/device proof.
- Existing `clients/android/scripts/build-peer-android.sh` fails before compilation with `Set ANDROID_NDK_HOME to an installed Android NDK`. Existing `scripts/build-android-apk.sh` fails at missing exact Android build tools 37.0.0. Cloud lacks Rust/NDK/SDK37/Gradle and an existing accepted SDK license. No version downgrade, license bypass, EAS, or device/ADB action.

## Reproduce host test

From `clients/android` with an existing JDK and Kotlin JVM compiler:
```sh
bash scripts/test-android-player-gate.sh
```
This is intentionally independent of Android SDK and uses no network/media provider.

## Native gate (owner's existing licensed toolchain only)

Keep actual SDK 37/build-tools 37.0.0 and NDK 27.1.12297006; do not accept licenses on someone else's behalf. Existing local APK script performs npm/typecheck/tests, JNI build, Expo Android prebuild, release Gradle build and exact APK ABI/bundle assertions; use it in a disposable clone. No upload/signing/store action. Do not require ADB for owner visual testing: use the existing development-signed build only when actually produced and authorized; install using the owner's Android device UI.

1. In a standalone Movirune Android build, sign into a synthetic test account or use the built-in player diagnostic. Play only the existing original calibration clip or an owner-controlled authorized synthetic HTTPS export. Verify ready/buffering/ended, pause/play, seek forward/back, and close. Do not claim source availability from successful clip decode.
2. For trusted synthetic HTTPS MP4/MKV and HLS/DASH produced from the same original content, verify Android Media3 starts and seeks; adaptive segment requests stay inside the minted loopback root and don't reach remote provider URLs. Negative cases: invalid/foreign host, mismatched capability, expired session, unsupported codec. No third-party movie/provider URLs.
3. Replace source or close while opening; late JNI result may finish within its existing native timeout, but cannot republish after invalidation. Verify a subsequent authorized source renders, prior loopback server/peer files are released, no stale playback event. Test temporary background, back/reopen, and route change while buffering. Native cancellation can miss a not-yet-created Rust peer reservation; the Android generation check prevents stale publication and serialized worker cleanup occurs after bounded return, not a claim of instant cancellation.
4. Play/temporarily save with native controls paused. A caller pause before player creation must prevent autoplay; an already user-paused player remains paused after the temporary UI pause. Verify full-screen enter/exit, release/dismiss/reuse surface, detach/reattach and orientation restoration; ensure screen-on stops on pause/release.
5. Verify an error does not expose raw provider/local capability URL or credentials, hidden profile data remains inaccessible, and Kids source restrictions remain unchanged.

Exit gate: exact Android Kotlin/Gradle/JNI compile and standalone APK with correct native ABI libraries, real Media3 controls + scope/cleanup checks, no unverified source availability claim. Draft is not release-ready.
