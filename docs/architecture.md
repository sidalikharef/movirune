# Proposed architecture

Use Cargo workspaces for Rust crates and pnpm/Turborepo for TypeScript packages. Planned clients: Tauri desktop (Linux/Windows), hosted HTML5 VIDAA TV and web. Desktop may use libmpv subject to integration and license review; TV uses its supported media APIs. The optional Rust/Axum server probes sources and chooses direct play, remux or transcoding using FFmpeg where necessary. A TV cannot run the desktop Rust binary. Remote playback requires a reachable compatible source or server.

Security boundaries: treat add-on manifests and stream URLs as untrusted; prevent SSRF, sandbox or isolate untrusted integrations, enforce timeouts and resource limits, authenticate pairing, redact logs and avoid arbitrary command execution. No media catalog or third-party proprietary code is bundled without permission. Audit dependency licensing before distribution.
