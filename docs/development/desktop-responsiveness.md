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

## Second pass: browsing, Discover and motion

The first pass addressed startup latency; the owner clarified that actual pain is scrolling, selecting a film, and moving between screens. Targeted the browse/render path rather than playback:

- The previous full-page opacity/transform animation included all poster shelves, and Discover applied another animation to its catalogue. Remove full-surface and nested entrance motion while keeping a 100 ms opacity reveal on short headings/detail text, native smooth horizontal rails, a subdued moving search wall, and reduced-motion support. Avoid animating sidebar grid/width layout; keep its small icon transition.
- Poster cards keep their geometry and accessible buttons, but one shared IntersectionObserver waits until the image actually approaches the viewport before assigning its source. Native lazy loading had requested many nested-shelf images well before they could be seen. No source or provider change. Newly approached lazy shelves are scheduled at most one per display frame, and abandoned reveals cancel. Static, predictable skeletons replace repeatedly repainting gradients; remove per-poster shadows and redundant masked backdrop processing while preserving the cinematic gradient.
- Discover tab and filter state are kept in the current account/profile scope, and scroll memory is per tab. Returning from a card no longer unexpectedly opens For You. Cached metadata is read synchronously, identical cache state is not committed again, and the selected title summary appears without waiting for richer detail data. Detail state is keyed by title to prevent stale episode state.
- Shelf controls keep a stable header width at either edge. Repeated arrow clicks accumulate from the requested endpoint instead of a partially completed scroll; the browser executes the motion natively. Wheel, touch/pointer, keyboard and direction changes reset the pending endpoint. Edge measurements only update state when the logical edge changes. RTL and reduced-motion behavior remain intact.
- An early experiment with per-artwork content-visibility was removed because the CPU-throttled browser fixture showed extra layout/jank. Preact's startTransition compatibility shim is not relied on for scheduling. No permanent GPU-layer promotion, JS scroll hijacking, framework switch or new dependency.

### Scroll and movie-selection benchmark

`tests/desktop-scroll-motion.mjs` uses three fresh 1366×768 contexts with **normal motion**, fictional 24-title shelves with distinct synthetic locally fulfilled SVG artwork, a 350 ms details response, real wheel gestures in Discover, horizontal rail controls, and a movie open/back. It rejects all external requests. CDP 4× CPU throttling stresses only the browser renderer; this is not a physical WebKitGTK/NVIDIA test. Baseline is the first-pass PR #109 build, not original develop.

```sh
VITE_MOVIRUNE_API=https://api.test pnpm --filter @movirune/desktop build
CHROME_PATH=/path/to/chromium node tests/desktop-scroll-motion.mjs
MOVIRUNE_CPU_THROTTLE=4 CHROME_PATH=/path/to/chromium node tests/desktop-scroll-motion.mjs
# Baseline: same harness, same Vite environment, preserved first-pass dist
MOVIRUNE_BASELINE=1 MOVIRUNE_CPU_THROTTLE=4 MOVIRUNE_DIST=/path/to/first-pass/dist CHROME_PATH=/path/to/chromium node tests/desktop-scroll-motion.mjs
```

Observed medians in the 4× CPU fixture (three runs each, before helper extraction; its algorithm is unchanged and covered by a new unit test):

| Metric | First pass | Second pass |
| --- | ---: | ---: |
| Initial synthetic artwork requests (Home + Discover Movies entry) | 41 | 14 |
| Additional artwork requests during the scripted vertical scroll | 52 | 24 |
| Combined artwork requests | 93 | 38 |
| RAF p95 frame interval | 17 ms | 17 ms |
| Largest frame interval, median of runs | 33 ms | 50 ms |
| Renderer task duration during scroll | 790 ms | 819 ms |
| Layout duration | 25 ms | 30 ms |
| Card click → title heading | 70 ms | 83 ms |
| Back retains selected Movies tab | 0/3 | 3/3 |
| Scroll restoration delta | 0 px (wrong tab) | 4 px (correct tab) |
| Horizontal shelf forward and return | 3/3 | 3/3 |

The request count is down 59% on this controlled workload. The median frame interval did not get faster; the candidate had a worst individual 267 ms gap, and the fixture does not reproduce native GPU/compositor jank. Do **not** present this as a universal FPS improvement or claim native freezes are fixed. The proven gains are less offscreen artwork work, removal of full scrolling-surface animations, correct navigation state, and bounded arrow destinations.

### Native acceptance and next priorities

1. Test the draft branch on the real Fedora/NVIDIA desktop, with the installed version unchanged until approval. Compare default Wayland and the repository's existing `pnpm desktop:dev:alpha:x11` launch mode when no playback is active. Keep the existing WebKit DMA-BUF compatibility safeguard; its removal previously caused blank windows. Note Diagnostics → Graphics compatibility. Do not blindly change the system driver or global environment.
2. With the same profile/resolution and dataset, record a fixed sequence: enter Discover, switch Movies/Series/Anime, scroll down/up repeatedly including horizontal shelves, select a movie/series, Back, repeat ten times. Check responsiveness and actual frame/long-task trace in WebKit developer tools where available; monitor process CPU/PSS separately with existing native diagnostics. Compare warm and cold image cache separately, avoid using actual video playback in browse-only benchmarks.
3. If native long frames persist, identify whether WebKit rendering/rasterization, image decoding or DOM/layout is dominating; then consider true bounded-window rail/grid rendering with focus/RTL/scroll anchoring regression tests. Do not add large spring animations, perpetual filters, hidden pages kept mounted, blanket GPU layers, or replace Tauri based on Chromium tests.

