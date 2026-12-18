# ADR 002 · Playback lifecycle, rendering modes and diagnostics

Accepted for the Horizon playback engine milestone.

## Lifecycle and sessions

The Linux libmpv adapter now exposes a serializable `PlaybackState` and a monotonically increasing session identifier on every snapshot. State transitions live in a pure module covering idle, resolving, connecting, initializing, ready, playing, paused, seeking, buffering, stalled, reconnecting, ended, failed, cancelled and disposed. Runtime snapshots observe real `pause`, `paused-for-cache`, position and duration values; seek returns the seeking state before the next observation resolves it. Failures, cancellation and disposal are sticky. Tests exercise the transition matrix separately from mpv.

Stopping by session (`stopSession`) is fenced: a stale identifier returns the active session snapshot and leaves it running. The single active slot still prevents concurrent playback sessions, while the capability gives clients an idempotent way to avoid stopping a newer session after an asynchronous race. The webview still cannot supply paths, URLs, options or window handles.

## Capabilities and diagnostics

Snapshots include transport (`local-file` or `https-loopback`), session, state, video codec, pixel format, color primaries/transfer/matrix, display FPS, audio channels, sample rate and layout alongside the existing stream, track and buffering fields. Missing mpv properties are returned as null rather than fabricated values. The desktop diagnostics command reports the active desktop session and rendering adapter, and a separate capability command reports the features this native backend actually supports. HLS, DASH, chapter navigation, picture-in-picture and native Wayland embedding report unavailable.

Hardware decoding remains controlled through mpv: `auto-safe` is the default and software-only disables hardware decoding. The player UI exposes both options and reports the engine's current `hwdec-current`, decoder, codec and frame statistics. No claim is made that hardware decoding is active when mpv reports `no` or unknown.

## Native Wayland rendering limitation

Evaluated options for embedded Wayland video were:

- Reusing X11 window IDs: invalid under Wayland; XIDs cannot be embedded into a Wayland surface.
- libmpv render API with a GTK OpenGL/EGL surface: requires linking libmpv, owning a GL context and synchronizing rendering/scale/teardown with the GTK/WebKitGTK stack. The current shell places WebKit and a separate GTK child in a vertical container rather than compositing a video surface beneath DOM controls, so this would be a shell/rendering rewrite rather than a localized adapter.
- Wayland subsurface or external mpv window: mpv's CLI surface options do not accept a foreign GTK Wayland window for embedding. Streaming frames or screenshots through IPC is rejected for performance and correctness.

Therefore this milestone preserves the GTK X11 embedded surface and the separate mpv window fallback. It exposes the actual adapter in diagnostics: `native-x11-embedded`, `external-mpv-wayland-fallback` or `external-mpv-window`. On Fedora GNOME, `GDK_BACKEND=x11` continues to opt into XWayland embedding; the application never forces the session backend. A future embedded Wayland player needs a dedicated libmpv render widget plus a shell layout that composites it with controls above the video, validated on physical NVIDIA hardware. That work remains open and is not claimed as complete.
