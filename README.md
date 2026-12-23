<div align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/branding/dark.png">
<img src="assets/branding/light.png" width="390" alt="Movirune">
</picture>

# Your media. Every screen.

An independent, open-source media player and discovery platform. A cinematic desktop experience with native playback, a personal library and user-configured add-ons.

[![Foundation CI](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml/badge.svg?branch=develop)](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-6846bd)](LICENSE)
![Stars](https://img.shields.io/github/stars/sidalikharef/movirune)
![Forks](https://img.shields.io/github/forks/sidalikharef/movirune)
![Contributors](https://img.shields.io/github/contributors/sidalikharef/movirune)
![Status](https://img.shields.io/badge/status-in_development-6750bc)
[![Discord](https://img.shields.io/badge/Discord-Join_the_community-5865F2?logo=discord&logoColor=white)](https://discord.gg/bcdaaJrh5)

[Website](https://movirune.sidalikharef.cc) · [Docs](docs/architecture/overview.md) · [Discord](https://discord.gg/bcdaaJrh5) · [Discussions](https://github.com/sidalikharef/movirune/discussions) · [Issues](https://github.com/sidalikharef/movirune/issues) · [Roadmap](ROADMAP.md)
</div>

**Development branch.** The default branch is `develop`. Stable releases are reserved for [main](https://github.com/sidalikharef/movirune/tree/main). Only founder Sid-Ali Kharef may authorize a release and personally merge develop into main.

## Stream freely. Watch anywhere.

Movirune brings movie, TV series and anime discovery, personal libraries, and native media playback into one desktop application. It is built around Tauri, Rust and libmpv, with Preact for the interface and an optional Go/PostgreSQL service for accounts and synchronization.

The desktop app is in **active alpha development**. The current `develop` branch uses real metadata rather than the original fictional demo. It is not a stable release or a bundled streaming subscription.

## What you can do today

- **Discover:** browse trending, popular, recent and upcoming movies, series and anime, with paginated shelves and genre and language filters.
- **Search:** find movies, series, anime and people, including localized and original titles.
- **Explore titles:** cinematic artwork, cast and filmographies, season artwork, episode metadata and trailers where available.
- **Watch Now:** choose authorized sources in a dedicated cinematic page, filter by provider, quality, audio and subtitles, and distinguish provider-reported metadata from confirmed playback tracks.
- **Play:** use the native player for local files, supported remote HTTPS streams, adaptive HLS/DASH, live MPEG-TS where supported and Linux opt-in P2P media. On Linux the default integrated libmpv player renders inside the Movirune window and uses bundled, pinned uosc 5.13.0 controls drawn through libmpv OSD for timeline, volume, audio/subtitle tracks, speed, fullscreen, episodes, Live TV channels, source changes, progress sync and optional diagnostics. Only the audited bundled script and input bindings load; user scripts and automatic script discovery stay disabled.
- **Live TV:** import your own authorized public HTTPS M3U/M3U8 playlists and optional XMLTV guides, keep source credentials in OS secure storage, browse by favorites, recents, categories, countries and languages, read a timezone-aware programme guide, and watch live channels in the integrated native player with channel switching, LIVE connection status and bounded reconnection. Compatible installed TV add-on catalogues can also supply channels. No channel lists or provider credentials are bundled.
- **Build your library:** continue watching, watchlist, favorites, history, collections and local folders.
- **Personalize:** guest mode or an account with profile avatars, PIN protection, preferences and a permanent Kids profile with content-certification filtering and restricted provider actions.
- **Extend:** install compatible public HTTPS add-ons once per account, enable independently per profile, and configure providers locally. Guest installations also persist locally.

Availability depends on the platform, configured metadata providers and authorized sources. Movie or series metadata does not mean a playable stream is available.

## Screenshots

Real Movirune desktop alpha captures from the Fedora GNOME application, supplied by the project owner on 20 December 2026. The catalogue uses live metadata; artwork belongs to its respective rights holders. Screenshots are cropped and optimized for documentation, with private profile details and desktop notifications removed.

### Home & Continue Watching

[![Movirune Home with cinematic discovery and episode resume cards](docs/screenshots/current/home.webp)](docs/screenshots/current/home.webp)

### Discover

[![Movirune Discover with new releases and trending titles](docs/screenshots/current/discover.webp)](docs/screenshots/current/discover.webp)

### Browse series and anime

| Series catalogue | Anime discovery |
| --- | --- |
| [![Movirune TV series catalogue](docs/screenshots/current/series.webp)](docs/screenshots/current/series.webp) | [![Movirune anime discovery and filters](docs/screenshots/current/anime.webp)](docs/screenshots/current/anime.webp) |

### Accounts & profiles

| Profile selection | Sign in and guest mode |
| --- | --- |
| [![Movirune profile selection with Kids and PIN-protected profiles](docs/screenshots/current/profiles.webp)](docs/screenshots/current/profiles.webp) | [![Movirune sign-in and guest mode](docs/screenshots/current/sign-in.webp)](docs/screenshots/current/sign-in.webp) |

[Capture notes and full-size gallery files](docs/screenshots/current/README.md). Earlier [prototype captures](docs/screenshots) are retained as development history. Integrated player and Live TV documentation captures will be added only after the remaining physical acceptance checks; external provider content is not published in documentation.

## Release integrity

- Alpha/development artifacts may be unsigned validation builds.
- Stable Windows signing is planned through SignPath Foundation; Linux checksum manifests are planned to be GPG-signed.
- Release candidates should include SHA-256 checksums, SBOM/provenance metadata, and explicit signing status.
- See [privacy policy](PRIVACY.md), [code signing policy](docs/release/code-signing-policy.md), [SignPath preparation](docs/release/signpath-foundation.md), and [checksums/SBOM](docs/release/checksums-and-sbom.md).

## Playback and privacy

| Transport / capability | Desktop alpha status |
| --- | --- |
| Local media | Native playback |
| HTTPS progressive | Native playback for supported media |
| HLS / DASH | Validated adaptive playback; rolling live HLS token reuse/eviction and bounded reconnection are implemented, while full live-DASH refresh is not implemented |
| BitTorrent / P2P | Linux, explicit per-session opt-in; bounded local cache and cleanup |
| Audio and subtitles | Native track selection and supported local/remote subtitle files on Linux |
| External / YouTube stream sources | Not supported by the native source player; trailer embedding is separate |
| DRM-protected services | Not supported; no DRM bypass |

Media requests, playback, optional P2P traffic and provider secrets remain client-side; the account service is not a media relay. P2P involves direct network participation and can expose your IP address to peers. Use only authorized sources. The earlier invisible-video/loading-overlay regression was traced to GtkGLArea framebuffer clearing and unreliable transparent WebKit compositing over OpenGL, and replaced with a native GLArea video path plus native GTK player controls while the WebView is hidden during playback. Automated native checks and physical Fedora 45 NVIDIA X11 playback validation have passed for the tested local/HLS paths; full Wayland/X11, codec, GPU, live-switching and extended-session acceptance remains in progress.

See the [playback architecture](docs/architecture/playback.md), [provider architecture](docs/architecture/providers.md), [security threat model](docs/security/threat-model.md) and [desktop release checklist](docs/desktop-release-checklist.md) for implementation details and known limitations.

## Platforms

| Platform | Status |
| --- | --- |
| Fedora Linux | Primary desktop alpha; native same-window playback with Wayland/XWayland checks; physical GPU acceptance in progress |
| Windows | CI builds; runtime player integration, credential storage and feature parity still in progress |
| Hisense VIDAA | Experimental web client and platform investigation |
| Android TV / Google TV, LG webOS, mobile, macOS and browser | Planned or experimental; see the [roadmap](ROADMAP.md) |

Live TV and an electronic programme guide are included for user-authorized public HTTPS playlists and XMLTV data; Movirune does not bundle channel lists or provider credentials. There is no claim of device-store approval or universal codec compatibility.

## Architecture

```mermaid
flowchart LR
  UI["Desktop UI · Tauri / Preact"] --> Native["Rust native playback and transport"]
  UI --> API["Optional Go account and metadata API"]
  API --> DB["PostgreSQL"]
  API --> Metadata["Metadata services"]
  Native --> Player["libmpv"]
  Native --> Local["Local files"]
  Native --> Sources["User-configured authorized providers"]
  Native --> Vault["OS credential storage"]
```

- `apps/desktop/` — desktop interface, Tauri native commands, transport and rendering integration.
- `apps/api/` — Go account, profile, metadata and sync service backed by PostgreSQL.
- `crates/` — Rust playback planning, inspection, backend contracts and native playback components.
- `packages/` — shared UI, navigation, localization tokens and TypeScript contracts.
- `apps/website/` — project website; platform experiments and future clients are kept separate from the desktop alpha.
- `assets/branding/` — [brand resources](BRAND_GUIDELINES.md).

## Build locally

Install stable Rust, Node 22.24+, pnpm 10.33.0 and the [Fedora](docs/development/fedora.md) or [Windows](docs/development/windows.md) prerequisites. Clone the development branch and run from the repository root.

```sh
git clone --branch develop https://github.com/sidalikharef/movirune.git
cd movirune
pnpm install --frozen-lockfile
pnpm desktop:dev:alpha
```

For Fedora X11 development, use `pnpm desktop:dev:alpha:x11`. To build a local alpha package, use `pnpm desktop:build:alpha` and follow the generated artifact path in the build output. Local builds are not signed stable releases; check the file exists before installing. The [API development guide](docs/development/api.md) describes server configuration and metadata credentials.

Run the development checks:

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build
cargo fmt --all -- --check
cargo check --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

For platform experiments, see the [VIDAA test guide](docs/platforms/vidaa.md) or the [website](apps/website/README.md). See [performance measurements](docs/performance.md) and the [engineering backlog](docs/BACKLOG.md) for further work.

## Community

[Join the official Movirune Discord server](https://discord.gg/bcdaaJrh5) to discuss development, follow announcements, share feedback, ask for support and connect with contributors. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Open source. Built for everyone.

Start by testing a remote, adding a planner case, translating a label or improving the install guides. Discuss significant changes, fork, create a focused branch, test and sign off commits with `git commit -s`. Start from `develop` and open your pull request against `develop`. Address CI and review feedback before maintainer integration. See the [branch workflow](docs/development/workflow.md). Read [Contributing](CONTRIBUTING.md), [Governance](GOVERNANCE.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Founder & contact

<table>
<tr>
<td width="150" align="center" valign="top">
<a href="https://github.com/sidalikharef"><img src="https://github.com/sidalikharef.png?size=240" width="132" alt="Sid-Ali Kharef"></a>
</td>
<td valign="top">
<strong><a href="https://sidalikharef.cc">Sid-Ali Kharef</a></strong><br>
Founder, Project Lead &amp; Core Maintainer of Movirune.<br><br>
<strong>Portfolio:</strong> <a href="https://sidalikharef.cc">sidalikharef.cc</a><br>
<strong>GitHub:</strong> <a href="https://github.com/sidalikharef">@sidalikharef</a><br>
<strong>LinkedIn:</strong> <a href="https://www.linkedin.com/in/sid-ali-kharef-b5195419b/">Sid-Ali Kharef</a><br>
<strong>Contact:</strong> <a href="mailto:sidalikharef@gmail.com">sidalikharef@gmail.com</a><br>
<strong>Community:</strong> <a href="https://discord.gg/bcdaaJrh5">Movirune Discord</a>
</td>
</tr>
</table>

Thanks to our [contributors](CONTRIBUTORS.md) and the Rust, libmpv, FFmpeg, Tauri, Preact, Go and Astro communities.

Report vulnerabilities privately through [GitHub Security](https://github.com/sidalikharef/movirune/security/advisories/new). Follow [SECURITY.md](SECURITY.md).

## License and content

[GPL-3.0-or-later](LICENSE). Third-party components retain their respective licenses. See [NOTICE](NOTICE) and dependency lockfiles. Use only media you are authorized to access. Movirune supplies no unauthorized streams, subscriptions or copyright-infringing media. No affiliation with Stremio or device manufacturers, certification or store approval is implied.
