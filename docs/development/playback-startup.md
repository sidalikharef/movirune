# Playback preparation investigation and optimization

## Root causes found

- The frontend showed a single generic "Preparing playback…" label while waiting
  for the blocking Tauri `play_stream`/`play_local`/`p2p_play` invocation to
  return. Source validation, connection, engine creation, surface attachment and
  loadfile all occurred before the UI received any progress.
- `movirune-mpv` preflight downloaded a full 64 KiB range before creating the
  loopback bridge and native player. On slower remote sources this needlessly
  delayed player startup; only the first container bytes are needed to validate
  magic bytes/playlists.
- The frontend polled native status every 350 ms before the first frame, adding
  up to 350 ms of avoidable display latency.
- Cancellation could leave an initialized native session alive if the start
  token changed during engine/surface initialization; cleanup must cover every
  stage.

## Changes

- Reduced remote container sniff range from 64 KiB to 4 KiB (`SNIFF_END=4095`),
  kept pinned public-HTTPS validation and strict range/auth checks, enabled
  loopback `TCP_NODELAY`, and shortened loopback accept polling from 25 ms to 5 ms.
- Added stage timing instrumentation (`prepare_ms`, `engine_init_ms`,
  `surface_attach_ms`, `loadfile_ms`, `first_frame_ms`, `startup_ms`) and
  structured `movirune-player-stage` events with launch IDs.
- Added explicit UI stages: Checking source, Establishing connection,
  Initializing player, Waiting for first frame, Buffering, plus elapsed time and
  accessible diagnostics. Late stage events from cancelled/older launches are
  ignored by launch ID.
- Reduced first-frame status polling from 350 ms to 120 ms.
- Added cancellation token checks after prepare, engine initialization, surface
  attachment and loadfile; stale starts are torn down immediately.

## Measurements (authorized local H.264 sample, release probe)

Controlled sample: `clients/android/assets/demo/player-test.mp4` (640x360 H.264,
12s, hardware decoder `nvdec`). Same probe command before/after on this host:

- Before (alpha.107 baseline binary): first frame `1150 ms` (X11, `nvdec`).
- After (current release build): first frame `631–702 ms` (X11, `nvdec`), and
  `794 ms` on the Wayland backend (`GDK_BACKEND=wayland`, `nvdec`).
- After breakdown: `prepare_ms=0`, `engine_init_ms=4–7 ms`,
  `surface_attach_ms=297–355 ms`, first frame ~`628–667 ms` from launch.
- Home fixture/desktop checks remain intact; remote-network timing is dependent
  on the source and was not claimed as a fixed guarantee.

## Recovery and limitations

- Existing bounded watchdogs (`START_TIMEOUT=25s`, first frame `12s`, P2P
  allowances) remain; failures expose Retry, Change source, Cancel and
  diagnostics. No network-security or source-authorization checks were relaxed.
- Measurements above are local controlled-media results on this development
  host; physical Fedora GNOME Wayland/NVIDIA GTX 1660 acceptance and remote
  provider measurements remain owner-required.

## Reliability regression coverage

- `crates/movirune-mpv/src/lifecycle.rs` now covers cancellation/disposal
  terminal behavior from every startup and active stage, rapid source-switch
  cycles, late events after cancellation/disposal, failed-state stickiness and
  bounded pause/seek behavior while buffering, stalled or reconnecting.
- `tests/playback-visibility.test.ts` covers inactivity autohide, activity
  reveal, open menus/seeking/keyboard focus keeping controls visible, unfocused
  window behavior, paused-state persistence, error/idle reset and teardown.
- Existing `tests/playback-ui.test.ts` retains first-frame gating, explicit
  stage labels, stale-session rejection and seek/buffering indicator checks.
- Network stall, invalid container, expired source URL, subtitle failure and
  application-shutdown cases continue to be enforced by the existing bounded
  native/HTTPS/P2P watchdogs and TLS/loopback fixture scripts; those require
  real processes/hardware and are not claimed as covered by these pure tests.
