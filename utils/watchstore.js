// The one thing the page and the shortcut card share: the last reading, kept on
// the watch so the card has something to draw while the app is not running.
// Storage failures are swallowed: a card with no number is better than an app
// that will not draw.
import { LocalStorage } from '@zos/storage'

import { LAST_READING_KEY, snapshotOf } from './lastreading'

let store = null

function storage() {
  if (!store) store = new LocalStorage()
  return store
}

export function saveLastReading(view) {
  const snap = snapshotOf(view)
  if (!snap) return
  try {
    storage().setItem(LAST_READING_KEY, snap)
  } catch (e) {
    // nothing else to do
  }
}

export function readLastReading() {
  try {
    return storage().getItem(LAST_READING_KEY, null)
  } catch (e) {
    return null
  }
}