## Third pass: Search focus, artwork and low-compositing motion

Owner reported delayed Search selection and near-unusable scrolling on Fedora. This pass keeps the existing UI/metadata contracts and native graphics workaround, but:

- Search navigation and Ctrl/Cmd+K focus the mounted field in the same committed layout, without moving scroll; clear restores focus. A small local input component commits settled queries after 180 ms (Enter immediate), preserving IME input and keeping the shell out of individual keystrokes. The field no longer jumps when results arrive.
- A single, bounded, 16-poster wall uses asynchronously decoded 185px TMDB images (instead of 36 larger poster elements on three rotated moving rows). It does not intercept input, unmounts for results, pauses when typing or hidden, and honors reduced motion. On native WebKitGTK's existing DMA-BUF-disabled compatibility path only a tiny accent moves, not the full poster wall. The same detected native compatibility path avoids remaining heading fades, logo drop shadows and rail/button transitions; rail arrow clicks move immediately instead of scheduling software-composited smooth animations. Wheel/trackpad scrolling remains native. No new GPU or driver settings.
- Results from the faster movie/series feed appear without waiting for the other. Later results append in ranked groups so visible cards cannot shift under the pointer. Cancelled queries cannot publish. People-only searches do not start movie/series add-on catalogs.
- Visible poster imagery chooses one 185px or 342px validated TMDB URL when it first enters the viewport, based on the measured intersection width and device density, avoiding repeated source selection during scroll. Unrecognized remote artwork remains unchanged. Strip the translucent full-card quick-action gradient, not the accessible buttons. Keep the previous shared observer, rail navigation, stable poster geometry and scroll restoration. No content-visibility experiment or full-page motion.

### Reproducible synthetic measurement

With pinned pnpm 10.33.0, Node 24.24.0, headless Chromium 158 (temporary test-only executable), cloud Linux, 1366×768, synthetic intercepted network and no real provider/account/media, compare develop `0f43fa8` to this branch:

```sh
VITE_MOVIRUNE_API=https://api.test pnpm --filter @movirune/desktop build
CHROME_PATH=/path/to/chromium node tests/desktop-search-motion.mjs
CHROME_PATH=/path/to/chromium MOVIRUNE_BASELINE=1 MOVIRUNE_DIST=/path/to/baseline/dist node tests/desktop-search-motion.mjs
CHROME_PATH=/path/to/chromium node tests/desktop-responsiveness.mjs
CHROME_PATH=/path/to/chromium MOVIRUNE_CPU_THROTTLE=4 node tests/desktop-scroll-motion.mjs
```

Normal-motion Search sample: 36 → 16 decorative images, three → one animated wall layers, 6,316,056 → 822,880 decoded synthetic image pixels (87% reduction), 58 px input movement → zero, sidebar click now focuses immediately upon mount. First movie result was 1.89 s → 0.39 s with a synthetic slow series feed; candidate also holds the series fixture until fast results render, proving independence. In one-second idle sampling, Chromium process CPU was 56.8% → 22.8% of one core and summed browser-process RSS was ~396 → 390 MiB; reduced-motion samples were ~1% CPU both before and after. RSS is not PSS and double counts shared pages. Single-run CPU/RSS is directional, not a device performance guarantee.

Unthrottled three-run Discover scroll regression passed with p95 animation-frame intervals of 17 ms in all candidate runs (baseline 17/17/33 ms). The browser selected 47 smaller poster requests per candidate run. In a separate 4× CPU-throttled comparison on the earlier responsive-source variant, median p95 was unchanged at 33 ms but task time rose from 1,025 to 1,204 ms; no reliable CPU/FPS gain was demonstrated. The final revision directly selects one URL per reveal to avoid responsive-source selection churn. Synthetic SVG vectors do not model JPEG decoding or WebKitGTK rasterization; no dropped-frames claim for real Fedora. Back restored the correct tab and scroll offset; movie summary appeared before simulated detail response. Startup shell medians in three browser contexts were 66 ms (base) and 69 ms (candidate); not a meaningful startup improvement. Browser assets increased by roughly 1.2 KB JS raw and 2.2 KB CSS raw, <1 KB combined gzipped, without dependencies. Root TypeScript, lint, all 43 unit tests, production desktop build, Search regression, V3 layout, transparent poster interaction, Watch UI, add-on dialog, native guest fixture and scroll/navigation browser suites passed in isolation.

**Owner native acceptance remains essential:** on Fedora/NVIDIA run the same build and compare default vs existing `pnpm desktop:dev:alpha:x11` launch when playback is stopped. Check Settings → Diagnostics → Graphics compatibility. The Search test asserts the compatibility styling but does not emulate native WebKitGTK performance. Any persistent severe lag warrants native profiler capture before changing the renderer, global environment or drivers. No backend or production change is needed for this frontend-only patch.
