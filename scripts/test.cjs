// Plain Node tests for the parts of the app that do not need a watch:
// the API payload -> watch view mapping, the page text, the side service's
// fetch paths (with fetch stubbed) and the settings/watch relay.
// Run with:  node --test scripts/test.cjs
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')

// The app sources are ES modules; load them by copying to .mjs in temp.
function loadEsm(relPath) {
  const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-'))
  const file = path.join(dir, 'mod.mjs')
  fs.writeFileSync(file, src)
  return import('file://' + file.replace(/\\/g, '/'))
}

// Node needs the '.js' extension in relative imports, so a small tree of app
// sources is copied with the imports fixed and then loaded as one module.
function loadTree(entry, dirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-tree-'))
  for (const sub of dirs) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true })
    for (const f of fs.readdirSync(path.join(ROOT, sub))) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, f), 'utf8')
      fs.writeFileSync(
        path.join(dir, sub, f),
        src.replace(/from '(\.\.?\/[^']+)'/g, function (m, p) {
          return /[.]js$/.test(p) ? m : "from '" + p + ".js'"
        })
      )
    }
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
  return import('file://' + path.join(dir, entry).replace(/\\/g, '/'))
}

// A real-shaped response from
// GET swd.weatherflow.com/swd/rest/observations/station/<id>?token=<token>
// (field names/units per the Tempest REST docs; values are sample data).
const SAMPLE = {
  status: { status_code: 0, status_message: 'SUCCESS' },
  station_id: 12345,
  station_name: 'Backyard',
  station_units: { units_temp: 'f', units_wind: 'mph', units_pressure: 'inhg', units_precip: 'in' },
  obs: [
    {
      timestamp: 1654725915,
      air_temperature: 28.0,
      barometric_pressure: 1001.2,
      station_pressure: 1001.2,
      sea_level_pressure: 1014.8,
      relative_humidity: 78,
      precip: 0.0,
      precip_accum_last_1hr: 0.0,
      precip_accum_local_day: 2.54,
      wind_avg: 0.5,
      wind_direction: 359,
      wind_gust: 1.2,
      wind_lull: 0.0,
      solar_radiation: 486,
      uv: 6.04,
      brightness: 58367,
      lightning_strike_last_epoch: 1654217568,
      lightning_strike_last_distance: 39,
      lightning_strike_count_last_1hr: 0,
      feels_like: 31.8,
      dew_point: 23.8,
      pressure_trend: 'steady'
    }
  ]
}

// A daily forecast from GET swd.weatherflow.com/swd/rest/better_forecast
const FORECAST = {
  status: { status_code: 0, status_message: 'SUCCESS' },
  units: { units_temp: 'c', units_wind: 'mps', units_precip: 'mm', units_pressure: 'mb' },
  forecast: {
    daily: [
      { day_start_local: 1654700000, air_temp_high: 25.4, air_temp_low: 15.1, precip_probability: 10, conditions: 'Partly cloudy' },
      { day_start_local: 1654786400, air_temp_high: 22.2, air_temp_low: 12.8, precip_probability: 20, conditions: 'Clear' }
    ],
    hourly: [
      { time: 1654700000, air_temperature: 18.2, precip_probability: 5 },
      { time: 1654703600, air_temperature: 19.0, precip_probability: 5 },
      { time: 1654707200, air_temperature: 20.5, precip_probability: 10 }
    ]
  }
}

const IMPERIAL = { units: 'imperial', stationId: '12345' }
const METRIC = { units: 'metric', stationId: '12345' }
const OBS_TIME = SAMPLE.obs[0].timestamp

// ---------------------------------------------------------------------------
// observation mapping
// ---------------------------------------------------------------------------

test('imperial conversion and labels', async () => {
  const fmt = await loadEsm('utils/format.js')
  const now = OBS_TIME * 1000 + 120000
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL, now)
  assert.equal(vm.temp, 82.4) // 28C
  assert.equal(vm.tempUnit, '\u00b0F')
  assert.equal(vm.humidity, 78)
  assert.equal(vm.wind, 1.1) // 0.5 m/s
  assert.equal(vm.windUnit, 'mph')
  assert.equal(vm.windCardinal, 'N') // 359 deg
  assert.equal(vm.pressure, 29.97) // 1014.8 hPa
  assert.equal(vm.pressureUnit, 'inHg')
  assert.equal(vm.pressureTrend, 'steady')
  assert.equal(vm.rainDay, 0.1) // 2.54 mm
  assert.equal(vm.rainUnit, 'in')
  assert.equal(vm.uv, 6)
  assert.equal(vm.stationName, 'Backyard')
  assert.equal(vm.updatedAt, OBS_TIME)
  assert.equal(fmt.formatAge(vm.updatedAt, now), '2m ago')
  assert.equal(fmt.conditionLabel(vm), 'daylight')
  // 82.4F is below the 85F muggy threshold
  assert.equal(fmt.comfortLabel(vm), 'mild')
})

test('metric units are passed through', async () => {
  const fmt = await loadEsm('utils/format.js')
  const vm = fmt.toViewModel(SAMPLE, METRIC)
  assert.equal(vm.temp, 28)
  assert.equal(vm.tempUnit, '\u00b0C')
  // Metric wind is shown in km/h (0.5 m/s), not the API's m/s.
  assert.equal(vm.wind, 1.8)
  assert.equal(vm.windUnit, 'km/h')
  assert.equal(vm.pressure, 1014.8)
  assert.equal(vm.pressureUnit, 'hPa')
  assert.equal(vm.rainDay, 2.54)
})

test('dew point fallback when the API leaves it out', async () => {
  const fmt = await loadEsm('utils/format.js')
  const payload = JSON.parse(JSON.stringify(SAMPLE))
  delete payload.obs[0].dew_point
  const vm = fmt.toViewModel(payload, METRIC)
  // Magnus-Tetens for 28C / 78% is about 23.9C
  assert.ok(Math.abs(vm.dew - 23.9) < 0.3, 'dew point was ' + vm.dew)
})

test('missing readings stay null instead of becoming 0', async () => {
  const fmt = await loadEsm('utils/format.js')
  const payload = JSON.parse(JSON.stringify(SAMPLE))
  payload.obs[0].air_temperature = null
  payload.obs[0].uv = null
  const vm = fmt.toViewModel(payload, METRIC)
  assert.equal(vm.temp, null)
  assert.equal(vm.uv, null)
})

test('empty obs list maps to nothing', async () => {
  const fmt = await loadEsm('utils/format.js')
  assert.equal(fmt.toViewModel({ obs: [] }, METRIC), null)
  assert.equal(fmt.toViewModel(null, METRIC), null)
})

test('cardinal directions', async () => {
  const fmt = await loadEsm('utils/format.js')
  assert.equal(fmt.cardinal(0), 'N')
  assert.equal(fmt.cardinal(90), 'E')
  assert.equal(fmt.cardinal(180), 'S')
  assert.equal(fmt.cardinal(225), 'SW')
  assert.equal(fmt.cardinal(359), 'N')
  assert.equal(fmt.cardinal(null), '--')
})

test('age is computed from the timestamp, never stored in the view model', async () => {
  const fmt = await loadEsm('utils/format.js')
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  assert.equal(vm.age, undefined, 'a cached reading must not carry a frozen age')
  assert.equal(fmt.formatAge(OBS_TIME, OBS_TIME * 1000 + 10000), 'now')
  assert.equal(fmt.formatAge(OBS_TIME, OBS_TIME * 1000 + 120000), '2m ago')
  assert.equal(fmt.formatAge(OBS_TIME, OBS_TIME * 1000 + 7200000), '2h ago')
  assert.equal(fmt.formatAge(OBS_TIME, OBS_TIME * 1000 + 3 * 86400000), '3d ago')
  assert.equal(fmt.formatAge(0), '')
})

// ---------------------------------------------------------------------------
// forecast mapping
// ---------------------------------------------------------------------------

test('forecast: daily high/low and rain chance', async () => {
  const fmt = await loadEsm('utils/format.js')
  const metric = fmt.toForecastViewModel(FORECAST, METRIC)
  assert.equal(metric.days.length, 2)
  assert.equal(metric.days[0].high, 25.4)
  assert.equal(metric.days[0].low, 15.1)
  assert.equal(metric.days[0].precip, 10)
  assert.equal(metric.days[0].conditions, 'Partly cloudy')

  const imperial = fmt.toForecastViewModel(FORECAST, IMPERIAL)
  assert.equal(imperial.days[0].high, 77.7)
  assert.equal(imperial.days[0].low, 59.2)
  assert.equal(imperial.days[1].high, 72)
})

test('forecast: a Fahrenheit answer is converted, not trusted as Celsius', async () => {
  const fmt = await loadEsm('utils/format.js')
  const payload = JSON.parse(JSON.stringify(FORECAST))
  payload.units.units_temp = 'f'
  payload.forecast.daily[0].air_temp_high = 77.7
  payload.forecast.daily[0].air_temp_low = 59.2
  const vm = fmt.toForecastViewModel(payload, METRIC)
  assert.ok(Math.abs(vm.days[0].high - 25.4) < 0.1, 'high was ' + vm.days[0].high)
  assert.ok(Math.abs(vm.days[0].low - 15.1) < 0.1, 'low was ' + vm.days[0].low)
})

test('forecast: a payload with no daily list maps to nothing', async () => {
  const fmt = await loadEsm('utils/format.js')
  assert.equal(fmt.toForecastViewModel(null, METRIC), null)
  assert.equal(fmt.toForecastViewModel({ forecast: {} }, METRIC), null)
  assert.equal(fmt.toForecastViewModel({ forecast: { daily: [] } }, METRIC), null)
})

// ---------------------------------------------------------------------------
// page text (page/content.js)
// ---------------------------------------------------------------------------

const EN = {
  tempest: 'Tempest',
  feels: 'Feels',
  gust: 'Gust',
  dewPoint: 'Dew point',
  uv: 'UV',
  rainToday: 'Rain today',
  solar: 'Solar',
  lightning: 'Lightning',
  lastHour: 'in the last hour',
  lastStrike: 'Last strike',
  stale: 'Stale',
  today: 'Today',
  tomorrow: 'Tomorrow',
  noForecast: 'No forecast yet.',
  tapRefresh: 'Tap refresh to fetch.',
  trendRising: 'Rising',
  trendFalling: 'Falling',
  trendSteady: 'Steady',
  conditionThunderstorm: 'Thunderstorm',
  conditionRaining: 'Raining',
  conditionDaylight: 'Daylight',
  conditionDuskDawn: 'Dusk / dawn',
  conditionNight: 'Night',
  comfortStayIn: 'Stay in',
  comfortExtreme: 'Extreme',
  comfortMuggy: 'Muggy',
  comfortBitterWind: 'Bitter wind',
  comfortPleasant: 'Pleasant',
  comfortChilly: 'Chilly',
  comfortMild: 'Mild',
  stationFallback: 'Station',
  lastRefreshFailed: 'Last refresh failed',
  sunset: 'Sunset',
  daylight: 'Daylight',
  lightningAlert: 'Lightning nearby',
  stationsLoading: 'Loading stations...',
  noStations: 'No stations found for this token.',
  timeoutHelp: "Tempest did not answer in time.\nThe phone's connection is slow.",
  moreStations: 'More stations',
  rain: 'Rain',
  wind: 'Wind',
  trend: 'Trend',
  noHistory: 'No history yet.',
  historyHint: 'Keep the app open to build it.',
  history24h: 'Last 24 hours',
  historyReadings: 'Readings',
  fcClear: 'Clear',
  fcFair: 'Fair',
  fcPartlyCloudy: 'Partly cloudy',
  fcCloudy: 'Cloudy',
  fcDrizzle: 'Drizzle',
  fcRain: 'Rain',
  fcShowers: 'Showers',
  fcSnow: 'Snow',
  fcFog: 'Fog',
  fcWindy: 'Windy',
  fcSevere: 'Severe weather'
}

const t = (key) => (key in EN ? EN[key] : key)
const NOW = OBS_TIME * 1000 + 120000

async function pageContext() {
  const fmt = await loadEsm('utils/format.js')
  const content = await loadTree('page/content.js', ['utils', 'page'])
  return { fmt, content }
}

test('pages: nine pages, every widget on exactly one page', async () => {
  const { content } = await pageContext()
  assert.equal(content.PAGES, 9)
  assert.ok(content.PAGE.HISTORY === 6 && content.PAGE.STATIONS === 7 && content.PAGE.SUPPORT === 8, 'history sits before stations and support')
  const seen = []
  for (let i = 0; i < content.PAGES; i++) {
    const widgets = content.pageWidgets(i)
    if (i === content.PAGE.STATIONS) {
      assert.deepEqual(widgets, [], 'the station page draws tappable rows, not text rows')
      continue
    }
    assert.ok(widgets.length > 0, 'page ' + i + ' has widgets')
    widgets.forEach((w) => {
      assert.ok(content.PAGE_WIDGETS.indexOf(w) !== -1, w + ' is a known widget')
      seen.push(w)
    })
  }
  // Every widget is visible on at least one page, and no widget is doubled up.
  for (const w of content.PAGE_WIDGETS) {
    assert.ok(seen.indexOf(w) !== -1, w + ' is shown somewhere')
  }
  // Wrapping, so a swipe past the last page lands on the first.
  assert.deepEqual(content.pageWidgets(-1), content.pageWidgets(content.PAGES - 1))
})

test('page 1: temperature, feels-like and the comfort word', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const d = content.describePage(content.PAGE.TEMP, vm, { t, nowMs: NOW })
  assert.equal(d.title, 'Backyard')
  assert.equal(d.temp, '82\u00b0F')
  assert.equal(d.feels, 'Feels 89\u00b0F  \u00b7  Mild')
  assert.equal(d.cond, 'Daylight  \u00b7  2m ago')
})

test('header: the age moves on and a stale reading is marked', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const later = content.describePage(content.PAGE.TEMP, vm, { t, nowMs: NOW + 600000 })
  assert.equal(later.cond, 'Daylight  \u00b7  12m ago')
  const stale = content.describePage(content.PAGE.TEMP, vm, { t, nowMs: NOW, stale: true })
  assert.equal(stale.cond, 'Stale  \u00b7  Daylight  \u00b7  2m ago')
})

test('pages 2-4: wind, air and sun/rain', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)

  const wind = content.describePage(content.PAGE.WIND, vm, { t, nowMs: NOW })
  assert.equal(wind.big, '1.1 mph')
  assert.equal(wind.mid, 'N  \u00b7  359\u00b0')
  assert.equal(wind.small, 'Gust 2.7 mph')

  const air = content.describePage(content.PAGE.AIR, vm, { t, nowMs: NOW })
  assert.equal(air.big, '78%')
  assert.equal(air.mid, 'Dew point 75\u00b0F')
  assert.equal(air.small, '29.97 inHg  \u00b7  Steady')

  const sun = content.describePage(content.PAGE.SUNRAIN, vm, { t, nowMs: NOW })
  assert.equal(sun.big, 'UV 6')
  assert.equal(sun.mid, 'Rain today 0.1 in')
  assert.equal(sun.small, 'Solar 486 W/m\u00b2')
})

test('page 4: the lightning data the API sends is shown, not dropped', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)

  const storm = Object.assign({}, vm, { strikesLastHour: 3 })
  assert.equal(
    content.describePage(content.PAGE.SUNRAIN, storm, { t, nowMs: NOW }).small,
    'Lightning: 3 in the last hour  \u00b7  24.2 mi'
  )

  const recent = Object.assign({}, vm, { strikesLastHour: 0, lastStrikeEpoch: OBS_TIME - 3600 })
  assert.equal(
    content.describePage(content.PAGE.SUNRAIN, recent, { t, nowMs: NOW }).small,
    'Last strike 24.2 mi  \u00b7  1h ago'
  )

  const old = Object.assign({}, vm, { strikesLastHour: 0, lastStrikeEpoch: OBS_TIME - 3 * 86400 })
  assert.equal(
    content.describePage(content.PAGE.SUNRAIN, old, { t, nowMs: NOW }).small,
    'Solar 486 W/m\u00b2',
    'a strike from days ago is not worth a line'
  )

  const wet = Object.assign({}, vm, { rainLastHour: 0.02 })
  assert.match(content.describePage(content.PAGE.SUNRAIN, wet, { t, nowMs: NOW }).mid, /\+0\.02 in$/)
})

test('api fixtures: the mapper reads the fields Tempest actually sends', async () => {
  const fmt = await loadEsm('utils/format.js')
  const obs = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/observation.json'), 'utf8'))
  const metric = fmt.toViewModel(obs, { units: 'metric' })
  assert.equal(metric.stationName, 'Backyard')
  assert.equal(metric.temp, 24.4)
  assert.equal(metric.wind, 12.2, '3.4 m/s is 12.2 km/h')
  assert.equal(metric.windUnit, 'km/h')
  assert.equal(metric.gust, 18.4)
  assert.equal(metric.pressure, 1013.2, 'sea-level pressure is preferred')
  assert.equal(metric.feels, 24.1)
  assert.equal(metric.dew, 14.8)
  assert.equal(metric.pressureTrend, 'rising')
  // The payload has no sky text: the condition is derived from solar radiation.
  assert.equal(fmt.conditionLabel(metric), 'daylight')

  const imperial = fmt.toViewModel(obs, { units: 'imperial' })
  assert.equal(imperial.temp, 75.9)
  assert.equal(imperial.wind, 7.6)
  assert.equal(imperial.pressureUnit, 'inHg')

  const forecast = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/forecast.json'), 'utf8'))
  const days = fmt.toForecastViewModel(forecast, { units: 'metric' })
  assert.equal(days.days.length, 2)
  assert.equal(days.days[0].high, 26.2)
  assert.equal(days.days[1].conditions, 'Rain Likely')
  assert.equal(days.days[1].precip, 70)
  assert.equal(days.hours.length, 4)
  assert.equal(days.hours[0].temp, 24.4)
  assert.equal(days.hours[0].precip, 5)
  const firstHour = 1764568800 * 1000
  const fromNow = fmt.toForecastViewModel(forecast, { units: 'metric' }, firstHour + 1000)
  assert.deepEqual(fromNow.hours.map((h) => h.time), [1764572400, 1764576000, 1764579600])
  const fahrenheit = fmt.toForecastViewModel(forecast, { units: 'imperial' })
  assert.equal(fahrenheit.days[0].high, 79.2)
  assert.equal(fahrenheit.tempUnit, '\u00b0F')
  assert.equal(fahrenheit.hours[0].temp, 75.9)
})

test('page 5: today and tomorrow from the forecast', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const forecast = fmt.toForecastViewModel(FORECAST, IMPERIAL)
  const d = content.describePage(content.PAGE.FORECAST, vm, { t, nowMs: NOW, forecast })
  // Today's line names the unit so the page is not ambiguous after a units change.
  assert.equal(d.big, '78\u00b0F / 59\u00b0F')
  assert.equal(d.mid, 'Today  \u00b7  Partly cloudy  \u00b7  10%')
  assert.equal(d.small, 'Tomorrow 72\u00b0 / 55\u00b0  \u00b7  20%')
})

test('page 5: a station in another day does not claim "Today"', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const forecast = fmt.toForecastViewModel(FORECAST, IMPERIAL)
  // Three days past the fixture's first day: its "today" is long gone.
  const d = content.describePage(content.PAGE.FORECAST, vm, {
    t, nowMs: (1654700000 + 3 * 86400) * 1000, forecast
  })
  assert.equal(d.mid, 'Partly cloudy  \u00b7  10%')
  assert.equal(d.small, '72\u00b0 / 55\u00b0  \u00b7  20%')
})

test('page 5: no forecast yet says so instead of showing blanks', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const d = content.describePage(content.PAGE.FORECAST, vm, { t, nowMs: NOW })
  assert.equal(d.big, '--')
  assert.equal(d.mid, 'No forecast yet.')
  assert.equal(d.small, 'Tap refresh to fetch.')
  assert.equal(d.hourly, '')
})

test('page 5: the forecast shows the next three hours', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const forecast = {
    tempUnit: '\u00b0C',
    days: [{ start: 1654700000, high: 26, low: 15, precip: 10, conditions: 'Clear' }],
    hours: [
      { time: 1654700000 + 7 * 3600, temp: 24 },
      { time: 1654700000 + 8 * 3600, temp: 26 },
      { time: 1654700000 + 9 * 3600, temp: 27 },
      { time: 1654700000 + 10 * 3600, temp: 25 }
    ]
  }
  const d = content.describePage(content.PAGE.FORECAST, vm, { t, nowMs: NOW, forecast })
  assert.equal(d.hourly, '08:00 26\u00b0  \u00b7  09:00 27\u00b0  \u00b7  10:00 25\u00b0')
})

test('shortcut card: temperature, feels-like, condition and age', async () => {
  const lr = await loadTree('utils/lastreading.js', ['utils'])
  const snap = lr.snapshotOf({
    temp: 23.6, tempUnit: '\u00b0C', feels: 25.1, feelsUnit: '\u00b0C', condition: 'daylight', updatedAt: 1000
  })
  const lines = lr.readingLines(snap, (1000 + 120) * 1000, undefined, { t })
  assert.equal(lines.big, '24\u00b0C')
  assert.equal(lines.feels, 'Feels 25\u00b0C')
  assert.equal(lines.small, 'Daylight \u00b7 2m ago')
  assert.equal(lines.stale, false)
  assert.equal(lr.readingLines(snap, (1000 + 3600) * 1000).stale, true)
  assert.deepEqual(lr.readingLines(null, 0), { big: '--', feels: '', small: '', stale: false })

  // The card marks a reading stale at the page's own limit, not its own copy.
  const { STALE_AFTER_S } = await loadTree('utils/constants.js', ['utils'])
  assert.equal(lr.readingLines(snap, (1000 + STALE_AFTER_S) * 1000).stale, false)
  assert.equal(lr.readingLines(snap, (1000 + STALE_AFTER_S + 1) * 1000).stale, true)
})

test('wind and pressure arrows come from the last two readings', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)

  const wind = content.describePage(content.PAGE.WIND, vm, {
    t, nowMs: NOW, trends: { wind: 'rising' }
  })
  assert.equal(wind.big, '1.1 mph \u2191')
  assert.equal(wind.small, 'Gust 2.7 mph', 'the gust line is unchanged')

  const air = content.describePage(content.PAGE.AIR, vm, {
    t, nowMs: NOW, trends: { pressure: 'falling' }
  })
  // The arrow replaces the station's word instead of contradicting it.
  assert.equal(air.small, '29.97 inHg  \u00b7  \u2193')

  // Without an earlier reading the station's own word is still there.
  assert.equal(
    content.describePage(content.PAGE.AIR, vm, { t, nowMs: NOW }).small,
    '29.97 inHg  \u00b7  Steady'
  )
  assert.equal(content.describePage(content.PAGE.WIND, vm, { t, nowMs: NOW }).big, '1.1 mph')
})

