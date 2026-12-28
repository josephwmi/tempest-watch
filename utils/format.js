// Turns a Tempest REST observation into the small, already-formatted payload the
// watch draws. No @zos imports here: this file is unit-tested in Node.
//
// Source of the fields used: WeatherFlow Tempest REST API,
// GET https://swd.weatherflow.com/swd/rest/observations/station/<id>?token=<token>
//   -> { status, station_id, station_name, station_units, obs: [ { ... } ] }
// The observation object is always metric/SI (C, m/s, hPa, mm); the station's own
// unit preference only comes back in station_units, so we convert here.
//
// Forecast: GET https://swd.weatherflow.com/swd/rest/better_forecast?station_id=..&token=..
//   -> { status, forecast: { daily: [ { air_temp_high, air_temp_low, precip_probability,
//        conditions } ], hourly: [ ... ] }, units: { units_temp, ... } }
//
// Labels come back as translation keys ('daylight', 'mild', 'rising'), never as
// English words: the watch page is the only place that knows the user's language.

const CARDINALS = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'
]

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return isFinite(n) ? n : null
}

function round(v, digits) {
  if (v === null) return null
  const p = Math.pow(10, digits || 0)
  return Math.round(v * p) / p
}

export function cToF(c) {
  return c === null ? null : c * 9 / 5 + 32
}

export function mpsToMph(mps) {
  return mps === null ? null : mps * 2.2369362920544
}

// Metric wind is shown in km/h: m/s is the API's unit, not what people read.
export function mpsToKmh(mps) {
  return mps === null ? null : mps * 3.6
}

const KMH_PER_MPH = 1.609344

export function mbToInHg(mb) {
  return mb === null ? null : mb * 0.0295299830714
}

export function mmToIn(mm) {
  return mm === null ? null : mm / 25.4
}

export function cardinal(deg) {
  if (deg === null) return '--'
  const i = Math.round(((deg % 360) + 360) % 360 / 22.5) % 16
  return CARDINALS[i]
}

// Magnus-Tetens, as used by the Tempest API's own derived dew_point.
export function dewPointC(tC, rh) {
  if (tC === null || rh === null || rh <= 0) return null
  const a = 17.27
  const b = 237.7
  const g = (a * tC) / (b + tC) + Math.log(rh / 100)
  return (b * g) / (a - g)
}

// Translation key, not English: the page maps it through gettext.
export function pressureTrendWord(trend) {
  if (trend === 'rising') return 'rising'
  if (trend === 'falling') return 'falling'
  if (trend === 'steady') return 'steady'
  return ''
}

// Which way a number moved since the previous reading. `threshold` is the
// smallest change worth a mark, in the same unit as the values: below it the
// arrow points sideways instead of jittering with every refresh.
export function changeTrend(previous, next, threshold) {
  const a = num(previous)
  const b = num(next)
  if (a === null || b === null) return ''
  const limit = typeof threshold === 'number' ? threshold : 0
  const delta = b - a
  if (delta === 0 || Math.abs(delta) < limit) return 'steady'
  return delta > 0 ? 'rising' : 'falling'
}

// How long ago an epoch-second timestamp was. The watch calls this on every
// repaint, so the age moves forward while the app stays open.
export function formatAge(epochSeconds, nowMs) {
  const epoch = num(epochSeconds)
  if (!epoch) return ''
  const now = typeof nowMs === 'number' ? nowMs : Date.now()
  const mins = Math.round((now / 1000 - epoch) / 60)
  if (mins < 1) return 'now'
  if (mins < 60) return mins + 'm ago'
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return hrs + 'h ago'
  return Math.floor(hrs / 24) + 'd ago'
}

// Picks the most recent observation out of the response.
export function pickObservation(payload) {
  if (!payload || !Array.isArray(payload.obs) || payload.obs.length === 0) return null
  return payload.obs[payload.obs.length - 1]
}

