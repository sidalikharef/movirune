# Personal Cinema Calendar and Smart Notifications

Branch: `feat/calendar-notifications` from `develop` (`eb85592`). Desktop-first milestone covering the personal calendar, profile-isolated notification inbox, notification preferences and new-device security notifications. Playback, provider isolation and media transport are unchanged.

## Backend and database

- Additive migration `009_notifications.sql` creates:
  - `notification_preferences` per profile: enabled, new episodes, upcoming movies/watchlist releases, quiet start/end hour, UTC offset and constraints.
  - `notifications` deduplicated inbox keyed by `(profile_id, kind, item, release_date)` with `new_episode`, `season_premiere`, `upcoming_movie`, `watchlist_release`, `security` and `app_update` kinds, optional validated TMDB media ID, bounded JSON payload, read/dismiss timestamps and profile/date index.
- `GET /v1/profiles/{profile}/calendar?from=&to=&language=&locale=` aggregates real events from followed/watched series (`NextEpisode` and recently aired `LastEpisode`) and saved/favorited movies. Date range defaults to 14 days back through 60 days ahead, accepts explicit ISO dates with maximum 366-day span and rejects invalid/reversed ranges. Unknown dates remain undated and are labelled unavailable in the UI.
- `GET /v1/profiles/{profile}/notifications` generates deduplicated upcoming items when enabled/not quiet, then returns the inbox, unread count, preferences, quiet state, profile revision and locale. Generation is bounded (30 days for episodes/premieres, 60 days for upcoming/watchlist movies) and only runs when preferences allow.
- `GET/PUT /v1/profiles/{profile}/notifications/preferences` validates quiet hours (both set or both unset, 0–23, distinct) and UTC offset (−840…840) and increments the profile revision on save.
- `POST /v1/profiles/{profile}/notifications/{id}` supports `read`, `unread` and `dismiss` with UUID validation and profile authorization. `POST /v1/profiles/{profile}/notifications/read-all` marks active unread items read.
- Device QR approval now creates a `security` notification for each non-Kids profile on the account with the device label and session identifier (no credentials or tokens). This is independent of quiet hours so security activity is not suppressed.
- `app_update` is supported by the schema/inbox contract; no verified public update feed is configured yet, so the server does not fabricate update notifications.
- Shared API client contracts and native Rust account route allowlist updated for calendar/notifications/read-all/preferences. OpenAPI documents the endpoints.

## Desktop UI

- **Calendar** destination in the primary sidebar:
  - Month calendar grid with weekday headers, today highlight, event chips and selected-day agenda.
  - Weekly agenda view with seven day columns.
  - Upcoming list view, plus Today / This Week / Next Week quick views.
  - Previous/next month or week navigation.
  - Event cards show artwork, title, real date, kind (new episode, season premiere, recently aired, watchlist release, upcoming movie), season/episode label, days remaining or released date, and open Details.
  - Loading, retry and honest empty states; dates are formatted with locale-aware `Intl.DateTimeFormat`.
- **Notifications** destination in the sidebar with unread badge:
  - Inbox with unread highlighting, kind label, title, episode/device details, timestamps and deep links (View details → title details; Manage devices → Settings → Devices).
  - Mark read/unread, Dismiss, Mark all read, Refresh, and unread/all-caught-up count that updates the sidebar badge.
  - Preferences tab with in-app toggle, new episodes, upcoming movies/watchlist releases, quiet-hours toggle with start/end hour inputs, UTC offset with device-offset helper, save status and disabled-state explanation.
  - Profile isolation enforced by the API; the page is unavailable to guest/unselected profiles via AuthRequired.
- English, French and Arabic catalogs extended for calendar/notifications labels.

## Validation

- Go: `gofmt`, `go vet`, unit tests, disposable PostgreSQL `go test -race -count=1 ./...` — passed, including calendar range/authorization, preferences/quiet hours, inbox action isolation, read-all, deduplication schema and new-device security notification.
- OpenAPI parsed successfully.
- Root: `pnpm lint`, `pnpm typecheck`, `pnpm test` — passed.
- Desktop production build and browser checks: `desktop-calendar-notifications` (month/week/upcoming/quick ranges, unread badge, mark read, mark all read, dismiss, preferences quiet-hours save), plus existing `production-build`, `desktop-discovery-v2`, `desktop-registration`, `desktop-ui-refinement`, `desktop-nights-details`, `desktop-search-motion`, `posters`, `v3-layout`, `desktop`, `cinematic` — passed.
- Rust: `cargo fmt`, account route tests for calendar/notifications/preferences/read-all — passed.
- Not run: live production metadata smoke for generated notifications, physical Fedora/Windows/Android/TV acceptance, mobile/TV calendar/notification UI (isolated Expo clients remain to be adapted in platform parity work).

## Screenshots

- [Personal calendar month view](../screenshots/calendar-notifications/calendar.png)
- [Notification inbox](../screenshots/calendar-notifications/notifications.png)
