# Changelog

What changed for the people wearing the watch. `npm run check` fails when the
newest entry here is not the version in `app.json`.

## 2.11.4

- Later background lightning checks now take the Bluetooth reply handler back
  from the watch app before they ask the phone for a reading. The first check
  still works as before; later checks no longer miss their reply after the
  watch app restores its own handler.

## 2.11.3

- Turning **Lightning alerts in the background** off on the phone now stops
  the background service at once, even while the watch app is paused. The
  service keeps one phone link open between its 15-minute checks instead of
  closing it after each check, and closes it when the setting turns off or
  the service stops.

## 2.11.2

- Background lightning alerts now complete their weather check. The App
  Service sends the request in the form the phone service expects and reads
  the reply.
- The watch page gets Bluetooth replies back after a background check. On
  refresh, the page takes its reply handler back if the service took it.
- Turning **Lightning alerts in the background** off on the phone now stops
  the background service at once. You no longer need to reopen the app.

## 2.11.1

- Fixed the phone settings Select boxes showing empty choices for saved
  settings, and after **Clear saved data** they now show the reset defaults.
- A launch with a saved reading no longer drops to "No reading yet" while the
  config loads. A slow or failed config reply keeps the saved screen.
- Background lightning alerts now start reliably after permission is granted.
  A failed start is retried later, the first check waits one 15-minute
  interval, a skipped check no longer fails, and the service exits when the
  setting is off or the station or token is cleared.
- Added Node tests that load the real App Service with stubbed Zepp modules to
  cover the service wiring.

## 2.11.0

- New **Lightning alerts in the background** setting, off by default. When on,
  the watch asks for background permission once and checks every 15 minutes,
  sending a notification and vibration for a new storm.
- The phone settings no longer show the saved token back in the input. A **Clear
  token** button removes just the token, and **Clear saved data** clears settings
  and phone caches after a second confirming tap.
- **Refresh while open** now offers 1, 5, 15 or 30 minutes (5 by default), or Off.
- The shortcut card's middle line is selectable on the phone: Feels like (the
  default), Rain today, Wind, or the temperature Trend.
- The forecast screen translates Tempest's condition words, and each of the next
  three hourly entries shows its rain chance.
- A new **History** page shows the last 24 hours of readings kept on the watch:
  the high and low, the reading count and a small 12-bar temperature chart.
- The station page pages through more than five stations: four stations plus a
  "More stations 1/N" row, so every station stays reachable.
- New languages on the watch and phone settings: Italian, Japanese, Korean and
  Simplified Chinese, alongside English, Spanish, German, French and Brazilian
  Portuguese. The four new languages still need native review.
- The App Service bundle is compiled and checked in every device package.

## 2.10.0

- The watch starts the weather and config requests together and paints the last
  saved screen at once. The forecast loads only when its screen opens, and
  duplicate storage writes and widget updates are skipped.
- The shortcut card shows the feels-like temperature and condition word with the
  current temperature and age.
- The forecast screen shows the next three hours.
- A new station page lists the stations the token can read. Tap one to switch.
  Errors and slow replies show a message under the list and time out cleanly.
- Lightning in the last hour adds an amber "Lightning nearby" line. A new alert
  gives one short vibration.
- The watch page and phone settings ship in Spanish, German, French and Brazilian
  Portuguese.
- A late reading or forecast reply can no longer overwrite a newer station or
  unit choice, the saved screen no longer keeps the token, and the first resume
  keeps the startup request timeout armed.

## 2.9.7

- The checks no longer depend on your line endings: text files are checked out
  as LF on every platform, so `npm run check` passes on a Windows clone instead
  of calling the preview out of date. A clone from before this change runs
  `git checkout -- .` once after pulling, as the README now says.
- Nothing the watch draws changed: the same page, settings and side service
  bundles are built as 2.9.6, now from zeus 1.10.3 and device types 4.0.0.


## 2.9.6

- The phone side is checked the same way as the watch: every string in
  `setting/i18n/en-US.po` must be inside the settings page that ships, because
  that page carries its own copy of the table. A translation that went missing
  from the page where the station ID and token are entered now fails CI instead
  of showing an empty label on the phone.


## 2.9.5

- The build that gets published is checked, not just the sources: the compiled
  page inside every device package must ask `@zos/i18n` for its strings, and
  never the settings page's `gettext`, which draws "undefined" on a watch. A
  wrong translation import now fails CI instead of reaching the store.

## 2.9.4

