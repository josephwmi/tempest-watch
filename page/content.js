// Everything the watch draws as text. Kept free of @zos imports, and of any
// hard-coded English: every label is passed through the `t` (gettext) function
// the page supplies, so `node --test` can load this file with a stub and check
// exactly what each screen would show.
import { comfortLabel, conditionLabel, forecastConditionKey, formatAge } from '../utils/format'
import { historySummary } from '../utils/history'

export const PAGES = 9

export const PAGE = {
  TEMP: 0,
  WIND: 1,
  AIR: 2,
  SUNRAIN: 3,
  SUNTIMES: 4,
  FORECAST: 5,
  HISTORY: 6,
  STATIONS: 7,
  SUPPORT: 8
}

// Which widgets each page shows. Pages 1-4 share one three-row stack; the
// forecast adds the next-hours line, and the station page draws its own
// tappable buttons instead of text widgets. This is the only list:
// PAGE_WIDGETS below is derived from it.
const WIDGETS = [
  ['temp', 'feels'],
  ['big', 'mid', 'small'],
  ['big', 'mid', 'small'],
  ['big', 'mid', 'small'],
  ['big', 'mid', 'small'],
  ['big', 'mid', 'small', 'hourly'],
  ['big', 'mid', 'small'],
  [],
  ['supTitle', 'supBody']
]

// Widgets hidden while a status message takes over the screen: every widget the
// pages above use, in the order they first appear.
export const PAGE_WIDGETS = WIDGETS.reduce(
  (all, list) => all.concat(list.filter((name) => all.indexOf(name) === -1)),
  []
)

const CONDITION_MSG = {
  thunderstorm: 'conditionThunderstorm',
  raining: 'conditionRaining',
  daylight: 'conditionDaylight',
  duskDawn: 'conditionDuskDawn',
  night: 'conditionNight'
}

const COMFORT_MSG = {
  stayIn: 'comfortStayIn',
  extreme: 'comfortExtreme',
  muggy: 'comfortMuggy',
  bitterWind: 'comfortBitterWind',
  pleasant: 'comfortPleasant',
  chilly: 'comfortChilly',
  mild: 'comfortMild'
}

const FORECAST_CONDITION_MSG = {
  fcClear: 'fcClear',
  fcFair: 'fcFair',
  fcPartlyCloudy: 'fcPartlyCloudy',
  fcCloudy: 'fcCloudy',
  fcDrizzle: 'fcDrizzle',
  fcRain: 'fcRain',
  fcShowers: 'fcShowers',
  fcSnow: 'fcSnow',
  fcFog: 'fcFog',
  fcWindy: 'fcWindy',
  fcSevere: 'fcSevere'
}

const TREND_MSG = { rising: 'trendRising', falling: 'trendFalling', steady: 'trendSteady' }

// Arrows are the same in every language, so they are drawn as glyphs and not
// passed through gettext.
const TREND_ARROW = { rising: '\u2191', falling: '\u2193', steady: '\u2192' }

const SEP = '  \u00b7  '

function tr(opts) {
  return opts && typeof opts.t === 'function' ? opts.t : (key) => key
}

export function pageWidgets(page) {
  const i = ((page % PAGES) + PAGES) % PAGES
  return WIDGETS[i].slice()
}

export function conditionText(opts, key) {
  return tr(opts)(CONDITION_MSG[key] || 'conditionNight')
}

export function comfortText(opts, key) {
  return key ? tr(opts)(COMFORT_MSG[key] || 'comfortMild') : ''
}

export function trendText(opts, key) {
  return key ? tr(opts)(TREND_MSG[key] || key) : ''
}

// Forecast condition words are translated when known; an unexpected phrase is
// kept as Tempest sent it rather than replaced with a wrong word.
export function forecastConditionText(opts, raw) {
  const key = forecastConditionKey(raw)
  if (!key) return String(raw == null ? '' : raw).trim()
  if (key === 'conditionThunderstorm') return tr(opts)('conditionThunderstorm')
  return tr(opts)(FORECAST_CONDITION_MSG[key] || key)
}

export function trendArrow(key) {
  return TREND_ARROW[key] || ''
}

export function titleText(opts, vm) {
  if (!vm) return ''
  if (vm.stationName) return vm.stationName
  if (!vm.stationId) return ''
  return tr(opts)('stationFallback') + ' ' + vm.stationId
}

// "Stale · Daylight · 2m ago": the stale marker only appears when the numbers
// are the last reading that could be fetched, not the current one.
export function headerText(vm, opts) {
  const t = tr(opts)
  const parts = []
  if (opts && opts.stale) parts.push(t('stale'))
  parts.push(conditionText(opts, conditionLabel(vm)))
  const age = formatAge(vm.updatedAt, opts && opts.nowMs)
  if (age) parts.push(age)
  return parts.join(SEP)
}

