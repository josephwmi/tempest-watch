# Tempest for Zepp OS (Amazfit)

[![version](https://img.shields.io/badge/version-2.11.0-0d7ea8)](#)
[![release](https://img.shields.io/badge/release-v2.11.0-2f6f4f)](https://github.com/josephwmi/tempest-watch/releases/latest)
[![platform](https://img.shields.io/badge/Zepp%20OS-API%203.0%2B%20round%20%26%20square-4dd0e1)](#)

A watch app that shows live conditions from your own **WeatherFlow Tempest**
personal weather station: temperature, feels-like, humidity, dew point, wind and
gust, pressure and trend, UV, solar, rain today and lightning.

- Watch UI: `page/index.js` (Zepp OS API_LEVEL 3.0+, `@zos/ui`) — runs on round and square Zepp OS watches; the layout comes from `page/metrics.js` and scales to the real screen size
- Phone side service: `app-side/index.js` — all HTTP happens here, because the
  watch itself has no internet
- Settings page: `setting/index.js` — the access token (never shown back after saving),
  the station (typed or picked from the list your token can read), units, auto-refresh
  interval (1, 5, 15 or 30 minutes, or off), shortcut card line, background lightning
  alerts, and a two-tap clear of saved data
- Background lightning check: `app-service/index.js` — an opt-in device App Service
  that checks every 15 minutes and sends a vibrating notification for a new storm
  (`utils/bglightning.js`)
- Reading history: `utils/history.js` — up to 24 hours of readings kept on the watch
  for the History screen and its 12-bar chart
- Mapping and unit conversion: `utils/format.js` (pure JS, unit tested)
- Shortcut card: `app-widget/index.js` — the last reading on the negative screen;
  a card has no connection of its own, so it reads what the page stored
  (`utils/watchstore.js`, `utils/lastreading.js`)
- Tests: `npm test` (no watch needed)

## How it works

```
Watch app  ──request──▶  app-side (phone, in the Zepp app)
                                │  GET https://swd.weatherflow.com/swd/rest/observations/station/<id>?token=<token>
                                ▼
                          Tempest cloud  ──▶  latest observation (SI units)
                                │
        ◀──mapped view model────┘  (F/mph/inHg/in or C/km/h/hPa/mm)
```

- The last good reading is cached in the phone's settings storage, so opening the
  watch app is instant and a dropped connection shows the old numbers rather than
  an empty screen.
- A fetch is only made if the cache is older than 60 seconds; the middle button on
  the watch forces one. With **Refresh while open** the watch also refetches on the
  chosen interval — 1, 5, 15 or 30 minutes, 5 by default, or Off — and the "2m ago"
  line keeps counting up while the reading is on screen instead of freezing at the
  moment it arrived.
- The daily forecast comes from Tempest's `better_forecast` endpoint, cached for
  half an hour and shown on its own screen. The watch asks for it when a screen
  that needs it opens, not on every reading refresh.
- The watch keeps the last full screen in local storage and paints it at once,
  then refreshes. Config and weather requests start together on launch.
- Lightning in the last hour adds an amber "Lightning nearby" line under the dots,
  with one short vibration when it is a new alert.
- The watch page and phone settings ship in English, Spanish, German, French,
  Brazilian Portuguese, Italian, Japanese, Korean and Simplified Chinese. Forecast
  condition words are translated too, instead of staying in English.
- **Lightning alerts in the background** is opt-in (off by default). When on, the
  watch asks for the background permission once and checks every 15 minutes for a
  new storm, with a notification and vibration. The check stops when the setting is
  off or the station or token is cleared. It uses more battery.
- The phone settings never show the saved token back in the input. A **Clear token**
  button removes just the token, and **Clear saved data** needs a second tap before
  it clears settings and phone caches.
- Errors are shown as words on the watch: no station set, no token set, token rejected, station
  not found, no reading, no connection.

## Screens on the watch

Swipe left/right, tap `<` / `>`, press the up/down keys or turn the crown to page
through nine screens; the dots at the bottom show which one you are on. A right
swipe on the first page closes the app, the way a back swipe does everywhere else
in Zepp OS.

| Page | Big number | Under it |
|---|---|---|
| 1 Temperature | current temp | feels-like + comfort word |
| 2 Wind | average wind + trend arrow | direction (cardinal + degrees), gust |
| 3 Air | humidity | dew point, pressure + trend arrow |
| 4 Sun & rain | UV index | rain today (+ last hour), lightning count/distance or solar |
| 5 Sunrise & sunset | sunrise | sunset, and how much daylight the day has |
| 6 Forecast | today's high / low | today's conditions (translated) and rain chance, tomorrow's high/low, then the next three hours with rain chance |
| 7 History | 24-hour high / low | "Last 24 hours", reading count and a 12-bar temperature chart |
| 8 Stations | your account's stations | tap a station to switch; the current one is marked. More than five stations page with the last row (4 per page plus a "More stations 1/N" row) |
| 9 Support | the thank-you note | |

| Round watch | Square watch |
|:---:|:---:|
| <img src="docs/screenshots/screenshot-round-360.png" width="240" alt="Tempest temperature page on a round watch"> | <img src="docs/screenshots/screenshot-square-360.png" width="240" alt="Tempest temperature page on a square watch"> |

The wind and pressure lines compare the two most recent readings and add an
arrow: `↑` rising, `↓` falling, `→` unchanged within the unit's noise (1 km/h or
0.5 mph of wind, 0.3 hPa or 0.01 inHg of pressure). The previous reading is the
one saved for the shortcut card, so the arrows work across app launches; a units
change, a different station, or a previous reading more than ten minutes old
hides them instead of drawing a direction from numbers that are not comparable.
Pressure falls back to Tempest's own "Rising / Falling / Steady" word until
there is a second reading to compare.

The sunrise screen reads Tempest's `sunrise` and `sunset` for the day being
shown. The times are the station's own clock, worked out from that day's local
midnight, so a watch set to another timezone still shows the times at the
station rather than a shifted pair.

*(Page 1 with sample data, rendered at 360 x 360 from the app's own layout
(`page/metrics.js`) by `python3 scripts/make-screenshots.py`. The watch draws the
text in its own font.)*

The nine screens in `docs/app-preview.html` are written by `npm run preview`
(`scripts/make-preview.cjs`) from `page/content.js` and `utils/format.js`, so the
numbers and words on that page are what the watch would show for its sample
payload; edit the screen words there, never by hand. `npm run check` fails when
they no longer match.

## Shortcut card

The card on the negative screen (`app-widget/index.js`) shows the last temperature,
a selectable middle line, the condition word and how long ago it arrived,
turning the age amber once the reading is more than fifteen minutes old; tapping
anywhere on the card opens the app. The middle line is chosen in phone settings:
**Feels like** (the default), **Rain today**, **Wind**, or **The trend** (rising,
falling or steady from the last two readings).

A card has no connection of its own, so it draws the watch app's saved last
reading rather than fetching one: after every successful update the page stores a
small snapshot (`page/index.js` → `utils/watchstore.js`), and the card formats it
with the same `utils/lastreading.js` helpers. Before the app has run once, the
card says `--`.

Saving that snapshot needs the `device:os.local_storage` permission (already
declared in `app.json`); without it the write is skipped and the card stays at
`--` rather than the app failing.

## Install in one tap on the watch

The package is published as a public GitHub release, so there is nothing to host:

- Release: <https://github.com/josephwmi/tempest-watch/releases/tag/v2.11.0>
- Package: <https://github.com/josephwmi/tempest-watch/releases/download/v2.11.0/tempest-watch-balance2.zab>
- QR: generate it once with `node scripts/make-qr.cjs <package link>`; it writes
  `docs/install-qr.png`, which is not committed because it is generated on demand.

Zepp app › Profile › your watch › Developer Mode › QR scanner, and scan that
image. Full walkthrough: **[docs/INSTALL.md](docs/INSTALL.md)**.

## Install on the watch

If the QR scanner refuses the package, use **[docs/INSTALL-ALT.md](docs/INSTALL-ALT.md)**
(Bluetooth via `npx zeus preview`).

Step-by-step, including the QR code: **[docs/INSTALL.md](docs/INSTALL.md)**.
The short version: turn on developer mode (seven taps on the Zepp logo), put the
`.zab` at a public https URL, `node scripts/make-qr.cjs <that URL>`, then scan the
`docs/install-qr.png` it writes with the watch's QR scanner.

## Setup

1. In the Zepp app: **Profile › your watch › App settings › Tempest**.
2. **Personal access token (required)** — tempestwx.com › Settings › Data Authorizations › Create
   Token. Tempest's API answers every request without a token with HTTP 401, so the
   app fetches nothing until the token is set.
3. **Station** — tap **List my stations** and pick from what your token can read,
   or type the digits from tempestwx.com › Settings › Stations › (click your
   station) › Status › "Station ID" (a pasted station URL also works; the app
   pulls the number out). The list is fetched by the phone's
   side service, so if nothing appears, open Tempest on the watch once and the
   answer lands in the settings page a second later.
4. Pick **imperial** or **metric**, and **Refresh while open**: every 1, 5, 15 or
   30 minutes, or Off (the default is 5 minutes).
5. Optionally pick the **Shortcut card middle line** (feels-like, rain today, wind
   or trend) and turn on **Lightning alerts in the background** (off by default;
   checks every 15 minutes, with a notification and vibration for a new storm).
6. Tap **Test connection** — it should come back with your station name and a
   reading.

## Build and install

```bash
npm install
npm test          # mapping, side service, station picker, release rules, layout on every screen size, icons
npx zeus build    # writes dist/1138029-Tempest-2.11.0-<timestamp>.zab
npm run verify    # opens the built .zab and checks it against app.json
```

A clone from before `.gitattributes` keeps its CRLF files until they are checked
out again, and `npm run check` then fails over line endings that are not in your
change. Run `git checkout -- .` once after pulling: the tree comes back as LF,
as the attributes now ask for.

App icon: a sun and a cloud on Tempest purple (#512B59), clipped to a circle with a
transparent outside. The artwork is `assets-src/icon-source.png`;
`python3 scripts/make-icon.py` (needs Pillow) writes the same icon as `icon.png`
(240 x 240) and `icon-256.png` (256 x 256, the one `app.json` names) into both
`assets/default.r` and `assets/default.s`, so every device package in the `.zab`
carries the same icon. It also refreshes `docs/icon-preview.png`.

Install on the watch, either way:

- **Zepp app Developer Mode** — Profile › Settings › About, tap the Zepp logo seven
  times; then Profile › your watch › Developer Mode › QR scanner, scanning a QR for
  a `zpkd1://` link to the `.zab` file.
- **Zeus CLI** with the watch bridged: `npx zeus preview` (or `zeus install` for the
  built `.zab`).

## Supported watches

The build has one target (`default`) with two screen types (`app.json` › `targets.default.platforms`), and requires API_LEVEL 3.0 or higher (`runtime.apiVersion.minVersion`). 3.0 is the minimum for the ZML library the app is built on (`@zeppos/zml`).

| Screen | Watches (from the [Zepp OS device list](https://docs.zepp.com/docs/reference/related-resources/device-list/)) | Assets |
|---|---|---|
| Round 480 x 480 | Balance 2, Balance 3, Balance Ultra, Balance, T-Rex 3, T-Rex 3 Pro 48 mm, T-Rex Ultra 2, Cheetah Pro, Cheetah 2 Ultra, Active Max | `assets/default.r` |
| Round 466 x 466 | Active 2 (round), Active 3 Premium, GTR 4, Cheetah 2 Pro, T-Rex 3 Pro 44 mm | `assets/default.r` |
| Round 454 x 454 | Cheetah (round), T-Rex Ultra | `assets/default.r` |
| Round 416 x 416 | Falcon | `assets/default.r` |
| Round 360 x 360 | Active Edge | `assets/default.r` |
| Square 390 x 450 | Active, Active 2 (square), Bip 6, GTS 4, Cheetah (square) | `assets/default.s` |
| Square 432 x 514 | Bip Max: runs in its 390 x 450 compatibility mode, centred on the screen | `assets/default.s` |
| Square 320 x 380 | Bip 5 Unity | `assets/default.s` |

These watches are **not** supported, because their firmware is below API_LEVEL 3.0 or has no API_LEVEL at all: Bip 5, GTR Mini, T-Rex 2, GTR 3 / GTR 3 Pro, GTS 3, GTS 4 mini and Band 7.

How the layout adapts: `page/index.js` reads the real width, height and shape from `getDeviceInfo()`. `computeLayout()` in `page/metrics.js` then scales one reference design per shape to that size: 480 x 480 for round screens and 390 x 450 for square ones, which are Zepp's own design benchmarks. Positions follow the screen's width and height separately, and fonts scale by the smaller of the two. `npm test` checks the layout at every resolution in the table above: every widget must stay on screen, buttons must stay inside the round face or the square screen's rounded corners, and the buttons must not overlap. On a 480 round screen (Balance 2) the layout is the same as before, apart from narrower title margins and a wider gap between the three buttons, which previously overlapped.

`npx zeus build` (Zeus CLI 1.10, run 2026-11-24) writes one `.zab` with 12 per-device packages: round 360, 416, 454, 466 and 480, and square 320 x 380, 390 x 450 and 432 x 514, each for the CPU platforms Zeus knows.

The release file keeps its old name, `tempest-watch-balance2.zab`, so existing links and QR codes still work. The v2.0.0 package was built for round screens only. From v2.1.0 the package is built from this code with `npx zeus build`, and that one package contains both the round and the square build.

## Notes and limits

- Tempest's observation endpoint returns SI units only; the station's own unit
  preference comes back separately in `station_units`, so `utils/format.js` does
  the conversion itself.
- Tempest's API documents the personal token as a query parameter only (OpenAPI:
  `apiKey` in `query`), so it appears in the request URL. That is acceptable for
  a personal client that talks to one host over TLS; an `Authorization` header is
  not documented and was not assumed.
- The observation endpoint has no sky-condition text ("partly cloudy"), so the
  one-line condition at the top is derived from rain, lightning, solar and UV.
  The forecast screen maps Tempest's own condition words to translated strings;
  a word it does not know is shown as Tempest sent it.
- Background lightning alerts are a best-effort check every 15 minutes, not a
  real-time strike alarm: Zepp OS can delay or stop background services. They need
  the `device:os.bg_service` and `device:os.notification` permissions, which the
  watch asks for only when you turn the setting on. The history screen is local to
  the watch and covers only the readings the app has recorded while open (up to 96
  samples in 24 hours).
- Forecast, weather and settings are shown in English, Spanish, German, French,
  Brazilian Portuguese, Italian, Japanese, Korean and Simplified Chinese. The new
  languages need native review; see [docs/TRANSLATIONS.md](docs/TRANSLATIONS.md).
- Forecast values are converted like the reading: `better_forecast` may answer in
  the station's own units, so `units.units_temp` is honoured before converting.
- App ID `1138029` is the app ID registered in the Zepp developer console; the package,
  the console entry and this README must always agree. Change it in one place
  only — `app.json` — and rebuild.
- This is a personal-use client. WeatherFlow's remote data access policy expects
  third-party apps to read the station owner's own data; if you ever publish it
  for other people's stations, use their OAuth flow instead of a personal token.

---

## Version and release

Current version: **2.11.0** (`app.version` in `app.json`).
Latest release: <https://github.com/josephwmi/tempest-watch/releases/latest>

When you cut a new version, run `npm run release:prepare <next-version>`: it bumps
`app.version.name` and `.code` (the code is derived from the version, major ×
10000 + minor × 100 + patch, so a newer version always carries a higher code),
inserts the changelog heading, and runs
`node scripts/release-notes.cjs --write` (which regenerates the preview page). That script reads `app.json` rather
than trusting these words: it updates this README, both install guides and
`package.json`, and `npm run check` (run by CI) fails if any of them, or the
newest changelog entry, have drifted again. CI also fails when a string the app
asks for has no translation (`scripts/check-i18n.cjs`) and when the built `.zab`
does not carry the version, app id, permissions and module paths `app.json`
declares, or when the compiled page inside it asks the settings page's `gettext`
instead of `@zos/i18n`'s `getText` (which draws "undefined" on a watch), or when a
string in `setting/i18n/en-US.po` is not in the settings page that ships: `npm
run verify` opens every device package inside the archive and reads both pages
it carries.
`.github/dependabot.yml` keeps the pinned Actions and npm dependencies current
with weekly, grouped pull requests, and `Dependabot auto-merge` squash-merges a
single-dependency patch or minor update once CI is green. A major bump, or a
grouped PR that moves several packages at once, waits for a person.
`npm test` also covers the release workflow's own rules (`scripts/release-tag.cjs`)
and the API payloads the mapper reads (`scripts/fixtures/`), and a weekly
**Links** run checks that the release downloads and tag links still resolve.

Before bumping, `npm run release:doctor` asks the same questions and writes
nothing: is `gh` installed and logged in, is this checkout the published one, is
anything uncommitted, and do the docs still agree with `app.json`. `gh` must be
2.40 or newer and logged in with `gh auth login`; without it the bump still runs
but says the version-code check was skipped, and the Release workflow refuses to
publish rather than guess. Under `--ci` the remedy differs: a `gh` lookup the
doctor cannot make names `GH_TOKEN` rather than `gh auth login`, since a workflow
checkout has no login to make and passes a token instead. A `gh` installed by
hand from the release archive does not update itself: unpack the newer archive
and compare it with the published `checksums.txt` before replacing the old
binary. CI runs the same doctor with
`--ci` on every push and pull request: there a branch has no `gh` login and sits
behind `main`, so those two checks report and step aside, while a tree behind the
published release or drifted docs still turn the run red. An `app.json` ahead of
its release fails locally, because `release:prepare` refuses that tree as stale,
but only warns there, inside the window between a bump commit and its publish.

### Cutting a release

Publishing needs no token anywhere but the workflow itself; every route runs the
tests, `npm run check` and the build, then attaches the `.zab` as
`tempest-watch-balance2.zab`:

- **Merge a version bump to `main`** — the usual way, and nothing to run by
  hand. The workflow reads the version from `app.json`; if that release does not
  exist it creates the `vX.Y.Z` tag and publishes it, and if it does (most
  pushes to `main`) it skips without failing.
- **Run the Release workflow by hand** — Actions › Release › Run workflow, on
  `main` (the job only starts there). Same as a merge: the tag comes from
  `app.json`.
- **Push the tag** — `git tag vX.Y.Z && git push origin vX.Y.Z`. The workflow
  refuses a tag that disagrees with `app.json`, or one whose release already
  exists, so commit a bump first.

The download links in this README and both install guides return 404 until one of
those has run. A normal publish never overwrites an existing release. If a
published package itself is wrong, re-cut that version from its tag instead of
inventing a new one:

```bash
gh workflow run release.yml --ref v2.11.0 -f republish=true
```

That rebuilds and tests the tagged tree, then replaces the asset on the existing
release (`gh release upload --clobber`) and refuses to run from any other commit.
The run executes the workflow as it exists on that tag, so a release cut before
this workflow existed cannot be repaired this way; delete it or publish a new
version. For a workflow change, `-f dry_run=true` builds the same package and
leaves it as a **tempest-watch-dry-run** workflow artifact without publishing
anything. A
failed Release or Links run opens (or comments on) an issue rather than sitting
red in the Actions tab, and every published package carries build provenance:
`gh attestation verify tempest-watch-balance2.zab --repo josephwmi/tempest-watch`
confirms which workflow and commit produced the file you sideloaded.

What the workflow refuses, and why:

- a version whose `app.version.code` is not above the previous release's — the
  watch app store ignores a package with the same or a lower code, so it would
  never install as an update;
- a tag that disagrees with `app.json`, or one whose release already exists;
- publishing from a tree it did not build: the tag is created with `--target`
  pinned to the checked-out commit, and the run then verifies that the tag points
  there and that the uploaded asset is `tempest-watch-balance2.zab`.

Runs cannot race either: the job has a `release` concurrency group without
cancellation, so a second run waits, re-checks, and skips if the first published.

## Support screen

The ninth and last screen is a static thank-you. In English it reads exactly: "Thanks for downloading this app! To donate: CashApp: $JosephWMI". The other languages show the same thank-you translated. Nothing is locked and there is no payment code in the app. KiezelPay was removed in v2.0.0.