test('change and trends: thresholds, units and station changes', async () => {
  const fmt = await loadEsm('utils/format.js')
  assert.equal(fmt.changeTrend(10, 11, 1), 'rising')
  assert.equal(fmt.changeTrend(11, 10, 1), 'falling')
  assert.equal(fmt.changeTrend(10, 10.2, 1), 'steady', 'below the threshold is not a trend')
  assert.equal(fmt.changeTrend(10, 10, 0), 'steady', 'no change is never an arrow')
  assert.equal(fmt.changeTrend(null, 10, 1), '')
  assert.equal(fmt.changeTrend(10, null, 1), '')

  const lr = await loadTree('utils/lastreading.js', ['utils'])
  const prev = lr.snapshotOf({
    temp: 20, wind: 10, windUnit: 'km/h', pressure: 1010, pressureUnit: 'hPa',
    units: 'metric', stationId: '1', updatedAt: 1
  })
  const next = { wind: 14, windUnit: 'km/h', pressure: 1010.2, pressureUnit: 'hPa', units: 'metric', stationId: '1' }
  assert.deepEqual(lr.trendsBetween(prev, next), { wind: 'rising', pressure: 'steady' })
  // A units change or another station makes the old numbers meaningless.
  assert.deepEqual(lr.trendsBetween(prev, Object.assign({}, next, { units: 'imperial' })), {})
  assert.deepEqual(lr.trendsBetween(prev, Object.assign({}, next, { stationId: '2' })), {})
  assert.deepEqual(lr.trendsBetween(null, next), {})
  // The card snapshot ignores the extra fields.
  assert.equal(lr.readingLines(prev, 1000).big, '20')
})

test('page 1: an unnamed station falls back to its id', async () => {
  const { fmt, content } = await pageContext()
  const vm = Object.assign({}, fmt.toViewModel(SAMPLE, IMPERIAL), { stationName: '' })
  assert.equal(content.describePage(content.PAGE.TEMP, vm, { t, nowMs: NOW }).title, 'Station 12345')
  assert.deepEqual(content.describePage(content.PAGE.TEMP, null, { t, nowMs: NOW }), {})
})

// ---------------------------------------------------------------------------
// config, pending-check helpers
// ---------------------------------------------------------------------------

test('config helpers', async () => {
  const c = await loadEsm('utils/constants.js')
  assert.equal(c.extractStationId('12345'), '12345')
  assert.equal(c.extractStationId(' 12345 '), '12345')
  assert.equal(c.extractStationId('https://tempestwx.com/station/12345/grid'), '12345')
  assert.equal(c.isConfigured(c.normalizeConfig({ stationId: '12345' })), true)
  assert.equal(c.isConfigured(c.normalizeConfig({ stationId: '' })), false)
  assert.equal(c.normalizeConfig({}).units, 'imperial')
  assert.equal(c.normalizeConfig({ units: 'weird' }).units, 'imperial')
  assert.equal(c.normalizeConfig({}).autoRefresh, true)
  assert.equal(c.normalizeConfig({ autoRefresh: false }).autoRefresh, false)
  assert.notEqual(c.PENDING_KEY, c.PENDING_RESULT_KEY, 'request and answer keys differ')
})

test('pending: request and answer cannot be confused, and both expire', async () => {
  const p = await loadEsm('utils/pending.js')
  const now = 1000000
  const request = p.packRequest(' 12345 ', ' abc ', now)
  assert.deepEqual(request, { stationId: '12345', token: 'abc', at: now })
  assert.equal(p.isRequest(request, now + 1000), true)
  assert.equal(p.isRequest(request, now + p.REQUEST_TTL_MS + 1), false, 'an old request is dropped')
  assert.equal(p.isRequest({ at: now }, now), false, 'a request needs a station')
  // A request waits as long as it takes the user to open the watch app.
  assert.ok(p.REQUEST_TTL_MS > p.ANSWER_TTL_MS)

  const answer = p.packAnswer({ ok: true }, now)
  assert.equal(p.isAnswer(answer, now + 1000), true)
  assert.equal(p.isAnswer(answer, now + p.ANSWER_TTL_MS + 1), false)
  assert.equal(p.isAnswer({ at: now }, now), false, 'an answer needs a result')
  assert.equal(p.isAnswer(p.parse('not json'), now), false)
  assert.deepEqual(p.parse('{"ok":1}'), { ok: 1 })
  assert.equal(p.parse(''), null)
})

test('stations: the account list becomes picker options', async () => {
  const s = await loadTree('utils/stations.js', ['utils'])
  assert.equal(s.stationsUrl('abc'), 'https://swd.weatherflow.com/swd/rest/stations?token=abc')
  assert.equal(
    s.stationsUrl(' a b '),
    'https://swd.weatherflow.com/swd/rest/stations?token=a%20b',
    'a token pasted with spaces is trimmed and encoded'
  )

  // Tempest names the id two ways, and a station without a name needs a label.
  assert.deepEqual(
    s.toStationList({
      stations: [
        { station_id: 111, name: 'Backyard' },
        { id: 222, public_name: 'Roof' },
        { station_id: 333 },
        null,
        { name: 'no id' }
      ]
    }),
    [
      { id: '111', name: 'Backyard' },
      { id: '222', name: 'Roof' },
      { id: '333', name: 'Station 333' }
    ]
  )
  assert.deepEqual(s.toStationList(null), [])
  assert.deepEqual(s.toStationList({ stations: 'nope' }), [])

  // A parked request and its answer go stale like the connection check's.
  const at = 1000
  assert.equal(s.isStationsRequest(s.packStationsRequest(at), at + 1000), true)
  assert.equal(s.isStationsRequest(s.packStationsRequest(at), at + 10 * 60 * 1000 + 1), false)
  const answer = s.packStationsAnswer([{ id: '1', name: 'x' }], at)
  assert.equal(s.isStationsAnswer(answer, at + 1000), true)
  assert.equal(s.isStationsAnswer({ at: at }, at), false, 'an answer needs a list')
})

// ---------------------------------------------------------------------------
// side service, with the Zepp OS runtime stubbed out
// ---------------------------------------------------------------------------

function loadSideService(responseFactory) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-side-'))
  const nm = path.join(dir, 'node_modules', '@zeppos', 'zml')
  fs.mkdirSync(nm, { recursive: true })
  fs.writeFileSync(
    path.join(nm, 'package.json'),
    JSON.stringify({ name: '@zeppos/zml', type: 'module', exports: { './base-side': './base-side.mjs' } })
  )
  fs.writeFileSync(
    path.join(nm, 'base-side.mjs'),
    'export function BaseSideService(o) { return o }\n' +
      'export const settingsLib = globalThis.__settings\n'
  )
  // Node needs the '.js' extension in relative imports, so add it while copying.
  for (const sub of ['utils', 'app-side', 'shared']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true })
    for (const f of fs.readdirSync(path.join(ROOT, sub))) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, f), 'utf8')
      fs.writeFileSync(
        path.join(dir, sub, f),
        src.replace(/from '(\.\.?\/[^']+)'/g, (m, p) => "from '" + p + ".js'")
      )
    }
  }

  // message-side imports @zos/utils for its logger; stub it for Node.
  const zos = path.join(dir, 'node_modules', '@zos', 'utils')
  fs.mkdirSync(zos, { recursive: true })
  fs.writeFileSync(path.join(zos, 'package.json'), JSON.stringify({ name: '@zos/utils', type: 'module', main: 'index.js' }))
  fs.writeFileSync(
    path.join(zos, 'index.js'),
    'export const log = { getLogger: () => ({ log() {}, error() {}, debug() {} }) }\nexport const px = (v) => v\n'
  )

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }))

  // The Zepp OS runtime provides AppSideService(); here it just hands back the
  // options object so the tests can call onRequest directly.
  globalThis.__pushed = []
  globalThis.AppSideService = (o) => {
    o.call = (msg) => { globalThis.__pushed.push(msg) }
    globalThis.__sideOptions = o
  }
  const store = new Map()
  globalThis.__settings = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => { store.delete(k); return true },
    clear: () => store.clear()
  }
  globalThis.fetch = responseFactory
  globalThis.__store = store
  return import('file://' + path.join(dir, 'app-side', 'index.js').replace(/\\/g, '/'))
}

function ask(method, params) {
  return new Promise((resolve) => {
    globalThis.__sideOptions.onRequest({ method, params: params || {} }, (err, data) => resolve(data))
  })
}

// ---------------------------------------------------------------------------
// watch page, with the Zepp OS runtime stubbed out
// ---------------------------------------------------------------------------

// page/index.js imports the runtime directly, so it is built here inside a temp
// tree where that runtime is a stub. The paint paths are then driven for real:
// what ends up on the widgets is asserted, not what the source text contains.
async function loadPage() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-page-'))
  const put = (rel, src) => {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, src)
  }
  const pkg = (name, main) => put(path.join('node_modules', name, 'package.json'), JSON.stringify({ name, type: 'module', main }))

  put('package.json', JSON.stringify({ type: 'module' }))

  pkg('i18n', 'index.js')
  put('node_modules/i18n/index.js', 'export function gettext(id) { return globalThis.__t ? globalThis.__t(id) : id }')

  // The page asks @zos/i18n for the current language, as Zepp OS documents.
  pkg('@zos/i18n', 'index.js')
  put('node_modules/@zos/i18n/index.js', 'export function getText(id) { return globalThis.__t ? globalThis.__t(id) : id }')

  pkg('@zos/ui', 'index.js')
  put('node_modules/@zos/ui/index.js', [
    'const mk = (prefix) => new Proxy({}, { get: (_, k) => prefix + k })',
    'export const widget = mk("W:")',
    'export const prop = mk("P:")',
    'export const align = { CENTER_H: "ch", CENTER_V: "cv" }',
    'export const text_style = { NONE: 0, WRAP: 1 }',
    'export const created = []',
    'export function createWidget(type, opts) {',
    '  const w = { type, props: Object.assign({}, opts), setProperty(p, v) { this.props[p] = v } }',
    '  created.push(w)',
    '  return w',
    '}'
  ].join('\n'))

  pkg('@zos/utils', 'index.js')
  put('node_modules/@zos/utils/index.js', 'export const log = { getLogger: () => ({ log() {}, error() {} }) }')

  pkg('@zos/device', 'index.js')
  put('node_modules/@zos/device/index.js',
    'export function getDeviceInfo() { return { width: 480, height: 480, screenShape: 1 } }\n' +
    'export const SCREEN_SHAPE_SQUARE = 2')

  pkg('@zos/interaction', 'index.js')
  pkg('@zos/storage', 'index.js')
  put('node_modules/@zos/storage/index.js', [
    'export class LocalStorage {',
    '  setItem(k, v) { globalThis.__pageStore.set(k, v) }',
    '  getItem(k, d) { return globalThis.__pageStore.has(k) ? globalThis.__pageStore.get(k) : d }',
    '  removeItem(k) { return globalThis.__pageStore.delete(k) }',
    '  clear() { globalThis.__pageStore.clear() }',
    '}',
    'export const localStorage = new LocalStorage()'
  ].join('\n'))

  pkg('@zos/sensor', 'index.js')
  put('node_modules/@zos/sensor/index.js', [
    'export const VIBRATOR_SCENE_SHORT_LIGHT = 1',
    'export class Vibrator {',
    '  start(option) { globalThis.__vibrations.push(option) }',
    '}',
    'export class Time { constructor() { this.cb = null } onPerMinute(cb) { this.cb = cb } }'
  ].join('\n'))

  pkg('@zos/app', 'index.js')
  put('node_modules/@zos/app/index.js', [
    'export function queryPermission() { return [globalThis.__permission.query] }',
    'export function requestPermission(o) { const r = globalThis.__permission.request; if (!globalThis.__permission.silent && o && o.callback) o.callback([r]); return r }'
  ].join('\n'))

  pkg('@zos/app-service', 'index.js')
  put('node_modules/@zos/app-service/index.js', [
    'export function start(o) { globalThis.__appServices.push({ op: "start", file: o.file }); if (globalThis.__startCode !== undefined) return globalThis.__startCode; if (o.complete_func) o.complete_func({ file: o.file, result: true }); return true }',
    'export function stop(o) { globalThis.__appServices.push({ op: "stop", file: o.file }); if (o.complete_func) o.complete_func({ file: o.file, result: true }); return true }'
  ].join('\n'))

  put('node_modules/@zos/interaction/index.js', [
    'export function onGesture() {}',
    'export function offGesture() {}',
    'export const GESTURE_LEFT = 1',
    'export const GESTURE_RIGHT = 2',
    'export function onKey() {}',
    'export function offKey() {}',
    'export const KEY_UP = 3',
    'export const KEY_DOWN = 4',
    'export const KEY_HOME = 5',
    'export const KEY_EVENT_CLICK = 6',
    'export function onDigitalCrown() {}',
    'export function offDigitalCrown() {}'
  ].join('\n'))

  put('node_modules/@zeppos/zml/package.json', JSON.stringify({
    name: '@zeppos/zml',
    type: 'module',
    exports: { './base-page': './base-page.js' }
  }))
  put('node_modules/@zeppos/zml/base-page.js',
    'export function BasePage(o) { if (!o.request) o.request = () => Promise.resolve({}); return o }')

  for (const sub of ['utils', 'page']) {
    for (const f of fs.readdirSync(path.join(ROOT, sub))) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, f), 'utf8')
      put(path.join(sub, f), src.replace(/from '(\.\.?\/[^']+)'/g, (m, p) => (/[.]js$/.test(p) ? m : "from '" + p + ".js'")))
    }
  }

  globalThis.__t = t
  globalThis.__page = null
  globalThis.__pageStore = new Map()
  globalThis.__vibrations = []
  globalThis.__appServices = []
  globalThis.__permission = { query: 2, request: 2 }
  // The runtime's global Page() hands the options object straight back.
  globalThis.Page = (o) => { globalThis.__page = o }
  await import('file://' + path.join(dir, 'page', 'index.js').replace(/\\/g, '/'))
  return globalThis.__page
}

// A reading from two minutes ago, so the header has a real age to show.
function pageView(fmt) {
  return Object.assign(fmt.toViewModel(SAMPLE, IMPERIAL), {
    updatedAt: Math.floor(Date.now() / 1000) - 120
  })
}

const PAGE_CFG = { stationId: '12345', token: 'abc', units: 'imperial', autoRefresh: false }

test('watch page: a failed refresh keeps the reading and marks it stale', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const view = pageView(fmt)
  page.state.config = PAGE_CFG
  page.build()
  const w = page.state.widgets
  // The page starts its age timer in build(): always release it, or a failing
  // assertion would leave the test runner waiting on an open interval.
  try {
    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, view))
    assert.equal(w.temp.props['P:VISIBLE'], true, 'a reading is on screen')
    assert.equal(w.status.props['P:VISIBLE'], false)
    assert.equal(w.cond.props['P:TEXT'], 'Daylight  \u00b7  2m ago')

    page.applyResult({
      ok: false, error: 'NETWORK', message: 'No connection to Tempest', config: PAGE_CFG, stale: view
    })
    assert.equal(w.temp.props['P:VISIBLE'], true, 'the last reading stays on screen')
    assert.equal(w.status.props['P:VISIBLE'], false, 'the badge does not sit over an empty screen')
    assert.equal(w.retry.props['P:VISIBLE'], false)
    assert.equal(w.cond.props['P:TEXT'], 'Stale  \u00b7  Daylight  \u00b7  2m ago')
    assert.equal(w.cond.props['P:COLOR'], 0xffb74d, 'the header is amber')
    assert.equal(w.note.props['P:VISIBLE'], true)
    assert.equal(w.note.props['P:TEXT'], EN.lastRefreshFailed)
    assert.equal(page.state.dots[0].props['P:VISIBLE'], true, 'paging still works')

    page.showPage(8)
    assert.equal(w.note.props['P:VISIBLE'], false, 'the support page stays clean')
    page.showPage(0)

    // A rejected token is not a transient failure: the whole screen explains it.
    page.applyResult({ ok: false, error: 'AUTH', message: 'Tempest rejected the access token', config: PAGE_CFG, stale: view })
    assert.equal(w.status.props['P:VISIBLE'], true)
    assert.equal(w.temp.props['P:VISIBLE'], false)
    assert.equal(w.note.props['P:VISIBLE'], false)
  } finally {
    page.stopTimers()
  }
})

test('watch page: a request that never answers times out and frees refresh', async (tc) => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.build()
  const w = page.state.widgets
  page.request = () => new Promise(() => {})   // the phone never answers

  tc.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    page.load(true)
    assert.equal(page.state.loading, true, 'the page waits')
    tc.mock.timers.tick(15000)
    assert.equal(page.state.loading, false, 'the page stops waiting')
    assert.equal(page.state.error, 'TIMEOUT')
    assert.equal(w.status.props['P:VISIBLE'], true)
    assert.equal(w.status.props['P:TEXT'], EN.timeoutHelp)
    assert.equal(w.retry.props['P:VISIBLE'], true, 'a retry is offered')

    // With a reading on screen the same timeout keeps it and explains itself.
    page.state.error = null
    page.state.view = pageView(fmt)
    page.load(true)
    assert.equal(page.state.loading, true, 'the refresh button works again')
    tc.mock.timers.tick(15000)
    assert.equal(w.temp.props['P:VISIBLE'], true, 'the reading is not hidden')
    assert.equal(w.status.props['P:VISIBLE'], false)
    assert.equal(w.note.props['P:TEXT'], EN.lastRefreshFailed)
  } finally {
    page.stopTimers()
  }
})

test('watch page: launch asks for weather and config together, and paints the cached screen', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const cached = Object.assign(pageView(fmt), { stationName: 'Backyard' })
  globalThis.__pageStore.set('tempestCachedView', cached)
  const calls = []
  page.request = (req) => {
    calls.push(req.method)
    return new Promise(() => {})
  }
  try {
    page.onInit()
    assert.equal(calls[0], 'GET_WEATHER', 'the reading starts without waiting for config')
    assert.equal(calls[1], 'GET_CONFIG')
    assert.equal(page.state.view.stationName, 'Backyard', 'the cached screen is ready at once')
  } finally {
    page.stopTimers()
  }
})

test('watch page: a cached screen keeps a numeric station id when config loads', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const cached = Object.assign(pageView(fmt), { stationName: 'Backyard', stationId: 12345 })
  globalThis.__pageStore.set('tempestCachedView', cached)
  page.build()
  const w = page.state.widgets
  page.request = (req) => {
    if (req.method === 'GET_CONFIG') return Promise.resolve({ config: PAGE_CFG, pendingTest: false, pendingStations: false })
    return new Promise(() => {})
  }
  try {
    page.onInit()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(String(page.state.config.stationId), '12345')
    assert.equal(page.state.view && page.state.view.stationName, 'Backyard', 'the cached screen is not dropped by the type of the id')
    assert.equal(w.status.props['P:VISIBLE'], false, 'the cached reading stays on screen')
    assert.equal(w.temp.props['P:VISIBLE'], true)
  } finally {
    page.stopTimers()
  }
})

test('watch page: a failed config request does not claim the station is missing', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const cached = Object.assign(pageView(fmt), { stationName: 'Backyard' })
  globalThis.__pageStore.set('tempestCachedView', cached)
  page.build()
  const w = page.state.widgets
  let resolveWeather
  page.request = (req) => {
    if (req.method === 'GET_CONFIG') return Promise.reject(new Error('side service not ready'))
    if (req.method === 'GET_WEATHER') return new Promise((resolve) => { resolveWeather = resolve })
    return new Promise(() => {})
  }
  try {
    page.onInit()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(page.state.config, null, 'no empty config is invented')
    assert.equal(w.status.props['P:VISIBLE'], false, 'the cached reading stays on screen')
    assert.equal(w.temp.props['P:VISIBLE'], true, 'the cached reading stays on screen')
    assert.notEqual(w.status.props['P:TEXT'], EN.noStationHelp, 'the station is not called missing')

    // The reading reply carries the config, so the page recovers by itself.
    resolveWeather(Object.assign({ ok: true, config: PAGE_CFG }, pageView(fmt)))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(page.state.config.stationId, '12345')
    assert.equal(page.state.error, null)
    assert.equal(w.temp.props['P:VISIBLE'], true)
    assert.equal(w.title.props['P:TEXT'], 'Backyard')
  } finally {
    page.stopTimers()
  }
})

test('watch page: pending station and check requests are only asked when flagged', async () => {
  const page = await loadPage()
  const calls = []
  page.request = (req) => {
    calls.push(req.method)
    if (req.method === 'GET_CONFIG') {
      return Promise.resolve({ config: PAGE_CFG, pendingTest: true, pendingStations: false })
    }
    return Promise.resolve({})
  }
  try {
    page.onInit()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.ok(calls.includes('GET_PENDING_TEST'))
    assert.ok(!calls.includes('GET_PENDING_STATIONS'), 'no empty station request at startup')
  } finally {
    page.stopTimers()
  }
})

test('watch page: the forecast is fetched only when a forecast page opens', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const calls = []
  page.state.config = PAGE_CFG
  page.request = (req) => {
    calls.push(req.method)
    if (req.method === 'GET_WEATHER') return Promise.resolve({ ok: true, config: PAGE_CFG, ...pageView(fmt) })
    if (req.method === 'FETCH_FORECAST') {
      return Promise.resolve({ ok: true, config: PAGE_CFG, tempUnit: '\u00b0F', days: [] })
    }
    return Promise.resolve({})
  }
  page.build()
  try {
    page.load(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.ok(!calls.includes('FETCH_FORECAST'), 'a reading refresh on page 1 does not fetch the forecast')
    page.showPage(5)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.ok(calls.includes('FETCH_FORECAST'), 'opening the forecast page fetches it')
  } finally {
    page.stopTimers()
  }
})

test('watch page: the station page lists stations and switches on tap', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const calls = []
  page.state.config = PAGE_CFG
  page.state.view = pageView(fmt)
  page.request = (req) => {
    calls.push(req)
    if (req.method === 'LIST_STATIONS') {
      return Promise.resolve({
        ok: true,
        stations: [{ id: '12345', name: 'Backyard' }, { id: '999', name: 'Roof' }]
      })
    }
    if (req.method === 'SET_STATION') {
      return Promise.resolve({ ok: true, config: Object.assign({}, PAGE_CFG, { stationId: req.params.stationId }) })
    }
    if (req.method === 'GET_WEATHER') {
      return Promise.resolve({ ok: false, error: 'NETWORK', message: 'No connection to Tempest' })
    }
    return Promise.resolve({})
  }
  page.build()
  try {
    page.showPage(7)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const btns = page.state.stationBtns
    assert.equal(btns[0].props['P:VISIBLE'], true)
    assert.equal(btns[0].props['P:TEXT'], '\u2713 Backyard')
    assert.equal(btns[1].props['P:TEXT'], 'Roof')
    btns[1].props.click_func()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const set = calls.find((c) => c.method === 'SET_STATION')
    assert.ok(set, 'tapping a station sends SET_STATION')
    assert.equal(set.params.stationId, '999')
    assert.equal(page.state.config.stationId, '999')
    assert.ok(calls.some((c) => c.method === 'GET_WEATHER'), 'the new station is fetched')
  } finally {
    page.stopTimers()
  }
})

test('watch page: lightning shows an amber line and vibrates once per new alert', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const storm = Object.assign(pageView(fmt), { strikesLastHour: 3, lastStrikeEpoch: OBS_TIME })
  page.state.config = PAGE_CFG
  page.build()
  const w = page.state.widgets
  try {
    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, storm))
    assert.equal(globalThis.__vibrations.length, 1, 'a new lightning alert vibrates once')
    assert.equal(w.note.props['P:VISIBLE'], true)
    assert.equal(w.note.props['P:TEXT'], 'Lightning nearby')
    assert.equal(w.note.props['P:COLOR'], 0xffb74d, 'the alert line is amber')

    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, storm))
    assert.equal(globalThis.__vibrations.length, 1, 'the same alert does not vibrate again')

    const nextStrike = Object.assign({}, storm, { lastStrikeEpoch: OBS_TIME + 60 })
    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, nextStrike))
    assert.equal(globalThis.__vibrations.length, 2, 'a newer strike is a new alert')
  } finally {
    page.stopTimers()
  }
})

