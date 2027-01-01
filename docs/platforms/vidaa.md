# VIDAA TV hosted-app preview

Movirune's existing lightweight Preact TV shell now has a signed-in TV
experience: profile selection, PIN unlock, trending movie/series catalogue,
search, an anime category, details, seasons/episodes, favorites, watchlist and watch history synchronized through the existing profile sync API, and a restricted direct-video watch screen. The TV keeps the most recent 12 compatible titles in each library section and uses desktop-compatible episode progress keys. It does not expose provider administration. Watch progress is saved periodically and on pause/stop/end when the profile library has been loaded; a failed sync refreshes recorded revisions instead of forcing a write over another device. Audio mute, seek, restart and saved autoplay/source sorting are supported; actual codec and remote key compatibility must be verified on hardware.
The Home/Discover V2 milestone does not alter the VIDAA client or its existing
contracts; desktop, Android phone and Android TV received the V2 adaptations
while VIDAA remains on its documented lightweight navigation flow.

It is not a VIDAA store-certified app. Library state, profiles and tokens are cleared when switching accounts; sign-in is required again after a TV restart. Login is memory-only and requires an
existing Movirune account. Create accounts/profiles and manage providers on a
supported desktop client. TV restart intentionally signs out.

## Build and test

From the repository root, `pnpm install --frozen-lockfile`, then
`pnpm --filter @movirune/vidaa build`. Serve `apps/vidaa/dist` at the root
of an HTTPS test origin. The Vite modern and legacy bundles are included.
Development: `pnpm --filter @movirune/vidaa dev --host 127.0.0.1`.

- `VITE_VIDAA_API_ORIGIN` is an exact origin (default:
  `https://movirune-server.sidalikharef.cc`). Only HTTPS or HTTP loopback
  is accepted. Add the **exact authorized TV test origin** to the API's
  existing `CORS_ORIGINS` operator configuration before login; never use
  wildcard CORS or disable TLS. No production server changes are made here.
- Playback is disabled until an operator supplies
  `VITE_VIDAA_MEDIA_ORIGIN=https://your-authorized-media-origin.example`
  at build time. The origin must be under the operator's authorized control
  and only serve media they have rights to distribute. Only progressive
  HTTPS MP4 paths returned by the existing profile's enabled sources are
  offered. Configure the media host not to redirect outside its approved
  origin, and enforce a deployment CSP media-src restricted to that origin
  and self. HLS manifests, P2P, DASH, DRM bypass and arbitrary URLs are
  intentionally excluded from this watch flow. Kids profiles cannot use
  community playback. No credentials, private endpoints or samples ship.
- Run `node tests/vidaa-app.mjs` after building; it uses intercepted API
  fixtures, no real account, provider or media traffic. Optional
  `MOVIRUNE_TEST_CHROMIUM=/usr/bin/chromium` selects an installed executable.

## Download a tested preview

The **VIDAA TV preview** GitHub Actions workflow runs independently of the
main service/desktop pipeline. It builds the modern and experimental Chrome 53
legacy assets, tests the source guard, intercepted login/profile/remote/watch
workflow and silent local MP4 diagnostics, then archives the tested static
files. It requires no Docker containers, live API account, media provider or
application store credentials.

After a successful run, download the `movirune-vidaa-static-preview` artifact
from that run's Artifacts section. Extract the outer artifact ZIP and verify
the included checksum with `sha256sum -c SHA256SUMS`. Extract the static bundle
with `mkdir dist && tar -xzf movirune-vidaa-static.tar.gz -C dist`. Serve the
contents of `dist` at the root of your authorized HTTPS test origin. Consult
`BUILD-INFO.txt` for the tested commit and configured API origin. The bundled
preview disables media origin; no fixture media is included. For a different
API or approved media origin, rebuild with the appropriate variables.

An artifact proves automated fixture checks only; it does not establish VIDAA
device compatibility, backend CORS readiness or store approval. If the workflow
is blocked by account billing/runner availability, the local build and test
commands above remain the verification path.

## Diagnostics and TV testing

The original local codec test is still available on the login screen or
`/?diagnostics=1`. Provide an authorized same-origin five-second MP4 at
`/media/test.mp4`; HLS diagnostic only uses a reviewed, same-origin
`/media/test.m3u8` and local segments. Serve correct MIME and byte-range
headers. Run `MOVIRUNE_TEST_MP4=/path/to/five-second.mp4 node tests/vidaa.mjs`
to verify playback, focus and local resume in Chromium. Test checkpoint
storage is restricted to the fixed diagnostic slots; changing a file to
one with the same duration may retain the slot position. Clear test-site
data when replacing fixtures.

Use arrow keys and OK/Enter to navigate. Back/Escape leaves details,
watch or playback and restores the selected catalogue card; on text
fields Backspace remains editing. At profiles Back signs out. Hardware
key codes, system keyboard, decoder capability and native HLS vary by model.
Check your TV's supported browser/developer test process with VIDAA; do
not enable undocumented debug ports, alter firmware or circumvent platform
security. The official [WebApp Development Guide](https://www.vidaa.com/wp-content/uploads/2020/12/WebApp_Development_Guide_for_VIDAA.pdf)
describes hosted HTML5 apps; approved testing, partner onboarding and
store distribution are separate processes. Chromium 53 is an experimental
legacy build target, not a verified hardware support guarantee.

On the physical TV verify remote key codes, Back, on-screen keyboard,
HTTPS/CORS and PIN lock, 720p/1080p focus/overscan, memory/CPU, media codec
hints, play/pause/seek, network retries and session clearing when switching
profile or closing. No physical TV test, app signing, certification, store
submission or deployment has been performed.
