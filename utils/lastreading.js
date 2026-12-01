// What the shortcut card shows: the last reading the page managed to draw.
// No @zos imports, so `node --test` can check the strings it produces.
import { changeTrend, formatAge } from './format'
import { PRESSURE_TREND_MIN, STALE_AFTER_S, WIND_TREND_MIN } from './constants'

export const LAST_READING_KEY = 'tempestLastReading'

// Only the fields the card and the trend arrows need: a full view model would be
// a lot of storage for two lines of text and two arrows.
export function snapshotOf(vm) {
  if (!vm) return null
  return {
    temp: vm.temp === null || vm.temp === undefined ? null : vm.temp,
    tempUnit: vm.tempUnit || '',
    wind: vm.wind === null || vm.wind === undefined ? null : vm.wind,
    pressure: vm.pressure === null || vm.pressure === undefined ? null : vm.pressure,
    windUnit: vm.windUnit || '',
    pressureUnit: vm.pressureUnit || '',
    units: vm.units || '',
    stationId: vm.stationId || '',
    updatedAt: vm.updatedAt || 0
  }
}

// Which way wind and pressure moved since the reading before this one. The
// previous snapshot is the one taken before this reading replaced it. A units
// change or a different station makes the old numbers meaningless, so no arrow
// is drawn at all rather than a wrong one.
export function trendsBetween(prev, next) {
  if (!prev || !next) return {}
  if (prev.units && next.units && prev.units !== next.units) return {}
  if (prev.stationId && next.stationId && prev.stationId !== next.stationId) return {}
  return {
    wind: changeTrend(prev.wind, next.wind, WIND_TREND_MIN[next.windUnit] || 0),
    pressure: changeTrend(prev.pressure, next.pressure, PRESSURE_TREND_MIN[next.pressureUnit] || 0)
  }
}

// The two lines the card draws, and whether they are old enough to mark. The
// limit is the page's own STALE_AFTER_S, so the card cannot disagree with it
// about when a reading is stale.
export function readingLines(snap, nowMs, staleAfterS) {
  if (!snap) return { big: '--', small: '', stale: false }
  const limit = staleAfterS === undefined ? STALE_AFTER_S : staleAfterS
  const big = snap.temp === null || snap.temp === undefined
    ? '--'
    : Math.round(snap.temp) + (snap.tempUnit || '')
  const stale = !!(snap.updatedAt && nowMs / 1000 - snap.updatedAt > limit)
  return { big: big, small: formatAge(snap.updatedAt, nowMs), stale: stale }
}