test('watch page: an unchanged header is not set on the widget again', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.build()
  const w = page.state.widgets
  const view = pageView(fmt)
  page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, view))
  try {
    let writes = 0
    const original = w.cond.setProperty.bind(w.cond)
    w.cond.setProperty = (key, value) => {
      writes++
      original(key, value)
    }
    page.refreshAge()
    assert.equal(writes, 0, 'repainting the same header writes nothing')
  } finally {
    page.stopTimers()
  }
})

test('watch page: an unchanged reading does not write watch storage again', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const cfg = Object.assign({}, PAGE_CFG)
  const view = pageView(fmt)
  page.state.config = cfg
  page.build()
  try {
    page.applyResult(Object.assign({ ok: true, config: cfg }, view))
    let writes = 0
    const original = globalThis.__pageStore.set.bind(globalThis.__pageStore)
    globalThis.__pageStore.set = (key, value) => {
      writes++
      return original(key, value)
    }
    try {
      page.applyResult(Object.assign({ ok: true, config: cfg }, view))
      assert.equal(writes, 0, 'the same observation writes nothing to watch storage')
    } finally {
      globalThis.__pageStore.set = original
    }
  } finally {
    page.stopTimers()
  }
})

test('watch page: a failed station switch shows its error under the list', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.state.view = pageView(fmt)
  page.state.stations = [{ id: '12345', name: 'Backyard' }, { id: '999', name: 'Roof' }]
  page.state.stationsAt = Date.now()
  page.request = (req) => {
    if (req.method === 'SET_STATION') {
      return Promise.resolve({ ok: false, error: 'NETWORK', message: 'Station switch failed' })
    }
    return Promise.resolve({})
  }
  page.build()
  try {
    page.showPage(7)
    const btns = page.state.stationBtns
    btns[1].props.click_func()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const w = page.state.widgets
    assert.equal(page.state.stationChanging, false)
    assert.equal(page.state.stationsError, 'NETWORK')
    assert.equal(w.note.props['P:VISIBLE'], true)
    assert.equal(w.note.props['P:TEXT'], 'Station switch failed')
    assert.equal(btns[1].props['P:VISIBLE'], true, 'the list stays usable after the error')
  } finally {
    page.stopTimers()
  }
})

test('watch page: a station request that never answers times out', async (tc) => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.state.view = pageView(fmt)
  page.state.stations = [{ id: '12345', name: 'Backyard' }, { id: '999', name: 'Roof' }]
  page.state.stationsAt = Date.now()
  page.request = () => new Promise(() => {})
  tc.mock.timers.enable({ apis: ['setTimeout'] })
  page.build()
  try {
    page.showPage(7)
    page.state.stationBtns[1].props.click_func()
    tc.mock.timers.tick(15000)
    assert.equal(page.state.stationsError, 'TIMEOUT')
    assert.equal(page.state.stationChanging, false)
    assert.equal(page.state.widgets.note.props['P:TEXT'], EN.timeoutHelp)
  } finally {
    page.stopTimers()
  }
})

test('watch page: a token change clears the old account list and forecast', async () => {
  const page = await loadPage()
  page.state.config = PAGE_CFG
  page.state.forecast = { units: 'imperial', tempUnit: '\u00b0F', days: [], hours: [] }
  page.state.forecastAt = Date.now()
  page.state.stations = [{ id: '12345', name: 'Backyard' }]
  page.state.stationsAt = Date.now()
  page.request = () => Promise.resolve({})
  page.onCall({ params: { config: Object.assign({}, PAGE_CFG, { token: 'new-token' }) } })
  assert.deepEqual(page.state.stations, [])
  assert.equal(page.state.stationsAt, 0)
  assert.equal(page.state.forecast, null)
  page.stopTimers()
})

test('watch page: a late forecast reply cannot undo a units change', async () => {
  const page = await loadPage()
  const resolvers = []
  page.state.config = PAGE_CFG
  page.state.page = 5
  page.request = (req) => {
    if (req.method === 'FETCH_FORECAST') {
      return new Promise((resolve) => resolvers.push(resolve))
    }
    return Promise.resolve({})
  }
  page.loadForecast(false)
  page.onCall({ params: { config: Object.assign({}, PAGE_CFG, { units: 'metric' }) } })
  assert.equal(page.state.config.units, 'metric')
  assert.equal(resolvers.length, 2, 'the config change starts a fresh forecast request')
  resolvers[0]({ ok: true, config: PAGE_CFG, units: 'imperial', tempUnit: '\u00b0F', days: [{ high: 70, low: 50 }], hours: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(page.state.forecast, null, 'the old-unit forecast reply is dropped')
  page.stopTimers()
})

test('watch page: a late reading reply cannot overwrite a new station', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.state.view = pageView(fmt)
  page.state.stations = [{ id: '12345', name: 'Backyard' }, { id: '999', name: 'Roof' }]
  page.state.stationsAt = Date.now()
  const readings = []
  page.request = (req) => {
    if (req.method === 'SET_STATION') {
      return Promise.resolve({ ok: true, config: Object.assign({}, PAGE_CFG, { stationId: '999' }) })
    }
    if (req.method === 'GET_WEATHER') {
      return new Promise((resolve) => readings.push({ resolve: resolve }))
    }
    return Promise.resolve({})
  }
  page.build()
  try {
    page.showPage(7)
    page.load(true)
    assert.equal(readings.length, 1)
    page.state.stationBtns[1].props.click_func()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(readings.length, 2, 'the new station starts its own reading request')
    readings[0].resolve(Object.assign({ ok: true, config: PAGE_CFG }, pageView(fmt)))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(page.state.view, null, 'the old station reply is dropped')
    assert.equal(page.state.loading, true, 'the new station reply is still awaited')
    const roof = Object.assign(pageView(fmt), { stationId: '999', stationName: 'Roof' })
    readings[1].resolve(Object.assign({ ok: true, config: Object.assign({}, PAGE_CFG, { stationId: '999' }) }, roof))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(page.state.view.stationName, 'Roof')
    assert.equal(page.state.config.stationId, '999')
  } finally {
    page.stopTimers()
  }
})

test('watch page: the first resume keeps the startup request timeout armed', async (tc) => {
  const page = await loadPage()
  page.state.config = PAGE_CFG
  page.request = () => new Promise(() => {})
  tc.mock.timers.enable({ apis: ['setTimeout'] })
  page.build()
  try {
    page.onInit()
    page.onResume()
    tc.mock.timers.tick(15000)
    assert.equal(page.state.loading, false)
    assert.equal(page.state.error, 'TIMEOUT')
  } finally {
    page.stopTimers()
  }
})

test('watch page: the cached screen keeps the token off the watch', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const cfg = Object.assign({}, PAGE_CFG, { token: 'secret-token' })
  page.state.config = PAGE_CFG
  page.request = () => Promise.resolve({})
  page.build()
  try {
    page.applyResult(Object.assign({ ok: true, config: cfg }, pageView(fmt)))
    const cached = globalThis.__pageStore.get('tempestCachedView')
    assert.ok(cached, 'the view is cached for the next launch')
    assert.equal(cached.stationName, 'Backyard')
    assert.equal(cached.config, undefined)
    assert.equal(cached.token, undefined)
    assert.equal(cached.ok, undefined)
  } finally {
    page.stopTimers()
  }
})

test('side service: GET_CONFIG reports pending work without consuming it', async () => {
  await loadSideService(async () => ({ status: 200, body: JSON.stringify(SAMPLE) }))
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  let data = await ask('GET_CONFIG', {})
  assert.equal(data.pendingTest, false)
  assert.equal(data.pendingStations, false)
  globalThis.__store.set('tempestPendingTest', JSON.stringify({ stationId: '12345', token: 'abc', at: Date.now() }))
  data = await ask('GET_CONFIG', {})
  assert.equal(data.pendingTest, true)
  assert.equal(data.pendingStations, false)
  assert.ok(globalThis.__store.has('tempestPendingTest'), 'GET_CONFIG leaves the request to be answered')
})

test('side service: SET_STATION updates the shared config', async () => {
  await loadSideService(async () => ({ status: 200, body: JSON.stringify(SAMPLE) }))
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  const data = await ask('SET_STATION', { stationId: '999' })
  assert.equal(data.ok, true)
  assert.equal(data.config.stationId, '999')
  const stored = JSON.parse(globalThis.__settings.getItem('tempestConfig'))
  assert.equal(stored.stationId, '999')
  assert.equal(stored.token, 'abc')
  assert.equal(stored.units, 'metric')
})

test('side service: the station picker lists what the token can read', async () => {
  let calledUrl = null
  await loadSideService(async (opts) => {
    calledUrl = opts && opts.url
    return {
      status: 200,
      body: JSON.stringify({
        status: { status_code: 0 },
        stations: [
          { station_id: 111, name: 'Backyard' },
          { station_id: 222, public_name: 'Roof' }
        ]
      })
    }
  })

  // A token is required before anything is asked.
  const noToken = await ask('LIST_STATIONS', {})
  assert.equal(noToken.ok, false)
  assert.equal(noToken.error, 'NO_TOKEN')
  assert.equal(calledUrl, null)

  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  const data = await ask('LIST_STATIONS', {})
  assert.equal(calledUrl, 'https://swd.weatherflow.com/swd/rest/stations?token=abc')
  assert.equal(data.ok, true)
  assert.deepEqual(data.stations, [
    { id: '111', name: 'Backyard' },
    { id: '222', name: 'Roof' }
  ])
})

test('side service: a parked station list is answered and left for the settings page', async () => {
  await loadSideService(async () => ({
    status: 200,
    body: JSON.stringify({ stations: [{ station_id: 111, name: 'Backyard' }] })
  }))
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))

  assert.equal((await ask('GET_PENDING_STATIONS', {})).pending, false, 'nothing parked yet')

  globalThis.__store.set('tempestStationsRequest', JSON.stringify({ at: Date.now() }))
  const data = await ask('GET_PENDING_STATIONS', {})
  assert.equal(data.pending, true)
  assert.equal(data.result.ok, true)
  assert.equal(globalThis.__store.has('tempestStationsRequest'), false, 'the request is consumed')
  const stored = JSON.parse(globalThis.__store.get('tempestStationsResult'))
  assert.deepEqual(stored.stations, [{ id: '111', name: 'Backyard' }])
})

test('side service: no station configured', async () => {
  await loadSideService(async () => {
    throw new Error('should not be called')
  })
  const data = await ask('GET_WEATHER', {})
  assert.equal(data.ok, false)
  assert.equal(data.error, 'NO_STATION')
})

