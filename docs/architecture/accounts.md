# Optional accounts and incremental sync

See [OpenAPI](../../apps/api/openapi.yaml), [schema](../../apps/api/internal/db/migrations/001_accounts.sql) and [local startup](../development/api.md). The Go API is independent from guest discovery.

## Implemented

Registration creates an unverified account and a device session. Argon2id uses 32 MiB, three passes, one lane and a random 16-byte salt. At most two derivations run concurrently. Passwords are 12–256 bytes. Changing a password checks the existing password and revokes every session. Account enumeration via registration conflicts remains a public-launch consideration.

Send opaque access tokens as Authorization Bearer headers. They expire after ten minutes. Session lifetime is 30 days. Refresh atomically replaces both tokens. Only SHA-256 digests are stored. Previously spent refresh tokens revoke the entire associated session on replay. Serialize refresh per device. A lost refresh response requires a new login. Session listing and revocation are account-scoped. Logs contain request IDs, route patterns and latency, never headers, bodies or query strings.

Profiles belong to accounts. PIN unlock grants a single session 30 minutes on one profile. Updates and deletion check ownership and grants. Changing the PIN invalidates all grants. Name, avatar key and age ceiling are stored. Age is preference data, not enforced child filtering. No personal media associations are exposed. Add-on vault storage uses AES-256-GCM with externally supplied versioned keys and account/profile/add-on binding. No key provisioning, third-party code execution or public vault API is enabled. The built-in TVmaze connector has separate non-secret installation state.

## Conflict protocol

Use GET /v1/profiles/{profile}/sync?after=0 for the initial view and persist the returned cursor with each page. Repeat while more is true. Pages contain at most 50 current records, ordered by increasing per-profile revision. A null value marks deletion. Filtered collections omit tombstones. History is the latest checkpoint per movie or episode, not an append-only viewing ledger. Position and duration use seconds. A completed record leaves Continue Watching.

POST to the same sync path with up to 32 changes and 64 KiB total. Use opaque item IDs, including an episode-specific ID plus optional series ID. Preferences use item home. The base is the last observed revision of that key, zero for an unseen key. Each request takes the profile row lock. The first committed change wins. Identical retries return original revisions. A stale base or reuse of a key for different content rejects the whole transaction with 409. Pull and resolve before writing again. Never advance a download cursor from a write acknowledgment. A deliberate rewind is valid against the current base. Retain receipts and tombstones until profile deletion in this foundation. Define compaction and full-resnapshot expiry before public scale.

```json
{"changes":[{"key":"unique-id-1","kind":"watchlist","item":"movie-42","base":0},{"key":"unique-id-2","kind":"progress","item":"episode-8","series":"series-1","position":120,"duration":1800,"base":0}]}
```

## Pending boundaries

Email challenges have schema only. No email delivery, recovery endpoints, second factors, account export/deletion, device pairing or provider credential provisioning. A future TV pairing flow must use a short-lived, single-use code, a separate device proof and an authenticated confirmation. Keep passwords and reusable tokens out of QR codes. Plan expiring outbox receipts, session cleanup, backup erasure and security audit retention before production.

A future same-origin browser session can use Secure HttpOnly SameSite cookies with CSRF tokens and origin enforcement. The current bearer transport has no implicit cookies. Use TLS outside isolated loopback development. Native persistent sign-in requires Secret Service, Keychain or Credential Manager and must fail closed when unavailable.

## Browser prototype

The desktop frontend in a browser keeps bearer credentials in memory through a single refresh operation at a time. Reload requires login. Sign out while connected to revoke the server session. Closing the tab or losing connectivity cannot revoke it. Select a profile to authorize a cached snapshot and fetch changes. The local IndexedDB key includes API origin, account and profile. Confirmed sign-out and successful password change remove all snapshots and unsent edits for this account and origin in IndexedDB. Guest data stays. Close other tabs first because concurrent tabs can recreate data. Closing a tab alone retains snapshots. Anyone with browser storage access can read them. Clear site data if cleanup fails. PIN enforcement applies at the server.

The queue accepts 128 edits with one outstanding change per item and kind. It retries on profile selection, reconnect or manual sync. Resolve conflicts by confirming discard of pending edits and downloading the server state before editing again. Use one tab per profile for now. Cross-tab coordination, selective conflict resolution and automatic eviction are pending. Continue Watching displays server checkpoints, can resume TMDB items in live discovery, and can delete history. The fictional catalogue never generates playback data.

## Profile and password management

In the browser, Profiles → Manage opens only for the selected profile. Saving a display name preserves the existing avatar and age value. Leaving the PIN empty keeps the existing PIN. Removing it requires an explicit checkbox and confirmation. Changing it invalidates prior grants. Select the profile again after saving.

Deletion requires confirmation and removes the authorized profile and its dependent server records. The current tab stops its sync queue, waits for outstanding work and deletes that profile's local snapshot, including unsent edits. Guest data and other profiles stay in place. Other devices and browser tabs may retain old caches. A failed local cleanup displays a warning. Profile deletion does not delete the account.

Account security checks the current password, requires matching new entries and confirms global sign-out. Successful changes revoke all sessions and clear the browser's in-memory credentials. An expired access token during this operation requires signing in again. No password reset by email is available.
