# Trust boundaries

The probe, Linux local MP4 adapter and optional TVmaze search are active boundaries. See the [playback](../architecture/playback.md) and [provider](../architecture/providers.md) controls. Open authorized regular files under an approved library root, reject symlink escapes and use a trusted PATH. The probe passes a file handle, fixed arguments and a pipe-only protocol list. It discards stderr, caps JSON at 512 KiB and tracks at 128, and kills overdue jobs at ten seconds. Patched codecs, OS isolation, memory/CPU quotas and concurrency limits are required before processing hostile uploads.

Before enabling providers or server requests, require bounded, versioned declarative JSON schemas, explicit permissions and isolation. Never execute manifest code or accept command flags. Parse HTTPS URLs, reject credentials and unapproved ports. Validate all A/AAAA results including mapped IPv4, deny private, loopback, link-local, reserved and metadata destinations, pin the validated address, preserve TLS hostname verification and repeat checks for redirects and nested playlists. Bound redirects, bytes and time. Enforce egress policy independently.

Disable LAN discovery by default. Require explicit pairing, scoped revocable credentials, encrypted transport and per-library authorization. Store secrets in OS key storage. Never log tokens, queries, paths or raw metadata. No mandatory analytics. Report vulnerabilities privately through GitHub.


Linux BitTorrent playback requires explicit per-session opt-in. Requests are limited to validated 40-character info hashes, bounded tracker lists and supported media extensions. Peers and trackers are contacted directly by the client; no torrent or media traffic is relayed by the account service. The native process exposes media to mpv only through a random-token loopback HTTP capability server, bounds connections, request headers, cache size and peer counts, and removes the session cache on stop or cancellation. Remote subtitle files are fetched only over pinned public HTTPS without credentials, redirects or compression, capped at 1 MiB, normalized to validated plain SubRip and installed as private temporary snapshots for the active player. Third-party subtitle content is untrusted data and never supplies mpv options or filesystem paths.


Linux native playback uses an in-process libmpv client with the OpenGL render API. Decoded frames are rendered into a GLArea inside the Tauri/WebKitGTK window and never cross JavaScript, IPC, base64, canvas or screenshot boundaries. The GL surface is revealed only for an active native session; the web view receives pointer and keyboard input for the control overlay. The explicit separate-player-window preference is the only compatibility path that permits an external mpv process/window.

### Android provider playback

Only enabled, compatible stream installations from the authenticated non-Kids profile are queried. Declarative provider responses are bounded to 512 KiB, fetched over pinned HTTPS without redirects or account credentials. The optional configured manifest is restricted to the same provider origin and stored per installation and profile using SecureStore. The native Media3 data source checks the loopback host, port and capability on every request, disables proxies and redirects, and receives no remote authorization headers. Rust validates redirects and pins public HTTPS destinations for the media. Playback falls back to source selection on errors.

Public BitTorrent v1 discovery requires explicit consent for every selection. The DHT sees the hash and network address. Peer connections are limited to discovered public IPv4 addresses. Tracker URLs, LAN discovery, incoming peer listeners and UPnP are disabled. Private metadata, ambiguous multi-video packs, unsupported extensions and over-budget distributions are rejected. Verified bytes use a temporary app-private cache, cleaned on shutdown and at next initialization after a crash.

### Mobile peer transport diagnostic

The separate diagnostic exposes only an original bundled test clip. The seed and receiver are separate BitTorrent sessions restricted to loopback, with DHT, trackers, local discovery and UPnP disabled. A random per-session loopback URL serves verified receiver bytes, not arbitrary external URLs. The player uses bounded range requests and private ephemeral cache; closing/backgrounding tears down the sessions. This test does not change account history or enable external torrent peers. The Linux desktop policy for public peer networking remains unchanged.
