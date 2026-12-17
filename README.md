<div align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/branding/dark.png">
<img src="assets/branding/light.png" width="390" alt="Movirune">
</picture>

# Your media. Every screen.

An independent open-source media player, discovery platform and streaming ecosystem powered by Rust.

[![Foundation CI](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml/badge.svg?branch=develop)](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-6846bd)](LICENSE)
![Stars](https://img.shields.io/github/stars/sidalikharef/movirune)
![Forks](https://img.shields.io/github/forks/sidalikharef/movirune)
![Contributors](https://img.shields.io/github/contributors/sidalikharef/movirune)
![Status](https://img.shields.io/badge/status-in_development-6750bc)
[![Discord](https://img.shields.io/badge/Discord-Join_the_community-5865F2?logo=discord&logoColor=white)](https://discord.gg/bcdaaJrh5)

[Website (launch pending)](https://movirune.sidalikharef.cc) · [Docs](docs/architecture/overview.md) · [Discord](https://discord.gg/bcdaaJrh5) · [Discussions](https://github.com/sidalikharef/movirune/discussions) · [Issues](https://github.com/sidalikharef/movirune/issues) · [Roadmap](ROADMAP.md)
</div>

**Development branch.** The default branch is `develop`. Stable releases are reserved for [main](https://github.com/sidalikharef/movirune/tree/main). Only founder Sid-Ali Kharef may authorize a release and personally merge develop into main.

## Stream freely. Watch anywhere.

A movie can play on a laptop and fail on a TV because of a single audio track. Movirune aims to identify that mismatch, preserve quality where possible and give you control over where processing happens.

Phase 1 includes a Rust playback planner, local FFprobe inspection, a Tauri discovery prototype and an HTML5 test client. There are no public binaries, embedded native player or working provider marketplace yet.

![Fedora desktop prototype](docs/screenshots/fedora.png)

## Explore the offline demo

The desktop app opens with eight fictional titles and original AI-generated artwork. Search by language, genre or title, browse seasons, save a guest watchlist and choose home rows. Ratings and rankings are illustrative. A title can have zero sources. No external catalogue, credentials or media streams are included.

The [compact browser preview](docs/screenshots/compact.png) shows the responsive desktop client. Mobile apps remain planned. To exercise the built client, run `pnpm exec playwright install chromium` followed by `node tests/desktop.mjs`.

An optional [Go API](docs/development/api.md) implements accounts, profiles and incremental synchronization in PostgreSQL. See [contracts and limitations](docs/architecture/accounts.md). In the browser, choose Profiles to review device sessions and Add-ons to enable [TVmaze](https://www.tvmaze.com/api) series search per profile. Search terms go to TVmaze through the API. Results are metadata only under CC BY-SA. In the Linux desktop app, use Library to play authorized local videos without signing in. The [player](docs/architecture/playback.md) embeds on GTK X11 and uses a separate mpv window on native Wayland. Native remote URL playback is disabled pending destination enforcement. See the [engineering backlog](docs/BACKLOG.md).

The [browser profile screen](docs/screenshots/account.png) supports optional sign-in and explicit guest watchlist import. Native sign-in is pending. See the [performance measurements](docs/performance.md) for bundle savings and unmet memory targets.

For configured browser profiles, Discover → Live discovery opens a separate [TMDB catalogue](docs/development/api.md). Movie and TV browsing, search, details and seasons have fixture coverage. Live TMDB access requires a server-side read token. The [poster interaction screenshot](docs/screenshots/poster-hover.png) shows the offline demo.

## Screenshots

| Desktop (Fedora prototype) | Compact preview |
| --- | --- |
| ![Fedora desktop prototype](docs/screenshots/fedora.png) | ![Compact preview](docs/screenshots/compact.png) |

| Poster interaction | Account / profiles |
| --- | --- |
| ![Poster interaction](docs/screenshots/poster-hover.png) | ![Account and profiles](docs/screenshots/account.png) |

## Where it runs

| Target | Current evidence |
| --- | --- |
| Fedora Linux | Experimental shell launched on Fedora 45 with a WebKit workaround |
| Windows | In development, interactive testing pending |
| Hisense VIDAA | Experimental web client, MP4 tested in desktop Chromium only |
| Other TVs, mobile, macOS, browser player and servers | Planned, see the [platform matrix](ROADMAP.md) |

Browser profiles can review and install [approved public manifests](docs/architecture/providers.md#restricted-community-catalogue-preview) and browse basic movie and series catalogues. These listings do not provide playback.

We plan personal libraries, cross-device discovery, subtitles, community add-ons for authorized sources and optional self-hosting. Basic local playback is intended to require no subscription. Local preferences and user-controlled network access guide the design. No mandatory analytics.

## Architecture

```mermaid
flowchart LR
  File[Authorized file] --> Probe[FFprobe] --> Tracks[Media descriptor]
  Tracks --> Selection[Selected tracks]
  Selection --> Planner[Rust planner]
  Profile[Device profile] --> Planner
  Planner --> Plan[Direct, remux, convert or reject]
  Plan -. future .-> Backend[Native or HTML5 backend]
```

- `crates/` contains the Rust domain, backend contract, inspection and planning code plus reserved integration boundaries.
- `apps/` contains the Go API, desktop, VIDAA, the Astro website and a reserved web client.
- `packages/` contains shared React-compatible UI rendered with Preact, tokens, player hints, navigation, localization and TypeScript contracts.
- `assets/branding/` holds [brand resources](BRAND_GUIDELINES.md). See [playback](docs/architecture/playback.md) and the [threat model](docs/security/threat-model.md).

## Build locally

Install stable Rust, Node 22.24+, pnpm 10.33.0 and the [Fedora](docs/development/fedora.md) or [Windows](docs/development/windows.md) prerequisites. Clone this repository and run from the root.

```sh
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
cargo fmt --all -- --check
cargo check --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --filter @movirune/desktop tauri dev
```

Run the [TV test](docs/platforms/vidaa.md) or [website](apps/website/README.md) separately.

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

Thanks to our [contributors](CONTRIBUTORS.md) and the Rust, FFmpeg, Tauri, Preact and Astro communities.

Report vulnerabilities privately through [GitHub Security](https://github.com/sidalikharef/movirune/security/advisories/new). Follow [SECURITY.md](SECURITY.md).

## License and content

[GPL-3.0-or-later](LICENSE). Third-party components retain their respective licenses. See [NOTICE](NOTICE) and dependency lockfiles. Use only media you are authorized to access. Movirune supplies no unauthorized streams, subscriptions or copyrighted catalogs. No affiliation with Stremio or device manufacturers, certification or store approval is implied.
