# Device session management

## Scope

- Migration `011_session_activity.sql` adds `last_active_at` to sessions. Authenticated requests update it atomically through the auth query; `GET /v1/sessions` returns the real UTC timestamp.
- Add `PUT /v1/sessions/{id}` to rename an owned, non-revoked device label (1–80 printable characters). Foreign or revoked sessions cannot be modified.
- Desktop Settings → Devices now loads sessions automatically on entry and shows device name, current-device badge, last active time, expiry, client-reported platform labels and an explicit note that capabilities are not remotely verified. Online presence is never invented.
- Devices can be renamed, disconnected/revoked, or all other sessions revoked. Remote-control/Connect commands remain separate future work.

## Validation

- `go vet ./...`, `go test ./...`
- isolated PostgreSQL `TestSessionManagementIntegration`
- `pnpm typecheck`, `pnpm lint`, `pnpm test` (contract coverage includes the new route)
- `cargo test --locked contract_manifest_routes_match_native_allowlist`
- production desktop build + `node tests/desktop-devices.mjs`

## Limitations

- `last_active_at` for sessions created before migration 011 starts at migration time, not historical activity.
- Platform labels are parsed from client-reported device strings; they are not cryptographic attestations.
- Movirune Connect remote control and playback handoff are not yet implemented.
