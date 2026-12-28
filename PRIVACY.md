# Privacy Policy

Last updated: 2026-12-23

Movirune is an open-source media application. This policy describes the data handled by the Movirune desktop application and optional Movirune account service.

## Desktop application

- Movirune does not require an account for guest mode.
- Local settings, watch progress, local library metadata, and caches are stored on your device.
- Add-on/provider configuration may be stored locally. Secrets are intended to be stored in the operating system credential store where supported.
- When you use third-party metadata providers or add-ons, your device connects directly to those services as configured. Those services may receive your IP address and request data required to fulfill the request.
- If you enable BitTorrent/P2P playback, your device participates in peer-to-peer networking. Other peers may see your IP address and share data with your client as part of the protocol. Use only authorized content.

## Optional account service

If you choose to sign in to a Movirune account service:

- The service stores account/profile data needed for authentication, profiles, preferences, sync, and configured account features.
- The service is not a media relay. Playback/media requests go directly from the client to the selected source/provider.
- Logs should be limited to operational/security needs and must not contain secrets or media credentials.

## Diagnostics

- Diagnostic exports/copies are user-initiated.
- Diagnostics should be redacted and must not intentionally include passwords, tokens, or provider secrets.

## Data sharing

Movirune does not sell personal data. Data is shared only with services you configure/use (metadata providers, add-ons, account service, update/check endpoints when enabled) or when required by law.

## Security

See `SECURITY.md` for vulnerability reporting and `docs/security/threat-model.md` for security boundaries.

## Changes

This policy may be updated in the repository. Stable releases will reference the applicable version.