test('side service: fetches, maps and caches', async () => {
  let calledUrl = null
  await loadSideService(async (opts) => {
    calledUrl = opts && opts.url
    return { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  const data = await ask('GET_WEATHER', { force: true })
  // Tempest documents the token as a query parameter: no auth header is assumed.
  assert.equal(calledUrl, 'https://swd.weatherflow.com/swd/rest/observations/station/12345?token=abc')
  assert.equal(data.ok, true)
  assert.equal(data.temp, 28)
  assert.equal(data.humidity, 78)
  assert.ok(globalThis.__store.get('tempestCache'), 'cache written')

  // Second call inside 60s is served from the cache without a request.
  let secondCall = false
  globalThis.fetch = async () => {
    secondCall = true
    return { status: 200, body: JSON.stringify(SAMPLE) }
  }
  const cached = await ask('GET_WEATHER', {})
  assert.equal(cached.ok, true)
  assert.equal(cached.cached, true)
  assert.equal(secondCall, false)
})

test('side service: 401 becomes an auth error', async () => {
  await loadSideService(async () => ({ status: 401, body: '{}' }))
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'bad' }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'AUTH')
})

test('side service: a timeout is reported as a timeout, not as no signal', async () => {
  await loadSideService(async () => {
    throw new Error('timeout')
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  const view = { stationId: '12345', temp: 20 }
  globalThis.__store.set('tempestCache', JSON.stringify({ stationId: '12345', units: 'metric', fetchedAt: 1, view }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'TIMEOUT')
  assert.match(data.message, /did not answer in time/i)
  assert.equal(data.stale.temp, 20, 'the last reading is still shown')
})

test('side service: a fetch that never settles is cut off by the deadline', async (tc) => {
  await loadSideService(() => new Promise(() => {}))
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  tc.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = ask('GET_WEATHER', { force: true })
  tc.mock.timers.tick(12000)
  const data = await pending
  assert.equal(data.ok, false)
  assert.equal(data.error, 'TIMEOUT')
  assert.match(data.message, /did not answer in time/i)
})

test('side service: a units change is not served from the old cache', async () => {
  let calls = 0
  await loadSideService(async () => {
    calls++
    return { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'imperial' }))
  const first = await ask('GET_WEATHER', { force: true })
  assert.equal(first.units, 'imperial')

  const again = await ask('GET_WEATHER', {})
  assert.equal(again.cached, true, 'the same units are served from the cache')
  assert.equal(calls, 1)

  // The cached view is in °F: after a switch to metric it must be fetched again.
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  const metric = await ask('GET_WEATHER', {})
  assert.equal(metric.cached, undefined, 'the old units are not reused')
  assert.equal(metric.units, 'metric')
  assert.equal(metric.temp, 28)
  assert.equal(calls, 2)
})

test('side service: a dropped connection is a network error', async () => {
  await loadSideService(async () => {
    throw new Error('ECONNRESET')
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'NETWORK')
})

// --- forecast --------------------------------------------------------------

test('side service: FETCH_FORECAST returns two days and caches them', async () => {
  let calledUrl = null
  await loadSideService(async (opts) => {
    calledUrl = opts && opts.url
    return { status: 200, body: JSON.stringify(FORECAST) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  const data = await ask('FETCH_FORECAST', { force: true })
  assert.match(calledUrl, /better_forecast\?station_id=12345&token=abc$/)
  assert.equal(data.ok, true)
  assert.equal(data.days.length, 2)
  assert.equal(data.days[0].high, 25.4)
  assert.ok(globalThis.__store.get('tempestForecastCache'), 'forecast cache written')

  let secondCall = false
  globalThis.fetch = async () => {
    secondCall = true
    return { status: 200, body: JSON.stringify(FORECAST) }
  }
  const cached = await ask('FETCH_FORECAST', {})
  assert.equal(cached.ok, true)
  assert.equal(cached.cached, true)
  assert.equal(secondCall, false)
})

test('side service: FETCH_FORECAST keeps the last forecast when Tempest fails', async () => {
  await loadSideService(async () => {
    throw new Error('timeout')
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc', units: 'metric' }))
  globalThis.__store.set('tempestForecastCache', JSON.stringify({
    stationId: '12345',
    units: 'metric',
    fetchedAt: 1,
    view: { units: 'metric', days: [{ high: 20, low: 10, precip: 0, conditions: 'Clear' }] }
  }))
  const data = await ask('FETCH_FORECAST', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'TIMEOUT')
  assert.equal(data.stale.days[0].high, 20)
})

test('side service: FETCH_FORECAST asks for a station and a token first', async () => {
  let called = false
  await loadSideService(async () => {
    called = true
    return { status: 200, body: JSON.stringify(FORECAST) }
  })
  const noStation = await ask('FETCH_FORECAST', {})
  assert.equal(noStation.error, 'NO_STATION')
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345' }))
  const noToken = await ask('FETCH_FORECAST', {})
  assert.equal(noToken.error, 'NO_TOKEN')
  assert.equal(called, false)
})

// --- settings page test button -------------------------------------------

test('side service: TEST_CONNECTION returns a human line on success', async () => {
  await loadSideService(async () => ({ status: 200, body: JSON.stringify(SAMPLE) }))
  const data = await ask('TEST_CONNECTION', { stationId: '12345', token: 'abc' })
  assert.equal(data.ok, true)
  assert.match(data.message, /^Connected: Backyard/)
})

test('side service: TEST_CONNECTION reports a bad station without throwing', async () => {
  await loadSideService(async () => ({ status: 404, body: '{}' }))
  const data = await ask('TEST_CONNECTION', { stationId: '99999', token: 'abc' })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'BAD_STATION')
  assert.ok(data.message.length > 0)
})

// --- token is required ------------------------------------------------------

test('config: station ID alone is not ready; the token is required', async () => {
  const c = await loadEsm('utils/constants.js')
  const onlyId = c.normalizeConfig({ stationId: '12345' })
  assert.equal(c.isConfigured(onlyId), true)
  assert.equal(c.hasToken(onlyId), false)
  assert.equal(c.isReady(onlyId), false)
  assert.equal(c.hasToken(c.normalizeConfig({ stationId: '12345', token: '   ' })), false, 'whitespace is not a token')
  assert.equal(c.isReady(c.normalizeConfig({ stationId: '12345', token: 'abc' })), true)
  assert.equal(c.isReady(c.normalizeConfig({ token: 'abc' })), false)
})

test('side service: station ID only gives a NO_TOKEN setup prompt and makes no request', async () => {
  let called = false
  await loadSideService(async () => {
    called = true
    return { status: 401, body: '{"status":{"status_code":401,"status_message":"UNAUTHORIZED"}}' }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345' }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'NO_TOKEN')
  assert.match(data.message, /token/i)
  assert.equal(called, false, 'no request without a token')
})

test('side service: TEST_CONNECTION with station ID only asks for the token', async () => {
  let called = false
  await loadSideService(async () => {
    called = true
    return { status: 401, body: '{}' }
  })
  const data = await ask('TEST_CONNECTION', { stationId: '12345' })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'NO_TOKEN')
  assert.equal(called, false)
})

test('side service: missing station ID gives the NO_STATION setup prompt even with a token', async () => {
  let called = false
  await loadSideService(async () => {
    called = true
    return { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '', token: 'abc' }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(data.ok, false)
  assert.equal(data.error, 'NO_STATION')
  assert.equal(called, false)
  const t = await ask('TEST_CONNECTION', { token: 'abc' })
  assert.equal(t.error, 'NO_STATION')
})

test('watch page and settings: setup prompts for both fields, token never called optional', () => {
  const page = fs.readFileSync(path.join(ROOT, 'page/index.js'), 'utf8')
  const po = fs.readFileSync(path.join(ROOT, 'page/i18n/en-US.po'), 'utf8')
  assert.ok(page.includes('ERR.NO_STATION'), 'watch prompts for the station ID')
  assert.ok(page.includes('ERR.NO_TOKEN'), 'watch prompts for the token')
  assert.ok(page.includes("getText('noStationHelp')"), 'the station prompt is localized')
  assert.ok(page.includes("getText('noTokenHelp')"), 'the token prompt is localized')
  for (const id of ['noStationHelp', 'noTokenHelp', 'authHelp', 'badStationHelp', 'badDataHelp']) {
    assert.ok(po.includes('msgid "' + id + '"'), id + ' has a string')
  }
  const settings = fs.readFileSync(path.join(ROOT, 'setting/index.js'), 'utf8')
  assert.ok(settings.includes("gettext('enterTokenFirst')"), 'settings check refuses to run without a token')
  for (const f of ['setting/i18n/en-US.po', 'README.md', 'docs/INSTALL.md', 'utils/constants.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    assert.ok(!/token[^\n]{0,40}optional|optional[^\n]{0,40}token/i.test(src), f + ' still calls the token optional')
  }
  const setPo = fs.readFileSync(path.join(ROOT, 'setting/i18n/en-US.po'), 'utf8')
  for (const id of [
    'token', 'enterTokenFirst', 'tokenMissing', 'autoRefresh',
    'autoOff', 'auto1', 'auto5', 'auto15', 'auto30',
    'cardLine', 'cardFeels', 'cardRain', 'cardWind', 'cardTrend',
    'backgroundAlerts', 'bgOn', 'bgOff', 'clearToken', 'clearData', 'confirmClear'
  ]) {
    assert.ok(setPo.includes('msgid "' + id + '"'), id + ' has a string')
  }
})

test('settings page: the button asks the side service, it does not fetch itself', () => {
  const src = fs.readFileSync(path.join(ROOT, 'setting/index.js'), 'utf8')
  assert.ok(src.includes("method: 'TEST_CONNECTION'"), 'asks the side service')
  assert.ok(!/fetch\(/.test(src), 'no direct fetch in the settings page')
})

test('settings page: the parked-check poller stops and its timer is released', () => {
  const src = fs.readFileSync(path.join(ROOT, 'setting/index.js'), 'utf8')
  assert.match(src, /stopPolling\(\)\s*\{/, 'stopPolling is a real method')
  assert.match(src, /clearInterval\(this\.state\.pollTimer\)/, 'the interval is cleared')
  assert.match(src, /this\.clearWatchTimer\(\)/, 'the answer timeout is cleared')
  assert.ok(src.includes('PENDING_RESULT_KEY'), 'the answer has its own key')
  assert.ok(!/stopPolling = \(\) => \{\}/.test(src), 'no no-op stopPolling')
  assert.match(src, /onDestroy\(\)\s*\{[^}]*stopPolling\(\)[^}]*clearWatchTimer\(\)/, 'leaving the page releases both timers')
})

test('support screen: the exact donation text with a literal $JosephWMI', () => {
  const po = fs.readFileSync(path.join(ROOT, 'page/i18n/en-US.po'), 'utf8')
  const m = po.match(/msgid "supportText"\r?\nmsgstr "(.*)"/)
  assert.ok(m, 'supportText is a plain msgstr (no interpolation)')
  assert.equal(m[1], 'Thanks for downloading this app! To donate: CashApp: $JosephWMI')
  const page = fs.readFileSync(path.join(ROOT, 'page/index.js'), 'utf8')
  assert.ok(page.includes("getText('supportText')"), 'body shows the translated support text')
  assert.ok(page.includes("setText(w.supTitle, '')"), 'no extra title text')
  assert.ok(!page.includes('${'), 'no template interpolation in the page')
})

test('watch page: localized, swipeable and auto refreshing', () => {
  const src = fs.readFileSync(path.join(ROOT, 'page/index.js'), 'utf8')
  assert.match(src, /from '@zos\/i18n'/, 'watch strings come from getText')
  assert.ok(!/RETRY_TEXT/.test(src), 'the retry label is translated too')
  assert.match(src, /onGesture\(\{/, 'swipe gestures are registered')
  assert.match(src, /offGesture\(\)/, 'the gesture listener is released')
  assert.match(src, /GESTURE_LEFT/)
  assert.match(src, /GESTURE_RIGHT/)
  assert.match(src, /refreshIntervalMs/, 'auto refresh uses the selected interval')
  assert.match(src, /describePage\(/, 'page text comes from page/content.js')
  assert.match(src, /setInterval\(/, 'the age line ticks while the app is open')
  assert.match(src, /refreshIntervalMs\(cfg\)/, 'the refresh timer is armed')
  assert.match(src, /STALE_AFTER_S/, 'an old reading is marked stale as it ages')
  // On the first page a right swipe is the system back gesture.
  assert.match(src, /this\.state\.page === 0\) return false/)
})

test('watch page: the keys and crown page through the screens', () => {
  const src = fs.readFileSync(path.join(ROOT, 'page/index.js'), 'utf8')
  assert.match(src, /onKey\(\{/, 'the watch keys are registered')
  assert.match(src, /offKey\(\)/, 'the key listener is released')
  assert.match(src, /KEY_DOWN/, 'one key turns the page forward')
  assert.match(src, /KEY_UP/, 'one key turns the page back')
  assert.match(src, /onDigitalCrown\(\{/, 'the digital crown is registered')
  assert.match(src, /offDigitalCrown\(\)/, 'the crown listener is released')
})

// --- multi-device layout ---------------------------------------------------
// Screen sizes of every Zepp OS watch with API_LEVEL >= 3.0, from
// docs.zepp.com › Device Basic Information (checked 2026-11-24). Bip Max runs
// in its 390 x 450 compatibility mode unless it gets its own target.
const SCREENS = [
  { name: 'round 480 (Balance 2/3/Ultra, T-Rex 3/Ultra 2, Cheetah Pro/2 Ultra, Active Max)', w: 480, h: 480, round: true },
  { name: 'round 466 (Active 2, Active 3 Premium, GTR 4, Cheetah 2 Pro, T-Rex 3 Pro 44)', w: 466, h: 466, round: true },
  { name: 'round 454 (Cheetah round, T-Rex Ultra)', w: 454, h: 454, round: true },
  { name: 'round 416 (Falcon)', w: 416, h: 416, round: true },
  { name: 'round 360 (Active Edge)', w: 360, h: 360, round: true },
  { name: 'square 390x450 (Active, Active 2 square, Bip 6, GTS 4, Cheetah square, Bip Max compat)', w: 390, h: 450, round: false, corner: 86 },
  { name: 'square 320x380 (Bip 5 Unity)', w: 320, h: 380, round: false, corner: 69 }
]

function insideCircle(r, s) {
  const cx = s.w / 2
  const cy = s.h / 2
  const rad = s.w / 2
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]
    .every(([x, y]) => Math.hypot(x - cx, y - cy) <= rad)
}

// Square Zepp screens have rounded corners (the "Screen radius size" column).
function insideRoundedRect(r, s) {
  const k = s.corner
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].every(([x, y]) => {
    const cx = Math.min(Math.max(x, k), s.w - k)
    const cy = Math.min(Math.max(y, k), s.h - k)
    return Math.hypot(x - cx, y - cy) <= k
  })
}

function insideScreen(r, s) {
  return r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= s.w && r.y + r.h <= s.h
}

test('layout: every widget fits on every supported screen', async () => {
      const { computeLayout, dotX, stationRow, historyBar } = await loadEsm('page/metrics.js')
    for (const s of SCREENS) {
      const L = computeLayout(s.w, s.h, s.round)
      const rects = ['title', 'cond', 'temp', 'feels', 'big', 'mid', 'small', 'hourly', 'status', 'note', 'supTitle', 'supBody']
        .map((n) => [n, L[n]])
        .concat([['retry', L.retry], ['prev', L.buttons.prev], ['refresh', L.buttons.refresh], ['next', L.buttons.next]])
      for (let i = 0; i < L.stations.count; i++) rects.push(['station' + i, stationRow(L, i)])
      for (let i = 0; i < L.historyChart.bars; i++) rects.push(['historyBar' + i, historyBar(L, i)])
    for (const [n, r] of rects) {
      assert.ok(insideScreen(r, s), `${n} off screen on ${s.name}: ${JSON.stringify(r)}`)
      assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.w) && Number.isInteger(r.h), `${n} has whole pixels`)
    }
    const { prev, refresh, next } = L.buttons
    assert.ok(prev.x + prev.w <= refresh.x && refresh.x + refresh.w <= next.x, `buttons overlap on ${s.name}`)
    assert.ok(L.status.y + L.status.h <= L.retry.y, `status text runs into the retry button on ${s.name}`)
    assert.ok(L.supBody.y + L.supBody.h <= prev.y, `support text runs into the buttons on ${s.name}`)
    assert.ok(L.dots.y + L.dots.size <= L.note.y, `the note overlaps the page dots on ${s.name}`)
    assert.ok(L.note.font >= 12, `the note is too small to read on ${s.name}`)
    assert.ok(L.hourly.y + L.hourly.h <= prev.y, `the hourly line runs into the buttons on ${s.name}`)
    assert.ok(L.historyChart.y + L.historyChart.h <= prev.y, `the history chart runs into the buttons on ${s.name}`)
    assert.ok(L.small.y + L.small.h <= L.historyChart.y, `the history chart overlaps its label on ${s.name}`)
    assert.ok(stationRow(L, L.stations.count - 1).y + L.stations.h <= prev.y, `station rows run into the buttons on ${s.name}`)
    for (let i = 0; i < 9; i++) {
      const d = { x: dotX(L, i, 9), y: L.dots.y, w: L.dots.size, h: L.dots.size }
      assert.ok(insideScreen(d, s), `dot ${i} off screen on ${s.name}`)
      if (s.round) assert.ok(insideCircle(d, s), `dot ${i} outside the round face on ${s.name}`)
    }
    const tappable = [['retry', L.retry], ['prev', prev], ['refresh', refresh], ['next', next]]
    for (let i = 0; i < L.stations.count; i++) tappable.push(['station' + i, stationRow(L, i)])
    if (s.round) {
      // Buttons are what you tap: none of their corners may fall off the round face.
      for (const [n, r] of tappable) {
        assert.ok(insideCircle(r, s), `${n} is cut off by the round face on ${s.name}`)
      }
    } else {
      for (const [n, r] of tappable) {
        assert.ok(insideRoundedRect(r, s), `${n} is cut off by the screen corner on ${s.name}`)
      }
    }
    assert.ok(L.temp.font >= 60 && L.buttons.font >= 18, `fonts too small on ${s.name}`)
    assert.ok(L.note.y + L.note.h <= L.height, `the note runs off the bottom on ${s.name}`)
  }
})

test('layout: 480 round keeps the original Balance 2 rows', async () => {
  const { computeLayout } = await loadEsm('page/metrics.js')
  const L = computeLayout(480, 480, true)
  assert.deepEqual([L.temp.y, L.temp.h, L.temp.font], [96, 120, 92])
  assert.deepEqual([L.big.y, L.mid.y, L.small.y], [110, 186, 222])
  assert.equal(L.buttons.prev.y, 296)
})

test('page: no hard-coded px() design values left in the watch page', () => {
  const src = fs.readFileSync(path.join(ROOT, 'page/index.js'), 'utf8')
  assert.ok(!/\bpx\(/.test(src), 'positions come from computeLayout(), not px()')
  assert.ok(src.includes('computeLayout(W, H, ROUND)'))
  assert.match(src, /getDeviceInfo\(\)/)
})

test('app.json: targets round and square screens at API_LEVEL 3.0+', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.equal(app.configVersion, 'v3')
  const targets = Object.keys(app.targets)
  for (const t of targets) {
    const shapes = app.targets[t].platforms.map((p) => p.st).sort()
    assert.deepEqual(shapes, ['r', 's'], 'round and square platforms declared')
    for (const st of shapes) {
      assert.ok(fs.existsSync(path.join(ROOT, 'assets', t + '.' + st, 'icon.png')), `assets/${t}.${st}/icon.png exists`)
    }
    assert.equal(app.targets[t].platforms.find((p) => p.st === 's').dw, 390)
    assert.equal(app.targets[t].platforms.find((p) => p.st === 'r').dw, 480)
  }
  // ZML (@zeppos/zml) needs API_LEVEL 3.0; anything higher drops older watches.
  assert.equal(app.runtime.apiVersion.minVersion, '3.0')
})

test('icons: same RGBA artwork at 240 and 256 px in every asset folder', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const ihdr = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), colorType: buf[25] })
  for (const [name, size] of [['icon.png', 240], [app.app.icon, 256]]) {
    const files = Object.keys(app.targets).flatMap((t) =>
      app.targets[t].platforms.map((p) => fs.readFileSync(path.join(ROOT, 'assets', `${t}.${p.st}`, name)))
    )
    for (const buf of files) {
      assert.deepEqual(ihdr(buf), { w: size, h: size, colorType: 6 }, `${name} is ${size}x${size} RGBA`)
      assert.ok(buf.equals(files[0]), `${name} is identical in every asset folder`)
    }
  }
})

// --- settings check relayed through storage ------------------------------

test('side service: GET_PENDING_TEST answers a parked check and clears it', async () => {
  await loadSideService(async () => ({ status: 200, body: JSON.stringify(SAMPLE) }))
  globalThis.__store.set('tempestPendingTest', JSON.stringify({ stationId: '12345', token: 'abc', at: Date.now() }))
  const data = await ask('GET_PENDING_TEST', {})
  assert.equal(data.pending, true)
  assert.equal(data.result.ok, true)
  assert.match(data.result.message, /^Connected: Backyard/)

  // The request is one-off: it must not fire again.
  const again = await ask('GET_PENDING_TEST', {})
  assert.equal(again.pending, false)

  // The answer goes to its own key; the request key is emptied.
  const answer = JSON.parse(globalThis.__settings.getItem('tempestPendingResult'))
  assert.equal(answer.result.ok, true)
  assert.equal(globalThis.__settings.getItem('tempestPendingTest'), null)

  // And it is pushed to a listening settings page.
  assert.equal(globalThis.__pushed.length, 1)
  assert.equal(globalThis.__pushed[0].method, 'TEST_RESULT')
  assert.equal(globalThis.__pushed[0].params.ok, true)
})

test('side service: GET_PENDING_TEST does nothing when nothing is parked', async () => {
  await loadSideService(async () => {
    throw new Error('should not be called')
  })
  const data = await ask('GET_PENDING_TEST', {})
  assert.equal(data.pending, false)
})

test('side service: an expired parked check is not answered', async () => {
  let called = false
  await loadSideService(async () => {
    called = true
    return { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestPendingTest', JSON.stringify({
    stationId: '12345',
    token: 'abc',
    at: Date.now() - 15 * 60000
  }))
  const data = await ask('GET_PENDING_TEST', {})
  assert.equal(data.pending, false)
  assert.equal(called, false, 'an old request never reaches Tempest')
})

// --- package identity ----------------------------------------------------

test('app.json: appId matches the registered console app', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  assert.equal(app.app.appId, 1138029, 'appId must match the Zepp console entry')
})

test('app.json: version code and name are consistent, and package.json agrees', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.match(app.app.version.name, /^\d+\.\d+\.\d+$/)
  assert.equal(typeof app.app.version.code, 'number')
  assert.ok(app.app.version.code >= 1)
  assert.equal(pkg.version, app.app.version.name, 'package.json version drifts from app.json')
  // npm leaves the lockfile's own version behind; a release must carry it too.
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'))
  assert.equal(lock.version, app.app.version.name, 'package-lock.json drifts from app.json')
  assert.equal(lock.packages[''].version, app.app.version.name, 'package-lock.json root package drifts from app.json')
})

test('release: a pushed tag must match app.json', () => {
  const { planRelease } = require('./release-tag.cjs')
  const none = () => false
  assert.equal(
    planRelease({ event: 'push', refType: 'tag', refName: 'v9.9.9', version: '2.6.0' }, none).error,
    'tag v9.9.9 does not match app.json (2.6.0)'
  )
})

test('release: a main push takes the tag from app.json and skips an existing release', () => {
  const { planRelease } = require('./release-tag.cjs')
  const push = { event: 'push', refType: 'branch', refName: 'main', version: '2.6.0' }
  assert.deepEqual(planRelease(push, () => false), { tag: 'v2.6.0', exists: false, replace: false })
  // Most pushes to main are not a version bump: skip, never fail.
  assert.deepEqual(planRelease(push, () => true), { tag: 'v2.6.0', exists: true, replace: false })
})

test('release: a pushed tag publishes once, and a second time is a mistake', () => {
  const { planRelease } = require('./release-tag.cjs')
  const tag = { event: 'push', refType: 'tag', refName: 'v2.6.0', version: '2.6.0' }
  assert.deepEqual(planRelease(tag, () => false), { tag: 'v2.6.0', exists: false, replace: false })
  assert.deepEqual(planRelease(tag, () => true), { error: 'release v2.6.0 already exists', tag: 'v2.6.0' })
})

test('release: the version code must move forward, or the store ignores the update', () => {
  const { planRelease } = require('./release-tag.cjs')
  const push = { event: 'push', refType: 'branch', refName: 'main', version: '2.7.0', code: 16 }
  // Same code as the last release: the package would never install as an update.
  assert.deepEqual(planRelease(push, () => false, { tag: 'v2.6.0', code: 16 }), {
    error: 'version code 16 is not newer than 16 in v2.6.0: bump app.version.code',
    tag: 'v2.7.0'
  })
  // A lower code is refused for the same reason.
  assert.equal(
    planRelease(push, () => false, { tag: 'v2.6.0', code: 20 }).error,
    'version code 16 is not newer than 20 in v2.6.0: bump app.version.code'
  )
  // One above it publishes, and a first ever release has nothing to compare with.
  assert.deepEqual(planRelease(push, () => false, () => ({ tag: 'v2.6.0', code: 15 })), {
    tag: 'v2.7.0',
    exists: false,
    replace: false
  })
  assert.deepEqual(planRelease(push, () => false, null), { tag: 'v2.7.0', exists: false, replace: false })

  // A skipped push never asks what the last release was.
  let askedPrevious = false
  const skipped = planRelease(push, () => true, () => {
    askedPrevious = true
    return { tag: 'v2.6.0', code: 16 }
  })
  assert.deepEqual(skipped, { tag: 'v2.7.0', exists: true, replace: false })
  assert.equal(askedPrevious, false, 'a skipped run must not spend a gh call on it')
})

test('links: only this repository is checked, duplicates dropped', () => {
  const links = require('./check-links.cjs')
  const text = [
    'See https://github.com/josephwmi/tempest-watch/releases/tag/v2.6.0.',
    'Download: (https://github.com/josephwmi/tempest-watch/releases/download/v2.6.0/tempest-watch-balance2.zab)',
    'Vendor: https://tempestwx.com/station/12345 and https://github.com/other/repo',
    'API: https://api.github.com/repos/josephwmi/tempest-watch/releases/latest',
    'Again: https://github.com/josephwmi/tempest-watch/releases/tag/v2.6.0'
  ].join('\n')
  assert.deepEqual(links.extractUrls(text), [
    'https://github.com/josephwmi/tempest-watch/releases/tag/v2.6.0',
    'https://github.com/josephwmi/tempest-watch/releases/download/v2.6.0/tempest-watch-balance2.zab',
    'https://api.github.com/repos/josephwmi/tempest-watch/releases/latest'
  ])
  // The URL that no document can name before the release exists.
  assert.deepEqual(links.releaseUrls('9.9.9'), [
    'https://github.com/josephwmi/tempest-watch/releases/tag/v9.9.9',
    'https://github.com/josephwmi/tempest-watch/releases/download/v9.9.9/tempest-watch-balance2.zab'
  ])
})

test('links: every document the docs checker reads is link checked', () => {
  const links = require('./check-links.cjs')
  const notes = require('./release-notes.cjs')
  assert.deepEqual(links.DOCS.slice().sort(), notes.DOCS.slice().sort())
})

test('release: a republish replaces the asset, a dry run publishes nothing', () => {
  const { planRelease } = require('./release-tag.cjs')
  const tag = {
    event: 'workflow_dispatch',
    refType: 'tag',
    refName: 'v2.7.0',
    version: '2.7.0',
    code: 17,
    replace: true
  }
  // The release exists, replacing is allowed, and the code check is skipped:
  // a replacement is the same version re-cut, not a bump.
  let askedPrevious = false
  assert.deepEqual(
    planRelease(tag, () => true, () => {
      askedPrevious = true
      return { tag: 'v2.7.0', code: 17 }
    }),
    { tag: 'v2.7.0', exists: false, replace: true }
  )
  assert.equal(askedPrevious, false, 'a replacement does not compare codes')

  // Without the input the same run is a mistake, not a replacement.
  assert.equal(
    planRelease(Object.assign({}, tag, { replace: false }), () => true).error,
    'release v2.7.0 already exists'
  )

  // A dry run builds and uploads an artifact: it neither skips nor publishes.
  assert.deepEqual(
    planRelease(Object.assign({}, tag, { replace: false, dryRun: true }), () => true),
    { tag: 'v2.7.0', exists: false, replace: false, dryRun: true }
  )

  // Asking to replace a version that was never published is just a publish.
  assert.deepEqual(planRelease(tag, () => false, null), { tag: 'v2.7.0', exists: false, replace: false })
})

test('release notes: the changelog entry becomes the release body', () => {
  const { notesSection } = require('./release-notes.cjs')
  const log = '# Changelog\n\nWords.\n\n## 2.8.0\n\n- one\n- two\n\n## 2.7.0\n\n- old\n'
  assert.equal(notesSection(log, '2.8.0'), '- one\n- two')
  assert.equal(notesSection(log, '9.9.9'), '')
})

test('release notes: the release examples follow the version', () => {
  const { exampleProblems, setExamples } = require('./release-notes.cjs')
  // The republish example names this release, so it follows the version.
  const stale = 'gh workflow run release.yml --ref v2.8.0 -f republish=true\n'
  assert.deepEqual(exampleProblems(stale, '2.9.0'), ['--ref v2.8.0 should be --ref v2.9.0'])
  assert.equal(setExamples(stale, '2.9.0'), 'gh workflow run release.yml --ref v2.9.0 -f republish=true\n')
  // The prepare example names the next version: this one would refuse to run.
  const prepare = 'run `npm run release:prepare 2.8.0`: it bumps\n'
  assert.deepEqual(exampleProblems(prepare, '2.9.0'), [
    'release:prepare 2.8.0 is not newer than 2.9.0: use release:prepare <next-version>'
  ])
  assert.equal(setExamples(prepare, '2.9.0'), 'run `npm run release:prepare <next-version>`: it bumps\n')
  // The placeholder and a newer version are already right.
  assert.deepEqual(exampleProblems('release:prepare <next-version>', '2.9.0'), [])
  assert.deepEqual(exampleProblems('release:prepare 3.0.0', '2.9.0'), [])
  assert.equal(setExamples('release:prepare <next-version>', '2.9.0'), 'release:prepare <next-version>')
  // A document without the examples is left exactly as it is.
  assert.equal(setExamples('No examples here.', '2.9.0'), 'No examples here.')
})

test('release notes: an entry with no words is not published', () => {
  const { entryProblems } = require('./release-notes.cjs')
  assert.deepEqual(entryProblems('## 2.9.0\n\n- \n\n## 2.8.0\n\n- old\n', '2.9.0'), [
    'CHANGELOG.md has no words for 2.9.0 yet: fill in the "## 2.9.0" entry'
  ])
  assert.deepEqual(entryProblems('## 2.9.0\n\n- real words\n', '2.9.0'), [])
  // A missing entry is check()'s problem, not this one's.
  assert.deepEqual(entryProblems('# Changelog\n\n## 2.8.0\n\n- old\n', '2.9.0'), [])
})

test('release notes: a version the docs name is current or history', () => {
  const { versionProblems } = require('./release-notes.cjs')
  assert.deepEqual(versionProblems('Current version: **2.9.0**', '2.9.0'), [])
  assert.deepEqual(versionProblems('removed in v2.0.0', '2.9.0'), [])
  assert.deepEqual(versionProblems('a next one: v3.0.0', '2.9.0'), [])
  assert.deepEqual(versionProblems('shipped in version 2.7.5.', '2.9.0'), [
    'names 2.7.5, which is neither 2.9.0 nor a release it is telling the history of'
  ])
  // The examples with their own rules are not reported twice.
  assert.deepEqual(versionProblems('release:prepare 2.8.0', '2.9.0'), [])
  assert.deepEqual(versionProblems('--ref v2.8.0', '2.9.0'), [])
})

test('release: preparing a version bumps the code and opens the changelog entry', () => {
  const p = require('./prepare-release.cjs')
  assert.deepEqual(p.parseVersion('2.8.0'), [2, 8, 0])
  assert.equal(p.parseVersion('2.8'), null)
  assert.equal(p.compareVersions('2.8.0', '2.7.9'), 1)
  assert.equal(p.compareVersions('2.8.0', '2.10.0'), -1)
  assert.deepEqual(p.planBump({ name: '2.7.0', code: 17 }, '2.8.0'), { name: '2.8.0', code: 20800 })
  assert.equal(p.planBump({ name: '2.7.0', code: 17 }, '2.7.0').error, '2.7.0 is not newer than 2.7.0')
  assert.equal(p.planBump({ name: '2.7.0', code: 17 }, '2.8').error, 'version must be three numbers, like 1.2.3; got 2.8')

  // The code is checked against the last published release before writing.
  assert.equal(p.checkCode(18, null), null, 'a first release has nothing to compare with')
  assert.equal(p.checkCode(18, { tag: 'v2.8.0', code: 17 }), null)
  assert.match(p.checkCode(17, { tag: 'v2.8.0', code: 17 }), /not newer than 17 in v2\.8\.0/)
  assert.match(p.checkCode(16, { tag: 'v2.8.0', code: 17 }), /must move past v2\.8\.0/)

  const src = '{\n  "app": {\n    "version": {\n      "code": 17,\n      "name": "2.7.0"\n    }\n  }\n}\n'
  const bumped = p.bumpAppJson(src, { name: '2.8.0', code: 18 })
  assert.match(bumped, /"code": 18/)
  assert.match(bumped, /"name": "2.8.0"/)
  assert.match(bumped, /"app": \{/, 'the rest of the file is untouched')

  const log = '# Changelog\n\nWords.\n\n## 2.7.0\n\n- old\n'
  const next = p.insertChangelog(log, '2.8.0')
  assert.match(next, /## 2\.8\.0\n\n- \n\n## 2\.7\.0/)
  assert.equal(p.insertChangelog(next, '2.8.0'), next, 'inserting twice is a no-op')

  // A Windows checkout is CRLF and stays CRLF: no mixed file.
  const crlf = '# Changelog\r\n\r\n## 2.7.0\r\n\r\n- old\r\n'
  const crlfNext = p.insertChangelog(crlf, '2.8.0')
  assert.ok(crlfNext.indexOf('## 2.8.0\r\n\r\n- \r\n\r\n## 2.7.0') !== -1)
  assert.ok(!/[^\r]\n/.test(crlfNext), 'no bare LF was introduced')
})

test('release: every helper the prepare script needs is exported', () => {
  const releaseTag = require('./release-tag.cjs')
  // release:prepare reads the last published release through this, so it has
  // to be exported: it was not, and a checkout with an origin remote threw
  // before it wrote anything.
  assert.equal(typeof releaseTag.previousRelease, 'function', 'release-tag.cjs must export previousRelease')

  // The same trap in general: a destructured require of a sibling script is
  // undefined at call time, and only the file-writing path would notice.
  const src = fs.readFileSync(path.join(__dirname, 'prepare-release.cjs'), 'utf8')
  const re = /const \{([^}]+)\} = require\('\.\/([\w.-]+)'\)/g
  let found = 0
  let m
  while ((m = re.exec(src))) {
    found++
    const mod = require('./' + m[2])
    for (const name of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      assert.notEqual(mod[name], undefined, m[2] + ' does not export ' + name + ', which prepare-release.cjs uses')
    }
  }
  assert.ok(found > 0, 'prepare-release.cjs has a sibling require to check')
})

test('release: a skipped version-code check says why', () => {
  const { classifyGhFailure, previousReleaseLookup } = require('./release-tag.cjs')
  const { skipNote } = require('./prepare-release.cjs')

  // A machine without gh, and the three messages gh prints when it has no token.
  assert.equal(classifyGhFailure({ error: { code: 'ENOENT' }, status: null }), 'not installed')
  assert.equal(
    classifyGhFailure({ status: 1, stderr: 'To get started with GitHub CLI, please run:  gh auth login\n' }),
    'not authenticated'
  )
  assert.equal(
    classifyGhFailure({ status: 1, stderr: 'You are not logged into any GitHub hosts. To log in, run: gh auth login' }),
    'not authenticated'
  )
  // On a runner gh names no login host: it asks for GH_TOKEN instead, as it
  // does when GITHUB_ACTIONS is set and the token is empty.
  assert.equal(
    classifyGhFailure({
      status: 4,
      stderr:
        'gh: To use GitHub CLI in a GitHub Actions workflow, set the GH_TOKEN environment variable. Example:\n' +
        '  env:\n' +
        '    GH_TOKEN: ${{ github.token }}\n'
    }),
    'not authenticated'
  )
  assert.equal(classifyGhFailure({ status: 1, stderr: 'HTTP 502: Bad Gateway' }), 'unreadable')

  // The reason reaches the person running the bump, and a check that ran says
  // nothing at all.
  assert.match(skipNote('not authenticated'), /^note: skipped the version-code check, gh is not authenticated: run gh auth login\.$/)
  assert.match(skipNote('not installed'), /skipped the version-code check, gh is not installed/)
  assert.match(skipNote('unreadable'), /skipped the version-code check, gh could not read the last release/)
  assert.equal(skipNote(''), '', 'a check that ran is not announced')
  assert.equal(typeof previousReleaseLookup, 'function')
})

test('release: the baseline is the highest published code, not the newest release', () => {
  const { highestCode, planRelease } = require('./release-tag.cjs')
  assert.deepEqual(
    highestCode([
      { tag: 'v2.9.1', code: 20 },
      { tag: 'v2.9.0', code: 19 },
      { tag: 'v2.8.1', code: 18 }
    ]),
    { tag: 'v2.9.1', code: 20 }
  )
  assert.equal(highestCode([{ tag: 'v2.9.0' }, { tag: '', code: 4 }, null]), null)
  // A hotfix published after a bigger version still carries the highest code:
  // a run whose code only clears the newest-created release must be refused.
  const push = { event: 'push', refType: 'branch', refName: 'main', version: '2.9.2', code: 19 }
  assert.equal(
    planRelease(push, () => false, { tag: 'v2.9.1', code: 20 }).error,
    'version code 19 is not newer than 20 in v2.9.1: bump app.version.code'
  )
})

test('release: a baseline that cannot be read refuses the publish', () => {
  const { planRelease } = require('./release-tag.cjs')
  const push = { event: 'push', refType: 'branch', refName: 'main', version: '2.10.0', code: 21 }
  assert.equal(
    planRelease(push, () => false, () => ({ previous: null, skipped: 'not authenticated' })).error,
    'cannot read the last published release (not authenticated): refusing to publish without the version-code check'
  )
  // A first release has a readable, empty baseline: not a failure.
  assert.deepEqual(planRelease(push, () => false, () => ({ previous: null, skipped: '' })), {
    tag: 'v2.10.0',
    exists: false,
    replace: false
  })
})

test('release: the local tags are a baseline when gh cannot be read', () => {
  const { previousFromTags } = require('./release-tag.cjs')
  const { spawnSync } = require('child_process')
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tempest-tags-'))
  const git = (...args) => {
    const run = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t'].concat(args), {
      cwd: dir,
      encoding: 'utf8'
    })
    assert.equal(run.status, 0, 'git ' + args.join(' ') + ': ' + run.stderr)
    return run.stdout
  }
  const ship = (name, code) => {
    fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({ app: { version: { name: name, code: code } } }))
    git('add', 'app.json')
    git('commit', '-qm', name)
    git('tag', 'v' + name)
  }
  git('init', '-q', '.')
  ship('2.8.0', 18)
  ship('2.9.0', 19)
  // A hotfix published later carries a lower code: the highest still wins.
  ship('2.7.5', 15)
  assert.deepEqual(previousFromTags(dir), { tag: 'v2.9.0', code: 19 })
  fs.rmSync(dir, { recursive: true, force: true })
})

test('release: preparing refuses a stale tree and a dirty tree, and says what it compared', () => {
  const p = require('./prepare-release.cjs')
  const current = { name: '2.9.0', code: 19 }
  const previous = { tag: 'v2.9.0', code: 19 }

  // A comparison that really ran carries no note.
  const ok = p.planPreparation(current, '2.9.1', { previous: previous, skipped: '', ghProblem: '', dirty: '' })
  assert.deepEqual(ok.plan, { name: '2.9.1', code: 20901 })
  assert.deepEqual(ok.notes, [])

  // A check that could not run is reported, and the bump still goes ahead.
  const skipped = p.planPreparation(current, '2.9.1', {
    previous: null,
    skipped: 'not authenticated',
    ghProblem: 'not authenticated',
    dirty: ''
  })
  assert.equal(skipped.notes[0], 'note: skipped the version-code check, gh is not authenticated: run gh auth login.')
  assert.deepEqual(skipped.plan, { name: '2.9.1', code: 20901 })

  // Only the local tags were readable: said so, and still compared.
  const local = p.planPreparation(current, '2.9.1', {
    previous: previous,
    skipped: '',
    ghProblem: 'not installed',
    dirty: ''
  })
  assert.equal(local.notes[0], 'note: compared with the local tag v2.9.0 because gh is not installed.')

  // Behind the published release: refused before anything is written.
  assert.match(
    p.planPreparation({ name: '2.8.0', code: 19 }, '2.8.1', {
      previous: previous,
      skipped: '',
      ghProblem: '',
      dirty: ''
    }).error,
    /this tree is 2\.8\.0 but the last published release is v2\.9\.0/
  )
  // Uncommitted work: refused, unless it was asked for.
  assert.match(
    p.planPreparation(current, '2.9.1', { previous: previous, skipped: '', ghProblem: '', dirty: ' M app.json' }).error,
    /uncommitted change/
  )
  assert.equal(
    p.planPreparation(current, '2.9.1', {
      previous: previous,
      skipped: '',
      ghProblem: '',
      dirty: ' M app.json',
      allowDirty: true
    }).error,
    undefined
  )
})

test('release: prepare understands its flags', () => {
  const { parseArgs } = require('./prepare-release.cjs')
  assert.deepEqual(parseArgs(['2.9.1']), {
    version: '2.9.1',
    dryRun: false,
    allowDirty: false,
    allowStale: false,
    error: ''
  })
  const all = parseArgs(['--dry-run', '2.9.1', '--allow-dirty', '--allow-stale'])
  assert.equal(all.version, '2.9.1')
  assert.equal(all.dryRun, true)
  assert.equal(all.allowDirty, true)
  assert.equal(all.allowStale, true)
  assert.match(parseArgs(['--nope']).error, /unknown option/)
})

test('release: the version code comes from the version', () => {
  const p = require('./prepare-release.cjs')
  assert.equal(p.codeForVersion('2.9.0'), 20900)
  assert.equal(p.codeForVersion('2.9.1'), 20901)
  assert.equal(p.codeForVersion('3.0.0'), 30000)
  assert.ok(isNaN(p.codeForVersion('2.100.0')), 'a minor above 99 cannot be encoded')
  assert.ok(isNaN(p.codeForVersion('2.9.100')), 'a patch above 99 cannot be encoded')
  // Derived, so a newer version always clears the published code.
  assert.deepEqual(p.planBump({ name: '2.9.0', code: 19 }, '2.9.1'), { name: '2.9.1', code: 20901 })
  assert.deepEqual(p.planBump({ name: '2.9.0', code: 20900 }, '2.10.0'), { name: '2.10.0', code: 21000 })
  // The flag that let a reseed pick its own code is gone: it could only fail.
  assert.match(p.parseArgs(['--code', '25', '2.9.1']).error, /unknown option --code/)
})

// release:doctor, end to end: the checkout is copied into a temporary git repo
// so the checks that differ only by refs run the way CI runs them. gh is given
// an empty config directory, so it reports no login there whatever the machine
// has, and the release baseline comes from the local tags. The origin is a local
// bare repo whose path ends in github.com/<owner>/<name>.git, so the slug parses
// the same without a network.
function doctorRepo(options) {
  const opts = options || {}
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-doctor-'))
  const work = path.join(base, 'work')
  const remote = opts.slug === false
    ? path.join(base, 'remote.git')
    : path.join(base, 'github.com', 'josephwmi', 'tempest-watch.git')
  const ghConfig = path.join(base, 'gh-config')
  fs.mkdirSync(work)
  fs.mkdirSync(path.dirname(remote), { recursive: true })
  fs.mkdirSync(ghConfig)
  for (const entry of fs.readdirSync(ROOT)) {
    if (entry === '.git' || entry === 'node_modules' || entry === 'dist') continue
    fs.cpSync(path.join(ROOT, entry), path.join(work, entry), { recursive: true })
  }
  const env = Object.assign({}, process.env, { GH_CONFIG_DIR: ghConfig, GH_TOKEN: '', GITHUB_TOKEN: '' })
  const child = (args) => spawnSync(process.execPath, args, { cwd: work, encoding: 'utf8', env: env })
  const git = (args) => {
    const run = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t'].concat(args), {
      cwd: work,
      encoding: 'utf8'
    })
    assert.equal(run.status, 0, 'git ' + args.join(' ') + ': ' + run.stderr)
    return run.stdout
  }
  git(['init', '-q', '-b', 'main', '.'])
  git(['init', '-q', '--bare', remote])
  git(['remote', 'add', 'origin', remote.replace(/\\/g, '/')])
  git(['add', '-A'])
  git(['commit', '-qm', 'base'])
  return {
    work: work,
    git: git,
    commit: (message) => {
      git(['add', '-A'])
      git(['commit', '-qm', message])
    },
    script: (file, args) => child([path.join('scripts', file)].concat(args || [])),
    doctor: (ci) => child(['scripts/release-doctor.cjs'].concat(ci ? ['--ci'] : [])),
    remove: () => fs.rmSync(base, { recursive: true, force: true })
  }
}

test('release: doctor, end to end: behind main skips in CI and fails locally', () => {
  const repo = doctorRepo({ slug: false })
  try {
    repo.git(['push', '-q', 'origin', 'HEAD:main'])
    fs.writeFileSync(path.join(repo.work, 'later.txt'), 'x\n')
    repo.commit('later on main')
    repo.git(['push', '-q', 'origin', 'HEAD:main'])
    repo.git(['reset', '-q', '--hard', 'HEAD~1'])

    const ci = repo.doctor(true)
    assert.equal(ci.status, 0, ci.stdout + ci.stderr)
    // No personal login here: said out loud rather than passing over quietly.
    assert.match(ci.stdout, /skip gh has no login in this checkout: set GH_TOKEN to read the published release here/)
    assert.match(ci.stdout, /skip 1 commit behind origin\/main: a branch is behind main until it merges/)
    assert.doesNotMatch(ci.stdout, /fail 1 commit behind/)

    const local = repo.doctor(false)
    assert.equal(local.status, 1)
    assert.match(local.stdout, /fail 1 commit behind origin\/main: update before preparing a version/)
    assert.match(local.stdout, /must be fixed before release:prepare\./)
    assert.doesNotMatch(local.stdout, /skip 1 commit behind/)
  } finally {
    repo.remove()
  }
})

test('release: doctor, end to end: a bump ahead of its release warns in CI and fails locally', () => {
  const repo = doctorRepo()
  try {
    // Derived from the copied app.json, so the next patch bump is still one
    // ahead of the tag this repo cuts, whatever version the tree carries.
    const current = JSON.parse(fs.readFileSync(path.join(repo.work, 'app.json'), 'utf8')).app.version.name
    const parts = current.split('.').map(Number)
    const next = parts[0] + '.' + parts[1] + '.' + (parts[2] + 1)
    const tag = 'v' + current
    const escaped = (text) => text.replace(/\./g, '\\.')
    repo.git(['tag', tag])
    const bumped = repo.script('prepare-release.cjs', [next])
    assert.equal(bumped.status, 0, bumped.stdout + bumped.stderr)
    repo.commit(next)

    const ci = repo.doctor(true)
    assert.equal(ci.status, 0, ci.stdout + ci.stderr)
    assert.match(ci.stdout, /skip gh has no login in this checkout: set GH_TOKEN to read the published release here/)
    // gh cannot list the releases here (on a runner it asks for GH_TOKEN
    // instead of naming a login host), so the baseline is the local tag and the
    // doctor says which one, why, and that a runner has GH_TOKEN to set.
    assert.match(
      ci.stdout,
      new RegExp('warn read the baseline from the local tag ' + escaped(tag) + ': gh has no login in this checkout: set GH_TOKEN to read the published release here')
    )
    assert.match(
      ci.stdout,
      new RegExp('warn app\\.json is ' + escaped(next) + ', ahead of the last published release ' + escaped(tag) + ': that release is still to be published')
    )
    assert.doesNotMatch(ci.stdout, new RegExp('fail app\\.json is ' + escaped(next)))

    const local = repo.doctor(false)
    assert.equal(local.status, 1)
    assert.match(
      local.stdout,
      new RegExp('fail app\\.json is ' + escaped(next) + ', ahead of the last published release ' + escaped(tag) + ': publish it first')
    )
    assert.doesNotMatch(local.stdout, new RegExp('warn app\\.json is ' + escaped(next)))
  } finally {
    repo.remove()
  }
})

test('links: every URL names the documents that carry it', () => {
  const links = require('./check-links.cjs')
  const sources = links.documentedSources()
  assert.ok(sources.length > 0, 'the docs carry repository links')
  const download = sources.filter((entry) => entry.url.indexOf('/releases/download/') !== -1)[0]
  assert.ok(download, 'a download URL is found in the docs')
  assert.ok(download.docs.indexOf('docs/INSTALL.md') !== -1, 'the guide carrying it is named')
  assert.ok(download.docs.every((doc) => doc.charAt(0) !== '/'), 'paths are repository-relative')
  assert.ok(download.docs.every((doc) => links.DOCS.indexOf(doc) !== -1), 'only checked documents are named')
})

test('doctor: gh auth status and version comparisons', () => {
  const doctor = require('./release-doctor.cjs')
  const sample = [
    'github.com',
    '  ✓ Logged in to github.com account josephwmi (hosts.yml)',
    "  - Token scopes: 'gist', 'repo', 'workflow'",
    "  ! Missing required token scopes: 'read:org'"
  ].join('\n')
  const state = doctor.parseAuthStatus(sample)
  assert.equal(state.loggedIn, true)
  assert.equal(state.account, 'josephwmi')
  assert.deepEqual(state.scopes, ['gist', 'repo', 'workflow'])
  assert.deepEqual(state.missingScopes, ['read:org'])
  assert.equal(doctor.parseAuthStatus('You are not logged into any GitHub hosts').loggedIn, false)
  assert.equal(doctor.versionAtLeast('2.106.0', doctor.MIN_GH), true)
  assert.equal(doctor.versionAtLeast('2.39.9', doctor.MIN_GH), false)
  assert.equal(doctor.versionAtLeast('2.40', '2.40.0'), true)
})

test('doctor: a branch checkout is not a release checkout', () => {
  const doctor = require('./release-doctor.cjs')
  assert.deepEqual(doctor.parseArgs(['--ci']), { ci: true, error: '' })
  assert.equal(doctor.parseArgs([]).ci, false)
  assert.equal(doctor.parseArgs(['--nope']).error, 'unknown option --nope')
  assert.equal(doctor.releaseComparison('2.9.0', 'v2.9.0', false), null)
  assert.equal(doctor.releaseComparison('2.9.0', 'v2.9.0', true), null)
  assert.equal(doctor.releaseComparison('2.8.0', 'v2.9.0', false).status, 'fail')
  assert.equal(doctor.releaseComparison('2.8.0', 'v2.9.0', true).status, 'fail', 'behind the release is a mistake in CI too')
  // Ahead of the release: CI is inside that window after the bump commit, while
  // on a machine release:prepare refuses the tree as stale, so the doctor must not
  // say it is ready.
  const aheadLocal = doctor.releaseComparison('2.9.1', 'v2.9.0', false)
  assert.equal(aheadLocal.status, 'fail')
  assert.match(aheadLocal.text, /refuses this tree as stale/)
  const aheadCi = doctor.releaseComparison('2.9.1', 'v2.9.0', true)
  assert.equal(aheadCi.status, 'warn')
  assert.match(aheadCi.text, /still to be published/)
})

test('doctor: the checks that only apply off a branch report instead of failing', () => {
  const doctor = require('./release-doctor.cjs')
  const anonymous = doctor.parseAuthStatus('You are not logged into any GitHub hosts')
  assert.equal(doctor.authVerdict(anonymous, false).status, 'fail')
  const onCi = doctor.authVerdict(anonymous, true)
  assert.equal(onCi.status, 'skip')
  assert.match(onCi.text, /GH_TOKEN/, 'the skip says how to give CI a login')
  // The baseline warning names the same remedy: a runner passes GH_TOKEN, a
  // machine logs in with gh, and anything else gh printed is passed through.
  assert.equal(
    doctor.ghWhy('not authenticated', true),
    'gh has no login in this checkout: set GH_TOKEN to read the published release here'
  )
  assert.equal(doctor.ghWhy('not authenticated', false), 'gh is not authenticated: run gh auth login')
  assert.equal(doctor.ghWhy('unreadable', true), 'gh said "unreadable"')
  // With nothing to compare against, the failure names the same remedy: a
  // runner passes GH_TOKEN, a machine logs in with gh.
  assert.equal(
    doctor.missingBaseline('not authenticated', true),
    'cannot read the last published release (gh has no login in this checkout: ' +
      'set GH_TOKEN to read the published release here): the version-code guard would be skipped'
  )
  assert.equal(
    doctor.missingBaseline('not authenticated', false),
    'cannot read the last published release (gh is not authenticated: run gh auth login): ' +
      'the version-code guard would be skipped'
  )
  assert.equal(
    doctor.missingBaseline('not installed', true),
    'cannot read the last published release (gh said "not installed"): the version-code guard would be skipped'
  )
  const loggedIn = doctor.parseAuthStatus('Logged in to github.com account josephwmi (keyring)')
  assert.deepEqual(doctor.authVerdict(loggedIn, true), {
    status: 'ok',
    text: 'gh is authenticated as josephwmi (no scopes reported)'
  })
  assert.equal(doctor.behindVerdict(0, true), null)
  assert.equal(doctor.behindVerdict(0, false), null)
  assert.deepEqual(doctor.behindVerdict(1, false), {
    status: 'fail',
    text: '1 commit behind origin/main: update before preparing a version'
  })
  assert.deepEqual(doctor.behindVerdict(3, true), {
    status: 'skip',
    text: '3 commits behind origin/main: a branch is behind main until it merges'
  })
})

test('version code: a hand-edited code is refused', () => {
  const check = require('./check-version-code.cjs')
  assert.equal(check.codeMismatch({ name: '2.9.0', code: 20900 }), null)
  assert.match(check.codeMismatch({ name: '2.9.0', code: 19 }), /has version code 19 but 2\.9\.0 derives 20900/)
  assert.match(check.codeMismatch({ name: '2.9.1', code: 20900 }), /2\.9\.1 derives 20901/)
  assert.match(check.codeMismatch({ name: '2.100.0', code: 21000 }), /cannot derive a version code/)
  assert.equal(check.codeMismatch(require('../app.json').app.version), null, 'app.json carries the code its version derives')
})

test('version code: the bump verifies the code it just wrote', () => {
  const { POST_CHECKS } = require('./prepare-release.cjs')
  const names = POST_CHECKS.map((entry) => entry[0])
  assert.equal(names[0], 'check-version-code.cjs', 'the code is checked before anything else')
  names.forEach((name) => assert.ok(fs.existsSync(path.join(__dirname, name)), name + ' exists'))
})

test('failure report: one issue per workflow title', () => {
  const { findIssue } = require('./report-failure.cjs')
  const issues = [{ number: 3, title: 'Release links broken' }, { number: 4, title: 'Release workflow failed' }]
  assert.deepEqual(findIssue(issues, 'Release workflow failed'), { number: 4, title: 'Release workflow failed' })
  assert.equal(findIssue(issues, 'Something else'), null)
  assert.equal(findIssue(null, 'x'), null)
})

test('failure report: an open issue with that title gets a comment, not a second issue', () => {
  const { report } = require('./report-failure.cjs')
  const calls = []
  function gh(args) {
    calls.push(args)
    if (args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ number: 7, title: 'Release links broken' }, { number: 8, title: 'Release workflow failed' }]) }
    return { status: 0, stdout: '' }
  }
  const outcome = report('Release links broken', 'body one', gh)
  assert.deepEqual(outcome.existing, { number: 7, title: 'Release links broken' })
  assert.equal(outcome.result.status, 0)
  assert.deepEqual(calls[0], ['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title'])
  assert.deepEqual(calls[1], ['issue', 'comment', '7', '--body', 'body one'])
})

test('failure report: no open issue with that title opens one', () => {
  const { report } = require('./report-failure.cjs')
  const calls = []
  function gh(args) {
    calls.push(args)
    if (args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ number: 7, title: 'Release links broken' }]) }
    return { status: 0, stdout: '' }
  }
  const outcome = report('Release workflow failed', 'body two', gh)
  assert.equal(outcome.existing, null)
  assert.deepEqual(calls[1], ['issue', 'create', '--title', 'Release workflow failed', '--body', 'body two'])
})

test('failure report: a failed or unreadable listing still opens the issue', () => {
  const { report } = require('./report-failure.cjs')
  const calls = []
  function gh(args) {
    calls.push(args)
    if (args[1] === 'list') return { status: 1, stdout: '' }
    return { status: 0, stdout: '' }
  }
  assert.equal(report('Release links broken', 'body', gh).existing, null)
  assert.deepEqual(calls[1], ['issue', 'create', '--title', 'Release links broken', '--body', 'body'])

  calls.length = 0
  function ghUnreadable(args) {
    calls.push(args)
    if (args[1] === 'list') return { status: 0, stdout: 'not json' }
    return { status: 0, stdout: '' }
  }
  assert.equal(report('Release links broken', 'body', ghUnreadable).existing, null)
  assert.deepEqual(calls[1], ['issue', 'create', '--title', 'Release links broken', '--body', 'body'])
})

test('failure report: a failed comment comes back so the run fails', () => {
  const { report } = require('./report-failure.cjs')
  function gh(args) {
    if (args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ number: 7, title: 'Release links broken' }]) }
    return { status: 1, stderr: 'gh is not authenticated' }
  }
  const outcome = report('Release links broken', 'body', gh)
  assert.equal(outcome.result.status, 1)
  assert.equal(outcome.result.stderr, 'gh is not authenticated')
})

