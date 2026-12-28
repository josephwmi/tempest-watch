// What the page and the shortcut card share on the watch: the last reading for
// the card, and the last full screen for an instant first paint. Storage
// failures are swallowed: a card with no number is better than an app that will
// not draw.
import { LocalStorage } from '@zos/storage'

import { LAST_READING_KEY, snapshotOf } from './lastreading'

const VIEW_KEY = 'tempestCachedView'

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

export function clearLastReading() {
  try {
    storage().removeItem(LAST_READING_KEY)
  } catch (e) {
    // nothing else to do
  }
}

// The watch only needs the view model, never the side service envelope or the
// config with its access token.
function viewOnly(view) {
  const copy = {}
  Object.keys(view).forEach((key) => {
    if (key !== 'ok' && key !== 'config' && key !== 'cached' && key !== 'error' && key !== 'message') {
      copy[key] = view[key]
    }
  })
  return copy
}

export function saveCachedView(view) {
  if (!view) return
  try {
    storage().setItem(VIEW_KEY, viewOnly(view))
  } catch (e) {
    // nothing else to do
  }
}

export function readCachedView() {
  try {
    return storage().getItem(VIEW_KEY, null)
  } catch (e) {
    return null
  }
}

export function clearCachedView() {
  try {
    storage().removeItem(VIEW_KEY)
  } catch (e) {
    // nothing else to do
  }
}
