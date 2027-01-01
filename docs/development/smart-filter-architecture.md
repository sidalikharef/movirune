# Unified Smart Filter Architecture

Branch: `feat/unified-smart-filters` from `develop` (`1176259`). Desktop-first filter consolidation; playback, native transport, pairing, Kids/PIN enforcement, provider isolation and Android/TV source code remain unchanged.

## Architecture

One typed filter model lives in `packages/discovery/filters.ts` and one desktop visual filter system lives in `apps/desktop/src/SmartFilters.tsx` with `smart-filters.css`.

- `DiscoverFilters` now models format, multiple genres, original language, single year, year range, decade, runtime range, rating range, minimum votes/popularity, sort, release status, origin country, animation/documentary/family toggles, watchlist-only and watched-state filters.
- `formatOptions` and `animeFormatOptions` define content formats, including `All Anime`, `Anime Series`, `Anime Movies` and `Specials / OVA / ONA`.
- `sortOptions` defines the provider-backed sort choices: `Recommended`, `Most popular`, `Highest rated`, `Recently released`, `Upcoming` and `Oldest`.
- `buildDiscoverQueries` and `buildDiscoverQuery` translate the shared state into bounded TMDB discovery queries. Genre + language + year/range + runtime + rating + minimum votes + origin + status combine in one query per kind. TV date sorts map to `first_air_date.*`; movie date sorts map to `primary_release_date.*`.
- `countActiveFilters(filters, baseline)` compares against a page baseline so fixed-format pages do not count their fixed format as an active filter.
- `applyClientFilters` applies shared format, anime format/special classification, genre, language, year, runtime, rating, votes and watch-state constraints to loaded results. This is used by Discover/Search/Catalog grids and Library-safe surfaces.
- `SmartFilterBar` is reused by Discover, Movies, TV Series, Anime and Search. It provides a compact horizontal toolbar with custom popover controls (no native `<select>` for discover/catalog filters), active removable chips, active count, reset, a collapsible advanced panel using the same read-only data/option registry, and reduced-motion/keyboard-safe focus handling. The toolbar stays sticky on catalogue pages and switches to an in-flow layout on narrow screens.
- Search uses the shared `FilterSegmented` format selector and `SmartFilterBar` while preserving automatic grouped results (`Movies`, `TV Shows`, `Anime Series`, `Anime Movies`, `Anime Specials`, `People`) and load-more pagination.
- Library Watchlist replaces its native type/sort controls with the shared `FilterSegmented` and custom `FilterMenu` primitives. Full Library redesign remains a separate milestone.
- Mobile/TV filter sheets and TV panels remain untouched in this change and keep their existing contracts. Porting this exact shared surface to the isolated Expo clients is tracked separately.

## Supported filter behavior

| Filter | Backend/provider support | Client behavior |
| --- | --- | --- |
| Format (All/Movies/Series/Anime) | Movie+TV discovery requests | Shared format selector; anime format split |
| Genres (up to 6) | TMDB `with_genres` (AND semantics for comma-separated IDs) | Removable chips; client checks all selected genres when metadata is present |
| Original language | `with_original_language` | Single-select chip group; anime defaults to Japanese unless another language is chosen |
| Release year / range / decade | `primary_release_year` or `first_air_date_year`, `from`/`to` date bounds | Toolbar year/decade selector; advanced numeric year range |
| Runtime / rating | `with_runtime.*`, `vote_average.*` | Numeric range inputs (bounded) |
| Popularity | `vote_count.gte` mounted as minimum votes and popularity ordering | Minimum votes input; popularity sort |
| Country of origin | `with_origin_country` | Chip group |
| Release status | `with_status` (provider status value) | Chip group; only real metadata values |
| Watched / watchlist / exclude watched | Profile-scoped saved/watched IDs applied client-side | Filtered consistently on loaded pages; pagination continues loading while filtered results are empty |
| Animation / documentary / family-friendly | Mapped to real TMDB genre IDs | Toggle chips |

### Sorting honesty

- `Recommended` sends `sort=recommended`. The backend still uses a bounded popularity-ordered provider request, then re-ranks that first page with the profile's recommendation taste/signals when an authenticated profile is present. Public/unauthenticated calls fall back to popularity order.
- `Trending` is implemented as real trending feeds/sections rather than pretending TMDB discovery has a trending sort. `Alphabetical` is supported on purely client-side library lists and is not exposed on live metadata discovery because TMDB does not support it.
- `Upcoming` applies a `from=today` date bound so filters remain combinable; movie-only `/upcoming` remains a separate dynamic section.
- Anime specials use the same metadata/title classification (`OVA`, `OAD`, `Special`, `Recap`, etc.) already used by grouped Search; no provider does not expose a universal special flag. Series/movies are never mixed by `Anime Series`/`Anime Movies` format filters.

