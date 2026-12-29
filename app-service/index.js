// Opt-in background lightning check. Runs as a continuous device App Service
// while the phone setting is on. Every 15 minutes it asks the side service for
// a fresh reading over the same ZML/ble transport the page uses, and sends a
// watch notification with vibration when a new storm alert appears.
import { Time } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { notify } from '@zos/notification'
import { exit } from '@zos/app-service'
import { getText } from '@zos/i18n'
import * as ble from '@zos/ble'
import { log as Logger } from '@zos/utils'

import { APP_ID } from '../utils/constants'
import { MessageBuilder } from '../shared/message'
import { BG_ALERT_KEY, BG_CHECK_MS, runBackgroundCheck } from '../utils/bglightning'
import { readLastReading } from '../utils/watchstore'

const logger = Logger.getLogger('tempest-bg')

let time = null
let messaging = null
let lastMessaging = null // closed builder that still owns the BLE receive callback
let stateStore = null
let initialised = false

function storage() {
  if (!stateStore) stateStore = new LocalStorage()
  return stateStore
}

function readState() {
  try {
    const value = storage().getItem(BG_ALERT_KEY, null)
    return value && typeof value === 'object' ? value : null
  } catch (e) {
    logger.log('alert state read failed: ' + e)
    return null
  }
}

function writeState(next) {
  try {
    storage().setItem(BG_ALERT_KEY, next)
  } catch (e) {
    logger.log('alert state write failed: ' + e)
  }
}

function handleSideCall(builder, message) {
  const payload = message && message.payload
  if (!payload) return
  let parsed = null
  try {
    parsed = builder.buf2Json(payload)
  } catch (e) {
    return
  }
  if (!parsed || parsed.method !== 'CONFIG_CHANGED') return
  const cfg = parsed.params && parsed.params.config
  if (!cfg || cfg.backgroundAlerts !== false) return
  // The page is paused, so the phone's Off setting arrived here instead.
  disposeMessaging()
  try {
    exit()
  } catch (e) {
    // runtime may already be stopping the service
  }
}

function messageBuilder() {
  if (!messaging) {
    messaging = new MessageBuilder({ appId: APP_ID, ble: ble })
    lastMessaging = messaging
    const current = messaging
    current.on('call', (message) => handleSideCall(current, message))
    current.connect()
  }
  return messaging
}

// End this request but leave the BLE receive callback in place until the page
// takes it back. If the page is paused, this callback still hears the phone's
// setting change and can stop the service. The next request registers a fresh
// builder and takes the callback again.
function closeMessaging() {
  const current = messaging
  messaging = null
  if (!current) return
  try {
    current.sendClose()
  } catch (e) {
    // runtime may already have closed the channel
  }
}

function disposeMessaging() {
  const current = messaging || lastMessaging
  messaging = null
  lastMessaging = null
  if (!current) return
  try {
    current.disConnect()
  } catch (e) {
    // runtime may already have closed the channel
  }
}

function requestWeather() {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      closeMessaging()
      fn(value)
    }
    const timer = setTimeout(() => {
      finish(reject, new Error('background weather timeout'))
    }, 25000)
    try {
      const request = messageBuilder().request(
        { jsonrpc: 'hmrpcv1', method: 'GET_WEATHER', params: { force: true } },
        { timeout: 20000 }
      )
      request.then((reply) => {
        if (!reply || reply.jsonrpc !== 'hmrpcv1') {
          finish(reject, new Error('background weather reply missing jsonrpc'))
          return
        }
        if (reply.error) {
          finish(reject, new Error(reply.error.message || 'side service error'))
          return
        }
        finish(resolve, reply.result)
      })
      request.catch((err) => finish(reject, err))
    } catch (e) {
      finish(reject, e)
    }
  })
}

function runCheck() {
  let lastCheckAt = 0
  return runBackgroundCheck({
    now: () => Date.now(),
    readAlertState: readState,
    readLastReading: readLastReading,
    writeAlertState: writeState,
    lastCheckAt: lastCheckAt,
    requestWeather: requestWeather,
    notify: notify,
    exit: exit,
    t: getText
  }).then((result) => {
    if (result && result.ok) logger.log('background check ok: notified=' + !!result.notified)
    return result
  })
}

AppService({
  onInit() {
    if (initialised) return
    initialised = true
    logger.log('background service onInit')
    const stored = readState()
    if (!stored || !stored.lastCheckAt) {
      // Wait one interval after opt-in instead of hitting BLE while the user
      // is still in the app. A stored older check runs on the first minute tick.
      writeState(Object.assign({ v: 3 }, stored || {}, { lastCheckAt: Date.now() }))
    }
    time = new Time()
    time.onPerMinute(() => {
      runCheck()
    })
    // A stored check that is already due runs now rather than waiting a minute.
    const again = readState()
    if (again && again.lastCheckAt && Date.now() - again.lastCheckAt >= BG_CHECK_MS) {
      runCheck()
    }
  },

  onDestroy() {
    initialised = false
    logger.log('background service onDestroy')
    disposeMessaging()
  }
})