// "78°F / 59°F" with a unit, "72° / 55°" without: today's line names the unit
// and tomorrow's stays short.
export function rangeText(day, unit) {
  const suffix = unit || '\u00b0'
  const hi = day && day.high !== null && day.high !== undefined ? Math.round(day.high) + suffix : '--'
  const lo = day && day.low !== null && day.low !== undefined ? Math.round(day.low) + suffix : '--'
  return hi + ' / ' + lo
}

// Lightning when there is any, otherwise the solar reading.
function strikeText(vm, opts) {
  const t = tr(opts)
  const distance = vm.lastStrikeDistance
  const unit = vm.lastStrikeUnit || 'mi'

  if (vm.strikesLastHour > 0) {
    let line = t('lightning') + ': ' + vm.strikesLastHour + ' ' + t('lastHour')
    if (distance !== null && distance !== undefined) line += SEP + distance + ' ' + unit
    return line
  }

  const now = opts && opts.nowMs
  if (now && vm.lastStrikeEpoch && now / 1000 - vm.lastStrikeEpoch < 86400 &&
    distance !== null && distance !== undefined) {
    return t('lastStrike') + ' ' + distance + ' ' + unit + SEP + formatAge(vm.lastStrikeEpoch, now)
  }

  return t('solar') + ' ' + (vm.solar === null ? '--' : vm.solar + ' W/m\u00b2')
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n
}

// A station-local clock time ("07:12"). `dayStart` is the epoch of that day's
// local midnight, so the difference is seconds since local midnight whatever
// the watch's own timezone is. Empty when there is nothing to show.
export function stationClock(epoch, dayStart) {
  if (!epoch || !dayStart) return ''
  const offset = ((epoch - dayStart) % 86400 + 86400) % 86400
  const hours = Math.floor(offset / 3600)
  const minutes = Math.floor((offset % 3600) / 60)
  return pad2(hours) + ':' + pad2(minutes)
}

// "9h 22m": how much daylight the day has.
export function dayLengthText(day) {
  if (!day || !day.sunrise || !day.sunset || day.sunset <= day.sunrise) return ''
  const mins = Math.round((day.sunset - day.sunrise) / 60)
  return Math.floor(mins / 60) + 'h ' + pad2(mins % 60) + 'm'
}

function precipSuffix(day) {
  if (!day || day.precip === null || day.precip === undefined) return ''
  return SEP + day.precip + '%'
}

// "16:00 27\u00b0  \u00b7  17:00 26\u00b0  \u00b7  18:00 24\u00b0": the next three hours in
// the station's own clock. Hours already past are dropped when the watch clock
// is known, so a cached forecast does not name a time that has gone.
function hourlyText(forecast, opts) {
  const hours = forecast && Array.isArray(forecast.hours) ? forecast.hours : []
  const days = forecast && Array.isArray(forecast.days) ? forecast.days : []
  const anchor = days[0] && days[0].start
  const nowSec = opts && opts.nowMs ? opts.nowMs / 1000 : null
  const upcoming = hours
    .filter((hour) => {
      if (!hour || hour.temp === null || hour.temp === undefined) return false
      return nowSec === null || !hour.time || hour.time >= nowSec
    })
    .slice(0, 3)
  return upcoming
    .map((hour) => {
      const clock = anchor && hour.time ? stationClock(hour.time, anchor) : ''
      let line = (clock ? clock + ' ' : '') + Math.round(hour.temp) + '\u00b0'
      if (hour.precip !== null && hour.precip !== undefined && isFinite(Number(hour.precip))) {
        line += ' ' + Math.round(Number(hour.precip)) + '%'
      }
      return line
    })
    .join(SEP)
}

// "Today" is only true while the station's own day is still running. A watch in
// another timezone can be a day off, and then the label is left out rather than
// lying about which day the numbers belong to.
function dayIsToday(day, opts) {
  if (!day || !day.start) return true
  const now = opts && opts.nowMs
  if (!now) return true
  const nowSec = now / 1000
  return nowSec >= day.start && nowSec < day.start + 86400
}

// The second day is "Tomorrow" only if it starts exactly one day after a day
// that is still today.
function dayIsTomorrow(day, first, opts) {
  if (!day || !day.start || !first || !first.start) return true
  if (!dayIsToday(first, opts)) return false
  return Math.round((day.start - first.start) / 86400) === 1
}

// The two header lines, without building the rest of a page: the age tick only
// needs these and must not recompute the forecast hours every 30 seconds.
export function describeHeader(vm, opts) {
  if (!vm) return {}
  return {
    title: titleText(opts, vm),
    cond: headerText(vm, opts)
  }
}

