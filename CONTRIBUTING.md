# Contributing to Movirune

Everyone is welcome. You do not need repository write access.

## Workflow

1. Check existing issues and discussions; open an issue for substantial changes.
2. Fork the repository and clone your fork.
3. Create a focused branch from upstream `develop`, e.g. `feat/player-controls` or `fix/hls-recovery`.
4. Make small, documented changes with tests. Use descriptive Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
5. Push to your fork and open a pull request against `develop`. Include reproduction steps, validation, screenshots for UI changes, and any compatibility or licensing implications.
6. Address CI failures and review feedback, resolve conversations and wait for a maintainer to squash-merge the validated change.

Follow the [branch and stacked PR workflow](docs/development/workflow.md). Only Sid-Ali Kharef may approve a release and perform the final develop-to-main merge. Contributors and automated agents must never merge into main, even when operating under founder credentials. Never bypass protections or force-push shared branches.

## Development

Install stable Rust, Node.js 22.23+, pnpm 10.33.0, Git and the platform-specific Tauri dependencies. Use the documented toolchain and run `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and the frontend lint, typecheck, test and build commands. Do not claim unrun tests passed.

## Standards

Prefer safe Rust, typed interfaces, deterministic tests, and accessible keyboard/remote navigation. Never commit credentials, copyrighted media, private logs or personal data. New dependencies require license and security review. Avoid unrelated refactoring and generated-file noise. Disclose substantial AI-generated changes and review them personally. Contributors must have the right to submit their work under GPL-3.0-or-later; use `git commit -s` to certify the [Developer Certificate of Origin](https://developercertificate.org/).

Security issues must follow SECURITY.md, not public issue templates.

For desktop changes, follow the [alpha checklist](docs/development/desktop-alpha.md) and record [performance measurements](docs/performance.md). Test Rust media changes with generated fixtures, including `bash scripts/stream/tls.sh` on Linux. Use [disposable API services](docs/development/api.md) for account changes. Run `node tests/vidaa.mjs` after building the TV client. Report actual device coverage separately.
