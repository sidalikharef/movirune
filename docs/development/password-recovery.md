# Password recovery

Status: implemented and tested with a mock SMTP transport. No production email
delivery was performed or claimed.

## Flow

- `POST /v1/recovery/start` accepts an email and always returns the same
  generic response for existing and unknown accounts. A throttled per-IP and
  per-target limiter bounds abuse.
- A 32-byte random recovery code is generated and only its SHA-256 digest is
  stored in the existing `challenges` table with a 30-minute expiry. A newer
  request replaces the previous code. Requesting unknown accounts creates no
  challenge and sends no mail.
- When transactional email is configured, the code is sent once to the account
  email. The response reports `deliveryAvailable` based only on server
  configuration, never on account existence.
- `POST /v1/recovery/complete` accepts the one-time 43-character code and a
  12–256 character password. Completion atomically consumes the challenge,
  updates the Argon2id password hash, and revokes every account session.
  Reuse, expiry, malformed codes, invalid lengths and concurrent redemption are
  rejected.

## Email delivery configuration

Set these server-side environment variables only (never in Vite/client builds):

- `MOVIRUNE_SMTP_ADDR` — SMTP host:port requiring STARTTLS (loopback testing
  may omit STARTTLS).
- `MOVIRUNE_SMTP_FROM` — validated From address (header injection rejected).
- `MOVIRUNE_SMTP_USERNAME` and `MOVIRUNE_SMTP_PASSWORD` — optional paired
  credentials for `PLAIN` authentication over STARTTLS.

Leaving `MOVIRUNE_SMTP_ADDR`/`FROM` unset disables delivery and reports
`deliveryAvailable:false`; the client states that recovery email is not
configured rather than pretending an email was sent. Tokens, addresses and
SMTP credentials are never logged. A delivery failure removes the generated
challenge and returns the same generic response.

## Clients

Desktop sign-in has a complete request-code → verify-code/new-password flow.
Android phone has the same flow. Android TV displays a pointer to recover on
phone or desktop because entering a 43-character code with a TV remote is poor
accessibility. OpenAPI, route contracts and the Rust native allowlist include
the two public endpoints.

## Validation

- Go integration tests with an in-memory mock mailer cover unknown-account
  non-enumeration, token digest storage, re-request invalidation, expiry,
  single-use replay rejection, password update, revocation of existing
  sessions, old/new password login, SMTP failure cleanup, rate limiting,
  unconfigured delivery reporting and concurrent redemption.
- SMTP configuration parsing tests reject missing/invalid/header-injected
  settings. Real SMTP delivery and production credentials remain an operator
  setup step.
- Desktop registration browser test covers the recovery UI flow; Android and
  Android TV TypeScript checks passed.
