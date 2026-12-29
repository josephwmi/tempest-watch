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

function messageBuilder() {
  if (!messaging) {
    messaging = new MessageBuilder({ appId: APP_ID, ble: ble })
    messaging.connect()
  }
  return messaging
}

function requestWeather() {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    const timer = setTimeout(() => {
      finish(reject, new Error('background weather timeout'))
    }, 25000)
    try {
      messageBuilder()
        .request({ method: 'GET_WEATHER', params: { force: true } }, { timeout: 20000 })
        .then((data) => {
          clearTimeout(timer)
          finish(resolve, data)
        })
        .catch((err) => {
          clearTimeout(timer)
          finish(reject, err)
        })
    } catch (e) {
      clearTimeout(timer)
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
    try {
      if (messaging) messaging.disConnect()
    } catch (e) {
      // runtime may already have closed the channel
    }
    messaging = null
  }
})
