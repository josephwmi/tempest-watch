// What the shortcut card shows: the last reading the page managed to draw.
// No @zos imports, so `node --test` can check the strings it produces.
import { changeTrend, formatAge } from './format'
import { PRESSURE_TREND_MIN, STALE_AFTER_S, TEMP_TREND_MIN, TREND_MAX_GAP_S, WIND_TREND_MIN } from './constants'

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
export function snapshotOf(vm, extra) {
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
    rainDay: vm.rainDay === null || vm.rainDay === undefined ? null : vm.rainDay,
    windUnit: vm.windUnit || '',
    pressureUnit: vm.pressureUnit || '',
    rainUnit: vm.rainUnit || '',
    units: vm.units || '',
    stationId: vm.stationId || '',
    strikesLastHour: Number(vm.strikesLastHour) || 0,
    lastStrikeEpoch: Number(vm.lastStrikeEpoch) || 0,
    updatedAt: vm.updatedAt || 0,
    trend: (extra && extra.trend) || ''
  }
}

// A storm alert is present when at least one strike was recorded in the last
// hour.
export function hasLightningAlert(view) {
  return !!(view && view.strikesLastHour > 0)
}

// A new alert is a storm the card did not already show, or a newer strike in
// the same storm. The cached snapshot is what the card or background check
// last drew, so reopening on the same reading does not buzz again.
export function isNewLightningAlert(prev, next) {
  if (!hasLightningAlert(next)) return false
  if (!prev || prev.v !== SNAPSHOT_VERSION) return true
  if (prev.stationId && next.stationId && prev.stationId !== next.stationId) return true
  if (!prev.strikesLastHour) return true
  const nextEpoch = Number(next.lastStrikeEpoch) || 0
  const prevEpoch = Number(prev.lastStrikeEpoch) || 0
  if (nextEpoch && prevEpoch && nextEpoch > prevEpoch) return true
  return Number(next.strikesLastHour) > Number(prev.strikesLastHour)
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

// Temperature trend between two readings, with the same guards as the wind and
// pressure arrows. Stored with the new snapshot so the card can show it.
export function tempTrendBetween(prev, next) {
  if (!prev || !next) return ''
  if (prev.v !== SNAPSHOT_VERSION) return ''
  if (prev.units && next.units && prev.units !== next.units) return ''
  if (prev.stationId && next.stationId && prev.stationId !== next.stationId) return ''
  const then = Number(prev.updatedAt)
  const now = Number(next.updatedAt)
  if (then && now && Math.abs(now - then) > TREND_MAX_GAP_S) return ''
  return changeTrend(prev.temp, next.temp, TEMP_TREND_MIN[next.tempUnit] || 0)
}

const CARD_TREND_KEY = { rising: 'trendRising', falling: 'trendFalling', steady: 'trendSteady' }
const CARD_TREND_ARROW = { rising: '\u2191', falling: '\u2193', steady: '\u2192' }

function cardMiddleLine(snap, t, cardLine) {
  if (cardLine === 'rain') {
    if (snap.rainDay === null || snap.rainDay === undefined) return t('rain') + ' --'
    return t('rain') + ' ' + snap.rainDay + (snap.rainUnit ? ' ' + snap.rainUnit : '')
  }
  if (cardLine === 'wind') {
    if (snap.wind === null || snap.wind === undefined) return t('wind') + ' --'
    return t('wind') + ' ' + snap.wind + (snap.windUnit ? ' ' + snap.windUnit : '')
  }
  if (cardLine === 'trend') {
    if (!snap.trend || !CARD_TREND_KEY[snap.trend]) return t('trend') + ' --'
    return t(CARD_TREND_KEY[snap.trend]) + ' ' + CARD_TREND_ARROW[snap.trend]
  }
  return snap.feels === null || snap.feels === undefined
    ? ''
    : t('feels') + ' ' + Math.round(snap.feels) + (snap.feelsUnit || '')
}

// The lines the card draws, and whether they are old enough to mark. The limit
// is the page's own STALE_AFTER_S, so the card cannot disagree with it about
// when a reading is stale. `small` combines the condition word with the age.
// The middle line is chosen by the phone setting (opts.cardLine), default feels.
export function readingLines(snap, nowMs, staleAfterS, opts) {
  if (!snap || snap.v !== SNAPSHOT_VERSION) return { big: '--', feels: '', small: '', stale: false }
  const limit = staleAfterS === undefined ? STALE_AFTER_S : staleAfterS
  const t = opts && typeof opts.t === 'function' ? opts.t : (key) => key
  const cardLine = (opts && opts.cardLine) || 'feels'
  const big = snap.temp === null || snap.temp === undefined
    ? '--'
    : Math.round(snap.temp) + (snap.tempUnit || '')
  const feels = cardMiddleLine(snap, t, cardLine)
  const condition = snap.condition ? t(CONDITION_MSG[snap.condition] || 'conditionNight') : ''
  const age = formatAge(snap.updatedAt, nowMs)
  const small = [condition, age].filter(Boolean).join(' \u00b7 ')
  const stale = !!(snap.updatedAt && nowMs / 1000 - snap.updatedAt > limit)
  return { big: big, feels: feels, small: small, stale: stale }
}
