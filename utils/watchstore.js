// What the page and the shortcut card share on the watch: the last reading for
// the card, and the last full screen for an instant first paint. Storage
// failures are swallowed: a card with no number is better than an app that will
// not draw.
import { LocalStorage } from '@zos/storage'

import { LAST_READING_KEY, snapshotOf } from './lastreading'
import { HISTORY_KEY, addHistorySample } from './history'
import { BG_ALERT_KEY } from './bglightning'

const VIEW_KEY = 'tempestCachedView'
const CARD_CONFIG_KEY = 'tempestCardConfig'

let store = null

function storage() {
  if (!store) store = new LocalStorage()
  return store
}

export function saveLastReading(view, extra) {
  const snap = snapshotOf(view, extra)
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

// The shortcut card reads this small watch-local copy of the phone's choice so
// it never needs a connection of its own.
export function saveCardConfig(cardLine) {
  try {
    storage().setItem(CARD_CONFIG_KEY, { cardLine: cardLine || 'feels' })
  } catch (e) {
    // nothing else to do
  }
}


export function readCardConfig() {
  try {
    const cfg = storage().getItem(CARD_CONFIG_KEY, null)
    return cfg && typeof cfg === 'object' ? cfg : null
  } catch (e) {
    return null
  }
}

export function readHistory() {
  try {
    const history = storage().getItem(HISTORY_KEY, null)
    return history && typeof history === 'object' ? history : null
  } catch (e) {
    return null
  }
}

// Returns the stored history; an unchanged sample is not written again.
export function recordHistory(view) {
  const current = readHistory()
  const next = addHistorySample(current, view)
  if (next && next !== current) {
    try {
      storage().setItem(HISTORY_KEY, next)
    } catch (e) {
      // history is best effort
    }
  }
  return next || current
}

export function clearHistory() {
  try {
    storage().removeItem(HISTORY_KEY)
  } catch (e) {
    // nothing else to do
  }
}

export function readBackgroundAlertState() {
  try {
    return storage().getItem(BG_ALERT_KEY, null)
  } catch (e) {
    return null
  }
}

export function saveBackgroundAlertState(state) {
  try {
    storage().setItem(BG_ALERT_KEY, state)
  } catch (e) {
    // nothing else to do
  }
}

export function clearBackgroundAlertState() {
  try {
    storage().removeItem(BG_ALERT_KEY)
  } catch (e) {
    // nothing else to do
  }
}
