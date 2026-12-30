import { BaseApp } from '@zeppos/zml/base-app'
import * as zosBle from '@zos/ble'
import { log as Logger } from '@zos/utils'

const logger = Logger.getLogger('tempest-app')

// The App Service and the page share one BLE receive slot. The page connects
// first during App.onCreate. Each App Service check connects later and takes
// the slot. Keep the page callback so the page can put it back afterwards.
const globalData = {}
let pageBleCallback = null
try {
  const rawBle = typeof __$$R$$__ === 'function' ? __$$R$$__('@zos/ble') : null
  const ble = rawBle && typeof rawBle.createConnect === 'function' ? rawBle : zosBle
  if (ble && typeof ble.createConnect === 'function') {
    const createConnect = ble.createConnect
    ble.createConnect = function (callback) {
      if (!pageBleCallback) pageBleCallback = callback
      createConnect.call(ble, callback)
    }
    if (ble.createConnect !== createConnect) {
      globalData.restoreBleReceive = function () {
        if (!pageBleCallback) return false
        try {
          createConnect.call(ble, pageBleCallback)
          return true
        } catch (e) {
          return false
        }
      }
    }
  }
} catch (e) {
  logger.log('ble receive capture unavailable: ' + e)
}
App(
  BaseApp({
    globalData,
    onCreate() {
      logger.log('app onCreate')
    },
    onDestroy() {
      logger.log('app onDestroy')
    }
  })
)
