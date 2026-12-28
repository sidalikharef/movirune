# Movirune Android (Expo)

Development preview for Android phones/tablets, isolated from the desktop and
VIDAA pnpm workspace so Expo's React Native dependency versions do not alter
the existing desktop/TV lock. The native UI uses the existing Movirune
branding and dark cinematic palette.

## What is implemented

- Branded startup, sign-in to an existing account, optional secure remembered
  sign-in, owned profile selection and PIN unlock.
- Movies/series trending metadata, search, details, seasons and released
  episode selection using the existing Go discovery endpoint. Artwork is from
  the fixed metadata image origin and is not bundled entertainment content.
- Server Continue Watching with metadata hydration (first 15 distinct titles)
  and exact movie/episode IDs. A previously watched title still requires the
  authorized file to be supplied again; its URL is never persisted.
- Native Expo VideoView progressive HTTPS MP4 playback, fullscreen native
  controls, background pause, resume from compatible checkpoint, explicit
  save-and-close with the observed server entry revision and unique
  idempotency key. A conflicting write requires reloading rather than
  automatically overwriting another device. Offline sync is not implemented.
- Metadata and source availability are separate. The app contains no provider
  stream finder, manifests, torrenting, DRM circumvention, TV playlist or
  user-supplied arbitrary URL fetching. Kids uses server-filtered discovery,
  clears remembered credentials on entry, disables external playback/history,
  and requires reauthentication to leave Kids mode. No guest route or
  registration bypass is shipped in this preview.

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

## Free GitHub Actions preview

The Android preview workflow runs on Android-specific PR/push changes (and
manual dispatch when the workflow is present on the default branch). It uses
the isolated npm lock, Node 24, TypeScript, unit tests, production dependency
audit, actual Hermes export and native prebuild with manifest assertions.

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
The app requires an authorized test account and compatible media configured
at build time; this preview intentionally does not embed a media origin.

## API and media settings

Default account/discovery origin is https://movirune-server.sidalikharef.cc.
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

The Go discovery service returns metadata, not usable stream URLs. To watch:

1. Configure EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN as a trusted **operator-owned
   bare HTTPS origin**, e.g. your own authorized test media server.
2. Serve an authorized direct MP4 with supported Android codecs (H.264/AAC is
   a sensible baseline) through that origin. Ensure it does not redirect,
   route through an arbitrary proxy, use HTML or require external credentials.
3. Select a movie or released episode, choose Open authorized media, enter
   the corresponding MP4 URL and confirm permission. Native playback allows
   only exact configured origin, HTTPS and .mp4 path. No cross-origin
   playback resolver or arbitrary provider is accepted by the UI.
4. Save checkpoint & close to update account history. The app does not store
   the media URL. For a new session use Continue Watching and re-enter the
   same authorized file; mismatched content will not give meaningful progress.

Native networking/player redirect and DNS behavior are not a hardened
arbitrary-provider transport. Trust the explicitly configured origin and
ensure it serves directly without redirects. The API client sends bearer/
refresh credentials only to its configured trusted account origin and checks
reported redirects; platform redirect behavior must be reviewed on device.
No external add-on resolution is supported. A remote operator cannot use this
client as an open relay.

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
