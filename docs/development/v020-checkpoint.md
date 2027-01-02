# Movirune v0.2.0 checkpoint

Starting integrated commit: `8f95713`.
Current integrated commit: `1d24a06`.
Latest website integration: `4ceb672`.
Current deployed backend: `62da22c` (migrations 010 + 011 verified).
Latest Fedora alpha build: alpha.108 from `1d24a06`.
Windows unsigned installers: CI artifact from run 53288589031 (EXE/MSI with bundled mpv, payload verification passed).

## Milestone status

| Milestone | Status | Notes |
| --- | --- | --- |
| Current state recovery | Complete | Verified repo, deployment, artifacts, worktrees and open PRs. |
| API/OpenAPI/Rust/client contract coverage | Complete | PR #174 merged; 56 route entries, Node + Rust contract tests cover Go, OpenAPI, desktop TS, Android phone and Android TV literals. |
| Backend synchronization/deploy | Complete | PRs #177/#178 deployed as `34468b6` then `62da22c`; healthz/readyz, live metadata, registration, calendar/notifications, activity and devices smoke-checked. |
| Android phone library/calendar/updates/stats | Complete | PR #175 merged; secondary Library destinations, bounded metadata hydration, calendar/updates/estimates and pure tests. Physical acceptance pending. |
| Android account/security/profile/sessions | Complete (code/tests) | PR #179 merged; profile edit/avatar/PIN, password rotation, typed-DELETE account deletion, sessions/revoke, API contract test. Physical acceptance pending. |
| Android TV library/calendar/updates/stats | Complete | PR #176 merged; remote-first Library destinations, calendar/notifications/estimates, helper tests, Expo export. Physical D-pad acceptance pending. |
| Android TV account devices | Complete | PR #180 merged; Devices & sessions screen, last-active/expiry metadata, revoke actions, API/layout tests. Physical acceptance pending. |
| Free registration and QR account management | Existing + docs honest | Free registration/QR pairing remain implemented/tested; password recovery email delivery is NOT configured and is not claimed. |
| Accurate viewing activity | Complete (backend/desktop) | PR #177 merged; migration 010, monotonic cumulative intervals, UTC timestamps, timezone-aware summaries, streak/month buckets, tied to playback only. Mobile/TV reporting pending. |
| Wrapped V2 | Complete (desktop verified) | PR #177 merged; verified-year cards, active month, streak, genres/languages, top titles and explicit JSON export; legacy years explicitly estimate-only. |
| Device management / Connect foundation | Complete (management) | PR #178 merged; migration 011 last_active_at, rename, revoke, reported platform labels, no invented presence. Remote-control commands/handoff remain pending. |
| Movirune Connect | Pending | Requires authenticated bounded control sessions, capability negotiation, replay protection and two-client tests. |
| Player V2 completion | Partial+ | PR #183 added stage instrumentation, launch-scoped stale cancellation, explicit playback stages/elapsed time/diagnostics and startup critical-path reductions. Local controlled sample first frame improved from 1150 ms to 631–794 ms. |
| Windows native playback | Implemented (CI verified, physical pending) | PR #185 adds bundled mpv process + IPC player, P2P/remote/local playback, file dialog, capability reporting and NSIS/MSI mpv runtime packaging. Windows CI compile/clippy/tests/installer payload verification passed; physical Windows acceptance not run here. |
| Advanced library/custom collections | Partial | Library V2 + smart stats/Wrapped exist; smart collections, multi-select and shared household lists remain. |
| Recommendations V3 / Nights V3 | Partial/pending | Existing diversity caps, feedback persistence, shelves and cinematic wizard remain; household queue and mobile/TV Nights parity pending. |
| Calendar/Notifications V2 | Partial/complete desktop | Month/week/upcoming, agenda, unread/read/dismiss/all, quiet hours, security notifications and preferences exist; category filters/OS notifications not configured. |
| Household/shared watchlists | Pending | Not implemented; must preserve private history/PIN/provider isolation. |
| Settings V2 / UI polish / updates | Partial | Privacy activity, Devices, P2P preference and playback diagnostics improved; full category unification and verified updater remain. |
| Cross-platform packaging/website | Partial+ | Fedora RPM alpha.108 produced; Windows EXE/MSI built/verified in CI and downloaded; website #182 deployed; Android/Android TV actual APKs not rebuilt in this cycle. |

## Actual measurements and artifacts

