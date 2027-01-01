# TV device sign-in (first-party account service)

The public verification URL is deliberately pinned to
`https://movirune-server.sidalikharef.cc/device`. Deploy API code and additive migration
007 before testing TV pairing on this origin. No deployment is part of this PR.

1. TV starts the challenge with its local device label; keep the 256-bit
   device token in memory only. Encode only verificationUriComplete in the QR.
2. Phone scans the QR (or types verificationUri + userCode). User checks the
   displayed TV code, types full account credentials, and explicitly approves.
   Existing password/registration policy applies: no email verification/OTP
   service currently exists in the account API, and this flow does not mark
   an account verified or bypass any additional account requirement.
3. TV polls according to interval (5–30 seconds), stops at expiry/cancellation,
   and only persists ordinary returned account refresh credentials via existing
   secure storage. Do not expose raw codes or credentials in logs.
4. On approval, normal account session creation and profile/PIN selection;
   no existing profile access is inherited. A password change between phone
   approval and redemption invalidates the grant. Lost successful HTTP
   response requires new code; no replay of issued tokens.

Security: 40-bit public code (eight uniformly sampled symbols); 256-bit device
secret, both SHA-256 digests stored. Rate limits by trusted client IP and
global start/approval caps, eight attempts per code, 3000-row maximum active
allocation (transaction-locked prune/count/insert). Polling early increases
interval. Single redemption atomically deletes grant and issues sessions +
refresh token. Revocable standard sessions. Strict first-party form Origin,
no ambient cookies, scripts, redirects, external assets, or profile PIN
authorization; anti-phishing warning requires matching the TV screen. Account
password policy is identical to current API; profile (including Kids)
credentials are never accepted in place of account credentials. Unknown
pairing and credential errors are generic. Deliberately no custom-supplied
verification origin; use the official backend for real phone/TV testing.

## Acceptance (disposable database only)
Run normal Go formatting/vet/tests/race and API validation; targeted:
`cd apps/api && TEST_DATABASE_URL='postgres://...disposable...' go test -race ./internal/httpapi -run 'TestDevice' -count=1`.
Integration test exercises real DB migration, registration/approval, cooldown,
pending, competing polls, single redeem, account identity, no inherited
profile access, cancel, expiry, wrong password, and password-change
invalidation. Unit tests cover code/secret and browser form/Origin controls.
Production smoke only after founder-controlled deployment: open official
verification page on own phone, scan TV QR, authenticate test account, verify
profile/PIN screen and revoke test device in sessions. No live user credentials,
OTP, or physical-TV acceptance included in this change.


## Free account registration update

The `/device` phone page now includes a display name field and required Terms of Service / Privacy Policy acceptance when creating an account. Registration creates the initial adult profile plus the mandatory Kids profile. The TV welcome screen exposes separate QR entry points for existing-account sign-in and free-account creation; password sign-in remains an explicit fallback for existing users only. See [free account registration](free-account-registration.md).
