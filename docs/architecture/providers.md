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

## TMDB development adapter

The optional browser route uses a server-only read token and the fixed api.themoviedb.org v3 API. See [authentication](https://developer.themoviedb.org/docs/authentication-application), [images](https://developer.themoviedb.org/docs/image-basics) and [terms and attribution](https://developer.themoviedb.org/docs/faq). This product uses the TMDB API but is not endorsed or certified by TMDB. Verify rights and attribution for the specific use before enabling public access. The browser fetches validated poster and backdrop paths directly from image.tmdb.org. It loads the TMDB credit logo from www.themoviedb.org. Neither receives Movirune session credentials. These requests expose the browser IP address to TMDB.

POST /v1/profiles/{profile}/discovery requires a current session, profile ownership and any PIN grant. The API ignores remote URLs in responses, rejects redirects, validates public IPv4 addresses before dialing, caps decoded responses at 1 MiB and requests at five seconds. A process allows 180 lookups per minute and 60 per account. Public list and detail responses share a cache capped at 24 entries for three minutes. Search terms and season payloads stay out of that cache. The browser cancels obsolete requests and loads shelves when visible. Browser image eviction remains browser-managed.

The movie and TV namespaces use tmdb:movie:N and tmdb:tv:N. Each page deduplicates by that identifier. TVmaze remains a separate explicit search tool. No fuzzy merging across providers. Results are limited to 20 per page and 250 episodes per season. For text searches, filters apply within the retrieved page. Recently released movies use the now-playing feed. Viewing details keeps ten recent selections in component memory. Saved items sync as identifiers and resolve on demand. No playable source is inferred. No child-safe filtering guarantee.

Automated tests use controlled TMDB responses. Do not run tests/accounts.mjs against a real account database or a configured TMDB token. The suite verifies the missing-token state first.

## Restricted community catalogue preview

The operator can set `COMMUNITY_MANIFESTS` to a space-separated list of individually reviewed public URLs of the form `https://catalog.example/manifest.json` in the API environment. No origins are approved by default. Restart the API after changes. Use only public, authorized, age-appropriate catalogues. There is no classification filter on these titles.

In browser Add-ons, review the URL and install for the unlocked profile. Up to 16 installations are stored per profile. Installation fetches again, checks identity and starts disabled. Inspect the saved declarations before enabling. Refresh checks the manifest and disables it again on success. Removing a URL from the allowlist prevents future requests even for enabled entries.

Only the basic movie and series catalog endpoint runs on explicit selection. It sends the declared type and catalogue ID without profile details. Responses expose at most 100 names, types and IDs. No provider images, links, HTML or scripts are loaded. The five-second HTTPS client pins a validated public IPv4 address and rejects redirects. Three shared request slots, per-account throttling and a 256 KiB decoded body limit bound resource use.

Meta, stream and subtitle declarations are informational. Configuration-required manifests cannot be enabled. Credential storage, guest installation, pagination, LAN access and playback remain pending. Tests use an in-process provider fixture with real PostgreSQL.## Provider manifest v2 declarations

Community manifests may declare `manifestVersion` 1 or 2, optional `author`, an approved public HTTPS `homepage`, bounded `permissions` (`metadata.read`, `catalog.read`, `stream.read`, `subtitles.read`), `platforms` (desktop, TV and web identifiers), and a bounded `configSchema` of text, URL, number, boolean, select, multiselect or secret fields. The preview API returns only the schema declarations and never values. Unknown permissions, platforms, field types, duplicate keys, invalid select options, unsafe homepages, oversized manifests and unsupported versions are rejected fail-closed. Providers remain declarative and cannot execute JavaScript, native commands, filesystem access or arbitrary backend network requests. Configuration-required manifests remain disabled until a credential vault and explicit profile configuration flow are implemented.


## Client-side provider execution and configuration (Alpha 56)

Current desktop builds can install public HTTPS declarative manifests locally for guests and per account for signed-in users. Account installations are shared across profiles; enablement is stored per profile. Guest installations, non-secret configuration (`configSchema` values) and enabled state persist locally. Secret configuration fields are stored only in the operating-system credential service through native commands; they are never sent to the Movirune account API, synchronization entries, diagnostics or frontend storage.

Configured provider values are appended as query parameters to declared `/catalog/...`, `/stream/...` and `/subtitles/...` resource requests. The native helper validates HTTPS, public-IP DNS resolution with address pinning, port 443, no credentials/fragments, no redirects, a 5 s timeout and a 512 KiB JSON response limit. Resource payloads are parsed defensively and media URLs must be HTTPS on public non-local hosts before native playback is offered. Configuration requirements are enforced before enabling; installed providers remain disabled until explicitly enabled on a profile. Add-on configuration-required manifests may now be enabled by the backend after client-side configuration validation, while resource execution remains client-side in the packaged desktop app.

This contract is intentionally declarative and restricted: manifests cannot execute JavaScript, access the filesystem, invoke privileged commands or make arbitrary server-side requests. Availability versus playback transport compatibility is determined separately during source resolution.
