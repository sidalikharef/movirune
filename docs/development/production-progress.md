# Movirune v0.2.0 production progress

Last updated: 2027-01-02 (autonomous sprint checkpoint).

## Current state

- Starting integrated develop: `6798923`.
- Final integrated code develop: `a6da66b` (`feat(handoff): cross-device playback pickup (#192)`). This documentation checkpoint is merged after it.
- Deployed backend: **unchanged at `62da22c`** (migrations 010 + 011). New
  migrations `012_connect`, `013_household` and `014_handoff` are merged into
  `develop` but **not deployed**. Production HTTPS/account/sync behavior has
  not been modified in this sprint.
- Website: unchanged at `4ceb672` (no unnecessary redeploy).
- Latest Fedora artifact before this sprint: `0.1.2-0.alpha.108.1d24a063be22.fc45.x86_64`.
- Latest Android TV artifact before this sprint: `movirune-tv-0.1.2-debug-signed-6798923.apk` (pipeline validation).
- Physical device acceptance status is unchanged: no physical Windows, Android
  phone, Android TV/ARMv7 or Fedora GNOME Wayland/NVIDIA acceptance was run.

## Merged pull requests this sprint

| PR | Milestone | Integrated SHA | Notes |
| --- | --- | --- | --- |
| #187 | Android TV APK pipeline | `2ab7e4b` | Reproducible ARMv7/ARM64/x86_64 debug-signed validation build, manifest/Leanback/banner/permission/API-origin/native-library checks; actual 92.8 MB APK produced. |
| #189 | Household and shared collections | `5bfff28` | Migration 013, roles, expiring single-use and direct invitations, shared collections/notes/reorder/import copy, shared-only movie-night suggestions, desktop Settings → Household UI. |
| #190 | Password recovery | `a8ed930` | No-enumeration hashed single-use challenges, StartTLS SMTP adapter/mock tests, session revocation, desktop/phone recovery UI, TV guidance. |
| #191 | Playback reliability tests | `d373d52` | Cancellation/late-event/rapid-switch lifecycle regression coverage and player control visibility tests. |
| #188 | Movirune Connect remote control | `f1e060f` | Migration 012, opt-in per-session presence, validated command queue with replay protection/idempotency/expiry/ack, Kids/PIN protection, desktop player bridge, Android phone remote UI, Android TV capability-scoped receiver. |
| #192 | Cross-device playback handoff | `a6da66b` | Migration 014, bounded intent-only handoff lifecycle, source/target validation, Android TV picker/incoming prompt/checkpoint conflict confirmation/first-frame acknowledgement, desktop source pause after acknowledgement. |

## Completed functionality added

- Account-scoped remote control with explicit opt-in, short-lived presence and
  controller attachments, strict command validation, idempotency, monotonic
  sequence replay protection, rate limits, acknowledgments and safe diagnostics.
- Android phone remote-control screen and desktop player receiver, plus
  Android TV truthful capability-scoped receiver and persistent remote badge.
- Household membership/roles, expiring invitation codes (hash-only storage),
  direct invitation inbox with accept/decline, explicit shared collections,
  notes/contributors, optimistic reordering, personal-library copy and
  shared-collection-only movie-night suggestions.
- Password recovery with hashed single-use challenges, no account enumeration,
  rate limits, session revocation and optional StartTLS SMTP configuration.
- Cross-device playback handoff using only content intent and confirmed
  position; TV resolves its own source and chooses between conflicting
  checkpoints instead of silently overwriting.
- Android TV reproducible APK pipeline with all three ABIs and artifact
  verification.
- Strengthened playback lifecycle and visibility regression tests.

## Database migrations (pending deployment)

- `012_connect.sql`: `connect_preferences`, `connect_presence`,
  `connect_controllers`, `connect_controller_sequences`, `connect_commands`.
- `013_household.sql`: `households`, `household_members`,
  `household_invites`, `household_collections`,
  `household_collection_items`.
- `014_handoff.sql`: `connect_handoffs`.

All three migrations are additive. They were applied twice / exercised on an
isolated disposable PostgreSQL container; existing account upgrades were
tested by the existing migration runner. No production migration was run.

## Validation performed

- Go `gofmt`, `go vet ./...`, `go build ./...`, full
  `TEST_DATABASE_URL=... go test -race ./...` passed including Connect,
  household, recovery and handoff unit/integration/concurrency/privacy tests.
