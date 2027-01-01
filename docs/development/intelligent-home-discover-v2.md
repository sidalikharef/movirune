# Intelligent Home & Smart Discover V2

Branch: `feat/intelligent-home-discover-v2` from `develop` (`19933a0`).
This milestone keeps Tauri, Rust/native mpv, React/Preact, Vite, Expo/React Native, Go 1.27 and PostgreSQL. No new runtime, machine-learning service or paid AI API was added.

## Product separation

- **Home — Your personal cinema** answers "What should I watch today?". A server-ranked hero, interactive featured carousel, Continue Watching (existing real synced progress), progressive personalized shelves and an optional cold-start preference panel.
- **Discover — Smart Discovery** answers "What interesting content can I discover?". A distinct exploration page with a trending hero, deterministic mood cards, editorial collection definitions, a comprehensive multi-select filter panel, people discovery and a paginated infinite catalogue grid.
- **Search** groups results automatically into Movies, TV Shows, Anime Series, Anime Movies, Anime Specials and People; exact title matches rank before sequels, spin-offs and loosely related titles. Sections with no results are hidden and the results canvas is transparent over a cinematic blurred backdrop.

## Backend and API

### Ranking engine

`apps/api/internal/httpapi/recommendations.go` implements a deterministic, explainable, normalized ranking model:

| Signal | Baseline weight |
|---|---:|
| Genre affinity | 30% |
| Similarity to watched titles (TMDB related + genre/language overlap) | 20% |
| Preferred/original language affinity | 15% |
| Normalized rating/popularity quality | 15% |
| Content freshness | 10% |
| Explicit feedback | 10% |

Weights can be overridden per deployment with `RECOMMENDATION_WEIGHTS` (six comma-separated numbers in the order above). Missing metadata is handled with bounded fallbacks (ratings, popularity, language and release dates are optional). Selection applies a genre/language diversity cap and excludes hidden/dismissed/disliked and completed titles unless `rewatch` is enabled. Every explanation (`because_watched`, `genre_interest`, `preferred_language`, `liked`, `new_release`, `popular`, etc.) is derived from the actual scoring contributions.

### Endpoints

All endpoints require the existing bearer session and profile authorization (including PIN access and account ownership). TMDB provider enablement, bounded upstream concurrency (four concurrent lookups), request cancellation, existing rate limits, profile-scoped caches and Kids certification filtering are preserved.

- `GET /v1/profiles/{profile}/home?language=&locale=&shelf=&page=`
  - Without `shelf`: returns `profileRevision`, localized `hero`/`featured`, `coldStart` and ordered shelf descriptors.
  - With `shelf`: progressively loads one shelf with items, reasons, progress metadata, pagination and refresh timestamp. Adjacent shelves avoid duplicate titles through a per-context claim map.
- `GET /v1/profiles/{profile}/recommendations?cursor=&language=&locale=` — explainable paginated recommendations.
- `GET|POST /v1/profiles/{profile}/recommendations/feedback` — `like`, `dislike`, `not_interested`, `hide` or `{reset:true}`; each write increments the profile revision so caches invalidate immediately.
- `GET /v1/profiles/{profile}/discover/collections?locale=` — localized deterministic mood and editorial collection definitions with real TMDB filter parameters.
- `GET /v1/profiles/{profile}/upcoming?language=&locale=` — next/recent episode shelves built from watched/followed series metadata (`next_episode_to_air`, `last_episode_to_air`, and sequential next episodes after completed installments).
- `POST /v1/profiles/{profile}/people` — normalized people search/popular people with the existing person-detail screen reused.
- Existing `/discovery` extended with additive fields: `genres`, `runtimeMin`, `runtimeMax`, `ratingMin`, `ratingMax`, `voteCountMax`, `originCountry`, `region`, additional safe sorts and `trending_day` feed.
- Existing profile `preferences` sync extended with optional `preferredGenres`, `preferredLanguages`, `region`, `rewatch` (backwards compatible).

### Database

