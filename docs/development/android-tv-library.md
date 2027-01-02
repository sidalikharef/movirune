# Android TV library, calendar, updates and statistics

## Scope

- Replace Continue/History-only TV library with remote-first secondary
  destinations: Continue, History, Watchlist, Favorites, Calendar, Updates and
  Stats, using large `FocusButton` rows and explicit preferred focus.
- Add TV Calendar week / next-30-days views from the real profile calendar API,
  showing only server dates/release state and opening title details.
- Add TV Notifications with unread count, read/unread/dismiss, mark-all,
  category/quiet-hours toggles and media detail deep links.
- Add local estimate-only Statistics and Library Wrapped cards, with explicit
  labels that values are derived from saved progress and cached metadata and no
  calendar-year recap is invented.
- Share pure library section/statistics/calendar helpers and tests in the TV
  client. Preserve ARMv7/ARM64/x86_64 build configuration and existing native
  transports.

## Validation

- `cd clients/android-tv && npx tsc --noEmit`
- `cd clients/android-tv && npm test` (28 passed)
- `cd clients/android-tv && npm run export:android`

## Limitations

- No physical TV or emulator D-pad/focus acceptance was available in this
  environment; visual and remote-control acceptance remains required.
- Nights, dedicated franchise view, player track/subtitle controls, settings
  and device management remain follow-up TV milestones.
