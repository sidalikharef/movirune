# Personal library overview and organization

## Highlights

- Add a cinematic library overview with profile/local sync status and clickable summary statistics for in-progress plays, saved titles, favorites and finished titles.
- Add icon-labelled library tabs while preserving existing accessible tab names and counts.
- Add favorite search and recently-added/title/release-year sorting using cached real metadata.
- Add history search and All / In progress / Watched status filtering with a clear-filter empty state.
- Keep guest/local library behavior intact and avoid uploading any additional personal data.

## Validation

- `pnpm typecheck`, `pnpm lint`
- `VITE_MOVIRUNE_API=https://api.test pnpm --filter @movirune/desktop build`
- `node tests/desktop-library-v2.mjs` (screenshot: `docs/screenshots/personal-library/library.png`)
- Existing library, browse-budget, layout, account and desktop regression scripts

## Limitations

- Summaries describe current profile/library entries on the device or synced profile store; there are no cross-device analytics or viewing-time claims.
- Library changes remain desktop-only in this milestone; phone/TV parity is tracked separately.
