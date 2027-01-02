<div align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/branding/dark.png">
<img src="assets/branding/light.png" width="420" alt="Movirune">
</picture>

# Movirune

**Your media. Every screen.**

A cinematic, open-source desktop media application for discovering titles, managing a personal library, and playing authorized local or provider-sourced media with native playback.

[![Foundation CI](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml/badge.svg?branch=develop)](https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml)
[![Release Candidates](https://github.com/sidalikharef/movirune/actions/workflows/release-candidates.yml/badge.svg?branch=develop)](https://github.com/sidalikharef/movirune/actions/workflows/release-candidates.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-6846bd)](LICENSE)
[![Desktop candidate](https://img.shields.io/badge/desktop%20candidate-0.1.2--rc.1-d97706)](CHANGELOG.md)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-2563eb)](#platform-compatibility)
[![Security](https://img.shields.io/badge/security-policy-0f766e)](SECURITY.md)

[Website](https://movirune.sidalikharef.cc/) · [Downloads](#installation-and-downloads) · [Docs](docs/architecture/overview.md) · [Performance](docs/performance/README.md) · [Security](SECURITY.md) · [Discord](https://discord.gg/bcdaaJrh5)
</div>

> **First public desktop preview:** [v0.1.0-rc.1](https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1) is available for Windows and Linux. Packages are unsigned validation builds, not a signed stable release. `develop` remains the integration branch; stable signing and release require owner approval.


## Mobile app preview

The existing [Expo mobile client](clients/android/) is a cinematic companion for
Android/iOS phones and tablets: sign in, choose a profile, explore a personalized
Home, browse/Discover movies, series and anime, grouped Search and view Continue
Watching. The Android TV client has a separate ten-foot Home, Discover, grouped
Search and remote-first focus behavior. Advanced add-on settings remain on desktop.
The trusted account API origin is configured at build time; Watch Now reads enabled
profile providers and plays only compatible authorized media on a trusted origin.
Android/iOS bundle previews are not published installers or store releases, and
physical phone/TV acceptance for the new Home/Discover/Search views is still required.
physical phone/TV acceptance for the new Home/Discover/Search views is still required.

## Connect, households and account recovery (develop preview)

The current `develop` line adds account-scoped Movirune Connect remote control,
cross-device playback handoff, household invitations and shared collections,
and password recovery. Android TV has a verified local APK pipeline and
capability-scoped receiver; desktop has remote-control and household settings.
These ecosystem API changes require migrations 012–014 to be deployed by the
operator before clients use them against a live account service. Password
recovery email delivery requires configured SMTP credentials and was validated
only with a mock transport. Physical multi-device acceptance and signed
production packaging remain pending; see
[docs/development/production-progress.md](docs/development/production-progress.md).

### Real iPhone development preview

Owner-supplied captures from December 29, 2026: onboarding, sign-in and catalogue navigation. These demonstrate the shared mobile UI, not a capture of the Android APK, completed mobile playback or an app-store release. Catalogue artwork belongs to its respective rights holders.

<p align="center">
  <a href="docs/screenshots/mobile/onboarding.png"><img src="docs/screenshots/mobile/onboarding.png" width="155" alt="Movirune iPhone — Onboarding"></a>
  <a href="docs/screenshots/mobile/discover.jpg"><img src="docs/screenshots/mobile/discover.jpg" width="155" alt="Movirune iPhone — Discover"></a>
  <a href="docs/screenshots/mobile/series.jpg"><img src="docs/screenshots/mobile/series.jpg" width="155" alt="Movirune iPhone — Series"></a>
  <a href="docs/screenshots/mobile/anime.jpg"><img src="docs/screenshots/mobile/anime.jpg" width="155" alt="Movirune iPhone — Anime"></a>
  <a href="docs/screenshots/mobile/login.png"><img src="docs/screenshots/mobile/login.png" width="155" alt="Movirune iPhone — Sign-in"></a>
</p>

[Mobile capture notes](docs/screenshots/mobile/README.md) · [Platform gallery](https://movirune.sidalikharef.cc/platforms/#mobile-screenshots).


## Table of contents

- [Why Movirune](#why-movirune)
- [Features](#features)
- [Screenshots](#screenshots)
- [Performance](#performance)
- [System requirements](#system-requirements)
- [Platform compatibility](#platform-compatibility)
- [Architecture](#architecture)
- [Installation and downloads](#installation-and-downloads)
- [Build locally](#build-locally)
- [Security and privacy](#security-and-privacy)
- [Open source community](#open-source-community)
- [License and content](#license-and-content)

## Why Movirune

Movirune is built for people who want a modern media app without giving up native playback. It combines a cinematic desktop UI, local library management, account/profile sync, and user-configured provider discovery in one application.

- **Native playback:** libmpv-based playback path instead of bundling a full Chromium media runtime.
- **Desktop-first:** Tauri + Rust native integration with a lightweight web UI.
- **User-controlled sources:** local files and user-configured authorized providers/add-ons; no bundled pirated streams.
- **Privacy-aware:** account service is optional and not a media relay; provider secrets are intended for OS secure storage where supported.
- **Open source:** GPL-3.0-or-later, public development, auditable release process.

Movirune does not claim to be faster than every alternative; comparative claims require reproducible public benchmarks. Measured results are documented in [`docs/performance/`](docs/performance/README.md).

## Features

Implemented/available in current `develop` (feature freeze for v0.1.0 stabilization):

- **Cinematic ambience, Movirune Nights & franchise details:** desktop extracts restrained ambient colors from artwork with caching and safe fallbacks; Home/Discover open a Nights/Surprise Me flow with mood, genre, language, runtime, context, reroll and explicit relax-time permission; movie details show verified TMDB collection release order where available. See [this milestone](docs/development/cinematic-ambient-nights-details.md).
- **Personal Home & Smart Discover V2:** dedicated personalized Home with explainable shelves and recommendation feedback; separate Smart Discover with deterministic mood cards, editorial collections, multi-select smart filters, people discovery and infinite results. See [Intelligent Home & Smart Discover V2](docs/development/intelligent-home-discover-v2.md).
- **Discovery & search:** trending/popular/recent/upcoming movies, series, anime; localized/original-title search with automatic Movies / TV / Anime Series / Anime Movies / Anime Specials / People grouping and exact-match-first ordering; people pages; genre/language/runtime/rating/status/region filters.
- **Title details:** cinematic artwork, cast/crew, seasons/episodes, trailers where available.
- **Watch Now:** dedicated source-selection page with provider/quality/audio/subtitle filters, episode picker, resumable episode selection, and provider-reported vs player-confirmed metadata labels.
- **Native playback:** local files and supported authorized HTTPS progressive/HLS/DASH sources; Linux integrated libmpv (same-window GTK GLArea) with native controls, track/subtitle controls, resume/progress sync; Linux opt-in P2P with explicit consent.
- **Live TV:** user-supplied authorized public HTTPS M3U/M3U8 + optional XMLTV, OS-keyring source URLs, EPG/guide, channel switching/reconnect handling (bounded).
- **Library:** continue watching, watchlist, favorites, history, collections, local folders.
- **Profiles/accounts:** guest mode or optional account, profile avatars, PIN protection, preferences sync, permanent Kids profile with certification filtering/restrictions.
- **Add-ons:** public HTTPS manifest install (including `stremio://` normalized to HTTPS before validation), per-profile enablement, local config/OS credential storage where supported.

Availability depends on platform, configured metadata providers, and authorized user-selected sources. Movie/series metadata does not imply a playable stream.


## Screenshots

Real Movirune desktop alpha captures from the Fedora GNOME application, supplied by the project owner on 20 December 2026. The catalogue uses live metadata; artwork belongs to its respective rights holders. Screenshots are cropped and optimized for documentation, with private profile details and desktop notifications removed.

### Home & Continue Watching

[![Movirune Home with cinematic discovery and episode resume cards](docs/screenshots/current/home.webp)](docs/screenshots/current/home.webp)

### Discover

[![Movirune Discover with new releases and trending titles](docs/screenshots/current/discover.webp)](docs/screenshots/current/discover.webp)

### Intelligent Home, Smart Discover and grouped Search (V2)

Browser production-output captures with controlled metadata fixtures:

- [Home V2](docs/screenshots/intelligent-v2/after-home.png) · [Smart Discover V2](docs/screenshots/intelligent-v2/after-discover.png)
- Search before/after: [Steins;Gate](docs/screenshots/intelligent-v2/after-search-steins-gate.png), [One Piece](docs/screenshots/intelligent-v2/after-search-one-piece.png), [Naruto](docs/screenshots/intelligent-v2/after-search-naruto.png), [Batman](docs/screenshots/intelligent-v2/after-search-batman.png), [The Office](docs/screenshots/intelligent-v2/after-search-the-office.png) — baseline images are linked in the [milestone report](docs/development/intelligent-home-discover-v2.md#screenshots).

### Browse series and anime

| Series catalogue | Anime discovery |
| --- | --- |
| [![Movirune TV series catalogue](docs/screenshots/current/series.webp)](docs/screenshots/current/series.webp) | [![Movirune anime discovery and filters](docs/screenshots/current/anime.webp)](docs/screenshots/current/anime.webp) |

### Accounts & profiles

| Profile selection | Sign in and guest mode |
| --- | --- |
| [![Movirune profile selection with Kids and PIN-protected profiles](docs/screenshots/current/profiles.webp)](docs/screenshots/current/profiles.webp) | [![Movirune sign-in and guest mode](docs/screenshots/current/sign-in.webp)](docs/screenshots/current/sign-in.webp) |

[Capture notes and full-size gallery files](docs/screenshots/current/README.md). Earlier [prototype captures](docs/screenshots) are retained as development history. Integrated player and Live TV documentation captures will be added only after remaining physical acceptance checks; external provider content is not published in documentation.

## Performance

Measured results are published only when reproducible. This pass does **not** fabricate numbers.

| Metric (verified/measured) | Value | Context |
|---|---:|---|
| Fedora Alpha 96 RPM size | 9.6 MiB (9,977,027 bytes) | `movirune-0.1.0-0.alpha.96.d9ae1a4a23a6.fc45.x86_64.rpm`, SHA256 `043e25db...0dc2` |
| Idle process-tree CPU (headless Weston sample) | 6.40% -> 0.00% | Alpha 46 baseline vs optimized sample; not owner GPU session ([details](docs/performance-v3.md)) |
| Idle process-tree PSS (headless Weston sample) | 288.5 MB -> 297.7 MB | Above 150 MB target; WebKit-dominated ([details](docs/performance-v3.md)) |
| Desktop initial JS gzip (historical checkpoints) | 16.7–20.9 KB | See [performance notes](docs/performance.md) |
| TV initial JS gzip (historical) | ~9.6 KB | See [performance notes](docs/performance.md) |
| Website client JS (historical) | 0 bytes | Static Astro output |

Not measured in this pass (must be measured before stable performance claims): cold/warm startup, browsing/playback RAM, 1080p/4K playback CPU/GPU/RAM, hardware decode confirmation, playback startup latency, seek latency, dropped frames, search latency, long-playback/resource growth, Windows/macOS/Wayland NVIDIA physical acceptance.

Full methodology and results: [docs/performance/README.md](docs/performance/README.md), [benchmark methodology](docs/performance/benchmark-methodology.md), [v0.1.0 results](docs/performance/v0.1.0-results.md).

## System requirements

| Area | Minimum (application) | Recommended (4K / heavy playback) |
|---|---|---|
| CPU | x86_64 dual-core | Modern x86_64 quad-core+ |
| RAM | 4 GB | 8–16 GB+ |
| GPU/driver | GPU/driver compatible with OS graphics + WebKitGTK (Linux) / system WebView2 (Windows) | Recent NVIDIA/Intel/AMD driver with working hardware decode path |
| Disk | ~200 MB for app + cache space | Additional space for cache/local media |
| OS | Windows 10/11 x86_64 (build-targeted), Fedora Linux x86_64 (primary alpha) | Same, fully updated |
| Linux runtime deps | `mpv`, `ffmpeg`/`ffprobe`, WebKitGTK 4.1, GTK3, libsecret/`secret-tool`, `zenity` | Plus VA-API/NVDEC-capable driver stack where supported |
| Network | Required for metadata/account/provider features | Stable broadband for high-bitrate remote streams |

Minimum means the app may launch; 4K playback depends on codec, bitrate, GPU decode/driver, display server, and source quality. Hardware decode availability is reported as "not fully verified" until measured per platform.

## Platform compatibility

| Platform | Architecture | Package | Build | Install | Runtime | Native playback | HW accel | Upgrade | Signing |
|---|---|---|---|---|---|---|---|---|---|
| Windows | x86_64 | EXE (NSIS) / MSI | CI workflow configured | Not verified in this environment | Not verified in this environment | Not verified | Not verified | Not verified | Unsigned (SignPath pending) |
| Fedora | x86_64 | RPM | Verified (local Alpha 96) | Package verified locally; owner install path documented | Alpha runtime previously exercised by owner flow; this pass no GUI run | Linux path implemented; full acceptance pending | Not fully verified | `dnf install --allowerasing` supported | Unsigned/checksum only |
| Arch Linux | x86_64 | PKGBUILD / `.pkg.tar.zst` | CI workflow configured | Not verified in this environment | Not verified | Linux path implemented; Arch runtime not verified | Not verified | `pacman -U` expected | Unsigned/checksum only |
| Debian / Ubuntu | x86_64 | DEB | CI workflow configured | Not verified in this environment | Not verified | Linux path implemented; distro runtime not verified | Not verified | `dpkg -i`/`apt` expected | Unsigned/checksum only |
| Compatible Linux distros | x86_64 | AppImage | CI workflow configured | Not verified in this environment | Not verified | Depends on host libs/runtime | Not verified | Replace file | Unsigned/checksum only |

Existing Android phone and Android TV preview clients now include the Home/Discover/Search V2 layouts; their Expo Android bundle exports, TypeScript checks and unit tests pass, but no physical-device or signed APK acceptance is claimed here. VIDAA remains experimental (separate web client preserved unchanged). Not claimed as implemented/validated: macOS, Google TV, Samsung Tizen, LG webOS, iOS/iPadOS, Apple TV, Roku.

## Architecture

```mermaid
flowchart LR
  UI["Desktop UI (Tauri + Preact/TypeScript)"] --> Native["Rust native commands/integration"]
  Native --> Player["libmpv playback engine"]
  Native --> FS["Local files / OS services"]
  Native --> Sources["User-configured authorized providers"]
  Native --> Vault["OS credential storage"]
  UI --> API["Optional Go account API"]
  API --> DB["PostgreSQL"]
  API --> Metadata["Metadata services"]
  Player --> HW["System codecs / optional HW decode"]
```

- **Tauri desktop app:** native shell/windowing, IPC commands, packaging.
- **Rust native integration:** playback lifecycle, local/server/provider transport boundaries, OS integration.
- **Frontend:** Preact/TypeScript UI (React compatibility aliases in build), cinematic desktop interface.
- **Native MPV playback:** libmpv for local/remote playback; Linux integrated GTK GLArea path.
- **Go backend API:** optional accounts/profiles/sync/metadata endpoints.
- **PostgreSQL:** optional account/profile/sync persistence.
- **Local storage:** local app data/cache/config; provider secrets use OS credential storage where supported.
- **Updater:** Tauri updater not enabled by default in this release candidate; signing procedure documented for owner setup.

Why Tauri + native playback: smaller desktop shell than bundling a full Chromium+media runtime, while delegating media decode/playback to system/native libmpv where available.

## Installation and downloads

### Previous verified local alpha (Fedora)

```bash
sudo dnf install --allowerasing /home/sid/projects/opensource/movirune/target/alpha/movirune-0.1.0-0.alpha.96.d9ae1a4a23a6.fc45.x86_64.rpm
sha256sum -c - <<'SUM'
043e25db392fddc42d9302ab0b7255ee0489286894181ebb7e9077472d480dc2  /home/sid/projects/opensource/movirune/target/alpha/movirune-0.1.0-0.alpha.96.d9ae1a4a23a6.fc45.x86_64.rpm
SUM
```

### Release candidate packages (CI-built, unsigned unless stated)

[Download v0.1.0-rc.1 from GitHub Releases](https://github.com/sidalikharef/movirune/releases/tag/v0.1.0-rc.1). Windows EXE/MSI, Fedora RPM and Debian/Ubuntu DEB are attached with SHA-256 checksums. AppImage and Arch builds passed in Actions but are not yet publicly attached. Verify checksums and review release limitations before installation.

| Platform | Install |
|---|---|
| Windows EXE (NSIS) | Download `.exe` from release assets, verify SHA256, then run installer (SmartScreen may warn for unsigned builds). |
| Windows MSI | `msiexec /i Movirune-<version>-x64.msi` (after checksum/signature verification). |
| Fedora RPM | `sudo dnf install --allowerasing ./movirune-<version>.x86_64.rpm` |
| Arch Linux | `makepkg -si` from `packaging/arch/PKGBUILD` (or `sudo pacman -U ./movirune-<version>-x86_64.pkg.tar.zst`) |
| Debian/Ubuntu DEB | `sudo apt install ./movirune_<version>_amd64.deb` |
| AppImage | `chmod +x Movirune-<version>-x86_64.AppImage && ./Movirune-<version>-x86_64.AppImage` |

### Upgrade from Alpha 96

- Fedora: install newer RPM with `--allowerasing`.
- Windows: install newer NSIS/MSI over previous user install after verification.
- DEB/Arch/AppImage: install/replace package file.
- Keep user data; back up profile/app data before major upgrades.

### Uninstall

- Fedora: `sudo dnf remove movirune`
- Debian/Ubuntu: `sudo apt remove movirune`
- Arch: `sudo pacman -R movirune`
- Windows: Settings > Apps > Movirune (or MSI uninstall).
- AppImage: remove the file.

### User data/config locations

- Linux config/data/cache: `$XDG_CONFIG_HOME`/`$XDG_DATA_HOME`/`$XDG_CACHE_HOME` (or `~/.config`, `~/.local/share`, `~/.cache`) under Movirune/Tauri app identifiers.
- Windows: `%APPDATA%` / `%LOCALAPPDATA%` Movirune app directories.
- Exact paths can vary by packaging/runtime; back up before removing.

### Verification

```bash
sha256sum -c SHA256SUMS
# when GPG is configured:
gpg --verify SHA256SUMS.asc SHA256SUMS
# GitHub artifact attestation (for CI-built artifacts):
gh attestation verify <artifact> --repo sidalikharef/movirune
```

Windows Authenticode/SignPath status: **not signed** until owner-approved SignPath credentials/certificates are configured.

### Troubleshooting

- Missing playback deps (Linux): install `mpv ffmpeg webkit2gtk4.1 gtk3 libsecret zenity`.
- Wayland issues: test X11 session/`GDK_BACKEND=x11` for diagnosis.
- Unsigned Windows warning: expected for unsigned alpha/release-candidate builds; verify checksums/provenance.

## Security and privacy

- **Permissions:** local filesystem access for user-selected media, network for configured metadata/providers/account service, OS keyring for secrets where supported.
- **Credentials:** no provider secrets/tokens in source; secrets stored in OS credential storage where supported.
- **Privacy:** see [PRIVACY.md](PRIVACY.md). Account service is optional and not a media relay.
- **Providers:** third-party add-ons/providers are user-configured; Movirune does not host/distribute media content.
- **Security reporting:** see [SECURITY.md](SECURITY.md).
- **Threat model:** [docs/security/threat-model.md](docs/security/threat-model.md).
- **SBOM/checksums/attestations:** [docs/release/checksums-and-sbom.md](docs/release/checksums-and-sbom.md).
- **Signing policy:** [docs/release/code-signing-policy.md](docs/release/code-signing-policy.md).
- **SignPath:** preparation documented; no approval/production signing claimed.

## Open source community

- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Development workflow: [docs/development/workflow.md](docs/development/workflow.md)
- Code of Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Roadmap: [ROADMAP.md](ROADMAP.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Issues: https://github.com/sidalikharef/movirune/issues
- Discussions: https://github.com/sidalikharef/movirune/discussions
- Discord: https://discord.gg/bcdaaJrh5

Pull requests target `develop`, use Conventional Commits, include DCO sign-off (`git commit -s`), and must pass required CI/review.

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