Additive migration `008_recommendation_feedback.sql` adds:

- `recommendation_feedback(profile_id, item, signal, updated_at)` with a TMDB-only item constraint, allowed signal check, primary key per profile/title and update index.

No existing migration was modified. Existing sync idempotency, revision and conflict protection remains unchanged.

### Caching and safety

- Home context is cached in-process per profile, metadata language, UI locale, profile revision and Kids flag (bounded LRU, 3-minute TTL). Sync and feedback mutations bump the profile revision, producing a new cache key.
- Existing TMDB URL cache remains bounded and is not used for searches.
- Responses never include provider credentials, source URLs or upstream request details.
- Kids/restricted profiles use the existing certification checks; people discovery returns `kids_content_blocked` for Kids profiles; all shelf items pass through the existing provider cache/concurrency boundaries.

## Shared architecture

- New `packages/discovery` package with typed shelf/home/feedback/definition contracts, deterministic mood and collection definitions, filter query builders and automatic search classification/relevance/grouping.
- `packages/i18n` extended with English, French and Arabic catalogs (fallback English for other locales) for shelves, reasons, moods, collections, filters, upcoming episodes and Search.
- Desktop consumes `@movirune/discovery`, `@movirune/i18n` and the existing `@movirune/api-client` contracts. Android and Android TV extend their established mirrored `shared` contract modules with the same server contracts, filter builder and search grouping logic while retaining independent lockfiles and native build configuration.

## Desktop

- **Home V2:** cinematic hero with logo fallback, metadata, Watch Now / More Details / Watchlist actions, automatic rotation paused while hovered/focused, on interaction, document hidden or reduced motion; interactive dots and keyboard arrows; hero reason surfaced from real metadata. Shelves load progressively when near the viewport with skeletons and empty shelves omitted. Server recommendation explanations and poster feedback menu (like, dislike, not interested, hide, reset) persist via the feedback endpoint. Offline/guest/recommendation-disabled fallbacks retain previous Home behavior.
- **Smart Discover V2:** distinct page with Explore/Movies/Series/Anime/Upcoming tabs, trending hero, mood cards (14 deterministic filters), editorial collections (10 real metadata definitions, including multi-query World Cinema), a multi-select filter panel (type, genres, language, decade, runtime, rating, sort, status, region/origin, animation, documentary, family, watchlist, watched/unwatched, exclude watched), people discovery with person-page reuse, and an infinite poster grid with debounce, cancellation, deduplication, cache-first restore, skeletons and empty/error states.
- **Search correction:** automatic grouped sections with deterministic metadata classification, exact-title-first relevance ordering, hidden empty sections (including People), transparent seamless cinematic canvas with a strengthened-match blurred backdrop, stable search input, consistent poster tiles with year/type/rating, See All expansion, request cancellation and preserved existing detail navigation.
- RTL/document direction support and reduced-motion rules continue through existing settings and CSS.

## Android phone

- Distinct Home and Discover bottom-navigation destinations (plus existing Movies/Series/Anime/TV/Search/Library).
- Home uses the profile `/home` endpoint, compact rotating hero, progressive shelf loading through virtualized `FlatList` windowing, Continue Watching resume cards, upcoming episode cards that never mark unreleased episodes playable, and long-press recommendation feedback (like/dislike/not interested/hide).
- Discover has a touch-friendly full-height filter bottom sheet, mood/collection rails, watched/watchlist client filters, paginated virtualized result grid, cancellation and stale-generation protection.
- Search uses the shared grouping/relevance logic, fixed search field, auto-grouped section shelves with See All, hidden empty sections, blurred strongest-match backdrop, keyboard/clear handling and safe-area-compatible layout.
- Native playback, provider resolution, checkpoint sync, Kids restrictions and SecureStore behavior are unchanged. All new text renders through React Native `Text` components (covered by `native-text.test.mjs`).

## Android TV