- Root `pnpm typecheck`, `pnpm lint`, `pnpm test` (final develop: 78 passed),
  `pnpm build`.
- Desktop production build with `VITE_MOVIRUNE_API=https://api.test`;
  `tests/desktop-devices.mjs`, `tests/desktop-registration.mjs`,
  `tests/watch-ui.mjs` passed.
- Android phone: TypeScript and 42 tests passed; production export passed.
- Android TV: TypeScript, 34 tests and production export passed.
- Rust: formatting, clippy (with `-D warnings`) and account/lifecycle tests
  passed; validation CI passed on Ubuntu and Windows.
- Physical acceptance: **not performed** in this environment.

## Deployment status

Production backend remains at `62da22c`. Deployment is intentionally blocked
because:
1. Production infrastructure changes require explicit founder authorization
   and the repository deployment workflow.
2. New clients require migrations 012–014 to be served by the backend. Do not
   point clients expecting Connect/household/handoff at the old backend.
3. Before deploy: take and verify a PostgreSQL backup, apply migrations on an
   isolated copy, retain the previous backend image (`movirune-api:62da22c...`),
   follow rollback instructions, then verify `/healthz`, `/readyz`,
   registration/login, device sessions, Connect/handoff/household endpoints
   with disposable accounts, and clean up test accounts.

## Artifacts built from `a6da66b`

| Artifact | Path | Size (bytes) | SHA256 | Signing/validation |
| --- | --- | --- | --- | --- |
| Fedora 45 x86_64 RPM | `~/artifacts/movirune-v10-alpha109/movirune-0.1.2-0.alpha.109.a6da66b3f669.fc45.x86_64.rpm` | 9890604 | `fe9f5c23aa1669cef3f4d1b590ca3e5ba8a60505dfe10286870eb1731fb442e7` | Unsigned local validation RPM; rpm -qp dependency/signature checks passed as unsigned |
| Android TV universal APK | `~/artifacts/movirune-android-tv/movirune-tv-0.1.2-debug-signed-a6da66b.apk` | 92821247 | `c5e49e8782bdc151b533f2f8d320e510416559023f6b0a62d00fcbe912de43ff` | Debug-signed validation build; ARMv7/ARM64/x86_64 ELF and manifest checks passed |
| Android phone APK | `~/artifacts/movirune-android/movirune-android-a6da66b.apk` | 73090574 | `ae6fb49559884b5c46f787219c6f5d1b921d88836bc624f1e6c022df7e8ab545` | Debug-signed validation build; Hermes/API-origin/ABI native checks passed |
| Windows EXE/MSI | `~/artifacts/movirune-windows/` | unchanged | prior `1d24a06` CI build | Unsigned validation installers; not rebuilt from `a6da66b` in this session |

Install/launch examples:
- Fedora: `sudo dnf install --allowerasing ~/artifacts/movirune-v10-alpha109/movirune-0.1.2-0.alpha.109.a6da66b3f669.fc45.x86_64.rpm`
- Android TV: `adb install -r ~/artifacts/movirune-android-tv/movirune-tv-0.1.2-debug-signed-a6da66b.apk`
- Android phone: `adb install -r ~/artifacts/movirune-android/movirune-android-a6da66b.apk`

## Remaining tasks / next actions

1. Deploy merged backend migrations/API after explicit owner approval and
   backup; smoke-test public endpoints; then rebuild/publish fresh validation
   artifacts from the deployed-compatible SHA if needed.
2. Physical acceptance: Fedora Wayland/NVIDIA playback, Windows native mpv
   interactive playback/P2P, Android phone UI, Android TV D-pad/focus/QR,
   ARMv7 TV, and real two-device Connect/handoff tests.
3. Rebuild Windows installers from a future final release candidate if owner
   requests fresh signing/package validation.
4. Remaining roadmap features: Smart Library V3 smart collections/multi-select,
   Home/Discover/Search/Nights/Details V3, Player V3 polish, Calendar V2
   category filters, Wrapped V3, Taste Profile and recommendation V3,
   verified updater/signing, self-hosting docs, Android/iOS/TV parity for
   household/handoff source flows, LG webOS/VIDAA follow-up, website refresh.
5. No production signing, main merge, release tag or public stable release was
   performed; stable release remains owner-controlled.
