# Movirune automation rules

These instructions apply to Codex and all automated development agents, including sessions authenticated as the founder.

- Inspect the current branch, tracking state and working tree before changes. Preserve unrelated local work and never discard another contributor’s changes.
- Start implementation from updated `develop` or an explicitly approved feature branch. Use a focused topic branch. Target `develop` for every ordinary pull request.
- Never push directly to `main`. Never merge a pull request into `main`, approve a release, or make a release decision on behalf of Sid-Ali Kharef. Do not open a release PR unless the founder explicitly requests it.
- Never bypass protections or force-push shared branches. Wait for required CI and reviews. Report blocked approvals. Never impersonate a reviewer.
- Never change production infrastructure without explicit founder approval. Keep deployment and publishing separate from validation.
- Follow CONTRIBUTING.md and GOVERNANCE.md. Preserve GPL-3.0-or-later, contributor attribution and DCO sign-offs. Use Conventional Commits with `git commit -s` and disclose substantial AI assistance.
- Keep secrets, tokens, private logs and unauthorized media out of Git. Preserve the security boundaries in SECURITY.md and docs/security/threat-model.md, including provider isolation, restricted subprocesses and desktop IPC. Keep platform dependencies out of portable core code.
- Test affected behavior. State exactly which checks ran and their outcomes. Never report unexecuted checks as passing or present prototypes and planned features as shipped.

See [development workflow](docs/development/workflow.md) for branch naming, stacked PRs and validation.

## Performance and dependencies

- Record before and after JS, CSS, gzip, cold startup, idle CPU and full process-tree memory for runtime or framework changes. Include device, workload, exact commands and missed targets. Preserve low-end TV navigation, legacy fallbacks, keyboard access and reduced motion.
- Prefer standard libraries. Justify dependencies with measured value, maintenance cost, license and vulnerability review. Keep lockfiles and generated sqlc bindings reproducible. Run Go formatting, vet, tests, race checks with isolated PostgreSQL and govulncheck for API changes.
- Keep Go/PostgreSQL optional, Rust responsible for media and guest data local by default. Never relay video through the account service, silently upload guest state, persist bearer credentials in web storage or enable unreviewed remote providers.

Keep the poster button and its caption transparent in every interaction state. Run node tests/posters.mjs against production output after changing card, rail or shared button styles. Keep live provider data separate from demo fixtures. Never put provider credentials in Vite inputs.

Keep desktop alpha packages unsigned and for validation only. Verify package contents in isolation. Run the disposable TLS range test for transport changes and distinguish X11 playback from Wayland, Windows and hardware decoder acceptance.

## Desktop-first development policy

Until the repository owner explicitly approves expansion, freeze new feature work for VIDAA, Android TV, Google TV, LG webOS, Android/iOS mobile and additional web clients. Preserve existing platform code, shared contracts and passing builds, but prioritize the central backend, the desktop application, continuous owner testing, Linux desktop beta, Windows desktop beta and stable desktop release preparation. Do not introduce unrelated product features that delay desktop release readiness.

## Major-milestone deployment policy

After every major development milestone: implement and test the work; open a focused PR to `develop`; wait for required CI; merge only validated work into `develop`; inspect changes since the deployed backend revision and redeploy the backend when API code, auth, sessions, profiles, schema, provider APIs, sync contracts, device management, dependencies, security or deployment configuration changed; apply safe additive migrations after a verified backup; verify public HTTPS health, authentication and synchronization; build the latest desktop application locally with the trusted alpha account service; run real-backend integration tests; and provide the owner fresh installation/launch commands.

Track deployed backend SHA and local desktop build SHA explicitly; they may differ only when API contracts are compatible. Never deploy `main`, never execute untrusted PR code on the home server, never overwrite the live PostgreSQL volume, preserve Cloudflare routes and unrelated applications, and never interrupt owner playback or replace the installed desktop package automatically. For frontend-only changes, verify API compatibility and rebuild/test the desktop build without unnecessary backend restarts.
