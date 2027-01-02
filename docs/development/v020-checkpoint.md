# Movirune v0.2.0 checkpoint

Starting integrated commit: `8f95713`.
Starting deployed backend: `bd65cb1`.
Last verified desktop package before this cycle: alpha.105.

| Milestone | Status | Notes |
| --- | --- | --- |
| Current state recovery | Complete | Verified repository, deployment, artifacts and open PRs. |
| API/OpenAPI/Rust/client contract coverage | Complete | PR #174 merged; manifest + Node/Rust tests, all 52 routes documented. |
| Backend synchronization/deploy | Audited | No API/runtime diff between `bd65cb1` and `8f95713`; deployment unchanged. |
| Android phone parity | PR #175 open | Library secondary destinations, calendar, updates, statistics; physical acceptance pending. |
| Android TV parity | PR #176 open | Remote-first library, calendar, updates, statistics; physical D-pad acceptance pending. |
| Free registration and QR account management | Existing baseline | Registration implemented; password recovery email delivery remains unconfigured and must not be claimed. |
| Movirune Connect | Pending | No fake presence; requires authenticated bounded control design. |
| Player V2 completion | Partial | Chapters, overrides, auto-next countdown and diagnostics exist; subtitle/error/extra polish remains. |
| Windows native playback | Pending audit | Windows CI is not runtime playback acceptance. |
| Advanced library/collections | Partial | Library V2 and statistics exist; smart collections and multi-select remain. |
| Accurate viewing activity | In progress | Migration 010 + bounded monotonic activity API, desktop recorder, verified summary and Privacy controls; mobile/TV reporting pending. |
| Wrapped V2 | In progress | Verified-year Wrapped cards, active month, streak, verified genres/languages and JSON export in PR #177; legacy years remain explicitly estimate-only. |
| Calendar/notifications V2 | Partial | Core views/preferences/security notifications exist; agenda/category polish remains. |
| Recommendations V3 / Nights V3 | Pending | Preserve existing feedback persistence and strict filters. |
| Household/shared collections | Pending | Gate on account/library security review. |
| Settings V2 / updates / UI polish | Partial | Privacy activity controls added; full category unification and verified updater remain. |
| Cross-platform packaging/website | Pending | Fedora works; other platform artifacts must be verified, never fabricated. |

## Verification log

- Current live backend: `bd65cb1`, public `/healthz` and `/readyz` return `{"ok":true}`.
- Current deployment backup: `backups/daily/movirune-20270102T031501Z.sql.gz`.
- API audit: 52 route registrations; OpenAPI now covers all 52.
