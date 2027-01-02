# Accurate viewing activity and privacy controls

## Model

- Migration `010_viewing_activity.sql` adds `profiles.activity_enabled` (default true) and `viewing_activity` keyed by `(profile_id, session_key)`.
- Desktop player sessions create a random UUID session key and report a monotonic cumulative `watchedSeconds` value derived only from confirmed active wall-clock playback intervals. Seeking, paused time, buffering, long clock jumps and inactive periods do not add time.
- The server upserts by profile + session key with `GREATEST` on watched seconds and clamp to reported duration, so duplicate, retried and out-of-order heartbeats cannot double-count. Multiple devices create distinct sessions.
- Timestamps are stored as UTC `timestamptz`; summary windows (week starting Monday, month, year) are computed for the requested bounded timezone offset (`-840..840` minutes).
- Summary responses explicitly set `legacyIncluded:false`; existing saved progress estimates remain separate and clearly labelled in the UI.
- Summary includes local-offset month buckets, verified year sessions/completions per item and 60s-threshold daily streaks. Desktop Wrapped V2 displays verified-year totals, movie/episode completions, most active month, streak, top genres/languages from hydrated metadata and top verified titles, with explicit JSON export.

## API

- `POST /v1/profiles/{profile}/activity`
- `GET /v1/profiles/{profile}/activity/summary?timezoneOffsetMinutes=`
- `GET|PUT /v1/profiles/{profile}/activity/preferences` (`enabled`)
- `DELETE /v1/profiles/{profile}/activity`

All routes are profile-authorized, contract-tested against OpenAPI and the native Rust allowlist. Heartbeats are rate-limited and validated/bounded (UUID session key, bounded item/key, media kind, duration and watched seconds up to 48h).

## Privacy

- Settings → Privacy toggles verified activity collection and deletes verified activity for the profile without deleting saved progress/history.
- Disabling collection stops new verification writes while retaining existing totals until explicitly deleted.
- No third-party analytics are added. Legacy progress is never converted into invented historical timestamps.

## Validation

- `go vet ./...`, `go test ./...`
- Isolated PostgreSQL migration-applied-twice + integration: `TestActivityIntegration`
- `pnpm typecheck`, `pnpm lint`, `pnpm test` (including `tests/viewing-activity.test.ts` and contract tests)
- Desktop build and `node tests/desktop-statistics.mjs`

## Limitations

- Existing pre-migration progress has no verified timestamps and is intentionally excluded from verified totals.
- Only desktop playback reports verified activity in this milestone; mobile/TV reporting and advanced Wrapped cards remain follow-up work.