// Main entry: raw API payload -> view model for the watch.
// `nowMs` is injectable so the tests can pin it. No age is stored in the view
// model: a cached reading would then always read as fresh.
export function toViewModel(payload, cfg, nowMs) {
  const obs = pickObservation(payload)
  if (!obs) return null

  const imperial = !cfg || cfg.units !== 'metric'
  const tC = num(obs.air_temperature)
  const rh = num(obs.relative_humidity)
  const windMps = num(obs.wind_avg)
  const gustMps = num(obs.wind_gust)
  const dir = num(obs.wind_direction)
  const pressureMb = num(obs.sea_level_pressure) !== null
    ? num(obs.sea_level_pressure)
    : num(obs.barometric_pressure)
  const feelsC = num(obs.feels_like)
  const dewC = num(obs.dew_point) !== null ? num(obs.dew_point) : dewPointC(tC, rh)
  const uv = num(obs.uv)
  const solar = num(obs.solar_radiation)
  const dayRainMm = num(obs.precip_accum_local_day)
  const hourRainMm = num(obs.precip_accum_last_1hr)
  const strikeKm = num(obs.lightning_strike_last_distance)

  const model = {
    stationId: payload.station_id || (cfg && cfg.stationId) || '',
    stationName: payload.station_name || '',
    updatedAt: obs.timestamp || 0,
    units: imperial ? 'imperial' : 'metric',

    temp: round(imperial ? cToF(tC) : tC, 1),
    tempUnit: imperial ? '\u00b0F' : '\u00b0C',
    feels: round(imperial ? cToF(feelsC) : feelsC, 1),
    feelsUnit: imperial ? '\u00b0F' : '\u00b0C',
    dew: round(imperial ? cToF(dewC) : dewC, 1),

    humidity: rh === null ? null : Math.round(rh),

    wind: round(imperial ? mpsToMph(windMps) : mpsToKmh(windMps), 1),
    gust: round(imperial ? mpsToMph(gustMps) : mpsToKmh(gustMps), 1),
    windUnit: imperial ? 'mph' : 'km/h',
    windDir: dir === null ? null : Math.round(dir),
    windCardinal: cardinal(dir),

    pressure: round(imperial ? mbToInHg(pressureMb) : pressureMb, imperial ? 2 : 1),
    pressureUnit: imperial ? 'inHg' : 'hPa',
    pressureTrend: pressureTrendWord(obs.pressure_trend),

    uv: uv === null ? null : round(uv, 1),
    solar: solar === null ? null : Math.round(solar),
    rainDay: round(imperial ? mmToIn(dayRainMm) : dayRainMm, 2),
    rainLastHour: round(imperial ? mmToIn(hourRainMm) : hourRainMm, 2),
    rainUnit: imperial ? 'in' : 'mm',

    strikesLastHour: num(obs.lightning_strike_count_last_1hr) || 0,
    lastStrikeDistance: strikeKm === null ? null : round(imperial ? strikeKm * 0.621371 : strikeKm, 1),
    lastStrikeUnit: imperial ? 'mi' : 'km',
    lastStrikeEpoch: num(obs.lightning_strike_last_epoch) || 0
  }
  model.condition = conditionLabel(model)
  return model
}

