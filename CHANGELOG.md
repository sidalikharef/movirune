# Changelog

## Unreleased — v0.2.0 ecosystem reliability sprint

- Added Movirune Connect remote control with explicit per-session opt-in, expiring presence/controller attachments, strictly validated commands, idempotent IDs, monotonic replay protection, bounded command expiry, acknowledgments, rate limits, Kids/restricted and PIN-protected profile checks, desktop player bridge, Android phone remote UI and Android TV capability-scoped receiver.
- Added cross-device playback handoff (`014_handoff`) transferring only content intent, episode, confirmed position, profile and bounded preferences; Android TV device picker/incoming prompts with checkpoint-conflict choice and first-frame acknowledgement; desktop source pauses only after target acknowledgement.
- Added household membership/roles, expiring single-use invitation codes (hash-only storage), direct invite inbox accept/decline, shared collections with notes/contributors/optimistic reorder, copy into unlocked adult personal library and shared-collection-only movie-night suggestions; desktop Settings → Household UI.
- Added password recovery with no-enumeration generic responses, hashed single-use 30-minute challenges, per-IP/per-target rate limits, session revocation and optional STARTTLS SMTP delivery; desktop/Android flows and TV guidance. Real SMTP delivery requires operator configuration and was only tested with a mock transport.
- Added reproducible Android TV APK pipeline with ARMv7, ARM64 and x86_64 transport builds, manifest/Leanback/banner/permission/native-library checks and debug-signed validation artifact labelling.
- Added playback lifecycle cancellation/rapid-switch and control visibility regression tests.
- Physical device acceptance, production backend deployment of migrations 012–014, signed release packaging and fresh final-SHA artifacts remain pending; stable release decisions stay owner-controlled.

## Unreleased — Cinematic Ambience, Movirune Nights and Franchise Details

- Added desktop ambient artwork color extraction with restrained cached palettes, seamless ambient canvas and smoother screen transitions (existing gradient fallback on phone/TV).
- Added Movirune Nights / Surprise Me backend endpoint and desktop dialog with mood, genre, language, strict available-time, context, reroll exclusion, explicit relax-time permission, family certification filtering and explainable reasons.
- Added verified TMDB collection metadata to movie details and franchise release-order endpoints/sections for profile and public clients; no guessed watch orders.
- Fixed concurrent map writes in Kids certification filtering.
- Added OpenAPI, shared contracts, English/French/Arabic translations, unit/integration tests and screenshots.

## Unreleased — Intelligent Home & Smart Discover V2

- Added a deterministic, explainable Go recommendation engine with configurable weights, diversity, cold-start ranking, profile-isolated feedback persistence (`recommendation_feedback`, migration 008), per-profile/home caching and new `/home`, `/recommendations`, `/recommendations/feedback`, `/discover/collections`, `/upcoming` and `/people` profile endpoints. Extended existing discovery filters and profile preferences additively.
- Added shared `@movirune/discovery` contracts, mood/collection definitions, filter query building and automatic Search classification/relevance logic; extended `@movirune/i18n` with English, French and Arabic catalogs.
- Desktop: new cinematic Home V2 with progressive personalized shelves, hero carousel, upcoming episode shelf and recommendation feedback; separate Smart Discover V2 with moods, editorial collections, advanced filters, people and infinite results; Search now groups results into Movies/TV/Anime Series/Anime Movies/Anime Specials/People with exact matches first, empty sections hidden, a cinematic blurred backdrop and no rectangular results panel.
- Android phone and Android TV: distinct Home and Discover navigation, server-backed progressive Home shelves, Discover moods/collections/filters/infinite grid, and shared automatic Search grouping with platform-appropriate focus and virtualized layouts. Expo Android bundle exports pass; physical-device acceptance remains required.
- Documentation, OpenAPI, screenshots and before/after browser performance measurements added in `docs/development/intelligent-home-discover-v2.md`.

## v0.1.2-rc.1 — desktop validation candidate

- Fixed Windows native add-on manifest review and source metadata lookup, preserving HTTPS, public DNS, response-size and redirect restrictions.
- Windows add-on secrets use Credential Manager; normalized manifest URLs are passed correctly to native IPC.
- Patched the zbus 5.19.2, zvariant 5.15.2 and minimatch 11.0.25 security advisories.
- Windows native media playback, P2P and Live TV transport remain unsupported; unsigned desktop validation packages only. No Android, TV, API, signing or updater release in this candidate.

## v0.1.1-rc.1 — 2026-12-29

- Published unsigned Windows/Linux desktop validation prerelease ([release](https://github.com/sidalikharef/movirune/releases/tag/v0.1.1-rc.1)).
- Windows native account transport uses the same validated API client as Linux and per-user Credential Manager storage for remembered sessions. The NSIS and MSI build checks probe the installed/extracted application with its compiled account origin and verify intentional guest override.
- Signed automatic update installation remains deferred.

## v0.1.0-rc.1 — 2026-12-28

- First public unsigned desktop preview ([release](https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1)): Windows EXE/MSI, Fedora RPM, Debian/Ubuntu DEB.
- Faster desktop startup, progressive artwork and discovery, visible Search motion, scroll restoration, and improved Continue Watching.
- Window close now quits Movirune permanently rather than hiding to the system tray.
- Main-branch CI and all five packaging targets passed. AppImage/Arch artifacts remain in CI pending public upload; physical device acceptance and signing remain pending.

- Linux desktop accounts with optional Secret Service restoration and profile sync.
- Restricted progressive HTTPS playback through native mpv controls on Linux.
- Local Fedora RPM tooling and a Windows NSIS validation workflow.

- Initial project governance and contribution documentation.
