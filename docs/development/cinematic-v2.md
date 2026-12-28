# Cinematic Experience V2 checkpoint

Branch: `feat/cinematic-experience-v2` from `develop` (`93ad889`). This milestone keeps Tauri, Rust/native mpv, React/Preact, Vite and the optional Go/PostgreSQL API. No Electron or secondary runtime was added.

## Implemented

- Cinematic token system and shared primitives in `packages/ui` (surfaces, typography, badges, title artwork, icon buttons, focus and reduced-motion behaviour).
- Responsive dark homepage with artwork-driven hero, title-logo support with text fallback, metadata badges, pagination, keyboard/TV arrows, next-backdrop-only preloading, interaction/visibility-aware rotation and reduced-motion fallback.
- Continue Watching shelf and optional floating resume card backed by real guest/profile progress. Cards expose progress, remaining time, resume, mark watched and remove actions. Guest and profile histories are isolated; local playback no longer writes guest progress while signed in.
- Immersive live details with logo fallback, expandable synopsis, cast rail, crew, trailers, seasons, episode cards, watched/resume state, related titles and source panel without inferring missing metadata.
- Floating trailer player with a narrow `youtube-nocookie.com` embed allowlist, postMessage controls (play, pause, mute, volume), expand/compact, loading/fallback state, external link fallback, Escape/remote-Back close and focus restoration. CSP adds only TMDB/YouTube image origins and the YouTube nocookie frame origin; it does not relax `default-src` or credential boundaries.
- Language-aware title-logo selection in TMDB discovery: requested profile language, original language, English, then first valid logo.
- Source selection displays only returned provider metadata. Playback goes through a cinematic loading screen for resolving/connecting/initializing/failed states with cancel and retry, then transitions into the existing native player.
- Native player V2 keeps libmpv control IPC and the SubRip demuxer regression fix. It adds a video-first layout, top bar, title/episode/source metadata, timeline with buffered progress and seek preview, play/pause, skips, volume/mute, aspect, captions, speed, audio/subtitle tracks and delays, playback information, fullscreen and keyboard/remote Back handling.
- Coherent visibility state machine (`playerVisibility.ts`) with configurable 2.5s playing and 3s paused delays. It covers playing active/inactive, paused active/inactive, cinematic lower-left pause overlay, mouse/keyboard activity restoration, menu/seeking/control-focus blocking, window focus and teardown. Paused state runs no animation loop or video-frame polling.
- Guest resume regression coverage: Rust file-backed database restart test, browser progress reload/removal test, and a packaged acceptance script (`scripts/accept-guest-resume.py`). Guest resume acceptance previously validated against the RPM executable; this milestone adds committed automated coverage.
- TV navigation helpers (`gridMove`, `restoreFocus`, `tvSpacing`), shelf focus restoration, D-pad focus movement in player chrome, desktop TV-sized layout, and preserved capability-driven VIDAA browser client.

## Validation

Commands run on the milestone worktree:

