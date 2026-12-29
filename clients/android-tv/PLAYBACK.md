# Native playback update

The standalone TV app (ARMv7, ARM64 and x86-64) uses the existing mobile transport module with
bounded public HTTPS, adaptive and authorized peer-media support. It requires
native libraries from `npm run native:android`. Provider selection follows
the installed account configuration; playback still depends on provider
availability, source entitlement, TV codecs and ABI. The older exact-origin
MP4 path described below is a fallback, not the default for native builds.

# Android TV source discovery and protected playback

The TV now queries the existing authenticated profile's enabled provider
catalogue when Watch Now is selected even when no TV media origin is configured.
It asks the existing /v1/profiles/{id}/community API for at most the title's
IMDb and TMDB identifiers; no direct calls to raw provider manifests or
provider configuration on the TV. An enabled provider name is not a stream.
The account API can return direct HTTPS candidates or information-only records,
and may omit inaccessible, unconfigured, or unsupported provider replies.
No results is different from a source that is blocked for this TV.

For the **local test** choose Play original local test clip in the profile
menu. This plays the genuine bundled silent clip with Expo Video and does not
touch any third-party source, network, or history.

Eligible remote media must be a direct progressive HTTPS MP4 on the exact
operator-approved origin compiled into EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN.
This is an operator deployment policy, not an add-on setting on the TV. No
query credentials, userinfo, arbitrary ports, IP literals, private IPv4
addresses, redirects, playlists/manifest resources, torrent, DRM, custom
provider headers or external-proxy sources are supported. The dedicated
Android Media3 module enforces the exact address, disables proxies, redirects,
cookies and authentication, and resolves only checked public IPv4 addresses
directly in the HTTP client's DNS callback. This preview requires an
owner-approved public IPv4-capable HTTPS media service with valid certificates,
direct MP4, video/mp4 or application/octet-stream MIME and byte-range support.
IPv6-only sources are intentionally unsupported. The application does not
relay or host source content.

Because the protected player is a native Expo module, **rebuild and reinstall
the Android TV APK** (Metro refresh alone cannot add the module):

    cd clients/android-tv
    npm ci
    cp -n .env.example .env
    # Existing account origin stays unchanged. Only the operator may set a
    # verified media origin serving content they have permission to distribute.
    npm run prebuild:android
    npm run android -- --device

No new source/add-on installation on the TV is required. A provider that only
returns torrent identifiers or unsupported metadata is not a playable TV
stream. The local diagnostic works independently of that provider. Source
catalogue and authorization tests use synthetic responses. Real device
hardware/decoder, TLS, redirect or network acceptance and APK build require
owner testing; no third-party source or media was requested for validation.
