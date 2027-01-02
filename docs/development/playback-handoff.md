# Cross-device playback handoff

Status: backend, Android TV target receiver/source picker and desktop source
auto-pause polling implemented and verified with automated tests. Physical
phone/TV interaction remains owner acceptance.

## Protocol

Migration `014_handoff.sql` stores a bounded 60-second handoff request between
two sessions of the same account. Only playback intent is transferred:

- validated media item identifier and media type (`movie`, `series` or
  `episode`);
- bounded season/episode numbers for episodes;
- confirmed playback position and optional duration;
- target profile identifier;
- optional bounded preferences (audio/subtitle language, track ids, playback
  rate).

Source URLs, provider credentials, titles/artwork and arbitrary fields are not
accepted by the strict JSON decoder. The initiator/source/target sessions must
belong to the authenticated account, be unrevoked and unexpired. The source
must have fresh presence and be playing the exact item at a position within
120 seconds of the confirmed intent. The target must be online and advertise
the `handoff` capability. Kids/restricted source profiles are rejected.

## Lifecycle

1. Source device and target device publish Connect presence (with
   `capabilities.handoff=true` for an eligible target).
2. A client creates a pending handoff with a client UUID for idempotency.
   Duplicate identical submissions return the same request; conflicting reuse
   returns `409`.
3. Target polls its incoming handoffs, may unlock a PIN-protected profile,
   accepts or rejects explicitly, and may report failure with a bounded reason
   code. Accept requires a fresh profile unlock when the profile is locked.
4. Target resolves its own authorized source and starts playback. Only after
   the first frame does it call `/started` with the checkpoint revision it
   used. Duplicate started calls are idempotent.
5. Source polls outgoing statuses and pauses local playback only after
   observing `started` for the matching item. Rejection/failure/expiry leaves
   source playback untouched.
6. Cancellation by initiator/source and expiry are terminal. Stale positions,
   source offline, incompatible targets, cross-account access, revoked
   sessions and malformed payloads return explicit safe errors.

The TV target reads its own existing checkpoint. If it differs from the handed
off position by more than five seconds (or is completed), the user chooses
between the device position, the TV position or cancelling; the existing
optimistic checkpoint revision is preserved so a newer remote checkpoint is
never silently overwritten.

## API

- `POST /v1/connect/handoffs`
- `POST /v1/connect/handoffs/poll`
- `GET /v1/connect/handoffs/{id}`
- `POST /v1/connect/handoffs/{id}/accept`
- `POST /v1/connect/handoffs/{id}/reject`
- `POST /v1/connect/handoffs/{id}/started`
- `POST /v1/connect/handoffs/{id}/failed`
- `POST /v1/connect/handoffs/{id}/cancel`

OpenAPI, `contracts/api-routes.json`, Rust native allowlist and desktop mobile
clients are updated.

## Client integration

- Android TV Account → Continue on TV lists authorized devices currently
  playing, creates and accepts a handoff, then opens the normal source
  resolution flow at the confirmed position. Incoming handoffs show an accept
  or decline prompt. A compact remote indicator remains visible during
  playback.
- Desktop Connect host polls outgoing handoffs and pauses the matching active
  playback only after target `started` acknowledgement.
- TV source resolution remains capability-driven; no provider credentials or
  private source URLs cross the handoff channel.

## Validation

- Go unit validation and PostgreSQL integration tests cover malformed intent,
  cross-account/session denial, source offline/not-playing/stale checks, Kids
  and PIN profile rules, target capability/offline checks, idempotency,
  duplicate/conflicting payloads, accept/reject/fail/start/cancel/expiry,
  privacy (no URLs/emails/tokens in responses), expired credentials and
  revoked sessions. Full API suite passed with `-race`.
- Android TV TypeScript, 34 unit tests and production export passed.
- Desktop TypeScript, lint, 73 tests, production build and existing browser
  checks passed.
- Physical multi-device pickup remains owner acceptance; real source playback
  on TV still depends on authorized provider configuration and codecs.