- Home and Discover are separate TV navigation destinations.
- TV Home uses D-pad-focusable hero actions (rotation pauses while controls are focused), large typography, progressive shelf loading, Continue Watching resume, upcoming episode cards with unreleased badges, focus restoration through the existing remembered-title mechanism and conservative virtualization/render settings for low-memory ARMv7 devices.
- TV Discover has remote-friendly mood/collection rails, a full-screen D-pad filter panel with hardware Back handling, paginated virtualized results, watched/watchlist client filters and cancellation.
- TV Search auto-groups results into the same categories with exact-title-first ordering, horizontal focusable shelves per category, See All expansion, hidden empty sections, blurred backdrop and preserved query/filter state across details and playback.
- No ARMv7/ARM64/x86_64 transport, pairing, PIN, Kids, source, or checkpoint behavior was changed.

## Localization

English, French and Arabic translations were added for all new UI keys and server shell labels; unsupported interface languages fall back to English. Server-provided titles use `titleKey` plus localized fallbacks, and media titles are never translated. Existing `dir="rtl"` layout rules and reduced-motion CSS remain active.

## Validation run

Commands run on this milestone:

- `gofmt -l apps/api` — clean; `go vet ./...` — passed
- `go test ./...` — passed (unit suite)
- Disposable PostgreSQL integration (`TEST_DATABASE_URL=... go test ./internal/httpapi -run 'TestHomeAPIIntegration|TestIntegration'`) — passed
- `pnpm typecheck` — passed
- `pnpm lint` — passed
- `pnpm test` — 59 passed, 0 failed
- `pnpm build` (desktop, VIDAA, website) — passed
- `node tests/production-build.mjs` — passed
- `node tests/desktop-discovery-v2.mjs` — passed (and captures below)
- `node tests/desktop-search-motion.mjs` — passed
- `node tests/desktop-scroll-motion.mjs` — passed
- `node tests/desktop-browse-budget.mjs` — passed
- `node tests/v3-layout.mjs` — passed
- `node tests/desktop-responsiveness.mjs` — passed
- `node tests/watch-ui.mjs` — passed
- Desktop fixture build + existing fixture suites (`pnpm --filter @movirune/desktop build:fixture`, `node tests/desktop.mjs` 1440/390, `node tests/cinematic.mjs`, `node tests/posters.mjs`) — passed
- `clients/android`: `npx tsc --noEmit`, `npm test` (36 passed), `npm run export:android` — passed
- `clients/android-tv`: `npx tsc --noEmit`, `npm test` (25 passed), `npm run export:android` — passed
- Go race test on isolated PostgreSQL (`go test -race -count=1 ./...`) — passed
- OpenAPI YAML parsed successfully (PyYAML); no separate generator/validator is configured in this repo
- Rust unchanged; `cargo fmt --check`/`clippy`/`tests` not rerun for this frontend/API-only change (no Rust source touched)

Not run / not available:

- Physical Android phone and Android TV device/emulator acceptance, APK signing/install, ARMv7 hardware navigation and real remote testing.
- Physical desktop Wayland/X11 GPU capture and playback acceptance for this UI change.
- Live TMDB verification (workspace `.env` has no TMDB token); API tested through controlled TMDB fixture transport and browser fixtures only.

## Performance measurements

All runtime numbers are from headless Chromium against production Vite output with a deterministic mocked API (35 ms mock discovery delay), 5 runs each, 1440×900, reduced motion, median reported. Baseline is `origin/develop` built from the same temp archive. These are browser production-output measurements, not physical Tauri/WebKit or Android/TV benchmarks.

