# Provider, library and playback design

The browser prototype supports opt-in [TVmaze](https://www.tvmaze.com/api) series search. Series data is attributed to TVmaze under CC BY-SA. No artwork, HTML, URLs, credentials or video are returned by the connector. General manifest execution and vault provisioning remain disabled.

GET, PUT and DELETE under /v1/profiles/{profile}/addons/tvmaze read, set and remove a PostgreSQL installation. Every operation checks the account and profile PIN grant. POST to the search subpath sends a submitted query only when enabled. Add-on state is fetched on entry and requires connectivity. Disable blocks new searches. Already started requests can finish.

The API uses one fixed HTTPS destination, validates all IPv4 answers and dials a checked address with TLS hostname validation. No IPv6, redirects, environmental proxy, arbitrary URLs or nested requests. Limits are two connections, 18 searches per fixed minute per process, five seconds, 256 KiB and 20 results. Apply independent network egress controls before hosting. Results have no age filter. The following general architecture remains planned.

## Metadata before streams

Use the shared TypeScript contracts to discover titles, fetch details by opaque ID and enumerate episodes. Localized providers should return language provenance and provider-qualified external identifiers. Keep season, episode and edition identities distinct. Resolve playable sources separately for a movie or selected episode. Show authorized trailers only after an explicit rights check. Never derive a stream URL from an external identifier.

[TMDB's FAQ](https://developer.themoviedb.org/docs/faq) describes noncommercial attribution and separate commercial licensing. Evaluate usage before integration. Require approved artwork, credits logo and notice, locale fallback, permitted cache duration, purge policy and rate limits before enabling any adapter. Keep privileged credentials server-side. Cache by provider, ID, locale, artwork size and authorization scope. Use stale offline results only when permitted, with visible age. Distinguish missing metadata, no rights, throttling, invalid responses and temporary outages. Preserve personal records independently.

## Add-ons

Use the [public manifest specification](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/api/responses/manifest.md) as a compatibility target. Normalize supported catalog, meta, stream and subtitles descriptors into a restricted internal format. The current SDK type is an authoring sketch, not a wire parser. Reject unsupported versions, resource types, redirects outside policy, unknown executable fields and unbounded lists. Do not import a remote account or rely on a proprietary directory.

1. User chooses an origin explicitly. Apply the [network policy](../security/threat-model.md) before the first request and at every redirect, asset and nested resource. Deny embedded credentials, unapproved schemes, private networks and DNS changes. LAN access needs a separate expiring grant for an exact paired destination. Start with a 5 s deadline, 256 KiB manifest, depth 16 and two redirects. Limit decoded bytes and validate MIME, JSON schema, lengths and image dimensions.
2. Preview publisher claims, origin, version, requested capabilities, device compatibility, configuration requirements and data sent. Separate official, community and manual provenance from independently reviewed versions. No badges until a review process exists. Never bundle a source provider by default.
3. Install only after explicit profile authorization. Pin digest and origin. Require new consent for capability expansion or origin change. Support searchable discovery and installed views, categories for libraries, metadata, sources, IPTV, media servers, extensions and subtitles, enable/disable, ordering, update, reset and uninstall. Remove grants and cached data on uninstall.
4. Render only declarative text, boolean, choice, multi-choice, language and quality controls. Validate both client and server. Secret fields write only to vault handles. OAuth requires an approved external browser flow, PKCE, state, exact callback binding and token exchange outside the WebView. Reject arbitrary scripts, privileged IPC, filesystem access and shell access. Probe health only with consent and show redacted errors and last check time. No network request merely because the user viewed a title.

## Library and playback

Start with user-selected local roots and SQLite indexing. Handle rename by stable file identity and fingerprint, detect duplicate editions without silently merging, reconcile missing files on refresh and support manual rematching. Keep paths and network credentials local. Add authorized HTTP, public-domain libraries, LAN folders and IPTV only through reviewed adapters. Evaluate Jellyfin, Plex and Emby separately for API licensing, authentication, user permissions, server discovery, artwork and transcoding rights before shipping.

List only known source fields and the timestamp of capability estimates. A later planner must include resolution, peak bitrate, network budget, subtitle rendering, HDR, hardware decoding and HLS/DASH packaging. Only show Watch after successful source resolution and backend admission. Explain unsupported reasons. Snapshot progress by playable ID before switching, seek on the replacement after readiness, and keep the old position if switching fails.

Expose only controls reported by each backend. Plan play/pause, volume, seek, speed, fullscreen, picture-in-picture, audio and subtitle tracks, caption styling and offset, diagnostics, watched markers and previous/next episode with opt-in autoplay. Desktop keyboard and remote mappings need a focus-aware overlay, explicit Back handling and accessible labels. Keep libmpv in the native adapter and browser video in platform clients.

An optional P2P adapter for authorized files would run outside the account service in an isolated desktop or home-server process. Require per-transfer consent and disclosure of peer-visible IP and upload behavior. Restrict destinations and paths, disable automatic seeding, cap peers, bandwidth, CPU, disk and job duration, and cancel transfers on revocation. Remove partial data after cancellation and on crash recovery. Never run native P2P inside a TV browser or route media through the sync API.
