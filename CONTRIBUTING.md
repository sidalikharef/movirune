# Contributing to Movirune

Everyone is welcome. You do not need repository write access.

## Workflow

1. Check existing issues and discussions; open an issue for substantial changes.
2. Fork the repository and clone your fork.
3. Create a focused branch from upstream `main`, e.g. `feat/player-controls` or `fix/hls-recovery`.
4. Make small, documented changes with tests. Use descriptive Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
5. Push to your fork and open a pull request against `main`. Include reproduction steps, validation, screenshots for UI changes, and any compatibility or licensing implications.
6. Respond to review. Maintainers squash-merge approved changes after required checks pass.

## Development

The repository is currently documentation-only. Planned prerequisites: stable Rust, Node.js LTS, pnpm, Git, and platform-specific Tauri/media dependencies. Once code lands, use the documented toolchain and run `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and the frontend lint, typecheck, test and build commands. Do not claim unrun tests passed.

## Standards

Prefer safe Rust, typed interfaces, deterministic tests, and accessible keyboard/remote navigation. Never commit credentials, copyrighted media, private logs or personal data. New dependencies require license and security review. Avoid unrelated refactoring and generated-file noise. Disclose substantial AI-generated changes and review them personally. Contributors must have the right to submit their work under GPL-3.0-or-later; use `git commit -s` to certify the [Developer Certificate of Origin](https://developercertificate.org/).

Security issues must follow SECURITY.md, not public issue templates.
