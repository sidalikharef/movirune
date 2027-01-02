# Roadmap

Phase 0 established governance. Phase 1 covers workspace setup, playback contracts, local inspection, a planner, desktop and TV prototypes, identity and a public site awaiting approval.

| Status | Targets |
| --- | --- |
| Experimental | Fedora desktop shell, VIDAA OS client for Hisense TVs across feasible generations |
| In development | Windows desktop shell |
| Planned | Ubuntu, Debian, Arch and other Linux distributions, macOS Intel and Apple Silicon |
| Planned | Android TV, Google TV, LG webOS, Samsung Tizen, Amazon Fire TV, Apple TV / tvOS |
| Planned subject to feasibility | Roku, other compatible smart TVs and streaming devices |
| Planned | Android phones and tablets, iPhone, iPad, web browsers and PWA |
| Planned | Docker, Linux servers, home media servers and feasible NAS devices |

Tested means a documented result for a specific environment. Supported requires ongoing maintenance. Released requires an actual published build. No target currently has supported or released status. Historical device coverage depends on hardware and firmware.

## Desktop-first focus (current)

New platform expansion is frozen pending explicit owner approval. Preserve existing VIDAA/mobile/web source and contracts, but concentrate development on backend reliability, the Tauri/Rust/React desktop client, continuous owner testing against the live alpha service, Linux and Windows desktop beta readiness and stable desktop release preparation. The optional Go/PostgreSQL backend handles only accounts and synchronization; media transport and artwork remain client-side.

## Cinematic Ambience, Movirune Nights and Franchise Details

Implemented on `feat/cinematic-ambient-nights-details`: desktop ambient artwork palettes and seamless canvas transitions, Movirune Nights / Surprise Me with real metadata constraints and explainable picks, explicit relax-time permission, family content filtering, verified TMDB collection metadata and release-order franchise navigation. See [the milestone report](docs/development/cinematic-ambient-nights-details.md).

## Intelligent Home & Smart Discover V2

Implemented on `feat/intelligent-home-discover-v2`: explanation-based profile ranking in the Go API, profile-isolated feedback persistence, progressive Home shelves, separate Smart Discover exploration with deterministic moods/collections/filters/people/infinite results, automatic grouped Search with exact-match-first ordering, and desktop/Android phone/Android TV UI adaptations with localization and RTL support. Physical Android/TV and live-TMDB acceptance remain required. See [the milestone report](docs/development/intelligent-home-discover-v2.md).

## v0.2.0 ecosystem reliability sprint

Implemented through focused PRs into develop: Android TV reproducible APK pipeline, Movirune Connect remote control foundation with desktop/phone/TV clients, cross-device playback handoff with TV pickup and desktop source pause, household roles/invitations/shared collections with desktop UI, secure password recovery with configurable SMTP and playback reliability regression coverage. Backend migrations 012–014 are merged but await explicit owner-approved deployment; physical device acceptance and final-SHA artifacts remain pending. See [the checkpoint](docs/development/production-progress.md).

## Integration

Each milestone enters `develop` through review. Only the founder may authorize and personally merge a stable promotion from `develop` into `main`. See the [development workflow](docs/development/workflow.md).

## Delivery order

1. Rust core and workspace foundations (initial implementation).
2. Cinematic desktop discovery (offline prototype).
3. TVmaze live series search and an optional TMDB adapter implemented. TMDB live verification, provider crosswalks and localization remain pending.
4. Optional Go accounts and isolated profiles (initial PostgreSQL API implemented; password recovery implemented with configurable SMTP, production delivery pending operator setup).
5. Profile-scoped TVmaze search and restricted community catalogue imports implemented. Private configuration and source resolution remain pending.
6. Indexed local playback supports GTK X11 embedding with a separate Linux player fallback; Windows native mpv playback implemented in CI with physical acceptance pending. Native Wayland embedding remains pending.
7. Incremental profile sync API, device pairing/management, Movirune Connect remote control and cross-device playback handoff implemented; physical multi-device validation pending.
8. VIDAA application and physical device verification.
9. Mobile and additional TV platforms.
10. Self-hosted services, accessibility review and release preparation.

See [engineering backlog](docs/BACKLOG.md) for acceptance criteria. Each stage gets a dedicated feature branch and review.

## Desktop alpha

The [acceptance checklist](docs/development/desktop-alpha.md) covers the experimental Fedora RPM, Linux account restoration, X11 playback and restricted progressive HTTPS sources. Windows installer validation is separate from Windows media integration. Native Wayland rendering, authenticated provider acceptance, extended offline reconciliation and physical GPU validation remain open. See [measurements](docs/performance.md) for current resource gaps.
