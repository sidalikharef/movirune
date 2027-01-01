# Cinematic UI Refresh and Native Nights Fix

Branch: `feat/cinematic-ui-redesign` from `develop` (`f812445`). Desktop-first follow-up to Movirune Nights and intelligent Home/Discover/Search. No playback, pairing, sync, Kids/PIN, provider-isolation or Android/TV source changes.

## Native account route fix

The reported failure (`Mood: Any`, `Genre: Horror`, `Language: English`, `Duration: Any`, `Context: Alone`) reproduced directly against the deployed backend: `POST /v1/profiles/{profile}/nights?language=en&locale=en` returned HTTP 200 in about 2.5 seconds with five real Horror/English suggestions, `relaxed: false` and normal recommendation reasons.

The desktop failure was in the Rust native account bridge, not recommendation scoring: `apps/desktop/src-tauri/src/account.rs` `valid_route` still only allowed the pre-Movirune-Nights route set, so `account_request` rejected `/nights` (and newer Home V2, Discover collections, recommendations, upcoming, people, franchise and future profile collection routes) with a native 400 before any HTTP request was sent.

- Added query-aware route validation for the deployed Home, recommendations, feedback, Discover collections, upcoming, people, Nights, franchise, franchise-public and profile-collection routes, keeping UUID/collection-ID/query allowlists and bounded path/body limits.
- Existing provider-isolation boundary remains intact: only allowlisted paths are forwarded to the configured account origin.

## Nights backend hardening

- Genre and original-language criteria are combined into a single TMDB discover query instead of over-fetching separate pools. TV queries are skipped when the selected movie genre ID is not a valid TV genre ID.
- Runtime/mood queries keep explicit movie/runtime handling and detail verification; detail shortlist is bounded to the limit needed for the response.
- Upstream failure mapping now distinguishes metadata timeout (`504 metadata_timeout`), provider unavailable (`502 provider_unavailable`), account service unavailable (`503 unavailable`) and invalid input (`400 invalid_input`).
- Explicit relax-time behavior is unchanged: results stay empty until the user opts in; family context and Kids certification rules remain enforced.

## Desktop redesign

### Movirune Nights

- `Surprise Me` now requests a pick immediately using the profile and backend personalization, without requiring a form.
- `Find Tonight's Movie` opens a two-step visual wizard: mood and genre cards, viewing-context cards (`Alone`, `Together`, `Family`), duration chips and an optional `Language & more` advanced chip section. No native `<select>` dropdowns remain in Nights.
- Results show one cinematic main pick with backdrop, poster, metadata, explanation and Watch Now/Details/Save actions, plus a compact `More picks` grid. Reroll remains bounded and excludes already-shown titles.
- Empty results explain that filters were not relaxed automatically and offer `Change choices` plus an explicit relax-time action when a runtime filter is active.
- Errors are mapped to distinct actionable messages for network, provider unavailable, timeout, invalid preferences, rate limiting, auth/session expiry, profile lookup and permissions. Retry is only offered for retryable failures.
- All new strings are localized in English, French and Arabic.

### Home, Search and Discover

- Home Nights banner is a seamless atmospheric banner with emblem, concise copy and the two Nights entry points; removed duplicate heading copy.
- Search removes the bright moving poster-wall entirely. It now uses a pure CSS ambient gradient canvas, stable search field, calm idle state, recent-search chips, grouped result sections and matching poster styling. The finite blurred strongest-match backdrop during results remains bounded and reduced-motion safe.
- Discover uses the full-bleed cinematic hero with a softer gradient instead of a boxed hero panel, a compact pill tab strip, integrated filter shell, visual genre chips, mood cards with icons/gradients and editorial collection cards.
- Discover filters no longer use dropdowns: language, decade, sort, release status, region and watched status are chip groups; runtime and rating remain bounded numeric fields. The advanced panel stays collapsed behind `More filters`, preserving keyboard access, focus indicators and reduced-motion behavior.
- Home cards, rails, poster quick actions and the shared poster button remain transparent/compatible with `tests/posters.mjs`.

## Validation

- `gofmt -l apps/api` — clean; `go vet ./...` — passed.
- `go test ./... -count=1` without PostgreSQL — passed (integration tests skipped without `TEST_DATABASE_URL`).
- Disposable PostgreSQL integration/race suite (`go test -race -count=1 ./...` against `postgres:17-alpine` on loopback) — passed.
- `go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...` — no vulnerabilities found.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` — passed (63 root tests including localization parity).
- `cargo fmt --all -- --check`, `cargo clippy --locked -p movirune-desktop --all-targets -- -D warnings`, `cargo test --locked -p movirune-desktop account` — passed (4 passed, 3 ignored environment-only tests).
- Desktop production build, fixture build and `node tests/production-build.mjs` — passed.
- Browser checks: `v3-layout`, `desktop-search-motion`, `desktop-discovery-v2`, `desktop-nights-details` (including immediate Surprise, wizard submission, exact Horror/English/Alone request body, strict empty state, explicit relax, timeout vs invalid-input error states and franchise details), `posters`, `desktop`, `cinematic`, `desktop-browse-budget`, `desktop-scroll-motion`, `desktop-responsiveness` — passed.
- Search measurements on synthetic network at 1366×768: field shift 0 px, 0 decorative images, 0 continuous animations, first result about 0.38 s, idle browser CPU 1–2% of one core in one-second samples. Discover scroll p95 17 ms with no over-33 ms frames in three runs; these are headless Chromium fixture measurements, not native Wayland/X11 or hardware-decoder acceptance.
- Live deployed backend reproduction returned HTTP 200 with five real suggestions; temporary verification accounts were removed from the deployed database afterwards.
- Not run: physical Fedora/Windows/Android/TV visual or playback acceptance, native WebKitGTK screenshot comparison, or a new Fedora package install. This document does not claim those checks.

## Screenshots

Production-output browser captures with deterministic metadata fixtures:

- [Home Nights banner](../screenshots/cinematic-ui/home-nights-banner.png)
- [Surprise result](../screenshots/cinematic-ui/nights-surprise.png)
- [Nights wizard: mood and genre](../screenshots/cinematic-ui/nights-wizard-step-1.png)
- [Nights wizard: context, time and language](../screenshots/cinematic-ui/nights-wizard-step-2.png)
- [Nights result with summary and more picks](../screenshots/cinematic-ui/nights-result.png)
- [Nights timeout error state](../screenshots/cinematic-ui/nights-error.png)
- [Discover surface](../screenshots/cinematic-ui/discover-v2.png)
- [Search grouped results over ambient canvas](../screenshots/cinematic-ui/search-steins-gate.png)
