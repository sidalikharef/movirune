# Android TV account devices and sessions

## Scope

- Add TV API support for `/v1/me`, `/v1/sessions` and session revocation, reusing secure TV refresh-token storage/rotation.
- Add a remote-first Devices & sessions screen under Profile: lists active sessions with current-session badge, reported device name, real last-active/expiry when supplied and Disconnect actions for non-current sessions. Online presence is never invented and platform labels are not treated as verified capabilities.
- Add TV layout routing/back coverage and an API contract test; keep About and Profile navigation behaviour intact.

## Validation

- `cd clients/android-tv && npx tsc --noEmit`
- `cd clients/android-tv && npm test` (29 passed)
- `cd clients/android-tv && npm run export:android`

## Limitations

- No physical TV or emulator D-pad/focus acceptance is available here; visual/focus acceptance remains required.
- Password change, account deletion and profile editing remain desktop/phone-first; QR-only TV account creation/sign-in remains unchanged.
- Movirune Connect remote-control commands are not implemented.
