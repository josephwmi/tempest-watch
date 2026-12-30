// Background lightning alerts: the opt-in, 15-minute check that runs in the
// device App Service. No @zos imports here so Node tests can drive it.
import { SNAPSHOT_VERSION, isNewLightningAlert } from './lastreading'

export const BG_CHECK_MINUTES = 15
export const BG_CHECK_MS = BG_CHECK_MINUTES * 60 * 1000
export const BG_SERVICE_FILE = 'app-service/index'
export const BG_PERMISSION = 'device:os.bg_service'
export const BG_ALERT_KEY = 'tempestBgAlert'

function numberOrZero(v) {
  const n = Number(v)
  return isFinite(n) ? n : 0
}

// `prev` may be an old alert state or a shortcut-card snapshot: both use the
// same storm fields. A null/old-version previous reading counts as no alert.
export function shouldBackgroundAlert(prev, view) {
  if (!view || !(view.strikesLastHour > 0)) return false
  const previous = prev && prev.v === SNAPSHOT_VERSION
    ? prev
    : prev
      ? Object.assign({}, prev, { v: SNAPSHOT_VERSION })
      : null
  return isNewLightningAlert(previous, view)
}

// The storm baseline stored after a successful background check.
export function backgroundAlertState(view, nowMs, previous, notified) {
  const prev = previous || {}
  const nowSec = Math.floor(numberOrZero(nowMs) / 1000)
  return {
    v: SNAPSHOT_VERSION,
    stationId: (view && view.stationId) || '',
    strikesLastHour: numberOrZero(view && view.strikesLastHour),
    lastStrikeEpoch: numberOrZero(view && view.lastStrikeEpoch),
    updatedAt: numberOrZero(view && view.updatedAt),
    alertedAt: notified ? nowSec : numberOrZero(prev.alertedAt),
    lastCheckAt: numberOrZero(nowMs)
  }
}

export function dueForCheck(lastCheckAt, nowMs) {
  const last = numberOrZero(lastCheckAt)
  const now = numberOrZero(nowMs)
  if (!last) return true
  return now - last >= BG_CHECK_MS || now < last
}

export function backgroundNotification(view, t) {
  const distance = view && view.lastStrikeDistance
  const unit = (view && view.lastStrikeUnit) || 'mi'
  let content = t('lightningAlert')
  if (view && view.strikesLastHour > 0) {
    content += ' \u00b7 ' + view.strikesLastHour + ' ' + t('lastHour')
  }
  if (distance !== null && distance !== undefined) content += ' \u00b7 ' + distance + ' ' + unit
  return content
}

// One complete check, with every runtime action injected so the flow can be
// tested without a watch. Returns the next alert state, or null when the
// caller should not write one.
export function runBackgroundCheck(deps) {
  const now = deps.now()
  const previousState = deps.readAlertState()
  const lastCheckAt = previousState ? previousState.lastCheckAt : deps.lastCheckAt
  if (!dueForCheck(lastCheckAt, now)) return Promise.resolve({ skipped: true })
  return Promise.resolve()
    .then(() => deps.requestWeather())
    .then((data) => {
      const cfg = data && data.config
      if (cfg && (cfg.backgroundAlerts === false || !cfg.stationId || !cfg.token)) {
        // Opted out, or the station/token was cleared: stop checking. This
        // also covers the side service's NO_STATION / NO_TOKEN error replies,
        // which carry ok: false but the config that explains them.
        if (deps.exit) deps.exit()
        return { disabled: true }
      }
      if (!data || !data.ok) return { ok: false }
      const prev = previousState || deps.readLastReading()
      const notify = shouldBackgroundAlert(prev, data)
      if (notify) {
        deps.notify({
          title: deps.t('tempest'),
          content: backgroundNotification(data, deps.t),
          actions: [],
          vibrate: 5
        })
      }
      const state = backgroundAlertState(data, now, previousState || prev, notify)
      deps.writeAlertState(state)
      return { ok: true, notified: notify, state: state }
    })
    .catch(() => ({ ok: false }))
}