- `pnpm typecheck`: passed
- `pnpm lint`: passed
- `pnpm test`: 16 passed, 0 failed
- `pnpm --filter @movirune/desktop build`: passed
- `pnpm --filter @movirune/vidaa build`: passed
- `node tests/desktop.mjs`: 1440 and 390 passed
- `node tests/posters.mjs`: passed
- `node tests/cinematic.mjs`: passed
- `node tests/trailer.mjs`: passed
- `MOVIRUNE_TEST_MP4=... node tests/vidaa.mjs`: TV navigation, MP4 and resume passed
- `cargo fmt --all -- --check`, `cargo check --workspace --locked`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`: passed
- Ignored native media tests with generated MP4/MKV fixtures (`native_mp4`, `native_mp4_controls`, `native_tracks`, `local_mp4`) and `bash scripts/stream/tls.sh` (`progressive_tls`): passed
- Go `gofmt -l`, `go vet ./...`, `go test ./...`, `go test -race ./...`: passed

Not run locally: the full root `pnpm build` because the workstation Node is `22.23.1` while Astro requires `>=22.23.4`; desktop and VIDAA built directly, and CI uses Node `22.24.0`. The browser account flow (`tests/accounts.mjs`) requires the disposable Compose API and was not rerun locally; the Go discovery tests and existing browser suites passed.

## Performance

Browser measurements were taken with production desktop output in headless Chromium at 1280×800, three runs each, comparing `origin/develop` (`93ad889`) with this branch. Full desktop bundle is initial JS/CSS loaded on Home.

| Metric | Baseline median | After median | Notes |
|---|---:|---:|---|
| Initial JS gzip | 17,835 B | 20,898 B | +3,063 B (+17.2%) for cinematic home, player state machine and loading/trailer UI |
| Initial CSS gzip | 3,197 B | 5,744 B | +2,547 B; design system and responsive/TV rules |
| All desktop JS | 82,332 B | 109,961 B | lazy Discovery/Diagnostics/trailer chunks included |
| Home ready | 276 ms | 307 ms | ranges 253–282 ms and 270–369 ms on shared headless host |
| Navigation p95 | 39.1 ms | 52.3 ms | ranges 35.1–39.2 ms and 34.1–58.8 ms; noisier after redesign |
| Used JS heap | 2,405,500 B | 2,481,320 B | +3.2% |

Optimization issues found and corrected while measuring:

- Replaced a full-page radial-gradient surface with a solid near-black surface. The gradient caused repeat Discover navigation frames to stall around 170–250 ms in software rendering; the solid surface removed that stall.
- Removed idle Library status polling (`setTimeout(..., 0)`) that previously looped native `playback status` IPC while no player was open. Polling now runs only for an active local/stream session, at 1 s while playing and 2.5 s while paused.
- Hero preloads only the next backdrop, not the catalogue; rotation stops for interaction, hidden documents and reduced motion.
- Pause overlay is driven by one reducer and timers cleared on transitions/teardown; no continuous animation or status IPC while paused inactive.

Native PSS/startup was not remeasured in this environment because Xvfb is not installed and physical Wayland screenshot capture is restricted; historical native numbers remain the only native measurements. No physical NVIDIA/Wayland decode claim is made.

## Screenshots

Browser production-output evidence (not native playback screenshots):

- [Cinematic homepage](../screenshots/cinematic-home.webp)
- [Continue Watching after reload](../screenshots/cinematic-continue-watching.webp)
- [Movie details](../screenshots/cinematic-movie-details.webp)
- [Series details](../screenshots/cinematic-series-details.webp)
- [Floating trailer](../screenshots/cinematic-trailer.webp)
- [Player controls](../screenshots/cinematic-player-controls.webp)
- [Player controls hidden](../screenshots/cinematic-player-controls-hidden.webp)
- [Cinematic paused overlay](../screenshots/cinematic-paused-overlay.webp)
- [Controls restored by mouse activity](../screenshots/cinematic-paused-controls-restored.webp)
- [Desktop TV-sized navigation](../screenshots/cinematic-tv-navigation.webp)
- [VIDAA browser navigation](../screenshots/cinematic-vidaa-navigation.webp)

## Remaining blockers

- Container/streaming policy limits: progressive HTTPS playback remains unchanged and HLS/DASH remain disabled. Manifest segment/key URL expansion, request budgets and rebinding-safe transport are not completed and must not be enabled directly through mpv.
- Physical Fedora Wayland/NVIDIA embedding, hardware decode, audio sync and 4K playback are unverified. The Linux embedded surface still requires GTK X11; native Wayland falls back to the separate mpv window.
- Automated native screenshots are blocked by Wayland portal permissions in this session; screenshots above are browser production-output checks.
- Windows CI packaging remains unsigned; no interactive Windows acceptance was performed.
- VIDAA physical-device acceptance remains unperformed; TV changes are navigation/layout readiness only.
- Actor detail/filmography data is not returned by the current metadata contract, so cast cards are accessible non-navigating items without invented data.