test('release: a manual run takes the tag from app.json', () => {
  const { planRelease } = require('./release-tag.cjs')
  const dispatch = { event: 'workflow_dispatch', refType: 'branch', refName: 'main', version: '2.6.0' }
  assert.deepEqual(planRelease(dispatch, () => false), { tag: 'v2.6.0', exists: false, replace: false })
})

test('CHANGELOG: the newest entry is the version being released', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
  const top = log.match(/^## (.+)$/m)
  assert.ok(top, 'CHANGELOG.md has an entry')
  assert.equal(top[1].trim(), app.app.version.name, 'the first changelog entry is the current version')
})

test('package.json: the declared licence has a file', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.license, 'MIT')
  const licence = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8')
  assert.match(licence, /^MIT License/)
})

test('docs: every release link points at the current version', () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const tag = 'v' + app.app.version.name
  for (const f of ['README.md', 'docs/INSTALL.md', 'docs/INSTALL-ALT.md']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    const refs = src.match(/releases\/(tag|download)\/v\d+\.\d+\.\d+/g) || []
    for (const ref of refs) {
      assert.ok(ref.indexOf('/' + tag) !== -1, f + ' points at ' + ref + ', not ' + tag)
    }
  }
})

test('package.json: no dead KiezelPay script left', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts.patch, undefined)
  for (const f of ['app-side/index.js', 'setting/index.js', 'page/index.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    assert.ok(!/kpay|KiezelPay/i.test(src), f + ' still mentions KiezelPay')
  }
})

