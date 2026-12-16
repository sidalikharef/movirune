<div align="center">
  <img src="assets/branding/movirune.svg" alt="Movirune logo" width="420"/>

  <h1>Movirune</h1>
  <p><strong>Stream freely. Watch anywhere.</strong></p>
  <p>Open-source media player and streaming ecosystem for smart TVs, desktop, mobile and the web. Powered by Rust.</p>

  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-6366f1" alt="GPL-3.0-or-later"/></a>
  <a href="https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml"><img src="https://github.com/sidalikharef/movirune/actions/workflows/foundation.yml/badge.svg" alt="Foundation CI"/></a>
  <img src="https://img.shields.io/badge/status-early%20development-orange" alt="Early development"/>
  <a href="https://github.com/sidalikharef/movirune/stargazers"><img src="https://img.shields.io/github/stars/sidalikharef/movirune" alt="GitHub stars"/></a>

  <p><a href="#platform-roadmap">Platforms</a> · <a href="#vision">Vision</a> · <a href="#contribute">Contribute</a> · <a href="https://github.com/sidalikharef/movirune/discussions">Discussions</a></p>
</div>

## One media ecosystem, every screen

Movirune aims to make authorized media accessible across devices without locking users into one operating system or hardware vendor. We are building a community-driven alternative for people who value reliable playback, extensibility, self-hosting and privacy.

> **Development status:** Early development. No downloadable application, verified playback support or marketplace approval is available yet. The platform list below describes goals, not existing compatibility.

## Platform roadmap

| Platform | Target devices / operating systems | Status |
| --- | --- | --- |
| VIDAA | Hisense and other VIDAA smart TVs, across feasible OS generations | Priority target |
| Desktop Linux | Fedora, Ubuntu, Debian, Arch and other distributions | Priority target |
| Windows | Supported Windows desktop versions | Priority target |
| Web | Modern desktop and mobile browsers | Priority target |
| Android TV / Google TV | Compatible TVs, streaming boxes and sticks | Planned |
| LG webOS | Compatible LG smart TVs | Planned |
| Samsung Tizen | Compatible Samsung smart TVs | Planned |
| macOS | Apple Silicon and Intel where feasible | Planned |
| Android | Phones and tablets | Planned |
| iOS / iPadOS | iPhone and iPad | Planned |
| Apple tvOS | Apple TV | Planned |
| Amazon Fire TV | Compatible Fire OS devices | Planned |
| Roku | Compatible Roku devices | Exploratory |
| Self-hosted server | Linux, containers and home media servers | Planned |

Our goal is broad device and OS-generation coverage. Older devices will need individual testing; hardware capabilities, platform policies and store approvals may limit support.

## Vision

- Reliable media playback with capability detection, direct play, remuxing and optional transcoding.
- Native desktop playback and remote-friendly smart TV interfaces.
- Movie and TV series discovery, personal libraries, watch history and subtitles.
- Extensible community add-ons for authorized streams and metadata.
- Optional self-hosted streaming server and local network device discovery.
- Local-first preferences, accessibility, multilingual interfaces and privacy by default.

All features above are planned until implementation and testing are documented.

## Engineering direction

Rust core and streaming services; Tauri and React for desktop; lightweight HTML5 clients for compatible smart TVs; platform-specific adapters for other devices. Proposed media tooling includes libmpv, FFmpeg and FFprobe. Mobile and additional TV platform stacks will be evaluated against their SDK and distribution requirements.

See the [architecture](docs/architecture.md) and [roadmap](ROADMAP.md).

## Getting started

There are no installers yet. Developers can inspect the foundation:

```bash
git clone https://github.com/sidalikharef/movirune.git
cd movirune
```

Follow the roadmap for implementation progress. Build instructions will be added alongside working application code.

## Contribute

We welcome Rust, TypeScript, React, mobile, smart TV and media engineering contributors, as well as designers, translators, testers and documentation writers.

Useful first contributions include device compatibility research, remote-control navigation, playback test fixtures using authorized media, accessibility, localization and platform SDK research.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md) and our [Code of Conduct](CODE_OF_CONDUCT.md).
2. Browse [issues](https://github.com/sidalikharef/movirune/issues) or start a [discussion](https://github.com/sidalikharef/movirune/discussions).
3. Fork the repository, create a feature branch and submit a pull request with validation results.
4. Report security issues privately using [SECURITY.md](SECURITY.md).

TV owners can help by reporting their model, OS version and reproducible playback behavior. Never include credentials or private stream URLs.

Not ready to code? Star the repository, share the project, or help test supported devices as builds become available.

## License and independence

Movirune is licensed under [GPL-3.0-or-later](LICENSE). Third-party components retain their respective licenses. See [NOTICE](NOTICE) and [AUTHORS](AUTHORS.md).

Movirune does not supply movies, television channels or subscriptions and is intended for media users are authorized to access. It is an independent project, not affiliated with Stremio, VIDAA, Google, Samsung, LG, Apple or other platform vendors.

---

Founded by [Sid-Ali Kharef](https://github.com/sidalikharef). Built with the community.
