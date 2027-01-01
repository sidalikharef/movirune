# Free Account Registration and Account Security

Branch: `feat/free-account-registration` from `develop` (`af1fbb2`). Movirune remains completely free and open source: no subscription plans, payments, premium tier or fake upgrade path were added.

## Backend and shared contracts

- `POST /v1/register` now requires a display name (`name`, 1–80 printable characters) and explicit terms acceptance (`acceptTerms: true`) in addition to the existing email/password validation. Invalid input returns structured `400 invalid_input`.
- Registration uses the existing Argon2id password hashing, lowercased/trimmed unique email identity, rate limits and concurrency slots. Duplicate email remains `409 conflict`.
- Successful registration creates the mandatory Kids profile and an initial adult profile using the supplied display name, so the app can guide the user through avatar and optional taste preferences without extra profile-creation friction.
- `DELETE /v1/account` requires the current password and `confirm: "DELETE"`, then cascades deletion of the account, profiles, sessions, add-ons, synced entries and pairing rows. Missing/wrong password returns `401`; malformed confirmation returns `400`.
- Password change continues to revoke all sessions. Session listing/revocation already supports per-device management; desktop now also offers “Sign out all other devices”.
- OpenAPI documents the registration fields and account deletion operation.
- Email verification and password recovery are either configured securely or clearly reported unavailable. This alpha has no SMTP delivery adapter, so the UI explicitly states that email verification and password recovery are not configured; no insecure reset or verification fallback was added.

## Desktop

- The auth screen now has clear Sign in and Create free account modes, including:
  - display name, email, password and confirm password;
  - show/hide password and a visible 12–256 character requirement;
  - required Terms of Service and Privacy Policy acceptance with links to the official website pages;
  - accessible validation alerts for invalid email, missing name, short/mismatched passwords and unaccepted terms;
  - explicit “Forgot password?” message explaining the alpha limitation;
  - explicit email-verification limitation note;
  - existing guest mode and secure-store remembered session preserved.
- Successful registration opens a focused onboarding step: choose an avatar, optional favorite genres and optional preferred languages; choices are saved to the initial profile (avatar edit plus profile-scoped preference sync) and Home opens immediately. “Skip for now” is available and does not block access.
- Account settings now include password-confirmed permanent account deletion with type-`DELETE` confirmation, clear warnings, and local profile cache cleanup. Sessions can be revoked individually or all other devices at once.
- All new labels and validation messages are added to English, French and Arabic catalogs.

## Android phone

- `Client.register` posts the same free-account contract (`name`, `acceptTerms: true`, device label) through the existing secure token flow: refresh tokens are remembered only in origin-scoped SecureStore, passwords are never stored, and Kids profiles disable remembering.
- The login screen now supports both Sign in and Create free account modes with display name, email, password/confirm, show/hide, required terms acceptance, keyboard traversal, password-manager autocomplete hints, validation alerts and legal links.
- Successful registration creates the account and returns to profile selection, including the initial display-name profile and mandatory Kids profile.
- Current limitation: mobile avatar/genre/language onboarding and account deletion/password management remain desktop-first; no insecure shortcut was added.

## Android TV: QR-only registration

- The TV welcome screen offers both **Sign in with phone** and **Create free account**, each starting the existing first-party short-lived QR pairing session. Existing registered users retain the explicit password sign-in fallback; new-account registration does not require typing email or password on the TV.
- The QR flow still contains no passwords, access/refresh tokens, provider credentials or device secrets: only the production verification URI and one-time code are encoded, validated by `clients/android-tv/src/pairing.ts`.
- The first-party `/device` phone page now includes a display name field and Terms of Service/Privacy Policy acceptance for new accounts, plus visible links to the official website legal pages. Existing-account approval remains password-only and generic on failures.
- Registration creates the initial adult profile and mandatory Kids profile; the TV then opens profile selection and personalized Home.
- Pairing expiration, refresh, cancel, pending/approved/expired states, replay protection, polling limits and Safari exact-Origin/Referer handling remain enforced and covered by backend tests.

## Validation

- Go: `gofmt`, `go vet`, unit tests, disposable PostgreSQL `go test -race -count=1 ./...` (including registration consent, initial profile creation, account deletion, QR approval/replay/expiry/cancel) — passed.
- OpenAPI parsed successfully.
- Root: `pnpm lint`, `pnpm typecheck`, `pnpm test` (65 passed).
- Desktop production build; `production-build`, `desktop-registration` (registration validation, terms, onboarding avatar/genres/languages sync, account deletion confirmation), `desktop-discovery-v2`, `desktop-nights-details`, `desktop-search-motion`, `posters`, `v3-layout`, `desktop`, `cinematic` — passed.
- Real Go API + fixture browser `tests/accounts.mjs` against disposable PostgreSQL (`docker compose` isolated project): registration, profile creation, PIN, deletion, cache removal, password change, guest import and re-login — passed.
- Rust: `cargo fmt`, account unit tests (native route allowlist including `DELETE account`, registration payloads updated) — passed.
- Android phone: `npm run typecheck`, `npm test` (37 passed including registration contract test), `npm run export:android` — passed.
- Android TV: `npm run typecheck`, `npm test` (25 passed), `npm run export:android` — passed.
- Not run: physical Android phone/TV acceptance, physical Fedora/Windows acceptance, real Safari/Firefox/Chrome mobile camera scan, and live production account creation during this validation (disposable DB only).

## Screenshots

- [Desktop free account registration](../screenshots/free-registration/desktop-register.png)
- [Desktop first-run onboarding](../screenshots/free-registration/desktop-onboarding.png)