## Screen integration

- **Discover:** shared filter toolbar drives the existing mood/collection definitions and paginated result grid. Quick-entry `Surprise Me` remains in the toolbar. Advanced filters expand inline to preserve existing discover interactions and keyboard flow.
- **Movies:** dynamic sections include Trending Movies, Popular Movies, New Releases, Top Rated, Upcoming Movies, Recommended Movies (`/recommendations?kind=movie`), Movies by genre, Movies by decade and International Cinema. Applying any filter switches to the shared paginated result grid; Reset restores dynamic sections.
- **TV Series:** dynamic sections include Trending Series, Popular Series, New Series, Top Rated, Recently Aired Episodes (from the profile's real upcoming/recent episode shelf when available), Returning Series, Upcoming Seasons, Completed Series and Recommended Series (`kind=tv`). Filters switch to the shared result grid.
- **Anime:** All Anime, Anime Series, Anime Movies and Specials / OVA / ONA format choices; genre/language/year/runtime/rating/status filters; dynamic sections for Trending, Popular, Top Rated, Recently Released, Currently Airing, Anime Movies, Anime Series, Upcoming and Anime Picks. No native selects remain.
- **Search:** grouped results are preserved; format tabs use the shared segmented control and compatible shared filters apply metadata constraints to loaded media results without flattening sections. Load more retains the active filter state.
- **Filter persistence:** Discover and Movies/Series/Anime filter state is lifted per account/profile in the desktop shell; returning from details restores the active filters and scroll position. Filter changes reset the paginated grid and stale responses are aborted by generation tokens in `DiscoverGrid`.

## Backend and contracts

- `lookup.path()` now accepts `recommended` (bounded to `popularity.desc` upstream), `popularity.asc`, `vote_average.asc`, `primary_release_date.asc` and `first_air_date.asc`; unsupported sorts such as `title.asc` are rejected.
- `POST /v1/profiles/{profile}/discovery` re-ranks the returned page for `sort=recommended` using the existing profile taste/score logic. No new media relaying or provider calls are introduced.
- `GET /v1/profiles/{profile}/recommendations` accepts optional `kind=movie|tv|anime`; results remain profile-scoped and cursor-paginated over the existing recommendation candidate pool.
- `apps/api/openapi.yaml` documents the expanded discovery feeds/sorts and recommendation `kind` parameter.
- `apps/desktop/src-tauri/src/account.rs` already permits bounded query parameters for discovery, recommendations and nights; no new native routes were required.

## Validation

- `pnpm lint`, `pnpm typecheck`, `pnpm test` — passed (65 root tests, including new year/range/anime-format/combined-filter tests and localization parity).
- `gofmt -l apps/api`, `go vet ./...`, `go test ./... -count=1` — passed.
- Disposable PostgreSQL `go test -race -count=1 ./...` — passed, including new `kind` validation and recommended-sort discovery coverage.
- `govulncheck ./...` — no vulnerabilities found.
- OpenAPI parsed with PyYAML successfully.
- Desktop production/fixture build and `production-build`, `v3-layout`, `desktop-search-motion`, `desktop-discovery-v2` (extended with Movies/Series/Anime/Search/Watchlist filter interactions, reset and no-native-select assertions), `desktop-nights-details`, `posters`, `desktop`, `cinematic`, `desktop-browse-budget`, `desktop-scroll-motion`, `desktop-responsiveness` — passed.
- Browser fixture measurements at 1440×900 after this change: `desktop-responsiveness` reports JS 537,960 bytes raw / 153,166 gzip and CSS 200,513 bytes raw / 38,509 gzip; that is about +24.6 KB JS raw (+6.1 KB gzip) and +7.9 KB CSS raw (+1.2 KB gzip) over the prior `1176259` build, with no new dependencies. Startup samples: shell 74–108 ms, hero 109–186 ms, Movies navigation 254–258 ms, 0 pre-auth discovery calls, 0 unrelated anime startup feed calls, pre-filter scroll restoration succeeded. These are headless Chromium fixture measurements, not device guarantees.
- Not run: physical Fedora/Windows/Android/TV UI acceptance; Android/TV shared filter port is pending separate platform work.

## Screenshots

- [Movies filtered result with shared toolbar](../screenshots/smart-filters/catalog-movies-filtered.png)
- [Discover with active filter chips](../screenshots/smart-filters/discover-v2.png)
- [Search grouped results with shared filter controls](../screenshots/smart-filters/search-steins-gate.png)