// Daily forecast -> the two days the watch has room for.
// The endpoint may answer in the station's own units, so `units.units_temp` is
// honoured before converting to the app's configured unit.
export function toForecastViewModel(payload, cfg, nowMs) {
  if (!payload || !payload.forecast) return null
  const daily = Array.isArray(payload.forecast.daily) ? payload.forecast.daily : []
  if (daily.length === 0) return null

  const imperial = !cfg || cfg.units !== 'metric'
  const apiTempUnit = String((payload.units && payload.units.units_temp) || 'c').toLowerCase()
  const apiIsF = apiTempUnit === 'f'
  const toC = (v) => {
    const n = num(v)
    if (n === null) return null
    return apiIsF ? (n - 32) * 5 / 9 : n
  }
  const convert = (v) => round(imperial ? cToF(toC(v)) : toC(v), 1)
  const nowSec = typeof nowMs === 'number' ? nowMs / 1000 : null
  const hourly = Array.isArray(payload.forecast.hourly) ? payload.forecast.hourly : []
  const hours = hourly
    .filter((hour) => hour && num(hour.time) !== null)
    .filter((hour) => nowSec === null || num(hour.time) >= nowSec)
    .slice(0, 6)
    .map((hour) => ({
      time: num(hour.time),
      temp: convert(hour.air_temperature),
      precip: num(hour.precip_probability)
    }))

  return {
    units: imperial ? 'imperial' : 'metric',
    tempUnit: imperial ? '\u00b0F' : '\u00b0C',
    days: daily.slice(0, 2).map((day) => ({
      // Epoch seconds of the day's local midnight at the station: the page uses
      // it to decide whether "Today" is still true here.
      start: num(day.day_start_local),
      high: convert(day.air_temp_high),
      low: convert(day.air_temp_low),
      precip: num(day.precip_probability),
      // Epoch seconds, station time; the page converts them with the day's own
      // offset so a watch in another timezone shows the station's clock.
      sunrise: num(day.sunrise),
      sunset: num(day.sunset),
      conditions: day.conditions || ''
    })),
    hours: hours
  }
}

// Forecast condition words arrive as English text. Map them to a translation
// key; an unknown phrase is returned as '' so the caller can show it unchanged
// instead of guessing.
export function forecastConditionKey(text) {
  const raw = String(text == null ? '' : text).toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  if (/thunder|tstorm/.test(raw)) return 'conditionThunderstorm'
  if (/tornado|hurricane|tropical|severe/.test(raw)) return 'fcSevere'
  if (/freezing rain|sleet|ice/.test(raw)) return 'fcSnow'
  if (/snow|flurr/.test(raw)) return 'fcSnow'
  if (/drizzle/.test(raw)) return 'fcDrizzle'
  if (/shower/.test(raw)) return 'fcShowers'
  if (/rain/.test(raw)) return 'fcRain'
  if (/fog|mist/.test(raw)) return 'fcFog'
  if (/haze|smoke/.test(raw)) return 'fcFog'
  if (/wind|breez/.test(raw)) return 'fcWindy'
  if (/partly/.test(raw)) return 'fcPartlyCloudy'
  if (/cloud|overcast/.test(raw)) return 'fcCloudy'
  if (/fair/.test(raw)) return 'fcFair'
  if (/clear|sunny/.test(raw)) return 'fcClear'
  return ''
}

// Translation key for the one-line condition at the top of the screen.
// Tempest's observation endpoint has no sky-condition text, so this is derived
// from rain, lightning, daylight and UV only.
export function conditionLabel(vm) {
  if (!vm) return ''
  if (vm.strikesLastHour > 0) return 'thunderstorm'
  if (vm.rainLastHour !== null && vm.rainLastHour > 0) return 'raining'
  if (vm.solar !== null && vm.solar > 120) return 'daylight'
  if (vm.solar !== null && vm.solar > 5) return 'duskDawn'
  return 'night'
}

// Translation key for a one-word verdict on whether it is worth going outside.
export function comfortLabel(vm) {
  if (!vm || vm.temp === null) return ''
  const tF = vm.units === 'imperial' ? vm.temp : cToF(vm.temp)
  if (vm.strikesLastHour > 0) return 'stayIn'
  if (tF >= 95 || tF <= 15) return 'extreme'
  if (tF >= 85 && vm.humidity !== null && vm.humidity >= 60) return 'muggy'
  if (tF <= 35 && vm.wind !== null) {
    // vm.wind is already in the configured unit: mph, or km/h for metric.
    const mph = vm.units === 'imperial' ? vm.wind : vm.wind / KMH_PER_MPH
    if (mph >= 12) return 'bitterWind'
  }
  if (tF >= 60 && tF <= 82 && vm.rainLastHour === 0) return 'pleasant'
  if (tF < 50) return 'chilly'
  return 'mild'
}
