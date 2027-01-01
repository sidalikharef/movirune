# Cinematic UI Refinement

Branch: `feat/cinematic-ui-refinement` from `develop` (`4604c6f`). Continues the existing cinematic shell rather than rebuilding it; playback, account, provider and mobile/TV transport contracts remain unchanged.

## Home hero

- Smooth radial + vertical artwork blend replaces the harder left-to-right black shade, eliminating the abrupt vertical boundary while keeping text legible (mirrored for RTL).
- Supports real title logo artwork with accessible title fallback; retains existing title when no logo is supplied.
- Home synopsis is clamped to three lines; full overview remains available on Details.
- Removed repeated year/type metadata: type, year, rating, runtime and genres appear once in the metadata row; the eyebrow is reserved for the personalization reason.
- Unreleased titles no longer advertise a playable Watch Now action; their primary action becomes More Details (plus Add to Watchlist).
- Rotation pauses on pointer interaction, focus, pointer-down and dot selection; visibility and reduced-motion behavior remain respected.
- Spacing, typography scale and action alignment refined for desktop hero layouts.

## Continue Watching

- Removed permanently visible View/Mark watched/Remove buttons from every card.
- Artwork/title remains the resume target with a play overlay; real progress bar, remaining time, movie/series label and season/episode label remain visible.
- Added accessible three-dot context menu with keyboard/pointer dismissal and viewport-safe fixed positioning:
  - View Details
  - Mark Watched
  - Mark Unwatched (resets the checkpoint and removes it from Continue Watching)
  - Remove from Continue Watching
  - Add to Watchlist / Remove from Watchlist
- Menu state is portal-rendered above rails (avoids horizontal rail clipping), closes on outside pointer, Escape, resize or scroll, and does not nest interactive controls.
- Legacy progress entries without resolvable metadata retain safe Mark Watched/Remove actions and cannot falsely resume.

## Shared design polish

- Added a consistent dark custom select chevron while keeping native select semantics where settings still use them.
- Existing reduced-motion, keyboard focus, poster transparency and mobile/TV screen contracts are preserved.

## Validation

- `pnpm lint`, `pnpm typecheck`, `pnpm test` (65 root tests) — passed.
- Desktop production build, fixture/production checks: `production-build`, `desktop-ui-refinement` (unreleased hero action, 3-line clamp, unique metadata, no permanent Continue buttons, full context menu, watchlist add, mark-watched completion), `desktop-registration`, `desktop-discovery-v2`, `desktop-nights-details`, `desktop-search-motion`, `posters` — passed.
- Not run: physical Fedora/Windows/mobile/TV visual acceptance. Native compositor/WebKitGTK checks remain with the owner.

## Screenshot

- [Home hero and Continue Watching context menu](../screenshots/cinematic-refinement/home-continue-context-menu.png)
