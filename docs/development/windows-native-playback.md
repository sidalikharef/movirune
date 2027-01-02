# Windows native playback and P2P parity

## Architecture

- Adds a Windows-native player adapter (`player_win.rs`) using a bundled mpv
  executable and its local named-pipe JSON IPC. No separate manual player
  installation and no external browser are used.
- Local files are validated before launch; remote sources continue to pass
  through the pinned public-HTTPS loopback capability transport in
  `movirune-mpv`, now built on Windows with cross-platform OS randomness.
- P2P uses the existing librqbit transport and loopback capability server on
  Windows (`p2p.rs` is now compiled for Windows/Linux). Cache disk-space checks
  use Win32 `GetDiskFreeSpaceExW`; random identifiers use OS randomness.
- Native controls come from mpv's OSC window; IPC implements pause, seek,
  tracks, subtitles, chapters, speed, volume, fullscreen, aspect/zoom, resume,
  diagnostics and cleanup. Capability reporting now reflects real Windows
  support rather than Linux-only false values.
- A Windows native file dialog is provided for local media selection; ad-hoc
  local entries are registered without arbitrary paths or shell execution.

## Packaging

- `scripts/prepare-windows-mpv.ps1` installs the trusted Chocolatey mpv
  package on the isolated Windows runner and stages `mpv.exe` + runtime DLLs in
  `apps/desktop/src-tauri/mpv/`.
- Tauri NSIS and MSI configurations bundle `mpv/*`; the package verifier checks
  that `mpv.exe` exists in both extracted installer payloads and computes
  SHA256SUMS in the Windows packaging workflow.

## Validation and limits

- Linux `cargo fmt`, `cargo clippy`, `cargo test --workspace` and existing native
  playback tests must remain green; Windows CI compilation/installer verification
  is required before acceptance.
- Physical Windows runtime playback/P2P acceptance cannot be performed in this
  Linux environment and is explicitly not claimed; owner testing on Windows is
  required for first-frame, seek, tracks, fullscreen, cleanup and upgrade checks.