// --- new in 2.8.0 --------------------------------------------------------

test('arrows: a reading kept from another session is not a trend', async () => {
  const lr = await loadTree('utils/lastreading.js', ['utils'])
  const { TREND_MAX_GAP_S } = await loadTree('utils/constants.js', ['utils'])
  const prev = lr.snapshotOf({
    wind: 10, windUnit: 'km/h', pressure: 1010, pressureUnit: 'hPa',
    units: 'metric', stationId: '1', updatedAt: 1000
  })
  const next = {
    wind: 14, windUnit: 'km/h', pressure: 1010.2, pressureUnit: 'hPa',
    units: 'metric', stationId: '1', updatedAt: 1000 + TREND_MAX_GAP_S
  }
  assert.deepEqual(lr.trendsBetween(prev, next), { wind: 'rising', pressure: 'steady' })
  // The card's snapshot can be a day old: comparing against it would draw an
  // arrow for a day's change and call it the last refresh's.
  assert.deepEqual(lr.trendsBetween(prev, Object.assign({}, next, { updatedAt: 1000 + TREND_MAX_GAP_S + 1 })), {})
  // The page's own clock covers a view with no timestamp of its own.
  assert.deepEqual(
    lr.trendsBetween(prev, Object.assign({}, next, { updatedAt: 0 }), (1000 + 120) * 1000),
    { wind: 'rising', pressure: 'steady' }
  )
  assert.deepEqual(lr.trendsBetween(prev, Object.assign({}, next, { updatedAt: 0 }), (1000 + 3600) * 1000), {})
})

test('shortcut card: a snapshot from another version is not drawn', async () => {
  const lr = await loadTree('utils/lastreading.js', ['utils'])
  const snap = lr.snapshotOf({ temp: 20, tempUnit: '\u00b0C', updatedAt: 1000 })
  assert.equal(snap.v, lr.SNAPSHOT_VERSION)
  assert.equal(lr.readingLines(snap, 1000).big, '20\u00b0C')
  const old = Object.assign({}, snap, { v: lr.SNAPSHOT_VERSION - 1 })
  assert.deepEqual(lr.readingLines(old, 1000), { big: '--', feels: '', small: '', stale: false })
  assert.deepEqual(lr.trendsBetween(old, { wind: 1, windUnit: 'km/h' }, 1000), {})
})

test('page 5: sunrise, sunset and the day length in station time', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const forecast = {
    units: 'imperial',
    tempUnit: '\u00b0F',
    days: [
      { start: 1654700000, high: 25, low: 15, precip: 0, conditions: 'Clear', sunrise: 1654700000 + 6 * 3600 + 12 * 60, sunset: 1654700000 + 19 * 3600 + 5 * 60 },
      { start: 1654786400, high: 22, low: 12, precip: 0, conditions: 'Clear', sunrise: 1654786400 + 6 * 3600 + 13 * 60, sunset: 1654786400 + 19 * 3600 + 4 * 60 }
    ]
  }
  const d = content.describePage(content.PAGE.SUNTIMES, vm, { t, nowMs: NOW, forecast })
  assert.equal(d.big, '06:12')
  assert.equal(d.mid, 'Sunset 19:05')
  assert.equal(d.small, 'Daylight 12h 53m')

  const none = content.describePage(content.PAGE.SUNTIMES, vm, { t, nowMs: NOW })
  assert.equal(none.big, '--')
  assert.equal(none.mid, 'No forecast yet.')
  assert.equal(none.small, 'Tap refresh to fetch.')
})

test('sunrise and sunset: the day start anchors the station clock', async () => {
  const { content } = await pageContext()
  // Local midnight is the anchor, so the watch's own timezone does not matter.
  assert.equal(content.stationClock(1654700000 + 5 * 3600 + 59 * 60, 1654700000), '05:59')
  assert.equal(content.stationClock(1654700000 + 23 * 3600 + 1 * 60, 1654700000), '23:01')
  assert.equal(content.stationClock(0, 1654700000), '')
  assert.equal(content.dayLengthText({ sunrise: 100, sunset: 100 + 9 * 3600 + 22 * 60 }), '9h 22m')
  assert.equal(content.dayLengthText({ sunrise: 100, sunset: 50 }), '')
})

test('side service: one retryable failure is retried once', async () => {
  let calls = 0
  await loadSideService(async () => {
    calls++
    if (calls === 1) throw new Error('ECONNRESET')
    return { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  const data = await ask('GET_WEATHER', { force: true })
  assert.equal(calls, 2, 'a dropped connection is tried again')
  assert.equal(data.ok, true)
})

test('side service: a 503 is retried, a 401 is not', async () => {
  let calls = 0
  await loadSideService(async () => {
    calls++
    return calls === 1 ? { status: 503, body: '{}' } : { status: 200, body: JSON.stringify(SAMPLE) }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'abc' }))
  assert.equal((await ask('GET_WEATHER', { force: true })).ok, true)
  assert.equal(calls, 2)

  calls = 0
  await loadSideService(async () => {
    calls++
    return { status: 401, body: '{}' }
  })
  globalThis.__store.set('tempestConfig', JSON.stringify({ stationId: '12345', token: 'bad' }))
  assert.equal((await ask('GET_WEATHER', { force: true })).error, 'AUTH')
  assert.equal(calls, 1, 'a rejected token is not retried')
})

test('package: the verifier rejects a package that drifts from app.json', () => {
  const v = require('./verify-build.cjs')
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const expected = v.expectedFrom(app)
  const good = {
    configVersion: 'v3',
    zpks: [
      { name: 'a1.zpk', version: app.app.version, platforms: [{ screenType: 'round' }] },
      { name: 'b2.zpk', version: app.app.version, platforms: [{ screenType: 'square' }] }
    ]
  }
  assert.deepEqual(v.checkManifest(good, expected), [])

  const stale = JSON.parse(JSON.stringify(good))
  stale.zpks[0].version = { name: '0.0.1', code: 1 }
  assert.ok(v.checkManifest(stale, expected).some((p) => p.indexOf('version') !== -1))

  const noSquare = JSON.parse(JSON.stringify(good))
  noSquare.zpks.pop()
  assert.ok(v.checkManifest(noSquare, expected).some((p) => p.indexOf('square') !== -1))

  const inner = { app: app.app, permissions: app.permissions, module: app.targets.default.module }
  assert.deepEqual(v.checkInnerApp(inner, expected), [])
  const noStorage = JSON.parse(JSON.stringify(inner))
  noStorage.permissions = ['data:os.device.info']
  assert.ok(v.checkInnerApp(noStorage, expected).some((p) => p.indexOf('device:os.local_storage') !== -1))
  const noCard = JSON.parse(JSON.stringify(inner))
  delete noCard.module['app-widget']
  assert.ok(v.checkInnerApp(noCard, expected).some((p) => p.indexOf('shortcut card') !== -1))
})

test('package: the page bundle is refused when it asks the wrong i18n module', () => {
  const v = require('./verify-build.cjs')
  // What a compiled page module carries: the module it imports and the name it
  // binds the translation call to.
  const good = Buffer.from('page/index.js\0@zos/i18n\0getText\0supportText\0', 'utf8')
  assert.deepEqual(v.checkPageI18n(good, 'page'), [])
  // The settings page's module: gettext, which resolves to nothing on a watch.
  const wrong = Buffer.from('page/index.js\0@zos/i18n\0getText\0gettext\0supportText\0', 'utf8')
  const problems = v.checkPageI18n(wrong, 'page')
  assert.equal(problems.length, 1)
  assert.match(problems[0], /gettext/)
  const noModule = Buffer.from('page/index.js\0getText\0', 'utf8')
  assert.ok(v.checkPageI18n(noModule, 'page').some((p) => p.indexOf('@zos/i18n') !== -1))
})

test('package: every settings string must be inside the shipped settings page', () => {
  const v = require('./verify-build.cjs')
  // The settings page carries its own table: zeus inlines the .po into setting.js.
  const po = 'msgid "title"\r\nmsgstr "Tempest weather station"\r\n\r\nmsgid "units"\r\nmsgstr "Units"\r\n'
  const pairs = v.poStrings(po)
  assert.deepEqual(pairs.map((p) => p.id), ['title', 'units'])
  const bundle = 'const t=HmUtils.gettextFactory({"en-US":{title:"Tempest weather station",units:"Units"}})'
  assert.deepEqual(v.checkSettingsI18n(bundle, pairs, 'settings page'), [])
  const missing = v.checkSettingsI18n('{"en-US":{title:"Tempest weather station"}}', pairs, 'settings page')
  assert.equal(missing.length, 1)
  assert.match(missing[0], /units/)
  // A single-quoted JS string escapes both the apostrophe and the quotes.
  const frPo = 'msgid "whereToFind"\nmsgstr "Find \\"Station ID\\" at l\'ID"\n'
  const frPairs = v.poStrings(frPo)
  const frBundle = "whereToFind:'Find \"Station ID\" at l\\'ID'"
  assert.deepEqual(v.checkSettingsI18n(frBundle, frPairs, 'settings page fr-FR'), [])
})

test('package: every locale on disk is declared in app.json', () => {
  const v = require('./verify-build.cjs')
  const app = { i18n: { 'en-US': {}, 'es-ES': {} }, defaultLanguage: 'en-US' }
  assert.deepEqual(v.localeProblems(app, ['en-US', 'es-ES'], ['en-US', 'es-ES']), [])
  const missing = v.localeProblems(app, ['en-US', 'es-ES', 'de-DE'], ['en-US', 'es-ES'])
  assert.ok(missing.some((p) => p.indexOf('de-DE') !== -1 && p.indexOf('does not declare') !== -1))
  const extra = v.localeProblems({ i18n: { 'en-US': {}, 'fr-FR': {} }, defaultLanguage: 'en-US' }, ['en-US'], ['en-US'])
  assert.ok(extra.some((p) => p.indexOf('fr-FR') !== -1 && p.indexOf('missing') !== -1))
  const noDefault = v.localeProblems({ i18n: { 'es-ES': {} }, defaultLanguage: 'en-US' }, ['en-US'], ['en-US'])
  assert.ok(noDefault.some((p) => p.indexOf('defaultLanguage') !== -1))
})

test('package: every page string must be in the locale table each package ships', () => {
  const v = require('./verify-build.cjs')
  const po = 'msgid "title"\nmsgstr "Tempest weather station"\n\nmsgid "units"\nmsgstr "Units"\n\nmsgid "line"\nmsgstr "One\\nTwo"\n'
  const pairs = v.poStrings(po)
  // Build a btxt the way zeus does: count, offsets, then UTF-8 text.
  const btxt = (texts) => {
    const data = Buffer.concat(texts.map((text) => Buffer.from(text, 'utf8')))
    const header = Buffer.alloc(4 + texts.length * 4)
    header.writeUInt32BE(texts.length, 0)
    let at = header.length
    texts.forEach((text, i) => {
      header.writeUInt32BE(at, 4 + i * 4)
      at += Buffer.byteLength(text, 'utf8')
    })
    return Buffer.concat([header, data])
  }
  const good = btxt(['Tempest weather station', 'Units', 'One\nTwo'])
  assert.deepEqual(v.btxtStrings(good), ['Tempest weather station', 'Units', 'One\nTwo'])
  assert.deepEqual(v.checkPageLocale(good, pairs, 'page locale'), [])
  const missing = v.checkPageLocale(btxt(['Tempest weather station', 'Units']), pairs, 'page locale')
  assert.equal(missing.length, 1)
  assert.match(missing[0], /line/)
  const unreadable = v.checkPageLocale(Buffer.from([0, 0, 0, 5]), pairs, 'page locale')
  assert.ok(unreadable.some((p) => p.indexOf('unreadable') !== -1))
})

test('package: the README describes the last verified build', () => {
  const v = require('./verify-build.cjs')
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const stated = v.statedBuild(readme)
  assert.deepEqual(stated, {
    count: 12,
    round: [360, 416, 454, 466, 480],
    square: [[320, 380], [390, 450], [432, 514]]
  })
  const mk = (type, res) => ({ platforms: [{ screenType: type, screenResolution: res }] })
  const zpks = []
  stated.round.forEach((w) => zpks.push(mk('round', w + 'x' + w)))
  stated.square.forEach(([w, h]) => zpks.push(mk('square', w + 'x' + h)))
  while (zpks.length < stated.count) zpks.push(Object.assign({}, zpks[0]))
  assert.deepEqual(v.buildProblems(stated, { zpks }), [])
  // One dropped package, or a watch the README does not name, is caught.
  assert.ok(v.buildProblems(stated, { zpks: zpks.slice(1) }).some((p) => p.indexOf('11') !== -1))
  assert.ok(
    v.buildProblems(stated, { zpks: zpks.concat([mk('round', '390x390')]) }).some((p) => p.indexOf('390') !== -1)
  )
  // No sentence, no claim: nothing to compare with.
  assert.equal(v.statedBuild('# no claim'), null)
  assert.deepEqual(v.buildProblems(null, { zpks: [] }), [])
})

test('preview: the generated screens show words, not translation keys', () => {
  const html = fs.readFileSync(path.join(ROOT, 'docs/app-preview.html'), 'utf8')
  // A .po read that silently finds no strings makes every label fall back to its
  // key, and the page still looks plausible: the sample screens catch that.
  assert.ok(!/conditionDaylight|conditionNight|noForecast|>sunset<|>daylight<|>feels(?=[ <])/.test(html))
  assert.ok(html.indexOf('Sunset 16:00') !== -1, 'the sunrise screen has its translated labels')
  assert.ok(html.indexOf('Daylight 9h 00m') !== -1)
})

test('i18n: every string the app asks for is translated, and none are dead', async () => {
  const i18n = require('./check-i18n.cjs')
  assert.deepEqual(i18n.poKeys('msgid "a"\nmsgstr "A"\n\nmsgid ""\nmsgstr ""\nmsgid "b"\nmsgstr "B"'), ['a', 'b'])
  assert.deepEqual(i18n.poKeys('msgid "a"\r\nmsgstr "A"\r\n'), ['a'], 'a CRLF checkout still reads')
  assert.deepEqual(i18n.gettextKeys("gettext('x'); gettext('x'); gettext('y')"), ['x', 'y'])
  assert.deepEqual(i18n.gettextKeys("getText('x'); getText('y')"), ['x', 'y'], 'the page spells it getText')
  const report = await i18n.collect()
  for (const r of report) {
    assert.deepEqual(r.missing, [], r.name + ' has strings with no translation')
    assert.deepEqual(r.unused, [], r.name + ' has strings nothing asks for')
  }
})

// ---------------------------------------------------------------------------
// follow-up features: forecast words, history, paging, card line, refresh
// choices, background lightning, settings safety
// ---------------------------------------------------------------------------

test('page 5: forecast words are translated and hourly rows show rain chance', async () => {
  const { fmt, content } = await pageContext()
  const vm = fmt.toViewModel(SAMPLE, IMPERIAL)
  const forecast = fmt.toForecastViewModel(FORECAST, IMPERIAL)
  const tr = (key) => 'T(' + key + ')'
  const d = content.describePage(content.PAGE.FORECAST, vm, { t: tr, nowMs: NOW, forecast })
  assert.equal(d.mid, 'T(today)  \u00b7  T(fcPartlyCloudy)  \u00b7  10%')
  assert.equal(content.forecastConditionText({ t: tr }, 'Partly cloudy'), 'T(fcPartlyCloudy)')
  assert.equal(content.forecastConditionText({ t: tr }, 'Rain Likely'), 'T(fcRain)')
  assert.equal(content.forecastConditionText({ t: tr }, 'Severe thunderstorms'), 'T(conditionThunderstorm)')
  assert.equal(content.forecastConditionText({ t: tr }, 'Severe weather'), 'T(fcSevere)')
  assert.equal(content.forecastConditionText({ t: tr }, 'Volcanic ash'), 'Volcanic ash', 'unknown words stay as sent')

  const hours = {
    tempUnit: '\u00b0C',
    days: [{ start: 1654700000, high: 26, low: 15, precip: 10, conditions: 'Clear' }],
    hours: [
      { time: 1654700000 + 7 * 3600, temp: 20, precip: 5 },
      { time: 1654700000 + 8 * 3600, temp: 21, precip: 10 },
      { time: 1654700000 + 9 * 3600, temp: 22, precip: null },
      { time: 1654700000 + 10 * 3600, temp: 23, precip: 15 }
    ]
  }
  const hourly = content.describePage(content.PAGE.FORECAST, vm, { t, nowMs: NOW, forecast: hours }).hourly
  assert.equal(hourly, '08:00 21\u00b0 10%  \u00b7  09:00 22\u00b0  \u00b7  10:00 23\u00b0 15%')
})

test('history: 24-hour window, high/low, twelve bars and resets', async () => {
  const h = await loadTree('utils/history.js', ['utils'])
  const view = (t, temp, extra) => Object.assign({ updatedAt: t, temp: temp, stationId: '12345', units: 'metric', tempUnit: '\u00b0C' }, extra || {})
  assert.equal(h.HISTORY_BUCKETS, 12)
  assert.equal(h.HISTORY_HOURS, 24)

  let hist = h.addHistorySample(null, view(1000, 10))
  assert.equal(hist.samples.length, 1)
  const same = hist
  assert.equal(h.addHistorySample(hist, view(1000, 10)), same, 'a duplicate reading returns the same object')
  assert.equal(h.addHistorySample(hist, view(900, 99)), same, 'an older reading is ignored')
  hist = h.addHistorySample(hist, view(1000 + 3600, 20))
  assert.equal(hist.samples.length, 2)
  assert.equal(hist.tempUnit, '\u00b0C')

  const sum = h.historySummary(hist)
  assert.equal(sum.high, 20)
  assert.equal(sum.low, 10)
  assert.equal(sum.samples, 2)
  assert.equal(sum.bars.length, 12)
  assert.equal(sum.bars.filter((b) => b.active).length, 2)
  assert.ok(sum.bars[11].fraction > sum.bars[0].fraction, 'warmer newest bar is taller')

  let many = null
  for (let i = 0; i < 30; i++) many = h.addHistorySample(many, view(10000 + i * 3600, 10 + (i % 5)))
  assert.equal(many.samples.length, 25, 'readings older than 24 hours are dropped')
  assert.equal(many.samples[0].t, 10000 + 5 * 3600)
  const resetStation = h.addHistorySample(many, view(10000 + 30 * 3600, 3, { stationId: '999' }))
  assert.equal(resetStation.samples.length, 1, 'a new station starts a fresh history')
  const resetUnits = h.addHistorySample(resetStation, view(10000 + 31 * 3600, 3, { stationId: '999', units: 'imperial', tempUnit: '\u00b0F' }))
  assert.equal(resetUnits.samples.length, 1, 'a unit change starts a fresh history')
  assert.equal(resetUnits.tempUnit, '\u00b0F')

  const empty = h.historySummary(null)
  assert.equal(empty.samples, 0)
  assert.equal(empty.high, null)
  assert.ok(empty.bars.every((b) => !b.active))
  assert.equal(h.addHistorySample(null, { updatedAt: 0, temp: 10 }), null)
})

test('shortcut card: middle line follows the selected card line and trend', async () => {
  const lr = await loadTree('utils/lastreading.js', ['utils'])
  const vm = {
    temp: 22, tempUnit: '\u00b0C', feels: 24.2, feelsUnit: '\u00b0C',
    rainDay: 1.2, rainUnit: 'mm', wind: 12, windUnit: 'km/h', updatedAt: 1000, stationId: '1', units: 'metric'
  }
  const snap = lr.snapshotOf(vm, { trend: 'rising' })
  assert.equal(snap.rainDay, 1.2)
  assert.equal(snap.wind, 12)
  assert.equal(snap.trend, 'rising')
  assert.equal(snap.v, lr.SNAPSHOT_VERSION)
  const now = 1000 * 1000 + 120000
  const line = (cardLine) => lr.readingLines(snap, now, undefined, { t, cardLine }).feels
  assert.equal(line('feels'), 'Feels 24\u00b0C', 'feels-like stays the default')
  assert.equal(lr.readingLines(snap, now, undefined, { t }).feels, 'Feels 24\u00b0C')
  assert.equal(line('rain'), 'Rain 1.2 mm')
  assert.equal(line('wind'), 'Wind 12 km/h')
  assert.equal(line('trend'), 'Rising \u2191')
  assert.equal(lr.readingLines(lr.snapshotOf(Object.assign({}, vm, { wind: null }), { trend: 'falling' }), now, undefined, { t, cardLine: 'wind' }).feels, 'Wind --')
  assert.equal(lr.readingLines(lr.snapshotOf(vm), now, undefined, { t, cardLine: 'trend' }).feels, 'Trend --')
  assert.equal(lr.readingLines(lr.snapshotOf(Object.assign({}, vm, { rainDay: null })), now, undefined, { t, cardLine: 'rain' }).feels, 'Rain --')

  const prev = lr.snapshotOf({ temp: 70, tempUnit: '\u00b0F', updatedAt: 1000, stationId: '1', units: 'imperial' })
  const next = { temp: 72, tempUnit: '\u00b0F', updatedAt: 1120, stationId: '1', units: 'imperial' }
  assert.equal(lr.tempTrendBetween(prev, next), 'rising')
  assert.equal(lr.tempTrendBetween(prev, Object.assign({}, next, { temp: 69 })), 'falling')
  assert.equal(lr.tempTrendBetween(prev, Object.assign({}, next, { temp: 70.2 })), 'steady')
  assert.equal(lr.tempTrendBetween(prev, Object.assign({}, next, { updatedAt: 1000 + 700 })), '', 'a long gap gives no trend')
  assert.equal(lr.tempTrendBetween(prev, Object.assign({}, next, { stationId: '2' })), '')
  assert.equal(lr.tempTrendBetween(null, next), '')
})

test('background lightning: new-storm rule, 15-minute due check and one notification', async () => {
  const bg = await loadTree('utils/bglightning.js', ['utils'])
  assert.equal(bg.BG_CHECK_MINUTES, 15)
  assert.equal(bg.BG_CHECK_MS, 15 * 60 * 1000)
  assert.equal(bg.BG_PERMISSION, 'device:os.bg_service')
  assert.equal(bg.BG_SERVICE_FILE, 'app-service/index')

  const storm = { v: 3, stationId: '12345', strikesLastHour: 2, lastStrikeEpoch: 5000, lastStrikeDistance: 12, lastStrikeUnit: 'mi', updatedAt: 5100 }
  assert.equal(bg.shouldBackgroundAlert(null, storm), true)
  assert.equal(bg.shouldBackgroundAlert(storm, Object.assign({}, storm, { updatedAt: 5200 })), false, 'the same storm does not notify twice')
  assert.equal(bg.shouldBackgroundAlert(storm, Object.assign({}, storm, { strikesLastHour: 3, lastStrikeEpoch: 5300 })), true, 'a newer strike or more strikes notify again')
  assert.equal(bg.shouldBackgroundAlert(storm, Object.assign({}, storm, { strikesLastHour: 0, lastStrikeEpoch: 0 })), false)
  assert.equal(bg.dueForCheck(0, 1000), true)
  assert.equal(bg.dueForCheck(1000, 1000 + bg.BG_CHECK_MS - 1), false)
  assert.equal(bg.dueForCheck(1000, 1000 + bg.BG_CHECK_MS), true)
  assert.equal(bg.dueForCheck(5000, 1000), true, 'a clock moved backward still checks')
  assert.equal(bg.backgroundNotification(storm, t), 'Lightning nearby \u00b7 2 in the last hour \u00b7 12 mi')

  const notifications = []
  let alertState = null
  let requests = 0
  let exits = 0
  const now = 1000000
  const makeDeps = (at, answer) => ({
    now: () => at,
    readAlertState: () => alertState,
    readLastReading: () => null,
    writeAlertState: (s) => { alertState = s },
    lastCheckAt: 0,
    requestWeather: () => { requests++; return answer() },
    notify: (o) => notifications.push(o),
    exit: () => { exits++ },
    t
  })
  const live = () => Promise.resolve({ ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true }, strikesLastHour: 2, lastStrikeEpoch: 5000, lastStrikeDistance: 12, lastStrikeUnit: 'mi', updatedAt: 5100 })

  let r = await bg.runBackgroundCheck(makeDeps(now, live))
  assert.equal(r.ok, true)
  assert.equal(r.notified, true)
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].title, 'Tempest')
  assert.equal(notifications[0].content, 'Lightning nearby \u00b7 2 in the last hour \u00b7 12 mi')
  assert.deepEqual(notifications[0].actions, [])
  assert.equal(notifications[0].vibrate, 5)
  assert.equal(alertState.lastCheckAt, now)
  assert.equal(alertState.strikesLastHour, 2)

  r = await bg.runBackgroundCheck(makeDeps(now + 60000, live))
  assert.equal(r.skipped, true, 'not due before 15 minutes')
  assert.equal(requests, 1)

  r = await bg.runBackgroundCheck(makeDeps(now + bg.BG_CHECK_MS, live))
  assert.equal(r.ok, true)
  assert.equal(r.notified, false, 'same storm 15 minutes later is quiet')
  assert.equal(notifications.length, 1)
  assert.equal(alertState.lastCheckAt, now + bg.BG_CHECK_MS)

  r = await bg.runBackgroundCheck(makeDeps(now + 2 * bg.BG_CHECK_MS, () => Promise.resolve({
    ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true },
    strikesLastHour: 4, lastStrikeEpoch: 9000, lastStrikeDistance: 5, lastStrikeUnit: 'mi', updatedAt: 9000
  })))
  assert.equal(r.notified, true)
  assert.equal(notifications.length, 2)
  assert.equal(notifications[1].content, 'Lightning nearby \u00b7 4 in the last hour \u00b7 5 mi')

  // A failed request keeps the old baseline and stays quiet.
  r = await bg.runBackgroundCheck(makeDeps(now + 3 * bg.BG_CHECK_MS, () => Promise.resolve({ ok: false, error: 'NETWORK' })))
  assert.equal(r.ok, false)
  assert.equal(notifications.length, 2)

  // Opting out, or clearing the station/token, stops the service.
  r = await bg.runBackgroundCheck(makeDeps(now + 4 * bg.BG_CHECK_MS, () => Promise.resolve({
    ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: false }, strikesLastHour: 5, lastStrikeEpoch: 9900
  })))
  assert.equal(r.disabled, true)
  assert.equal(exits, 1)
  assert.equal(notifications.length, 2, 'a disabled check never notifies')

  // A cleared token or station arrives as ok:false but must also stop the service.
  r = await bg.runBackgroundCheck(makeDeps(now + 5 * bg.BG_CHECK_MS, () => Promise.resolve({
    ok: false, error: 'NO_TOKEN', config: { stationId: '12345', token: '', backgroundAlerts: true }
  })))
  assert.equal(r.disabled, true)
  assert.equal(exits, 2)
  assert.equal(notifications.length, 2)
  r = await bg.runBackgroundCheck(makeDeps(now + 6 * bg.BG_CHECK_MS, () => Promise.resolve({
    ok: false, error: 'NO_STATION', config: { stationId: '', token: 'abc', backgroundAlerts: true }
  })))
  assert.equal(r.disabled, true)
  assert.equal(exits, 3)
})

