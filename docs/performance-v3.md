# Movirune Desktop V3 performance and interaction report

## Profiling methodology

Measurements were taken from the packaged release executable, not Vite/Chromium development mode. The baseline was the extracted RPM from alpha 46 (`movirune-0.1.0-0.alpha.46.5603170.fc45.x86_64.rpm`). The optimized build used the same release profile and compiled live account origin.

To avoid disturbing the owner’s active GNOME session, native measurements ran in an isolated headless Weston session (`weston --backend=headless --socket=wayland-test --width=1100 --height=720 --use-pixman --no-config`) with a temporary `HOME`, `XDG_RUNTIME_DIR` and `WEBKIT_DISABLE_DMABUF_RENDERER=1`. Process-tree PSS was read from `/proc/<pid>/smaps_rollup`; CPU deltas came from `/proc/<pid>/stat` over five settled idle seconds. This is real Tauri/WebKitGTK execution, but it uses software headless rendering rather than the owner’s NVIDIA GTX 1660 SUPER Wayland/X11 session.

Layout, bounds, hover stability and guest flow checks were extended in `tests/v3-layout.mjs` at 800×600, 1100×720, 1366×768, 1920×1080, 2560×1440 and 3440×1440. These browser assertions verify geometry; they do not replace physical NVDA/Wayland acceptance.

## Environment

- Fedora 45 host, Linux x86_64, GNOME/Wayland session available separately.
- Native app: Tauri 2.13.1, WebKitGTK 4.1, release `custom-protocol` build.
- Headless measurements use Weston `--use-pixman`; GPU load was not measurable in this session.
- Measurement workload: clean temporary profile at the welcome screen after a 10 s settle window; five-second idle CPU sample. Home/movie playback/scroll profiling on the owner’s GPU workstation remains an acceptance item.

## Before and after (native alpha 46 vs optimized build)

| Metric | Alpha 46 baseline | Optimized build | Result |
|---|---:|---:|---|
| Executable spawn to process present | 72 ms | 4 ms | Spawn timing only; not Home interactive |
| Idle process-tree CPU | 6.40% of one core | 0.00% | Target met in headless idle sample |
| Idle process-tree PSS | 288.5 MB | 297.7 MB | Target of 150 MB not met |
| PSS growth over 5 s idle | +3.6 MB | −0.1 MB | Stable in sample |
| WebKitWebProcess PSS | 86.7 MB | 95.3 MB | Remaining memory is largely WebKit |

The biggest measured idle bottleneck was continuous GPU/WebKit work on the authentication screen: the large blurred infinite `mvGlow` animation. Removing that infinite effect, making skeleton shimmer static, and pausing decorative animation when hidden removed the idle CPU burn in the sampled state. The native process tree still has substantial WebKit baseline memory; further reductions require measuring real Home/image workloads and possibly WebKit memory tuning rather than adding more CSS changes.

## Changes in this milestone

- **Scroll architecture:** one primary `.mv-main` vertical scroll container inside a full-height grid shell; fixed sidebar owns its column; native horizontal shelf scrolling without scroll snapping or wheel interception; view-key scroll memory saves/restores offsets for page, details, person and player transitions; no reset on unrelated data renders.
- **Loading and data:** `useDiscovery` has a bounded per-client metadata cache (64 entries, 60 s) and returns cached results immediately; Home/Discover shelves use IntersectionObserver with a 480 px root margin and never fetch lower shelves or mount their posters until near the viewport; search cancellation/debounce remains; active API calls are not cleared when valid data exists.
- **Poster cards:** one memoized `Poster` component with reserved 2:3 artwork, fixed two-line title area, one metadata line, hover/focus quick actions configured as sibling buttons, image-only scale inside bounds, and no hover-driven layout change. Dimensions use a responsive `--mv-poster-width` token (`clamp(132px, 13.5vw, 190px)`).
- **Shelf controls:** arrow buttons measure start/end edges, disable when no further scroll exists, scroll ~82% of the visible width without forcing page smooth scroll, and appear on shelf hover/focus-within.
- **Buttons and density:** consistent 40px button heights, violet primary actions, secondary/ghost/icon/destructive hierarchy, reduced shadows, full-width responsive page gutters (`24–48px`), removal of unnecessary count labels and narrow catalogue wrappers.
- **Cinematic backdrop:** shared `CinematicBackdrop` preserves the natural artwork aspect ratio instead of stretching a 100% `cover` image across ultrawide heroes; artwork is anchored toward the right and blended into a matching dark left surface with directional gradients. It is used by Home, details and person heroes.
- **Hero and cast layout:** hero height responds to viewport height and width; hero and section gutters align; cast/crew cards use identical 3:4 portrait areas and fixed two-line name/character rows; long names expose full text via title and never grow card height.
- **Progressive detail/person loading:** clicked catalogue summaries provide title/backdrop/date/rating/description immediately while full details load; detail and filmography skeletons match card dimensions; errors retain back navigation.
- **Sidebar branding:** full Inter wordmark fits the expanded 228px rail, ellipsis/truncation removed, collapse control has a dedicated 36px target and correct LTR/RTL chevron direction; My Library has a distinct shelf icon.
- **Animation and compositing:** removed large blur/backdrop filters from overlays and trailer controls; removed infinite authentication glow and continuous skeleton shimmer; poster-wall animation pauses on hidden documents and prefers-reduced-motion remains honored.

## Validation run

- `pnpm typecheck`, `pnpm lint`, `pnpm test`
- Desktop production + fixture builds and `tests/production-build.mjs` no-demo regression
- `tests/v3-layout.mjs`: sidebar/content non-intersection, stationary sidebar with independent main scroll, sidebar header overlap/target checks, wordmark fit, poster card ratio/hover bounds stability, cast card equal heights, backdrop aspect preservation, aligned hero/section gutter, shelf arrows, guest metadata/details/person flow across 800×600 through 3440×1440
- `cargo test -p movirune-desktop --no-run`, `cargo fmt --check`
- Native headless Weston launch of the release executable and process-tree idle measurement

## Remaining limitations and acceptance items

- Real Home interactivity time, first-poster latency, scroll frame pacing, rapid hover behavior, GPU utilization and cold/warm launch on the owner’s NVIDIA Wayland and X11 sessions need physical measurements; headless Weston numbers are not a substitute.
- Idle PSS is still above the 150 MB goal and dominated by WebKit processes.
- Virtualization of long grids was not introduced; bounded lazy shelf mounting and responsive pagination remain the safer WebKit-native approach until profiling on the owner’s hardware justifies virtualization.
- Full shadcn/ui component replacement, remaining settings sections, profile switcher dropdown, local guest provider configuration/secrets, guest playback sources and large-artwork collection views remain follow-up work.
