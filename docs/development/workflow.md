# Development and release workflow

`develop` is the default integration branch. The GitHub landing README, contribution guide, issue forms, security policy and pull request template come from this line of development. Treat its build artifacts as development output. The protected `main` branch is reserved for stable releases.

| Branch | Purpose |
| --- | --- |
| feat/* | Feature work |
| fix/* | Defect fixes |
| docs/* | Documentation and branding |
| refactor/* | Internal improvements |
| test/* | Testing improvements |
| chore/* | Maintenance and tooling |
| release/* | Optional preparation, integrated into develop through review |

## Fork workflow

Fork the repository, clone your fork and add the upstream remote once. Substitute a descriptive branch name.

```sh
git status -sb
git remote add upstream https://github.com/sidalikharef/movirune.git
git fetch upstream
git switch --no-track -c fix/example upstream/develop
# Implement and test the change, then stage only its files.
git commit -s -m "fix: describe the correction"
git push -u origin fix/example
```

Open a PR to upstream `develop`. Address failed checks and feedback, resolve conversations and wait for maintainer integration. If the base advances, merge the updated upstream/develop into the topic branch with a sign-off, review conflicts and rerun checks. Never rewrite a shared branch.

## Stacked changes

Prefer independent PRs. When work depends on a pending parent, record the parent head and keep child work on a separate branch until the parent lands. Squashing creates a new commit. Retargeting alone may reintroduce the entire parent diff.

Fetch upstream after integration, create a fresh branch from upstream/develop and inspect `git log --reverse <old-parent>..<child>`. For a linear stack, use `git cherry-pick -x -s <child-commit> ...` in chronological order, preserving authors and sign-offs. Inspect merge commits separately. Compare the incremental diff and expected tree, validate again, submit to develop, cross-link review threads and close the superseded PR with an explanation. Never merge both versions.

## Validation

Use the [Fedora](fedora.md) or [Windows](windows.md) prerequisites. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
node tests/desktop.mjs
pnpm audit
pnpm licenses list --json > /tmp/movirune-licenses.json
python3 scripts/licenses.py /tmp/movirune-licenses.json
cargo fmt --all -- --check
cargo check --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo build --locked -p movirune-desktop --features custom-protocol
```

The inventory example uses a Unix temporary directory. Use a local temporary path on Windows. Foundation CI reports `documentation`. Validation reports `advisories`, `build (ubuntu-latest)` and `build (windows-latest)`. The build jobs include the website, frontend checks and Rust checks. Linux also exercises Chromium, asset generation, pnpm advisories and license inventory. The advisory job runs cargo-deny. Keep check names stable, and update actual branch requirements before renaming jobs.

Both workflows validate PRs to develop and main, pushes to those branches and version tags matching `v*.*.*`. Validation never deploys, publishes or merges. No scheduled Dependabot version-update configuration is installed. Future dependency PRs must target develop. Keep security reporting private through [GitHub Security](https://github.com/sidalikharef/movirune/security).

## Stable release boundary

Only Sid-Ali Kharef (@sidalikharef) may decide to release and personally merge the reviewed upstream develop-to-main PR. Check the exact candidate SHA, CI, independent code-owner review, resolved discussions and release notes. If the only eligible reviewer is the author, stop until a qualified independent reviewer is available. Never use administrative privileges to skip a gate. A tag or a successful development build does not authorize deployment or publication.

The main update ruleset permits only the founder account to pass the update restriction through a PR. Classic protections apply separately to administrators. GitHub cannot distinguish automation using the founder’s credentials from a personal action. Agents must follow [AGENTS.md](../../AGENTS.md) regardless of account privileges.