| Metric | Baseline develop | Intelligent V2 | Notes |
|---|---:|---:|---|
| Desktop initial JS raw / gzip | 399,568 B / 116,976 B | 479,038 B / 137,535 B | Production build; see final measured bundle sizes below |
| Desktop initial CSS raw / gzip | 158,131 B / 30,869 B | 167,200 B / 32,691 B | Production build; see final measured bundle sizes below |
| HTML raw / gzip | 1,593 B / 915 B | 1,593 B / 917 B | effectively unchanged |
| Startup to sign-in form (median) | 109 ms | 152 ms | after range 91–159 ms; shared host noise, no material UI startup change |
| Home first usable hero content (median) | 130 ms | 121 ms | range 123–147 vs 116–215 ms |
| First Home shelf content (median) | 322 ms | 133 ms | range 309–329 vs 119–261 ms |
| Home API requests until ready (median) | 7 | 4 | Optimized: `/home` + one progressive shelf, plus profile sync and community list. Baseline rec engine issued more discovery calls |
| Total API requests in scripted Home + Discover flow | 8 | 11 | Includes lazy shelves loaded during Home scroll and lazy Discover grid/people loaded when scrolled into view; initial Discover above-the-fold requests are collections + hero only |
| Scroll rAF p95 / max (median) | 16.7 ms / 16.8 ms | 16.7 ms / 16.8 ms | ~60 fps headless; wheel scroll across Home |
| Discover shell visible (median) | — | 77 ms | New lazy Discover page; results load on scroll with debounce |
| Discover result grid after scroll (median) | 132 ms (old first poster) | 4 ms (cached/mocked) / 259 ms shell-to-result | New grid is lazy; in the mocked run results arrived within one short request burst after scroll |
| JS heap after Home settle (median CDP) | 4.57 MB | 4.36 MB | −0.21 MB; reduced unnecessary recommendation/trending requests and caches |

Optimization changes after the first V2 draft:

- Signed-in Home no longer runs the client-side recommendation engine or legacy trending fetch while `/home` succeeds; a fallback triggers the legacy path only when the server endpoint is unavailable.
- Home shelves use a smaller near-viewport margin so only the essential first shelf loads initially; subsequent shelves load as scrolled.
- Discover definitions are cached per client/profile/locale; the results grid and people section are lazy until near the viewport (or a mood/collection/filter is selected).
- Discover result grids initialize from their bounded cache synchronously, preserving scroll restoration when returning from details.

Metrics not measured: native Tauri cold startup/process-tree PSS/CPU, Android/TV memory or navigation timing on physical devices, real network latency against TMDB.

## Screenshots

All screenshots are browser production-output captures with synthetic, non-copyrighted metadata fixtures/artwork; they are not physical device captures and do not imply live TMDB verification.

### Home V2 & Smart Discover V2

- [Home V2](../screenshots/intelligent-v2/after-home.png)
- [Smart Discover V2](../screenshots/intelligent-v2/after-discover.png)

### Search before/after (automatic grouping and canvas correction)

Baseline `develop` before:

- [Steins;Gate before](../screenshots/intelligent-v2/before-search-steins-gate.png)
- [One Piece before](../screenshots/intelligent-v2/before-search-one-piece.png)
- [Naruto before](../screenshots/intelligent-v2/before-search-naruto.png)
- [Batman before](../screenshots/intelligent-v2/before-search-batman.png)
- [The Office before](../screenshots/intelligent-v2/before-search-the-office.png)

This milestone after:

- [Steins;Gate after](../screenshots/intelligent-v2/after-search-steins-gate.png)
- [One Piece after](../screenshots/intelligent-v2/after-search-one-piece.png)
- [Naruto after](../screenshots/intelligent-v2/after-search-naruto.png)
- [Batman after](../screenshots/intelligent-v2/after-search-batman.png)
- [The Office after](../screenshots/intelligent-v2/after-search-the-office.png)

Android phone and Android TV screenshots were not captured because no emulator/device/display was available in this environment; their Expo Android bundle exports and TypeScript/test checks passed, but physical-device acceptance remains required.

## Remaining physical acceptance

- Android phone and Android TV physical/emulator UI, D-pad focus, performance on IRIS ARMv7, and APK install/signing verification.
- Live TMDB API smoke verification with a configured server token (collection coverage, language availability, current episode/next episode data).
- Physical desktop Tauri/WebKit playback regression and owner screenshot capture if desired.
