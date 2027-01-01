# Library statistics and wrapped view

## Highlights

- Add a Statistics tab in the desktop library showing tracked watch time, titles watched, finished and in-progress counts, movies/series split, saved/favorite/collection totals and cached metadata genre counts.
- Add a Library wrapped summary card with an explicit local-only privacy note.
- Add estimated top-genre bars and recently finished rows that open the relevant title.
- Clearly label watch-time and genre figures as estimates derived from saved progress and cached metadata, not exact playback telemetry; no data is uploaded.

## Validation

- `pnpm typecheck`, `pnpm lint`
- `VITE_MOVIRUNE_API=https://api.test pnpm --filter @movirune/desktop build`
- `node tests/desktop-statistics.mjs` (screenshot: `docs/screenshots/library-statistics/statistics.png`)

## Limitations

- Progress entries do not store per-session timestamps, so this milestone does not claim a calendar-year Wrapped recap or exact session telemetry.
- Phone/TV statistics UI remains pending platform parity work.
