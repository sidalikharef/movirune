# Movirune desktop release checklist (Alpha 49)

Status values: Not started · In progress · Implemented · Automated tests passed · Native acceptance passed · Blocked.
A feature is not complete because UI exists; native acceptance requires the packaged Fedora app.

| Area | Requirement | Status | Evidence / remaining work |
|---|---|---|---|
| Add-ons | Manifest review/install from user-selected public HTTPS origins | Implemented; automated tests passed; native acceptance pending | Removed central `COMMUNITY_MANIFESTS` allowlist gate; public HTTPS URL validation, DNS public-IP dialing, no redirects, 5s timeout, 256 KiB cap and JSON Content-Type remain. Go boundary tests pass. Needs real packaged review/install acceptance. |
| Add-ons | Actionable manifest errors | Implemented; automated tests pending | Browser client now reads API error codes; 422/502 errors map to invalid URL, invalid manifest, too large and unreachable messages. Native status-only transport still loses error code text. |
| Add-ons | Configured/secret providers with OS credential storage | Blocked | Backend still rejects enabling `NeedsConfig` manifests; no schema-driven config dialog or OS credential vault wired to provider execution. Existing UI explicitly states configuration is not enabled. |
| Add-ons | Local-first guest installation and provider execution | In progress | Third-party provider storage currently remains profile/account-backed via API. Guest local provider installation/execution and catalogue/search/stream integration are not implemented. |
| Add-ons | Modern compact Add-ons manager | In progress | Heading/tab cleanup started; built-in cards, compact rows, context menus and install dialog still need completion. |
| Posters/shelves | Circular 36px preview-safe quick actions and shelf arrows in section headers | In progress | Circular Lucide actions added, plus/check watchlist icon and violet play. Shelf arrows remain absolute overlay controls; moving them into section headers and ensuring no overlap with quick actions remains. |
| Shelf navigation | Hidden scrollbars, measured smooth group scrolling, boundary hide, RTL, reduced motion | Implemented; automated tests passed; native acceptance pending | ContentShelf unified; horizontal scrollbar CSS hidden; disabled arrows hidden; measured visible-group step; native smooth scrolling except reduced motion. Physical scrolling acceptance pending. |
| Trailers | Native YouTube playback without Error 153 | Blocked / native acceptance pending | Production localhost HTTP origin, origin/widget_referrer parameters, fullscreen and teardown exist; real packaged WebKitGTK playback/audio teardown has not been verified. |
| Library | Watchlist real metadata/posters/no raw IDs | Implemented; automated tests pending; native acceptance pending | Known catalogue summaries cached on add; existing ID-only records resolve with max 3 concurrent detail requests; local metadata cache bounded to 200 entries and isolated by account/profile; unavailable cards offer Retry/Remove. UI never prints raw IDs. Needs packaged persistence test. |
| Library | Search/filter/sort watchlist | Implemented; automated tests pending | Search, type filter and recently-added/title/year sort added using shared PosterCard. |
| Library | Favorites, viewing history, custom collections | Implemented; automated tests pending; native acceptance pending | Added synced favorite/collection kinds with validation, guest local persistence, metadata resolution union, Favorites/History/Collections tabs with PosterCard items, resume/remove/clear, collection create/rename/delete/add/remove and cover from actual items. Native packaged persistence/profile isolation acceptance pending. |
| Library | Local media presentation, toolbar, folders, search/sort/grid/list | Implemented; native acceptance pending | New AppV3 LocalMediaPanel uses native choose file/folder, scan/list/status/progress commands, toolbar search/sort/view, folder chips and card/list layouts. Preserved files; folder removal only unregisters. Separate-window setting still in legacy playback path. |
| Library | Asynchronous folder scanning and actual resume persistence | In progress | Uses native scan status with bounded polling while running; playback invokes native `play_local` and refreshes, but full restart-resume acceptance and progress update verification remain. |
| Settings/About | About portrait, links, credits, build copy | Implemented; native acceptance pending | Local WebP portrait bundled; verified README Discord link; actual diagnostics copied safely; external links use HTTPS anchors. |
| Performance | PR61 idle CPU win and lazy/cached catalogue preserved | Implemented; headless measurement passed; native NVIDIA acceptance pending | Alpha46→optimized headless Weston hello: idle CPU 6.40%→0.00%; PSS 288.5→297.7 MB (target missed). Real NVIDIA desktop measurements remain required. |
| Guest | Guest browse/search/details/person/anime | Implemented; automated tests passed; native acceptance pending | Public TMDB endpoints deployed; guest layout test passes. Guest playable authorized sources, provider config and migration remain. |
| Player | Native local/HTTPS, tracks, subtitles, HLS/DASH | In progress | Existing native player preserved; current milestone uses native local playback panel. Physical acceptance checklist remains. |

## Release blockers

1. Add-on configuration/credential vault and local-first guest provider execution/integration.
2. Native YouTube trailer playback verification.
3. Full Profile/Settings completion and physical native acceptance for new Library Favorites/History/Collections surfaces.
4. Physical packaged Fedora acceptance on Wayland and X11, including NVIDIA performance and player lifecycle.
