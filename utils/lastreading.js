// What the shortcut card shows: the last reading the page managed to draw.
// No @zos imports, so `node --test` can check the strings it produces.
import { changeTrend, formatAge } from './format'
import { PRESSURE_TREND_MIN, STALE_AFTER_S, TREND_MAX_GAP_S, WIND_TREND_MIN } from './constants'

export const LAST_READING_KEY = 'tempestLastReading'

// The snapshot's own shape version. A snapshot written by an older install may
// lack fields this build reads, so a mismatch is treated as "no snapshot"
// instead of drawing whatever happens to be there.
export const SNAPSHOT_VERSION = 3

const CONDITION_MSG = {
  thunderstorm: 'conditionThunderstorm',
  raining: 'conditionRaining',
  daylight: 'conditionDaylight',
  duskDawn: 'conditionDuskDawn',
  night: 'conditionNight'
}

// Only the fields the card and the trend arrows need: a full view model would be
// a lot of storage for a few lines of text and two arrows.
export function snapshotOf(vm) {
  if (!vm) return null
  return {
    v: SNAPSHOT_VERSION,
    temp: vm.temp === null || vm.temp === undefined ? null : vm.temp,
    tempUnit: vm.tempUnit || '',
    feels: vm.feels === null || vm.feels === undefined ? null : vm.feels,
    feelsUnit: vm.feelsUnit || '',
    condition: vm.condition || '',
    wind: vm.wind === null || vm.wind === undefined ? null : vm.wind,
    pressure: vm.pressure === null || vm.pressure === undefined ? null : vm.pressure,
    windUnit: vm.windUnit || '',
    pressureUnit: vm.pressureUnit || '',
    units: vm.units || '',
    stationId: vm.stationId || '',
    strikesLastHour: Number(vm.strikesLastHour) || 0,
    lastStrikeEpoch: Number(vm.lastStrikeEpoch) || 0,
    updatedAt: vm.updatedAt || 0
  }
}

// Which way wind and pressure moved since the reading before this one. The
// previous snapshot is the one taken before this reading replaced it. A units
// change, a different station or a gap longer than TREND_MAX_GAP_S makes the old
// numbers meaningless, so no arrow is drawn at all rather than a wrong one.
export function trendsBetween(prev, next, nowMs) {
  if (!prev || !next) return {}
  if (prev.v !== SNAPSHOT_VERSION) return {}
  if (prev.units && next.units && prev.units !== next.units) return {}
  if (prev.stationId && next.stationId && prev.stationId !== next.stationId) return {}
  const then = Number(prev.updatedAt)
  const now = Number(next.updatedAt) || (typeof nowMs === 'number' ? nowMs / 1000 : 0)
  if (then && now && Math.abs(now - then) > TREND_MAX_GAP_S) return {}
  return {
    wind: changeTrend(prev.wind, next.wind, WIND_TREND_MIN[next.windUnit] || 0),
    pressure: changeTrend(prev.pressure, next.pressure, PRESSURE_TREND_MIN[next.pressureUnit] || 0)
  }
}

// The lines the card draws, and whether they are old enough to mark. The limit
// is the page's own STALE_AFTER_S, so the card cannot disagree with it about
// when a reading is stale. `small` combines the condition word with the age.
export function readingLines(snap, nowMs, staleAfterS, opts) {
  if (!snap || snap.v !== SNAPSHOT_VERSION) return { big: '--', feels: '', small: '', stale: false }
  const limit = staleAfterS === undefined ? STALE_AFTER_S : staleAfterS
  const t = opts && typeof opts.t === 'function' ? opts.t : (key) => key
  const big = snap.temp === null || snap.temp === undefined
    ? '--'
    : Math.round(snap.temp) + (snap.tempUnit || '')
  const feels = snap.feels === null || snap.feels === undefined
    ? ''
    : t('feels') + ' ' + Math.round(snap.feels) + (snap.feelsUnit || '')
  const condition = snap.condition ? t(CONDITION_MSG[snap.condition] || 'conditionNight') : ''
  const age = formatAge(snap.updatedAt, nowMs)
  const small = [condition, age].filter(Boolean).join(' \u00b7 ')
  const stale = !!(snap.updatedAt && nowMs / 1000 - snap.updatedAt > limit)
  return { big: big, feels: feels, small: small, stale: stale }
}
