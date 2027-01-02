# Android account, profile and device security

## Scope

- Add Android API support for `/v1/me`, session listing/revocation, profile create/update, password change and account deletion, clearing local refresh credentials after password change or account deletion.
- Add an Account → Profile, password & devices screen:
  - edit current profile display name, avatar from the bundled gallery, and optional 4-digit PIN / remove PIN;
  - change password with 12-character minimum, confirmation and explicit all-session revocation notice;
  - delete account only with password plus typed `DELETE` confirmation;
  - list active devices with current-device badge, real last-active/expiry when supplied, and revoke non-current sessions.
- Keep secure token storage/rotation unchanged; no passwords or tokens are stored in plain application state.

## Validation

- `cd clients/android && npx tsc --noEmit`
- `cd clients/android && npm test` (41 passed including account API contract test)
- `cd clients/android && npm run export:android`

## Limitations

- Password recovery via email remains unavailable because secure mail delivery is not configured; the login screen states this honestly.
- Device rename on phone waits for the backend session-rename route deployment and can follow in a later parity update.
- No physical Android device acceptance or screenshots are claimed here.
