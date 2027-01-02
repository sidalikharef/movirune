# Movirune Connect — remote control foundation

Status: implemented backend and desktop, phone and Android TV clients/receivers, awaiting physical multi-device acceptance.

## Architecture

Connect uses the existing authenticated account sessions as devices. No second
device registry or provider channel was introduced. Every active session can:

- Publish an explicit opt-in `remote_enabled` preference (default disabled).
- Send a bounded heartbeat with declared capabilities and sanitized playback
  state (title, item id, episode numbers, progress, volume, mute and track
  labels). The server expires presence after 20 seconds.
- Poll up to 16 pending validated remote commands and acknowledge each one.
- Act as a controller for another online session on the same account after an
  explicit attach. Controller attachments expire after 30 seconds and are
  refreshed by attach or command activity.

Transport is server-mediated HTTPS JSON with short polling (2 seconds on the
desktop controller, 4 seconds for device lists). Commands expire after 15
seconds, command identifiers are idempotent, and per controller/device sequences
must increase. The server stores no media URLs, provider credentials, shell
commands or arbitrary fields.

## Allowed commands

`play`, `pause`, `resume`, `stop`, `seek(position seconds)`,
`volume(0..1)`, `mute(muted)`, `next_episode`, `previous_episode`,
`audio_track(track id)`, `subtitle_track(track id)`.

Each command type accepts only its own payload fields and is rejected unless the
target declared the matching capability. Unknown fields, out-of-range values
and malformed UUIDs return `400`. Stale, duplicate, expired, cancelled,
offline, unsupported, cross-account and disabled-remote attempts return
specific safe errors without leaking titles or credentials.

## Profile and authorization rules

- Remote control is opt-in per session and can be disabled at any time.
- Disabling remote control deletes controller attachments and cancels pending
  commands.
- Kids profiles (`system_kind='kids'`) and restricted profiles with
  `max_age <= 12` are never remotely controllable.
- PIN-locked profiles require an active `profile_access` unlock for the
  controller session. Expiry restores the PIN requirement.
- Sessions remain subject to existing session revocation and access expiry.
- Emulator implementation contains no free-form URL, file or process command.

## API

Migration `012_connect.sql` adds `connect_preferences`, `connect_presence`,
`connect_controllers`, `connect_controller_sequences` and `connect_commands`.

- `GET /v1/connect/devices`
- `PUT /v1/connect/settings`
- `PUT /v1/connect/presence`
- `POST /v1/connect/poll`
- `POST /v1/connect/commands/{id}/ack`
- `POST /v1/connect/devices/{id}/attach`
- `DELETE /v1/connect/devices/{id}/attach`
- `POST /v1/connect/devices/{id}/commands`
- `GET /v1/connect/devices/{id}/commands/{command}`

OpenAPI, `contracts/api-routes.json`, the Rust native route allowlist and both
mobile clients were updated together.

## Desktop and phone clients

Desktop Settings → Devices has an explicit remote-control toggle, live
controller list and status. While playback is active it publishes sanitized
state and maps validated commands to existing player controls; the player shows
a compact "Remote · device" indicator. Phone Account → Remote control lists
devices, attaches, displays artwork/title/episode/progress/state/volume and
sends play/pause, seek, volume, mute, stop, episode and track commands with
acknowledgment feedback and a disconnect action.

Android TV Account → Remote control enables a truthful capability-scoped
receiver. Local diagnostic playback supports play/pause/stop/absolute seek,
volume and mute; secure authorized TV playback supports play/pause/stop and
mute; native peer playback supports play/pause/stop. TV advertises only the
commands its active player implements and shows a compact persistent remote
indicator during playback. Cross-device playback handoff remains a separate
milestone.

## Validation

- Go unit tests for command/playback/capability validation.
- PostgreSQL integration test covers default-disabled, malformed payloads,
  cross-account denial, idempotent duplicate commands, concurrent duplicate
  submission, stale sequences, expiry, offline presence, multiple controllers,
  detachment, disabling/cancellation, Kids/restricted/PIN profiles, expired
  credentials and revoked sessions; full API suite passed with `-race`.
- TypeScript, ESLint, root tests and desktop production build passed.
- `node tests/desktop-devices.mjs` covers dashboard toggle and device controls.
- Android TypeScript/tests passed; Android TV TypeScript, 34 tests and production export passed; phone and TV remote screens compile.
- Physical narrowband/latency testing between real phone and desktop/TV remains
  an owner acceptance step.
