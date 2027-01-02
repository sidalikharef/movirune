# Movirune v0.2.0 checkpoint

Starting integrated commit: `8f95713`.
Starting deployed backend: `bd65cb1`.
Last verified desktop package before this cycle: alpha.105.

| Milestone | Status | Notes |
| --- | --- | --- |
| Current state recovery | Complete | Verified repository, deployment, artifacts and open PRs. |
| API/OpenAPI/Rust/client contract coverage | Complete | PR #174 merged; manifest + Node/Rust tests, all 52 routes documented. |
| Backend synchronization/deploy | Audited | No API/runtime diff between `bd65cb1` and `8f95713`; deployment unchanged. |
| Android phone parity | Partial | PR #175 merged library/calendar/updates/stats; PR #179 adds AccountSecurity profile/password/device sessions (CI running); physical acceptance pending. |
| Android TV parity | Partial | PR #176 merged remote-first library/calendar/updates/stats; Nights/franchise/player/settings parity pending; physical D-pad acceptance pending. |
| Free registration and QR account management | Existing baseline | Registration implemented; password recovery email delivery remains unconfigured and must not be claimed. |
| Movirune Connect | Pending | Device management foundation shipped in PR #178; authenticated bounded remote-control sessions and handoff remain. |
| Player V2 completion | Partial | Chapters, overrides, auto-next countdown and diagnostics exist; subtitle/error/extra polish remains. |
| Windows native playback | Pending audit | Windows CI is not runtime playback acceptance. |
| Advanced library/collections | Partial | Library V2 and statistics exist; smart collections and multi-select remain. |
| Accurate viewing activity | Complete (backend/desktop) | PR #177 merged and backend deployed `34468b6` with migration 010; desktop recorder, Wrapped V2, verified summary and Privacy controls. Mobile/TV reporting pending. |
| Wrapped V2 | Complete (desktop verified) | PR #177 merged; verified-year cards, active month, streak, genres/languages, top titles and JSON export; legacy years explicitly estimate-only. |
| Calendar/notifications V2 | Partial | Core views/preferences/security notifications exist; agenda/category polish remains. |
| Recommendations V3 / Nights V3 | Pending | Preserve existing feedback persistence and strict filters. |
| Household/shared collections | Pending | Gate on account/library security review. |
| Settings V2 / updates / UI polish | Partial | Privacy activity controls added; full category unification and verified updater remain. |
| Cross-platform packaging/website | Pending | Fedora works; other platform artifacts must be verified, never fabricated. |

## Verification log

- Current live backend: `62da22c`, public `/healthz` and `/readyz` return `{"ok":true}`; migrations 010 and 011 applied.
- Current deployment backup: `backups/daily/movirune-20270102T082950Z.sql.gz`; previous image `34468b6` preserved.
- API audit: 52 route registrations; OpenAPI now covers all 52.
