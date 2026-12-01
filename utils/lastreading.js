// What the shortcut card shows: the last reading the page managed to draw.
// No @zos imports, so `node --test` can check the strings it produces.
import { formatAge } from './format'
import { STALE_AFTER_S } from './constants'

export const LAST_READING_KEY = 'tempestLastReading'

// Only the fields the card needs: a full view model would be a lot of storage
// for two lines of text.
export function snapshotOf(vm) {
  if (!vm) return null
  return {
    temp: vm.temp === null || vm.temp === undefined ? null : vm.temp,
    tempUnit: vm.tempUnit || '',
    updatedAt: vm.updatedAt || 0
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