- Fixture Home measurements (`MOVIRUNE_RUNS=2`): startup 95–123 ms, Home ready 135–229 ms, first shelf 139–257 ms, Home ready requests 4, total Home endpoint requests 2, scroll P95 16.7–16.8 ms, Discover shell 76–81 ms. These are headless Chromium fixture measurements, not device guarantees.
- Fedora RPM: `~/artifacts/movirune-v7-alpha106/movirune-0.1.2-0.alpha.106.e9eeedcf39c9.fc45.x86_64.rpm` (exact filename in final report), SHA256 `b67981f6f0743fbe2b7a09dcce1a4e9cc474988a47c49b8cfffdc2788c9cc66c`.
- Preserved earlier RPMs: alpha.100, alpha.101, alpha.103, alpha.104, alpha.105 under `~/artifacts/`.
- Deployment rollback: current image `movirune-api:62da22c...`; previous `movirune-api:34468b6...`; backups include `backups/daily/movirune-20270102T082950Z.sql.gz` and earlier `movirune-20270101T232954Z.sql.gz`.

## Validation log

- `pnpm typecheck`, `pnpm lint`, `pnpm test` (71 passed including API contract + viewing activity tests)
- `go vet ./...`, `go test ./...`; isolated PostgreSQL migrations applied twice + `TestActivityIntegration`, `TestSessionManagementIntegration`
- `cargo fmt --check`, `cargo clippy`, `cargo test --locked account` (5 passed, 3 ignored)
- desktop production build + devices, statistics, library-v2, calendar-notifications, UI refinement and browse-budget browser checks passed
- Android phone: `tsc --noEmit`, `npm test` (41 passed), `npm run export:android`
- Android TV: `tsc --noEmit`, `npm test` (29 passed), `npm run export:android`
- Public API smoke: healthz/readyz, live TMDB discovery (20 items), disposable registration/calendar/notifications/activity/device sessions, cleanup account deletion passed.

## Remaining production release blockers

- No physical acceptance: Fedora GNOME Wayland/NVIDIA playback including chapters/auto-next/subtitles, Windows interactive playback, Android phone UI, Android TV D-pad/focus/layout, AIR/ARMv7 device.
- Movirune Connect remote control/handoff, household shared collections, mobile/TV Nights/franchise parity, advanced smart collections, password recovery mail delivery, verified signed updater and Windows/Android package rebuilds are not complete.
- No production signing/publishing or main branch merge performed; stable release remains owner-controlled.


## Latest cycle (PRs #183–#185)

- Playback startup: root cause was blocking preflight/first-frame orchestration with no stage feedback, a 64 KiB remote sniff range and 350 ms polling. Reduced sniff to 4 KiB, added loopback NODELAY/5 ms accept polling, 120 ms initial polling, native stage instrumentation/events with launch IDs, cancellation cleanup at every stage, explicit stage labels and elapsed time/diagnostics.
- Controlled local H.264 (`player-test.mp4`, 640x360, `nvdec`): before first frame `1150 ms` (X11); after `631–702 ms` (X11) and `794 ms` (Wayland); breakdown `prepare_ms=0`, `engine_init_ms=4–7`, `surface_attach_ms=297–355`.
- P2P preference: removed desktop modal; compact inline one-time preference, persistent native/secure-store choice, About enable/disable on phone/TV, immediate subsequent P2P playback, no browsing-time peer network.
- Windows: bundled mpv process/named-pipe IPC player (`player_win.rs`), Windows local file dialog, secure remote loopback transport and librqbit P2P transport enabled, Win32 disk-space checks, real capability reporting, NSIS/MSI mpv runtime staging and payload verification. Windows CI compile/clippy/tests and installer payload checks passed.
- Fedora RPM alpha.108 from `1d24a06`: `~/artifacts/movirune-v9-alpha108/movirune-0.1.2-0.alpha.108.1d24a063be22.fc45.x86_64.rpm`, SHA256 `13b367c4db51fbd2d2251438ff4db3729369438b85382548f2526489ebeca9cd`.
- Windows unsigned artifacts: `~/artifacts/movirune-windows/Movirune_0.1.2_x64-setup.exe` SHA256 `5c4cfad4297db475233e243b3d5cd04739d61b0968f155078e15ca4acab79924`; `Movirune_0.1.2_x64_en-US.msi` SHA256 `2443a33f14d6a483c5c850d9bb2ba25c8f49ef3e35d1199254399906677ca720` (CI verified bundled mpv.exe in both payloads; unsigned alpha).
- Tests added/executed: `pnpm typecheck`, `pnpm lint`, `pnpm test` (71 passed); Linux/Windows cargo fmt/clippy/tests; desktop Playwright watch-ui/native-guest-addon and prior suites; Android 42 passed; Android TV 30 passed; Windows CI build/Windows+Ubuntu/API/installers/native-armv7 all pass.
- Remaining physical acceptance: Fedora GNOME Wayland/NVIDIA GTX 1660 playback, Windows runtime playback/P2P/installer upgrade, Android phone UI, Android TV D-pad/focus, ARMv7 device; Movirune Connect, household shared collections, mobile/TV Nights/franchise/activity parity, smart collections, verified updater, actual Android APKs remain open.