// Text for one page. Returns only the fields that page draws: `title` and
// `cond` always, then `temp`/`feels` or `big`/`mid`/`small`.
export function describePage(page, vm, opts) {
  const t = tr(opts)
  const out = {}
  if (!vm) return out

  const head = describeHeader(vm, opts)
  out.title = head.title
  out.cond = head.cond

  switch (page) {
    case PAGE.TEMP: {
      out.temp = vm.temp === null ? '--' : Math.round(vm.temp) + vm.tempUnit
      out.feels = t('feels') + ' ' + (vm.feels === null ? '--' : Math.round(vm.feels) + vm.feelsUnit)
      const comfort = comfortText(opts, comfortLabel(vm))
      if (comfort) out.feels += SEP + comfort
      break
    }
    case PAGE.WIND: {
      out.big = vm.wind === null ? '--' : vm.wind + ' ' + vm.windUnit
      // An arrow only when there is a previous reading to compare with.
      const windArrow = trendArrow(opts && opts.trends && opts.trends.wind)
      if (windArrow) out.big += ' ' + windArrow
      out.mid = vm.windCardinal + (vm.windDir === null ? '' : SEP + vm.windDir + '\u00b0')
      out.small = t('gust') + ' ' + (vm.gust === null ? '--' : vm.gust + ' ' + vm.windUnit)
      break
    }
    case PAGE.AIR: {
      out.big = vm.humidity === null ? '--' : vm.humidity + '%'
      out.mid = t('dewPoint') + ' ' + (vm.dew === null ? '--' : Math.round(vm.dew) + vm.tempUnit)
      out.small = vm.pressure === null ? '--' : vm.pressure + ' ' + vm.pressureUnit
      // The arrow comes from the last two readings, which is this watch's own
      // short-term change; the station's word is the fallback when there is no
      // earlier reading to compare with, so the two can never contradict.
      const pressureArrow = trendArrow(opts && opts.trends && opts.trends.pressure)
      const trend = pressureArrow || trendText(opts, vm.pressureTrend)
      if (trend) out.small += SEP + trend
      break
    }
    case PAGE.SUNRAIN: {
      out.big = t('uv') + ' ' + (vm.uv === null ? '--' : vm.uv)
      out.mid = t('rainToday') + ' ' + (vm.rainDay === null ? '--' : vm.rainDay + ' ' + vm.rainUnit)
      if (vm.rainLastHour !== null && vm.rainLastHour > 0) {
        out.mid += SEP + '+' + vm.rainLastHour + ' ' + vm.rainUnit
      }
      out.small = strikeText(vm, opts)
      break
    }
    case PAGE.SUNTIMES: {
      const days = (opts && opts.forecast && Array.isArray(opts.forecast.days)) ? opts.forecast.days : []
      const today = days[0]
      const sunrise = today ? stationClock(today.sunrise, today.start) : ''
      const sunset = today ? stationClock(today.sunset, today.start) : ''
      if (!sunrise || !sunset) {
        out.big = '--'
        out.mid = t('noForecast')
        out.small = t('tapRefresh')
        break
      }
      // Times are the station's own, so they match the day the forecast is for
      // even when the watch is set to another timezone.
      out.big = sunrise
      out.mid = t('sunset') + ' ' + sunset
      out.small = t('daylight') + ' ' + dayLengthText(today)
      break
    }
    case PAGE.FORECAST: {
      const days = (opts && opts.forecast && Array.isArray(opts.forecast.days)) ? opts.forecast.days : []
      const today = days[0]
      if (!today) {
        out.big = '--'
        out.mid = t('noForecast')
        out.small = t('tapRefresh')
        out.hourly = ''
        break
      }
      const unit = (opts && opts.forecast && opts.forecast.tempUnit) || ''
      const midParts = []
      if (dayIsToday(today, opts)) midParts.push(t('today'))
      if (today.conditions) {
        const condition = forecastConditionText(opts, today.conditions)
        if (condition) midParts.push(condition)
      }
      out.big = rangeText(today, unit)
      out.mid = midParts.join(SEP) + precipSuffix(today)
      const next = days[1]
      out.small = next
        ? (dayIsTomorrow(next, today, opts) ? t('tomorrow') + ' ' : '') + rangeText(next) + precipSuffix(next)
        : ''
      out.hourly = hourlyText(opts && opts.forecast, opts)
      break
    }
    case PAGE.HISTORY: {
      const summary = historySummary(opts && opts.history)
      if (!summary.samples) {
        out.big = '--'
        out.mid = t('noHistory')
        out.small = t('historyHint')
        break
      }
      const unit = summary.tempUnit || ''
      out.big = Math.round(summary.high) + unit + ' / ' + Math.round(summary.low) + unit
      out.mid = t('history24h')
      out.small = t('historyReadings') + ' ' + summary.samples
      break
    }
    default:
      break
  }

  return out
}