- Every word above the numbers shows on a watch again: Feels, Gust, Dew point,
  UV, Rain today, Solar and the condition word were "undefined" because the
  page asked the settings page's translation module instead of its own file. It
  now asks `@zos/i18n` for the page's own `page/i18n` strings, as Zepp OS
  documents.
- The line above the numbers says Tempest until a reading names the station,
  never "undefined", and every text widget starts with an empty string.

## 2.9.3

- The line above the numbers no longer draws the word "undefined" on a watch: it
  says Tempest until the first reading names the station.
- The settings page, the README and the install guides say where the Station ID
  lives: tempestwx.com › Settings › Stations › (click your station) › Status.

## 2.9.2

- The release doctor names the login remedy that fits where it runs: under
  `--ci` a gh lookup it could not make points at `GH_TOKEN`, and on a machine
  at `gh auth login`.
- gh on a GitHub Actions runner says to set `GH_TOKEN` rather than to log in,
  so that message is understood as an unauthenticated lookup instead of an
  unreadable one.
- With nothing published to compare against, the doctor's failure names the
  same remedy as its warning instead of the bare reason.

## 2.9.0

- The up and down keys page through the seven screens, and so does turning the
  digital crown, so the simulator's keyboard can page the app instead of only the
  on-screen buttons and swipes. A right swipe on the first page still closes the
  app.

## 2.8.0

- A sunrise and sunset screen: the station's own clock times for today and how
  much daylight the day has.
- The wind and pressure arrows only compare readings less than ten minutes
  apart. A snapshot kept from yesterday is not a trend, so it no longer draws a
  direction that belongs to a day's change.
- One dropped connection or server error is retried once inside the same
  deadline instead of leaving the reading stale for fifteen minutes.
- The shortcut card ignores a snapshot written by an older version of the app.
- The release workflow can replace the package on an existing release
  (`republish`), build without publishing (`dry_run`), and says what the
  changelog says instead of a generated commit list. It also signs the package's
  provenance, opens an issue when it fails, and is capped at twenty minutes.
- The built `.zab` is opened and checked against `app.json`, and every string the
  app asks for is checked against its translation. Dependabot's single-dependency
  patch and minor PRs merge themselves once CI is green; a major bump or a
  grouped PR waits for a person.

## 2.7.0

- The wind and pressure lines carry a trend arrow comparing the last two
  readings: up, down, or sideways when the change is too small to matter. A
  units change or a different station hides the arrow rather than guessing.
- The settings page can list the stations your token can read and set the
  station from that list instead of typing its ID.
- Two releases can no longer race each other: a second run waits, re-checks and
  skips if the first one published.
- A release is refused when `app.version.code` is not above the previous
  release's, and the published tag is pinned to the commit that was built and
  tested instead of whatever `main` is at that moment.
- The release workflow's tag/skip rules are unit tested, the API payloads the
  mapper reads are pinned by sanitised fixtures, and a weekly check fails when a
  release download or tag link stops resolving.

## 2.6.0

- A shortcut card shows the last reading on the negative screen; tapping it opens
  the app.
- Metric wind is shown in km/h rather than the API's m/s.
- "Today" and "Tomorrow" appear only when the station's own day still matches;
  otherwise the forecast keeps its numbers without the label.
- A cached reading is only reused in the units it was fetched in, and switching
  units on the phone refetches immediately instead of showing the old unit's
  numbers for up to half an hour.
- The six screens in `docs/app-preview.html` are generated from the app's own
  text, and the changelog and the pinned dependencies are checked.

## 2.5.0

- A refresh that fails keeps the last reading on screen: the header turns amber
  and says "Stale", one dim line under the dots says the refresh failed, and the
  numbers stay put instead of disappearing behind a message.
- A request that never answers is cut off after 15 seconds on the watch and 12
  seconds on the phone, so the refresh button and auto refresh keep working
  instead of freezing until the app is reopened.
- The forecast screen names its unit, so changing units cannot leave it unclear.
- The settings page stops polling for a connection-check answer when it closes.

## 2.1.0

- Six screens: temperature, wind, air, sun and rain, a daily forecast, and a
  support screen.
- Daily high and low, conditions and rain chance from Tempest's `better_forecast`,
  cached for half an hour.
- An amber "Stale" marker once a reading is more than fifteen minutes old.
- The personal access token is required, and the settings page says so.
- A connection check that survives the settings page not reaching the phone
  service: it is answered the next time the watch app opens.

## 2.0.0

- The KiezelPay payment SDK is removed. Nothing is locked and nothing is charged.
- One package covers both round and square watches.