// --- device App Service wiring with stubbed Zepp modules --------------------

// Loads the real app-service/index.js and the real shared/message.js. The
// @zos/* modules are minimal fakes: Time records its minute callback, storage
// is a Map, notify/exit are recorded, and BLE answers the shake handshake and
// decodes the data frame so each request can get a JSON response back.
async function loadAppService(initialStore, startNow) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-app-service-'))
  const put = (rel, src) => {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, src)
  }
  const pkg = (name, src) => {
    put('node_modules/' + name + '/package.json', JSON.stringify({ name: name, type: 'module', main: 'index.js' }))
    put('node_modules/' + name + '/index.js', src)
  }
  put('package.json', JSON.stringify({ type: 'module' }))
  pkg('@zos/utils', [
    'export class EventBus {',
    '  constructor() { this.listeners = {} }',
    '  on(name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn) }',
    '  off(name, fn) { const a = this.listeners[name] || []; this.listeners[name] = a.filter((f) => f !== fn) }',
    '  emit(name, ...args) { (this.listeners[name] || []).slice().forEach((fn) => fn(...args)) }',
    '}',
    'export const log = { getLogger: () => ({ log() {}, warn() {}, error() {}, debug() {} }) }'
  ].join('\n'))
  pkg('@zos/storage', [
    'export class LocalStorage {',
    '  getItem(key, fallback) { return globalThis.__bgStore.has(key) ? globalThis.__bgStore.get(key) : (fallback === undefined ? null : fallback) }',
    '  setItem(key, value) { globalThis.__bgStore.set(key, value) }',
    '  removeItem(key) { globalThis.__bgStore.delete(key) }',
    '  clear() { globalThis.__bgStore.clear() }',
    '}'
  ].join('\n'))
  pkg('@zos/sensor', [
    'export class Time {',
    '  constructor() { globalThis.__bgTimes++ }',
    '  onPerMinute(fn) { globalThis.__bgMinute = fn }',
    '}'
  ].join('\n'))
  pkg('@zos/notification', 'export function notify(options) { globalThis.__bgNotifications.push(options) }')
  pkg('@zos/app-service', 'export function exit() { globalThis.__bgExits.push(1) }')
  pkg('@zos/i18n', 'export function getText(id) { return (globalThis.__bgText && globalThis.__bgText[id]) || id }')
  pkg('@zos/ble', [
    'export function createConnect(fn) { globalThis.__bgConnect = fn; globalThis.__bgConnects++ }',
    'export function send(buffer, length) { return globalThis.__bgBleSend(buffer, length) }',
    'export function disConnect() { globalThis.__bgDisconnects++ }'
  ].join('\n'))
  for (const sub of ['utils', 'shared', 'app-service']) {
    for (const f of fs.readdirSync(path.join(ROOT, sub))) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, f), 'utf8')
      put(path.join(sub, f), src.replace(/from '(\.\.?\/[^']+)'/g, (m, p) => (/[.]js$/.test(p) ? m : "from '" + p + ".js'")))
    }
  }

  const realNow = Date.now
  globalThis.__bgNow = startNow
  Date.now = () => globalThis.__bgNow
  globalThis.__bgStore = new Map(Object.entries(initialStore || {}))
  globalThis.__bgText = { lightningAlert: 'Lightning nearby', lastHour: 'in the last hour', tempest: 'Tempest' }
  globalThis.__bgFrames = []
  globalThis.__bgRequests = []
  globalThis.__bgNotifications = []
  globalThis.__bgExits = []
  globalThis.__bgTimes = 0
  globalThis.__bgMinute = null
  globalThis.__bgDisconnects = 0
  globalThis.__bgConnects = 0
  globalThis.__bgConnect = null
  globalThis.__bgRespond = null

  const SIDE_PORT = 77
  const frame = (h) => {
    const buf = Buffer.alloc(16 + h.payload.length)
    buf.writeUInt8(h.flag, 0)
    buf.writeUInt8(h.version, 1)
    buf.writeUInt16LE(h.type, 2)
    buf.writeUInt16LE(h.port1, 4)
    buf.writeUInt16LE(h.port2, 6)
    buf.writeUInt32LE(h.appId, 8)
    buf.writeUInt32LE(h.extra || 0, 12)
    h.payload.copy(buf, 16)
    return buf
  }
  const deliver = (buf) => {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    queueMicrotask(() => { if (globalThis.__bgConnect) globalThis.__bgConnect(0, ab, ab.byteLength) })
  }
  globalThis.__bgBleSend = (arrayBuffer, length) => {
    const buf = Buffer.from(arrayBuffer, 0, length)
    const appId = buf.readUInt32LE(8)
    const type = buf.readUInt16LE(2)
    globalThis.__bgFrames.push({ type, port1: buf.readUInt16LE(4), port2: buf.readUInt16LE(6), bytes: buf.length })
    if (type === 1) {
      // Shake: answer as the phone side with the side service port.
      deliver(frame({ flag: 1, version: 1, type: 1, port1: 20, port2: SIDE_PORT, appId, payload: Buffer.from([0]) }))
    } else if (type === 4) {
      const hp = buf.subarray(16)
      const payloadType = hp.readUInt8(24)
      const opCode = hp.readUInt8(25)
      if (payloadType !== 1 || opCode !== 1) return true
      const traceId = hp.readUInt32LE(0)
      const payloadLength = hp.readUInt32LE(20)
      const request = JSON.parse(hp.subarray(66, 66 + payloadLength).toString('utf8'))
      globalThis.__bgRequests.push(request)
      Promise.resolve(globalThis.__bgRespond ? globalThis.__bgRespond(request) : { ok: false, error: 'NETWORK' }).then((result) => {
        const json = Buffer.from(JSON.stringify({ jsonrpc: 'hmrpcv1', result }), 'utf8')
        const header = Buffer.alloc(66)
        header.writeUInt32LE(traceId, 0)
        header.writeUInt32LE(0, 4)
        header.writeUInt32LE(0, 8)
        header.writeUInt32LE(0, 12)
        header.writeUInt32LE(json.length, 16)
        header.writeUInt32LE(json.length, 20)
        header.writeUInt8(2, 24) // Response payload
        header.writeUInt8(1, 25) // Finished
        header.writeUInt8(2, 54) // JSON content type
        header.writeUInt8(2, 55) // JSON data type
        deliver(frame({ flag: 1, version: 1, type: 4, port1: 20, port2: SIDE_PORT, appId, payload: Buffer.concat([header, json]) }))
      })
    }
    return true
  }
  globalThis.AppService = (options) => { globalThis.__appService = options }
  await import('file://' + path.join(dir, 'app-service', 'index.js').replace(/\\/g, '/'))

  const waitFor = async (check, ms = 1000) => {
    const end = realNow() + ms
    while (!check()) {
      if (realNow() > end) throw new Error('timed out waiting for app service')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
  const setNow = (ms) => { globalThis.__bgNow = ms }
  const restore = () => { Date.now = realNow }
  const deliverCall = (method, params) => {
    const json = Buffer.from(JSON.stringify({ jsonrpc: 'hmrpcv1', method, params }), 'utf8')
    const header = Buffer.alloc(66)
    header.writeUInt32LE(51000, 0)
    header.writeUInt32LE(0, 12)
    header.writeUInt32LE(json.length, 16)
    header.writeUInt32LE(json.length, 20)
    header.writeUInt8(3, 24) // Notify payload
    header.writeUInt8(1, 25) // Finished
    header.writeUInt8(2, 54) // JSON content type
    header.writeUInt8(2, 55) // JSON data type
    deliver(frame({ flag: 1, version: 1, type: 4, port1: 20, port2: SIDE_PORT, appId: 1138029, payload: Buffer.concat([header, json]) }))
  }
  return { options: globalThis.__appService, waitFor, setNow, restore, deliverCall }
}

test('app service: wires the minute timer, BLE weather request, notification and stop on missing token', async () => {
  const NOW = 2000000000000
  const dueState = { v: 3, stationId: '12345', strikesLastHour: 0, lastStrikeEpoch: 0, updatedAt: 0, alertedAt: 0, lastCheckAt: NOW - 16 * 60 * 1000 }
  const h = await loadAppService({ tempestBgAlert: dueState }, NOW)
  try {
    const storm = { ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true, units: 'imperial' }, stationId: '12345', strikesLastHour: 3, lastStrikeEpoch: 1700000060, lastStrikeDistance: 8, lastStrikeUnit: 'mi', updatedAt: 1700000060 }
    globalThis.__bgRespond = () => storm
    h.options.onInit()
    await h.waitFor(() => globalThis.__bgNotifications.length === 1)

    assert.equal(globalThis.__bgTimes, 1, 'Time is created once')
    assert.equal(typeof globalThis.__bgMinute, 'function', 'the minute callback is registered')
    assert.equal(globalThis.__bgFrames[0].type, 1, 'connect sends the shake first')
    const dataFrames = globalThis.__bgFrames.filter((f) => f.type === 4)
    assert.equal(dataFrames.length, 1, 'the request travels in one device data frame')
    assert.equal(dataFrames[0].port2, 77, 'data goes to the side service port from the shake reply')
    assert.deepEqual(globalThis.__bgRequests, [{ jsonrpc: 'hmrpcv1', method: 'GET_WEATHER', params: { force: true } }], 'the real MessageBuilder sends the GET_WEATHER request envelope')
    assert.equal(globalThis.__bgDisconnects, 0)
    assert.equal(globalThis.__bgExits.length, 0)

    assert.equal(globalThis.__bgNotifications.length, 1)
    assert.deepEqual(globalThis.__bgNotifications[0], {
      title: 'Tempest',
      content: 'Lightning nearby \u00b7 3 in the last hour \u00b7 8 mi',
      actions: [],
      vibrate: 5
    })
    let state = globalThis.__bgStore.get('tempestBgAlert')
    assert.equal(state.strikesLastHour, 3)
    assert.equal(state.lastCheckAt, NOW)
    assert.equal(state.alertedAt, Math.floor(NOW / 1000))

    // A second onInit on the same service instance does nothing.
    h.options.onInit()
    assert.equal(globalThis.__bgTimes, 1)
    assert.equal(globalThis.__bgRequests.length, 1)

    // Before 15 minutes the minute tick makes no request.
    h.setNow(NOW + 60 * 1000)
    globalThis.__bgMinute()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(globalThis.__bgRequests.length, 1, 'not due after one minute')

    // At 15 minutes the same storm is checked again and stays quiet.
    h.setNow(NOW + 15 * 60 * 1000)
    globalThis.__bgMinute()
    await h.waitFor(() => globalThis.__bgRequests.length === 2)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(globalThis.__bgNotifications.length, 1, 'the same storm does not notify twice')
    state = globalThis.__bgStore.get('tempestBgAlert')
    assert.equal(state.lastCheckAt, NOW + 15 * 60 * 1000)

    // A stronger storm notifies once more; a no-lightning reading clears nothing.
    globalThis.__bgRespond = () => Object.assign({}, storm, { strikesLastHour: 5, lastStrikeEpoch: 1700000100, updatedAt: 1700000100 })
    h.setNow(NOW + 30 * 60 * 1000)
    globalThis.__bgMinute()
    await h.waitFor(() => globalThis.__bgNotifications.length === 2)
    assert.equal(globalThis.__bgNotifications[1].content, 'Lightning nearby \u00b7 5 in the last hour \u00b7 8 mi')

    // Clearing the token stops the service even though the reply is ok:false.
    globalThis.__bgRespond = () => ({ ok: false, error: 'NO_TOKEN', config: { stationId: '12345', token: '', backgroundAlerts: true } })
    h.setNow(NOW + 45 * 60 * 1000)
    globalThis.__bgMinute()
    await h.waitFor(() => globalThis.__bgExits.length === 1)
    assert.equal(globalThis.__bgNotifications.length, 2, 'no notification after opt-out or a cleared token')

    assert.equal(globalThis.__bgFrames.filter((f) => f.type === 1).length, 1, 'later checks reuse the open phone link')
    assert.equal(globalThis.__bgFrames.filter((f) => f.type === 2).length, 0, 'a finished request keeps the phone link open for CONFIG_CHANGED')
    h.options.onDestroy()
    assert.equal(globalThis.__bgDisconnects, 1, 'onDestroy closes the BLE connection')
    const closeFrames = globalThis.__bgFrames.filter((f) => f.type === 2)
    assert.equal(closeFrames.length, 1, 'onDestroy sends the close frame')
    assert.equal(closeFrames[0].port2, 77)
  } finally {
    h.restore()
  }
})

test('app service: a later check takes the BLE callback back after the page restores it', async () => {
  const NOW = 2200000000000
  const dueState = { v: 3, stationId: '12345', strikesLastHour: 0, lastStrikeEpoch: 0, updatedAt: 0, alertedAt: 0, lastCheckAt: NOW - 16 * 60 * 1000 }
  const h = await loadAppService({ tempestBgAlert: dueState }, NOW)
  try {
    globalThis.__bgRespond = () => ({ ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true }, stationId: '12345', strikesLastHour: 0, lastStrikeEpoch: 0, updatedAt: 1700000060 })
    h.options.onInit()
    await h.waitFor(() => globalThis.__bgRequests.length === 1)
    await h.waitFor(() => globalThis.__bgStore.get('tempestBgAlert').lastCheckAt === NOW)
    assert.equal(globalThis.__bgConnects, 1, 'the first check connects once')

    // The page's restore timer takes the shared BLE receive slot back.
    const pageCallback = () => {}
    globalThis.__bgConnect = pageCallback

    h.setNow(NOW + 15 * 60 * 1000)
    globalThis.__bgMinute()
    await h.waitFor(() => globalThis.__bgRequests.length === 2)
    await h.waitFor(() => globalThis.__bgStore.get('tempestBgAlert').lastCheckAt === NOW + 15 * 60 * 1000)
    assert.equal(globalThis.__bgConnects, 2, 'the later check installs the service callback again')
    assert.notEqual(globalThis.__bgConnect, pageCallback, 'the page callback no longer owns the BLE slot')
  } finally {
    h.restore()
  }
})

test('app service: a CONFIG_CHANGED Off call stops the service when the page cannot hear it', async () => {
  const NOW = 2500000000000
  const dueState = { v: 3, stationId: '12345', strikesLastHour: 0, lastStrikeEpoch: 0, updatedAt: 0, alertedAt: 0, lastCheckAt: NOW - 16 * 60 * 1000 }
  const h = await loadAppService({ tempestBgAlert: dueState }, NOW)
  try {
    globalThis.__bgRespond = () => ({ ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true }, stationId: '12345', strikesLastHour: 0, lastStrikeEpoch: 0, updatedAt: 1700000060 })
    h.options.onInit()
    await h.waitFor(() => globalThis.__bgRequests.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))

    h.deliverCall('CONFIG_CHANGED', { config: { backgroundAlerts: true } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(globalThis.__bgExits.length, 0, 'an On call does not stop the service')

    const closesBeforeOff = globalThis.__bgFrames.filter((f) => f.type === 2).length
    h.deliverCall('CONFIG_CHANGED', { config: { backgroundAlerts: false } })
    await h.waitFor(() => globalThis.__bgExits.length === 1)
    assert.equal(globalThis.__bgDisconnects, 1, 'the Off call closes the BLE connection')
    assert.equal(globalThis.__bgFrames.filter((f) => f.type === 2).length, closesBeforeOff + 1, 'the Off call sends a close frame')
  } finally {
    h.restore()
  }
})

test('app service: first opt-in waits one 15-minute interval before the first check', async () => {
  const NOW = 3000000000000
  const h = await loadAppService({}, NOW)
  try {
    globalThis.__bgRespond = () => ({ ok: true, config: { stationId: '12345', token: 'abc', backgroundAlerts: true }, stationId: '12345', strikesLastHour: 2, lastStrikeEpoch: 1700000060, lastStrikeDistance: 12, lastStrikeUnit: 'mi', updatedAt: 1700000060 })
    h.options.onInit()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(globalThis.__bgRequests.length, 0, 'the first opt-in does not request at once')
    let state = globalThis.__bgStore.get('tempestBgAlert')
    assert.equal(state.lastCheckAt, NOW, 'the interval starts now')
    assert.equal(globalThis.__bgNotifications.length, 0)

    h.setNow(NOW + 15 * 60 * 1000 - 1)
    globalThis.__bgMinute()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(globalThis.__bgRequests.length, 0, 'one millisecond early is not due')

    h.setNow(NOW + 15 * 60 * 1000)
    globalThis.__bgMinute()
    await h.waitFor(() => globalThis.__bgNotifications.length === 1)
    assert.equal(globalThis.__bgRequests.length, 1)
    assert.equal(globalThis.__bgNotifications[0].content, 'Lightning nearby \u00b7 2 in the last hour \u00b7 12 mi')
    state = globalThis.__bgStore.get('tempestBgAlert')
    assert.equal(state.lastCheckAt, NOW + 15 * 60 * 1000)

    // Never connected: onDestroy is safe and does not disconnect.
    const h2 = await loadAppService({}, NOW)
    try {
      h2.options.onInit()
      await new Promise((resolve) => setTimeout(resolve, 10))
      h2.options.onDestroy()
      assert.equal(globalThis.__bgDisconnects, 0)
      assert.equal(globalThis.__bgFrames.length, 0)
    } finally {
      h2.restore()
    }
  } finally {
    h.restore()
  }
})

