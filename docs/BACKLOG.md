# Engineering backlog

Build and test one vertical slice per branch. Keep protected main and review gates. The offline demo and optional Go API run independently.

| Order | Scope | Exit evidence |
| --- | --- | --- |
| 1 | Workspace and Rust domain | Keep server builds independent of native libraries. Regression-test every conversion decision. |
| 2 | Desktop shell | Offline demo implemented. Run tests/desktop.mjs after building. Next test keyboard focus restoration, reduced motion, large text, storage failure and backend outage. |
| 3 | Metadata | TVmaze search and credential-gated TMDB discovery implemented. Verify TMDB against an authorized account and test image failures. Review licensing for each additional service. Exercise localized search, title/season/episode lookups, identifiers, attribution, cache expiry, offline misses, rate limits and malformed artwork. Add trailers only with rights. |
| 4 | Accounts then profiles | Go authentication, profile ownership and incremental sync are implemented. Plan retention and role separation. Test email verification, password reset, token replay, device revocation, deletion, export, 2FA recovery and cross-account reads and writes. Verify PIN limits and child rules on direct IDs, suggestions and artwork. |
| 5 | Add-on centre | Browser profiles support the built-in TVmaze connector. Validate community imports before network access. Test malicious JSON, private IPs, redirects, DNS rebinding, oversized bodies, credentials in URLs, log redaction and isolation of each profile’s settings. |
| 6 | Playback and library | Linux supports a GTK X11 child surface and separate mpv fallback with restricted JSON IPC. Verify the picker and sound manually, then index approved roots offline. Verify duplicate handling, changes, favorites and deletion. Test actual libmpv playback on Fedora and Windows, track switching, resume and teardown. |
| 7 | Sync and pairing | Simulate simultaneous edits, stale clients, idempotent retries, logout offline, deletion races, expired codes, brute force, unauthorized approval and double redemption. |
| 8 | VIDAA | Test multiple real models, deterministic directional focus, Back restoration, playback controls, safe areas, QR sign-in and profile switching. |
| 9 | Mobile and more TVs | Verify touch targets, safe insets, bottom navigation, screen readers, background lifecycle, secure storage and provider handoff per platform. |
| 10 | Optional servers and releases | Validate self-hosting, isolation, bandwidth quotas, cancellation and cleanup. Audit dependencies, translations, accessibility, packaging, signatures and notices. |

## Experience acceptance

Add Continue Watching and recently imported rows only from actual history and indexed files. Recommendations require explicit opt-in and sufficient per-profile history with a cold-start fallback. Allow row order, visibility and reset. Keep downloads hidden until offline rights and lifecycle are implemented.

Group settings by account, profiles, devices, privacy and security, appearance and language, playback, quality, audio and subtitles, add-ons and libraries, network and streaming server, storage, diagnostics, updates and About. Surface only available controls, label defaults, provide keyboard access and confirm destructive changes. The current build exposes home row visibility and device diagnostics only.
