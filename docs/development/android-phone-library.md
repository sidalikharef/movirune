# Android phone library parity

## Scope

- Expand the phone Library tab into secondary destinations: Continue Watching,
  Watchlist, Favorites, History, Release Calendar, Notifications and Statistics.
- Load synced library entries in one bounded `sync` read, separate active,
  saved, favorite and history rows, and hydrate metadata for at most 40 newly
  seen parent titles with two concurrent account-scoped requests.
- Add Calendar week / next-30-days views using the real profile calendar API,
  displaying only server-provided dates and release state.
- Add Notifications with unread count, per-item read/unread/dismiss, mark-all,
  preference switches and quiet-hours (22:00–07:00), plus media deep links that
  resolve details through the profile discovery endpoint.
- Add local Statistics and Library Wrapped estimates from saved progress and
  cached metadata, explicitly labelled as estimates with no year or telemetry
  claims.
- Add shared pure library helpers and tests for section filtering, statistics
  and calendar state.

## Validation

- `cd clients/android && npx tsc --noEmit`
- `cd clients/android && npm test` (40 passed)
- `cd clients/android && npm run export:android`

## Limitations

- No emulator or physical Android device acceptance was available in this
  environment; screenshots and runtime touch checks remain required.
- Profile editing/avatar/language onboarding, device/session management, player
  subtitle/audio preference panels and TV parity remain follow-up milestones.
- Library statistics remain saved-progress estimates until the verified viewing
  activity model is implemented.
