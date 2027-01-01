# Cinematic Ambience, Movirune Nights and Franchise Details

Branch: `feat/cinematic-ambient-nights-details` from `develop` (`8d7eb1f`). Desktop-first batch following `MOVIRUNE-FEATURES.md` MC-01, MC-06 and MC-07; Android/TV clients and native playback code remain unchanged.

## Implemented

### Ambient artwork colors and seamless backgrounds (MC-01)

- `apps/desktop/src/ambient.ts` samples validated TMDB artwork (`w342`, CORS, bounded 6 MB, timeout/abort, 24 px canvas) and derives two restrained dark HSL accents. Neutral/black/white or unusable images fall back to the existing gradient.
- Results are cached in a bounded in-memory map plus bounded local storage (`movirune:ambient:v1`); only TMDB artwork URLs are accepted and no credentials/provider data are involved.
- Home hero, Discover hero and details pages apply the palette to the full-window ambient canvas (`--mv-ambient-a/b`). Background/screen transitions are smoother, reduced-motion disables transitions, and details/search/home surfaces remain transparent over the shared dark canvas.

### Movirune Nights / Surprise Me (MC-06)

- Backend endpoint `POST /v1/profiles/{profile}/nights?language=&locale=` with profile auth/isolation, Kids/family filtering, bounded metadata requests, dismissal/completion exclusions and bounded response size.
- Criteria: mood (all 14 deterministic mood definitions), genre, original language, available minutes (30–600 strict film runtime), context (`alone` / `together` / `family`), limit 1–8, exclude/reroll list (max 20).
- “Surprise Me” returns a strong main pick plus alternatives; “Find Tonight's Movie” returns up to five explainable picks. Reroll excludes already-shown titles. If a strict runtime window has no matches, the server keeps the empty result until the client sends explicit `allowRelaxTime: true` (never auto-relaxed; never relaxed for Family context).
- Family context applies certification filtering (same TMDB certification rules as Kids) while Kids profiles keep their own restrictions. Together context uses the current profile plus explicitly chosen filters only; no cross-profile data is accessed.
- Runtime is verified from detail metadata; unknown runtime is never treated as fitting a strict limit. Explanations use actual criteria signals (`night_mood`, `genre_interest`, `night_language`, `night_family`, `night_time`, or ranking reasons).
- Desktop entry banner on Home and button on Discover, with mood/genre/language/time/context controls, loading/error/empty states, relax-time permission, reroll, Watch Now, Details and Save for Later.

### Improved details and franchise watch order (MC-07)

- TMDB movie details now expose verified `belongs_to_collection` metadata (ID/name/artwork, validated paths).
- New endpoints `GET /v1/profiles/{profile}/franchise/{id}` and `GET /v1/public/franchise/{id}` return collection parts ordered by release date from real TMDB collection metadata; no guessed chronology or unofficial viewing order is generated. Kids profile collection parts pass through certification filtering.
- Details pages show a Franchise section with release order, current-title marker, real artwork/metadata and navigation to related franchise entries. Titles without verified collection metadata do not get invented franchise sections.

### Localization and shared contracts

- Shared discovery/API contracts extended for collection metadata, franchise responses and Nights requests/responses.
- English, French and Arabic catalogs extended for Nights, new explanations and franchise/detail labels with key parity validation.

### Fix found during review

- `kidsFilter` wrote its allow map from concurrent goroutines; guarded with a mutex to prevent concurrent map writes under parallel Kids/family requests (covered by the PostgreSQL integration/race suite).

## Validation

- `gofmt -l apps/api`, `go vet ./...`, `go test ./...` — passed.
- Disposable PostgreSQL integration (`go test ./internal/httpapi -run TestHomeAPIIntegration`) — passed, including Nights criteria/validation/reroll/relax/family and franchise ordering; `go test -race -count=1 ./...` with isolated PostgreSQL — passed.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` — passed (63 root tests, including ambient palette and Arabic/Japanese search normalization).
- `pnpm build` (desktop, VIDAA, website) — passed.
- Desktop production/fixture checks: `production-build`, `desktop-discovery-v2`, `desktop-nights-details`, `desktop-search-motion`, `desktop-scroll-motion`, `desktop-browse-budget`, `v3-layout`, `desktop-responsiveness`, `watch-ui`, fixture `desktop`/`cinematic`/`posters` — passed.
- Android/TV: no platform source changes in this batch; existing TypeScript/tests/exports remain green.
- Not run: physical device/GPU acceptance, live TMDB verification for this new batch (API verified with controlled TMDB fixtures; live service verification is performed after deployment).

## Screenshots

Browser production-output captures with synthetic metadata fixtures:

- [Home Nights banner](../screenshots/cinematic-v2/home-nights-banner.png)
- [Nights dialog](../screenshots/cinematic-v2/nights-dialog.png)
- [Details with franchise release order](../screenshots/cinematic-v2/details-franchise.png)

## Known limitations / next acceptance

- Ambient extraction runs on desktop where DOM/canvas APIs exist; Android TV and Android phone keep the original dark gradient fallback because they do not have a canvas image-sampling dependency.
- Franchise pages are generated only where TMDB provides verified `belongs_to_collection` metadata (mostly film franchises). Television/anime metadata without collection links is intentionally not guessed; related titles and person filmographies remain available.
- Together mode does not access another profile's private history; a future explicit household sharing flow (MC-14) is required for cross-profile preference combination.
- Physical Fedora/Windows/mobile/TV visual and playback acceptance remains outstanding.
