# Project Horizon checkpoint

Baseline: `develop` at `1cd0ec5` (PR #46). Main remains untouched.

## Completed in this milestone branch series

### PR 1 · Playback lifecycle and diagnostics (`refactor/playback-engine-lifecycle`)

- Added pure playback lifecycle state machine with explicit states and `Event` transitions; runtime snapshots expose session IDs and lifecycle state.
- Added fenced `stopSession` action so stale stops cannot terminate a newer session; verified with native mpv fixture tests.
- Added hardware decoding auto-safe/software action and video/audio/color/display diagnostics fields from real mpv properties; missing properties remain null.
- Added desktop session, rendering adapter and engine capability diagnostics. HLS, DASH, chapters, picture-in-picture and native Wayland embedding report unavailable.
- Documented native Wayland embedding evaluation and limitation in ADR 002; preserved GTK X11 embedded surface and external mpv fallback.
- Added lifecycle, session, command-limit and native fixture tests.

### PR 2 · Secure progressive transport hardening (`feat/secure-streaming-transport`)

- Replaced single blocking loopback request handling with bounded concurrent connection handling (four-connection cap) sharing ETag, length and request budget state.
- Added strict bounded/open-ended/suffix byte-range parser with 416 responses for malformed ranges.
- Hardened loopback request parsing: fixed capability path only, GET HTTP/1.1 only, rejects query targets, duplicate Range headers, request bodies, transfer encoding and headers beyond 8 KiB.
- Preserved cancellation semantics and listener teardown, and expanded TLS fixture tests with a 128 MiB virtual media object, >64 MiB ranged reads, concurrent ranged reads, suffix/open-ended ranges, invalid request rejection and disposal checks.
- Updated playback architecture/security documentation.

## Still open / intentionally disabled

- Secure HLS and DASH transport and playback remain disabled; no manifest fetching, rewriting, XML expansion or direct mpv network bypass was added.
- Native Wayland video embedding remains unavailable in the current Tauri/WebKitGTK shell; external mpv fallback and diagnostics are documented, and opt-in `GDK_BACKEND=x11` embedding is preserved.
- Physical NVIDIA/Wayland decode and 4K validation, Windows interactive acceptance/signing, physical VIDAA validation, provider ecosystem v2, actor pages, TV pairing, library/search/profiles v2 and beta packaging remain for subsequent PRs.
- Native PSS and startup performance were not remeasured in this branch series.
