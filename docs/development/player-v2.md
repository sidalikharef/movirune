# Player V2 incremental polish

## Scope

- Expose mpv chapter metadata in the native player snapshot without adding unrestricted IPC.
- Show a chapter picker in the desktop player when the media declares chapters, highlight the active chapter and seek through the existing seek command.
- Persist per-profile, per-title audio and subtitle track choices with bounded local storage and apply them before account-wide language defaults.
- Replace immediate end-of-episode navigation with an explicit 8-second cancellable countdown overlay offering **Play next now** and **Cancel**.

## Safety and compatibility

- Chapters are bounded to 200 entries with clean titles and finite non-negative timestamps.
- Track overrides are bounded to 120 titles per profile and remain local device state; no guest state is uploaded automatically.
- Autoplay preference is still respected. When autoplay is disabled or there is no next episode, playback ends as before.
- Native Windows capabilities continue to report unsupported chapters until a verified native implementation exists.

## Validation

- `pnpm typecheck`, `pnpm lint`, `pnpm test`
- Production desktop build with `VITE_MOVIRUNE_API=https://api.test`
- `node tests/watch-ui.mjs`
- `cargo fmt`, `cargo clippy --locked -p movirune-desktop -p movirune-mpv --all-targets -- -D warnings`
- `cargo test --locked account` in `apps/desktop/src-tauri`

Physical playback with real chapter markers and the countdown overlay still requires manual playback acceptance on a media file with chapters; no physical-device acceptance is claimed here.
