# Unified P2P playback preference

## Behavior

- Removed the large BitTorrent confirmation modal from desktop Watch Now.
  When a compatible P2P source is present and the device preference is off, a
  compact inline preference strip explains direct peer connections, IP exposure,
  uploads and local caching once, with a single **Enable P2P playback** action.
- Desktop preference is persisted through the native `p2p_streaming_set`
  backend (also editable/revocable in Settings > Streaming) or localStorage in
  browser previews. Existing valid consent is reused; no repeated prompt.
- Android phone and Android TV persist the preference in profile-scoped secure
  storage, expose a concise enable/disable control in About, and show the same
  compact inline preference on Source screens when P2P is off.
- Selecting P2P while disabled enables the preference only; once enabled,
  subsequent compatible P2P sources start immediately without another modal.
- No peer connections start while browsing or merely opening the app.

## Security and limits

- Existing authorized-media, Kids restrictions, cache budgets, cleanup and
  provider isolation remain intact. Revocation removes the remembered consent.
- Preference contract fields: enabled state, consent version (`accepted-v1`
  mobile; native config booleans desktop), cache budget/cleanup/bandwidth.
- Physical confirmation of phone/TV UX and Windows playback remains separate.