test('app root: keeps the page BLE callback and restores it after the App Service takes it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-app-root-'))
  const put = (rel, src) => {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, src)
  }
  const pkg = (name, src) => {
    put('node_modules/' + name + '/package.json', JSON.stringify({ name: name, type: 'module', main: 'index.js' }))
    put('node_modules/' + name + '/index.js', src)
  }
  put('package.json', JSON.stringify({ type: 'module' }))
  pkg('@zos/utils', 'export const log = { getLogger: () => ({ log() {}, warn() {}, error() {}, debug() {} }) }')
  pkg('@zos/ble', 'export function createConnect(callback) { globalThis.__fallbackConnect = callback }')
  put('node_modules/@zeppos/zml/package.json', JSON.stringify({ name: '@zeppos/zml', type: 'module', exports: { './base-app': './base-app.js' } }))
  put('node_modules/@zeppos/zml/base-app.js', 'export function BaseApp(options) { return options }')
  put('app.js', fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'))

  const connects = []
  const pageCallback = () => 'page'
  const serviceCallback = () => 'service'
  const rawBle = { createConnect(callback) { connects.push(callback) } }
  globalThis.__$$R$$__ = (name) => (name === '@zos/ble' ? rawBle : {})
  globalThis.App = (options) => { globalThis.__rootApp = options }
  try {
    await import('file://' + path.join(dir, 'app.js').replace(/\\/g, '/'))
    const options = globalThis.__rootApp
    assert.equal(typeof options.globalData.restoreBleReceive, 'function', 'the page gets a BLE restore helper')
    rawBle.createConnect(pageCallback)
    rawBle.createConnect(serviceCallback)
    assert.deepEqual(connects, [pageCallback, serviceCallback], 'both callers reach the real BLE module')
    assert.equal(options.globalData.restoreBleReceive(), true)
    assert.equal(connects[2], pageCallback, 'restore puts the page callback back, not the App Service callback')
  } finally {
    delete globalThis.__$$R$$__
    delete globalThis.App
    delete globalThis.__rootApp
  }
})

test('watch page: auto refresh uses the chosen 1, 5, 15 or 30 minute timer', async () => {
  const c = await loadTree('utils/constants.js', ['utils'])
  assert.deepEqual(c.REFRESH_MINUTES, [1, 5, 15, 30])
  assert.equal(c.DEFAULT_CONFIG.autoRefresh, true)
  assert.equal(c.DEFAULT_CONFIG.refreshMinutes, 5)
  assert.equal(c.DEFAULT_CONFIG.cardLine, 'feels')
  assert.equal(c.DEFAULT_CONFIG.backgroundAlerts, false)
  for (const m of c.REFRESH_MINUTES) assert.equal(c.refreshIntervalMs({ autoRefresh: true, refreshMinutes: m }), m * 60000)
  assert.equal(c.refreshIntervalMs({ autoRefresh: false, refreshMinutes: 15 }), 0)
  assert.equal(c.normalizeConfig({ autoRefresh: true }).refreshMinutes, 5, 'old configs without an interval default to 5')
  assert.equal(c.normalizeConfig({ autoRefresh: true, refreshMinutes: 7 }).refreshMinutes, 5)
  assert.equal(c.normalizeConfig({ autoRefresh: true, refreshMinutes: 30 }).refreshMinutes, 30)
  assert.equal(c.normalizeConfig({ cardLine: 'lava' }).cardLine, 'feels')
  assert.equal(c.normalizeConfig({ cardLine: 'rain' }).cardLine, 'rain')

  const page = await loadPage()
  const delays = []
  const realSetTimeout = global.setTimeout
  global.setTimeout = (fn, ms) => { delays.push(ms); return { fake: true } }
  try {
    for (const m of [1, 5, 15, 30]) {
      page.state.config = Object.assign({}, PAGE_CFG, { autoRefresh: true, refreshMinutes: m })
      page.state.refreshTimer = null
      page.scheduleAutoRefresh()
    }
    page.state.config = Object.assign({}, PAGE_CFG, { autoRefresh: false, refreshMinutes: 15 })
    page.state.refreshTimer = null
    page.scheduleAutoRefresh()
  } finally {
    global.setTimeout = realSetTimeout
    page.state.refreshTimer = null
  }
  assert.deepEqual(delays, [60000, 300000, 900000, 1800000], 'off sets no timer')
})

test('watch page: readings build the History page and its chart bars', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  page.state.config = PAGE_CFG
  page.build()
  const w = page.state.widgets
  const bars = page.state.historyBars
  try {
    assert.equal(bars.length, 12)
    const base = pageView(fmt)
    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, base))
    assert.equal(page.state.history.samples.length, 1)
    const next = Object.assign({}, base, { temp: 90, feels: 92, updatedAt: base.updatedAt + 3600 })
    page.applyResult(Object.assign({ ok: true, config: PAGE_CFG }, next))
    assert.equal(page.state.history.samples.length, 2)
    const hmod = await loadTree('utils/history.js', ['utils'])
    const sum = hmod.historySummary(page.state.history)
    assert.equal(sum.high, 90)
    assert.equal(sum.low, 82.4)

    page.showPage(6)
    assert.equal(w.big.props['P:TEXT'], '90\u00b0F / 82\u00b0F')
    assert.equal(w.mid.props['P:TEXT'], 'Last 24 hours')
    assert.equal(w.small.props['P:TEXT'], 'Readings 2')
    assert.equal(w.hourly.props['P:VISIBLE'], false)
    assert.equal(bars.every((b) => b.props['P:VISIBLE'] === true), true, 'all twelve bars show on the history page')
    assert.ok(bars[11].props['P:H'] > bars[0].props['P:H'], 'the warmer reading draws taller')
    assert.equal(w.title.props['P:TEXT'], 'Backyard', 'the station header stays on the history page')

    page.showPage(0)
    assert.equal(bars.every((b) => b.props['P:VISIBLE'] === false), true, 'bars hide on other pages')
    assert.equal(w.big.props['P:VISIBLE'], false)

    page.onCall({ params: { config: Object.assign({}, PAGE_CFG, { stationId: '999' }) } })
    assert.equal(page.state.history, null, 'a station change clears history')
    assert.equal(page.state.view, null, 'the old station reading is gone too')
    const moved = Object.assign({}, base, { stationId: '999', temp: 50, feels: 48, updatedAt: base.updatedAt + 100 })
    page.applyResult(Object.assign({ ok: true, config: Object.assign({}, PAGE_CFG, { stationId: '999' }) }, moved))
    assert.equal(page.state.history.samples.length, 1, 'the new station starts a new history')
    assert.equal(page.state.history.stationId, '999')
    page.showPage(6)
    assert.equal(w.big.props['P:TEXT'], '50\u00b0F / 50\u00b0F')
    assert.equal(w.mid.props['P:TEXT'], 'Last 24 hours')
    assert.equal(w.small.props['P:TEXT'], 'Readings 1')
    assert.equal(bars.filter((b) => b.props['P:H'] > 2).length, 1, 'one reading draws one active bar')
  } finally {
    page.stopTimers()
  }
})

test('watch page: more than five stations pages with a pager row and the current station is found', async () => {
  const page = await loadPage()
  const fmt = await loadEsm('utils/format.js')
  const stations = []
  for (let i = 1; i <= 7; i++) stations.push({ id: String(100 + i), name: 'St' + i })
  const calls = []
  page.state.config = Object.assign({}, PAGE_CFG, { stationId: '101' })
  page.state.view = pageView(fmt)
  page.request = (req) => {
    calls.push(req)
    if (req.method === 'LIST_STATIONS') return Promise.resolve({ ok: true, stations: stations })
    if (req.method === 'SET_STATION') return Promise.resolve({ ok: true, config: Object.assign({}, PAGE_CFG, { stationId: req.params.stationId }) })
    if (req.method === 'GET_WEATHER') return Promise.resolve({ ok: false, error: 'NETWORK' })
    return Promise.resolve({})
  }
  page.build()
  try {
    page.showPage(7)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const btns = page.state.stationBtns
    assert.equal(btns.length, 5)
    assert.equal(btns[0].props['P:TEXT'], '\u2713 St1')
    assert.equal(btns[3].props['P:TEXT'], 'St4')
    assert.equal(btns[4].props['P:VISIBLE'], true)
    assert.equal(btns[4].props['P:TEXT'], 'More stations  1/2 \u203a')

    btns[4].props.click_func()
    assert.equal(page.state.stationPage, 1)
    assert.equal(btns[0].props['P:TEXT'], 'St5')
    assert.equal(btns[2].props['P:TEXT'], 'St7')
    assert.equal(btns[3].props['P:TEXT'], 'More stations  2/2 \u21bb')
    assert.equal(btns[4].props['P:VISIBLE'], false)

    btns[2].props.click_func()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const set = calls.filter((c) => c.method === 'SET_STATION')
    assert.equal(set.length, 1)
    assert.equal(set[0].params.stationId, '107')
    assert.equal(page.state.config.stationId, '107')

    // A fresh page whose saved station is on the second page opens there.
    const page2 = await loadPage()
    page2.state.config = Object.assign({}, PAGE_CFG, { stationId: '107' })
    page2.state.view = pageView(fmt)
    page2.request = (req) => {
      if (req.method === 'LIST_STATIONS') return Promise.resolve({ ok: true, stations: stations })
      return Promise.resolve({})
    }
    page2.build()
    try {
      page2.showPage(7)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const b2 = page2.state.stationBtns
      assert.equal(page2.state.stationPage, 1)
      assert.equal(b2[0].props['P:TEXT'], 'St5')
      assert.equal(b2[2].props['P:TEXT'], '\u2713 St7')
      assert.equal(b2[3].props['P:TEXT'], 'More stations  2/2 \u21bb')
      b2[3].props.click_func()
      assert.equal(page2.state.stationPage, 0, 'the last pager wraps back to the first page')
      assert.equal(b2[0].props['P:TEXT'], 'St1')
    } finally {
      page2.stopTimers()
    }
  } finally {
    page.stopTimers()
  }
})

test('watch page: background alerts need the permission and start or stop with the phone choice', async () => {
  const page = await loadPage()
  page.state.config = PAGE_CFG
  page.build()
  try {
    globalThis.__appServices.length = 0
    const off = Object.assign({}, PAGE_CFG, { backgroundAlerts: false })
    page.syncBackgroundService(off)
    assert.deepEqual(globalThis.__appServices.map((a) => a.op), ['stop'], 'the first off sync stops any old service')
    globalThis.__appServices.length = 0
    page.syncBackgroundService(off)
    assert.equal(globalThis.__appServices.length, 0, 'off does not repeat the stop')

    globalThis.__permission = { query: 2, request: 2 }
    const on = Object.assign({}, PAGE_CFG, { backgroundAlerts: true })
    page.state.config = on
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 1)
    assert.deepEqual(globalThis.__appServices[0], { op: 'start', file: 'app-service/index' })
    assert.equal(page.state.bgStarted, true)
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 1, 'an already started service is not started again')

    page.syncBackgroundService(off)
    assert.equal(globalThis.__appServices[1].op, 'stop')
    assert.equal(page.state.bgStarted, false)

    // Denied permission: no service starts, and denying is remembered until off.
    globalThis.__appServices.length = 0
    globalThis.__permission = { query: 0, request: 0 }
    page.state.config = on
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 0)
    assert.equal(page.state.bgDenied, true)
    page.syncBackgroundService(off)
    assert.equal(page.state.bgDenied, false)

    // requestPermission can say "cannot ask" with no callback; that denial is
    // remembered and no service starts.
    globalThis.__appServices.length = 0
    globalThis.__permission = { query: 0, request: 1, silent: true }
    page.state.config = on
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 0)
    assert.equal(page.state.bgWanted, false)
    assert.equal(page.state.bgDenied, true)
    page.syncBackgroundService(off)

    // Asking the user once: granted permission through requestPermission starts it.
    globalThis.__appServices.length = 0
    globalThis.__permission = { query: 0, request: 2 }
    page.state.config = on
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 1)
    assert.equal(globalThis.__appServices[0].op, 'start')

    // A synchronous error code (3 = no permission) frees the start guard so a
    // later try can start the service instead of staying stuck in "starting".
    globalThis.__appServices.length = 0
    globalThis.__startCode = 3
    globalThis.__permission = { query: 2, request: 2 }
    page.state.bgStarted = false
    page.state.bgStarting = false
    page.syncBackgroundService(on)
    assert.equal(page.state.bgStarting, false, 'the start guard is released')
    assert.equal(page.state.bgStarted, false, 'the service is not marked running')
    assert.equal(globalThis.__appServices.length, 1, 'the failed call was attempted')
    globalThis.__appServices.length = 0
    delete globalThis.__startCode
    page.syncBackgroundService(on)
    assert.equal(globalThis.__appServices.length, 1, 'a later sync tries again')
    assert.equal(page.state.bgStarted, true)
  } finally {
    delete globalThis.__startCode
    page.stopTimers()
  }
})

test('watch page: takes the BLE receive callback back on resume and keeps one restore timer', async () => {
  const page = await loadPage()
  let restored = 0
  globalThis.getApp = () => ({ _options: { globalData: { restoreBleReceive: () => { restored++; return true } } } })
  try {
    page.restoreBleReceive()
    assert.equal(restored, 1, 'the restore helper calls the app callback restore')
    page.startBleRestoreWatch()
    const timer = page.state.bleRestoreTimer
    assert.ok(timer, 'the page starts one restore timer')
    page.startBleRestoreWatch()
    assert.equal(page.state.bleRestoreTimer, timer, 'a second start keeps the same timer')
    page.onPause()
    assert.equal(page.state.bleRestoreTimer, timer, 'a paused page keeps the restore timer')
    page.onResume()
    assert.equal(restored, 2, 'resuming restores the callback at once')
    page.onDestroy()
    assert.equal(page.state.bleRestoreTimer, null, 'destroy clears the restore timer')
  } finally {
    delete globalThis.getApp
    page.stopTimers()
  }
})

test('settings page: saved token stays masked, auto refresh and card line options, one clear with confirm', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-settings-'))
  const put = (rel, src) => {
    const file = path.join(dir, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, src)
  }
  put('package.json', JSON.stringify({ type: 'module' }))
  put('node_modules/i18n/package.json', JSON.stringify({ name: 'i18n', type: 'module', main: 'index.js' }))
  put('node_modules/i18n/index.js', 'export function gettext(id) { return globalThis.__t ? globalThis.__t(id) : id }')
  for (const sub of ['utils', 'setting']) {
    for (const f of fs.readdirSync(path.join(ROOT, sub))) {
      if (!f.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, f), 'utf8')
      put(path.join(sub, f), src.replace(/from '(\.\.?\/[^']+)'/g, (m, p) => (/[.]js$/.test(p) ? m : "from '" + p + ".js'")))
    }
  }
  const node = (type) => (props, children) => ({ type, props: props || {}, children: children || [] })
  globalThis.__t = (key) => 'S:' + key
  globalThis.View = node('View')
  globalThis.Text = node('Text')
  globalThis.TextInput = node('TextInput')
  globalThis.Select = node('Select')
  globalThis.Button = node('Button')
  globalThis.AppSettingsPage = (o) => { globalThis.__settingsPage = o }
  await import('file://' + path.join(dir, 'setting', 'index.js').replace(/\\/g, '/'))
  const page = globalThis.__settingsPage
  const mem = new Map()
  mem.set('tempestConfig', JSON.stringify({
    stationId: '12345', token: 'secret-token', units: 'metric',
    autoRefresh: true, refreshMinutes: 15, cardLine: 'rain', backgroundAlerts: true
  }))
  mem.set('tempestCache', '{}')
  mem.set('tempestForecastCache', '{}')
  mem.set('tempestPendingTest', '{}')
  mem.set('tempestPendingResult', '{}')
  mem.set('tempestStationsRequest', '{}')
  mem.set('tempestStationsResult', '{}')
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)) },
    removeItem: (k) => { mem.delete(k) }
  }
  let rerenders = 0
  let tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
  const all = (t, type) => {
    const out = []
    const walk = (n) => {
      if (!n || !n.props) return
      if (n.type === type) out.push(n)
      ;(n.children || []).forEach(walk)
    }
    walk(t)
    return out
  }
  const byLabel = (t, type, label) => all(t, type).find((n) => n.props.label === label)
  try {
    const inputs = all(tree, 'TextInput')
    assert.equal(inputs.length, 2)
    assert.equal(inputs[1].props.value, '', 'the saved token is never put in the input')
    assert.equal(inputs[1].props.placeholder, 'S:tokenPlaceholderSaved')
    assert.ok(JSON.stringify(tree).indexOf('secret-token') === -1, 'the saved token is not in the render tree at all')
    assert.ok(all(tree, 'Text').some((n) => n.children.indexOf('S:tokenHidden') !== -1))

    // Every Select carries a scalar settings key: the settings runtime ignores
    // a plain value prop, and build() fills the scalar copies for old configs.
    assert.equal(mem.get('tempestSettingStation'), '12345')
    assert.equal(mem.get('tempestSettingUnits'), 'metric')
    assert.equal(mem.get('tempestSettingRefresh'), '15')
    assert.equal(mem.get('tempestSettingCardLine'), 'rain')
    assert.equal(mem.get('tempestSettingBackgroundAlerts'), 'on')
    const unitsSel = byLabel(tree, 'Select', 'S:units')
    assert.equal(unitsSel.props.settingsKey, 'tempestSettingUnits')
    assert.equal(unitsSel.props.value, 'metric')
    const auto = byLabel(tree, 'Select', 'S:autoRefresh')
    assert.deepEqual(auto.props.options.map((o) => o.value), ['off', '1', '5', '15', '30'])
    assert.equal(auto.props.value, '15')
    assert.equal(auto.props.settingsKey, 'tempestSettingRefresh')
    auto.props.onChange('30')
    assert.equal(page.state.cfg.autoRefresh, true)
    assert.equal(page.state.cfg.refreshMinutes, 30)
    assert.equal(JSON.parse(mem.get('tempestConfig')).refreshMinutes, 30)
    assert.equal(mem.get('tempestSettingRefresh'), '30', 'the Select mirror follows the choice')
    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    assert.equal(byLabel(tree, 'Select', 'S:autoRefresh').props.value, '30')
    assert.equal(byLabel(tree, 'Select', 'S:autoRefresh').props.settingsKey, 'tempestSettingRefresh')
    byLabel(tree, 'Select', 'S:autoRefresh').props.onChange('off')
    assert.equal(page.state.cfg.autoRefresh, false)
    assert.equal(JSON.parse(mem.get('tempestConfig')).autoRefresh, false)
    assert.equal(mem.get('tempestSettingRefresh'), 'off')

    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    const autoAgain = byLabel(tree, 'Select', 'S:autoRefresh')
    autoAgain.props.onChange('15')
    assert.equal(page.state.cfg.autoRefresh, true)
    assert.equal(page.state.cfg.refreshMinutes, 15)
    assert.equal(mem.get('tempestSettingRefresh'), '15')
    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })

    const cardLine = byLabel(tree, 'Select', 'S:cardLine')
    assert.deepEqual(cardLine.props.options.map((o) => o.value), ['feels', 'rain', 'wind', 'trend'])
    assert.equal(cardLine.props.value, 'rain')
    assert.equal(cardLine.props.settingsKey, 'tempestSettingCardLine')
    cardLine.props.onChange('trend')
    assert.equal(page.state.cfg.cardLine, 'trend')
    assert.equal(JSON.parse(mem.get('tempestConfig')).cardLine, 'trend')
    assert.equal(mem.get('tempestSettingCardLine'), 'trend')

    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    const bg = byLabel(tree, 'Select', 'S:backgroundAlerts')
    assert.deepEqual(bg.props.options.map((o) => o.value), ['off', 'on'])
    assert.equal(bg.props.value, 'on')
    assert.equal(bg.props.settingsKey, 'tempestSettingBackgroundAlerts')
    bg.props.onChange('off')
    assert.equal(page.state.cfg.backgroundAlerts, false)
    assert.equal(mem.get('tempestSettingBackgroundAlerts'), 'off')

    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    const clearToken = all(tree, 'Button').find((n) => n.props.label === 'S:clearToken')
    assert.ok(clearToken, 'a token is present so Clear token is shown')
    clearToken.props.onClick()
    assert.equal(page.state.cfg.token, '')
    assert.equal(JSON.parse(mem.get('tempestConfig')).token, '')
    assert.equal(page.state.notice, 'S:tokenCleared')
    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    assert.equal(all(tree, 'Button').some((n) => n.props.label === 'S:clearToken'), false)
    assert.equal(all(tree, 'TextInput')[1].props.placeholder, 'S:tokenPlaceholder')
    const testBtn = all(tree, 'Button').find((n) => n.props.label === 'S:test')
    testBtn.props.onClick()
    assert.equal(page.state.testResult, 'S:enterTokenFirst', 'a missing token is named before any request')

    // Clear saved data: the first tap only asks, the second tap clears.
    const before = all(tree, 'Button').find((n) => n.props.label === 'S:clearData')
    assert.ok(before)
    before.props.onClick()
    assert.equal(page.state.confirmClear, true)
    assert.ok(mem.has('tempestConfig') && mem.has('tempestCache'), 'first tap clears nothing')
    tree = page.build({ settingsStorage: storage, rerender: () => { rerenders++ } })
    const confirm = all(tree, 'Button').find((n) => n.props.label === 'S:confirmClear')
    assert.ok(confirm)
    confirm.props.onClick()
    assert.equal(mem.get('tempestSettingStation'), '', 'the station picker mirror follows Clear saved data')
    const cfg = JSON.parse(mem.get('tempestConfig'))
    assert.equal(cfg.stationId, '')
    assert.equal(cfg.token, '')
    assert.equal(cfg.autoRefresh, true)
    assert.equal(cfg.refreshMinutes, 5)
    assert.equal(cfg.cardLine, 'feels')
    assert.equal(cfg.backgroundAlerts, false)
    assert.equal(page.state.confirmClear, false)
    assert.equal(page.state.notice, 'S:clearedData')
    assert.equal(mem.get('tempestSettingUnits'), 'imperial')
    assert.equal(mem.get('tempestSettingRefresh'), '5')
    assert.equal(mem.get('tempestSettingCardLine'), 'feels')
    assert.equal(mem.get('tempestSettingBackgroundAlerts'), 'off')
    for (const key of ['tempestCache', 'tempestForecastCache', 'tempestPendingTest', 'tempestPendingResult', 'tempestStationsRequest', 'tempestStationsResult']) {
      assert.equal(mem.has(key), false, key + ' is removed')
    }
  } finally {
    page.onDestroy()
  }
})

test('dependabot: only a single-dependency patch or minor merges itself', () => {
  const { planUpdate } = require('./dependabot-plan.cjs')
  assert.deepEqual(planUpdate({ type: 'version-update:semver-patch', names: 'qrcode', title: 'Bump qrcode from 1.5.3 to 1.5.4' }), {
    merge: true,
    reason: 'version-update:semver-patch'
  })
  assert.equal(planUpdate({ type: 'version-update:semver-minor', names: 'a', title: 'Bump a from 1.0.0 to 1.1.0' }).merge, true)
  // A major bump waits, whatever else is true.
  assert.equal(planUpdate({ type: 'version-update:semver-major', names: 'a', title: 'Bump a from 1.0.0 to 2.0.0' }).merge, false)
  assert.equal(planUpdate({ type: '', names: 'a', title: 'Bump a from 1.0.0 to 1.0.1' }).merge, false)
  // Grouped PRs move several packages at once, title or list proves it.
  assert.equal(planUpdate({ type: 'version-update:semver-patch', names: 'a,b', title: 'Bump the dev group with 2 updates' }).merge, false)
  assert.equal(planUpdate({ type: 'version-update:semver-patch', names: 'a', title: 'Bump the dev group across 1 directory with 2 updates' }).merge, false)
  assert.equal(planUpdate({ type: 'version-update:semver-patch', names: 'a, b', title: 'Bump dependencies' }).merge, false)
})

// --- no raw traffic dumps (they contain the access token) ----------------

test('vendored messaging: raw hex dumps of every payload are off', () => {
  for (const f of ['shared/message.js', 'shared/message-side.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    assert.match(src, /^const DEBUG = false$/m, f + ' logs raw payloads, including the access token')
  }
})
