# Desktop responsiveness pass — December 28, 2026

Base: develop `470490c148f38707b9d52fac81d4b7bd0dd0166d`. This is a frontend-only change: the existing Preact compatibility layer, API contracts, native playback, transport, providers and storage formats are unchanged.

## What was slowing the app

- The initial Home loading overlay waited for successful trending, movies, series and two unrelated anime requests (up to eight seconds), even before an authenticated profile/guest entry. The shell now waits for authorized profile synchronization, not remote metadata; visible shelves load progressively. Only the active top-level view fetches its feed. A guest has no profile sync prerequisite.
- Identical discovery queries could be fetched by the hero, shelves and library simultaneously. The in-memory per-Accounts, per-profile broker canonicalizes exact query fields, coalesces concurrent consumers, cancels underlying work only when the last consumer leaves, and uses bounded LRU eviction instead of clearing all 64 entries together. It never caches failure or credentials. No profile is served another profile's result.
- The profile projection was rebuilt on every getter call (including repeated history/preference reads on each render). Cache the derived view until sync or pending-operation state actually changes. Batch metadata cache writes and recommendation updates, and group Continue Watching requests by media/season. Already-resolved items need not wait for the slowest episode.
- Previous navigation callbacks re-created per render and the search shortcut only changed page, leaving detail/catalogue layers open. Stable actions use a private bounded view stack; same-section navigation clears nested views, Ctrl/Cmd+K enters Search, and Back retains per-view scroll. Profile switches clear prior scroll/history navigation and stop the previous store. Hooks run consistently across authentication, profile and main views.
- Shelf measurements on scroll are coalesced to one animation frame; logical RTL start/end controls and chevrons are aligned; skeleton rows retain rail shape, avoiding the grid-to-shelf height jump. Respect reduced motion. Search's animated wall is removed immediately when entering text.

## Reproducible isolated benchmark

Three fresh Chromium contexts at 1366×768, reduced motion enabled, local synthetic metadata (24 fictional placeholder items); no production API, provider, playback or media fetch. A 45 ms normal response and 1.8 second deliberately slow anime response reproduce the previous shell dependency. Node and browser are on the cloud validation computer, not the owner's Fedora/NVIDIA WebKitGTK desktop.

From the root, using the pinned pnpm 10.33.0 lockfile:

```sh
pnpm install --frozen-lockfile
VITE_MOVIRUNE_API=https://api.test pnpm --filter @movirune/desktop build
CHROME_PATH=/path/to/chromium node tests/desktop-responsiveness.mjs
# Run the same harness on a preserved baseline dist (built with the same Vite env):
MOVIRUNE_BASELINE=1 MOVIRUNE_DIST=/path/to/baseline/dist CHROME_PATH=/path/to/chromium node tests/desktop-responsiveness.mjs
```

Median of three measurements:

| Metric | Before | After |
| --- | ---: | ---: |
| Cold auth view ready | 117 ms | 85 ms |
| Guest entry → shell no longer blocked by loading screen | 1,867 ms | 73 ms |
| Guest entry → home hero ready | 1,877 ms | 149 ms |
| Click Movies → populated movie grid | 99 ms | 110 ms |
| Discovery requests before guest entry | 5 | 0 |
| Anime requests during unrelated Home startup | 2 | 0 |
| Total startup discovery requests | 9 | 3 |
| Browser JS heap after navigation test | 6.67 MB | 6.01 MB |
| Browser task time during navigation test | 121 ms | 113 ms |
| JS bytes (gzip) | 113,663 | 114,757 |
| CSS bytes (gzip) | 30,142 | 30,236 |

This demonstrates removal of the artificial cross-feed wait and duplication, not a universal 25× app speedup. The small Movies timings are within this synthetic run's variability; it is not claimed faster. Browser heap/task time is indicative only, not full native process-tree memory, CPU or hardware FPS. Native startup, scrolling under the owner's large library, idle CPU, WebKitGTK/NVIDIA Wayland responsiveness and Windows packaging remain owner validation.

The benchmark also asserts that cached grid back-navigation restores scroll, Ctrl+K navigates from detail to search, and programmatic forward/backward rail movement works in LTR and RTL with reduced motion, without real external requests.

## Other validation

- Root TypeScript, ESLint and 42 Node tests passed, including broker sharing/cancellation/profile separation, logical rails and stable unchanged profile projections.
- Production desktop Vite build and fixture build passed.
- Chromium synthetic poster appearance, desktop V3 shell/layout/cast/shelf/guest UI, watch source and episode navigation, native-guest add-on fixture, add-on dialog and recovery tests passed. Existing scripts used an isolated Chromium executable and external request deny-by-default test routing. No actual streaming playback was attempted.
- No framework replacement, API change, packaging, release, main/develop merge or production deployment. No real account registration or integration against the owner's running service.

Next: on Fedora, build the tested branch using the repository's existing desktop alpha workflow and compare actual startup, scroll and navigation while the trusted account service is available. Do not interrupt playback or replace the installed build automatically.
