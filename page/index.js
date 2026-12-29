import * as hmUI from '@zos/ui'
import { log as Logger } from '@zos/utils'
import { BasePage } from '@zeppos/zml/base-page'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import {
  onGesture, offGesture, GESTURE_LEFT, GESTURE_RIGHT,
  onKey, offKey, KEY_UP, KEY_DOWN, KEY_EVENT_CLICK,
  onDigitalCrown, offDigitalCrown, KEY_HOME
} from '@zos/interaction'
import { getText } from '@zos/i18n'
import { Vibrator, VIBRATOR_SCENE_SHORT_LIGHT } from '@zos/sensor'
import { start as startAppService, stop as stopAppService } from '@zos/app-service'
import { queryPermission, requestPermission } from '@zos/app'

import {
  ERR,
  FORECAST_TTL_MS,
  STALE_AFTER_S,
  STATIONS_TTL_MS,
  hasToken,
  isConfigured,
  normalizeConfig,
  refreshIntervalMs
} from '../utils/constants'
import {
  readLastReading,
  saveLastReading,
  clearLastReading,
  saveCachedView,
  readCachedView,
  clearCachedView,
  saveCardConfig,
  readHistory,
  recordHistory,
  clearHistory
} from '../utils/watchstore'
import {
  SNAPSHOT_VERSION,
  trendsBetween,
  tempTrendBetween,
  isNewLightningAlert,
  hasLightningAlert
} from '../utils/lastreading'
import { historySummary } from '../utils/history'
import { BG_SERVICE_FILE, BG_PERMISSION } from '../utils/bglightning'

import { PAGE, PAGES, describeHeader, describePage, pageWidgets, PAGE_WIDGETS } from './content'
import { computeLayout, dotX, stationRow, historyBar } from './metrics'

const logger = Logger.getLogger('tempest-page')

// Real screen size and shape of whichever watch this runs on (round 360-480,
// square 320 x 380 / 390 x 450). Every widget position comes from
// computeLayout(), so nothing here is tied to one watch.
const DEVICE = getDeviceInfo()
const W = DEVICE.width
const H = DEVICE.height
const ROUND = DEVICE.screenShape !== SCREEN_SHAPE_SQUARE
const L = computeLayout(W, H, ROUND)

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_DIM = 0x8a94a6
const COLOR_ACCENT = 0x4dd0e1
const COLOR_WARN = 0xffb74d
const COLOR_BTN = 0x1b2430

// How often the "2m ago" line is recomputed while the app is open.
const AGE_TICK_MS = 30000
// The side service can stop answering without ever rejecting: a fetch that never
// settles, or a phone that walked away. Past this the page gives up instead of
// waiting on a reply that cannot arrive.
const REQUEST_TIMEOUT_MS = 15000
// A crown turn pages once it has travelled this far, so a slow turn does not
// skip screens and a fast flick still moves one page at a time.
const CROWN_STEP_DEGREES = 24
// How often the page checks whether a background check just gave the BLE
// receive callback back. The App Service takes the shared slot while it runs.
const BLE_RESTORE_MS = 2000

let vibrator = null

function vibrateOnce() {
  try {
    if (!vibrator) vibrator = new Vibrator()
    vibrator.start({ mode: VIBRATOR_SCENE_SHORT_LIGHT })
  } catch (e) {
    logger.log('vibration unavailable: ' + e)
  }
}

function label(opts) {
  return hmUI.createWidget(hmUI.widget.TEXT, Object.assign({
    color: COLOR_TEXT,
    align_h: hmUI.align.CENTER_H,
    align_v: hmUI.align.CENTER_V,
    text_style: hmUI.text_style.NONE,
    // A text widget that is on screen before its first setProperty draws the
    // word "undefined" on a watch. Every widget starts with an empty text, and
    // the title is filled in as soon as a reading or the app's own name is
    // known.
    text: ''
  }, opts))
}

function setText(widget, text, cache, key) {
  if (!widget) return
  const value = text === null || text === undefined ? '--' : String(text)
  if (cache && key !== undefined) {
    if (cache[key] === value) return
    cache[key] = value
  }
  widget.setProperty(hmUI.prop.TEXT, value)
}

function setProp(widget, prop, value, cache, key) {
  if (!widget) return
  if (cache && key !== undefined) {
    if (cache[key] === value) return
    cache[key] = value
  }
  widget.setProperty(prop, value)
}

function makeButton(text, r, font, onTap) {
  return hmUI.createWidget(hmUI.widget.BUTTON, {
    x: r.x,
    y: r.y,
    w: r.w,
    h: r.h,
    radius: r.radius,
    text: text,
    text_size: font,
    color: COLOR_TEXT,
    normal_color: COLOR_BTN,
    press_color: COLOR_ACCENT,
    click_func: onTap
  })
}

Page(
  BasePage({
    state: {
      view: null,
      forecast: null,
      forecastAt: 0,
      forecastLoading: false,
      stations: [],
      stationsAt: 0,
      stationsLoading: false,
      stationChanging: false,
      stationPage: 0,
      stationsError: '',
      stationsErrorText: '',
      history: null,
      historyBars: [],
      statusShown: false,
      bgStarted: false,
      bgStarting: false,
      bgWanted: false,
      bgDenied: false,
      bgStopped: false,
      config: null,
      error: null,
      errorText: '',
      loading: false,
      page: 0,
      widgets: {},
      dots: [],
      stationBtns: [],
      paintCache: {},
      stale: false,
      // Arrows for the wind and pressure lines, from the reading before this one.
      trends: {},
      // A newer request invalidates an older reply that lands late.
      loadSeq: 0,
      forecastSeq: 0,
      stationsSeq: 0,
      wasPaused: false,
      ageTimer: null,
      refreshTimer: null,
      bleRestoreTimer: null,
      requestTimer: null,
      stationsTimer: null
    },

    onInit() {
      logger.log('page onInit')
      // The last screen drawn before the app closed is on watch storage: paint
      // it at once, then let the fresh reading replace it.
      const cached = readCachedView()
      if (cached && cached.updatedAt) this.state.view = cached
      this.state.history = readHistory()
      this.startBleRestoreWatch()

      // Start the reading now: the phone side reads its own config, so the
      // watch does not need to wait for GET_CONFIG before asking for weather.
      this.load(false)

      this.request({ method: 'GET_CONFIG', params: {} })
        .then((data) => {
          const config = normalizeConfig(data && data.config)
          this.state.config = config
          saveCardConfig(config.cardLine)
          this.syncBackgroundService(config)
          const ready = isConfigured(config) && hasToken(config)
          const view = this.state.view
          const viewStation = view && view.stationId != null ? String(view.stationId) : ''
          if (view && (
            !ready ||
            (viewStation && config.stationId !== viewStation) ||
            (view.units && config.units !== view.units)
          )) {
            this.state.view = null
          }
          if (!ready) {
            clearCachedView()
            clearLastReading()
            clearHistory()
            this.state.history = null
            this.state.trends = {}
          }
          this.paintStatus()
          if (data && data.pendingTest) this.collectPendingTest()
          if (data && data.pendingStations) this.collectPendingStations()
        })
        .catch(() => {
          // A slow or missing side service must not look like an empty setup.
          // Keep the config unknown (and any cached reading on screen) until a
          // real answer arrives; the reading or a later push carries the config.
          this.paintStatus()
        })
    },

    // The App Service and the page share one BLE receive slot. After a
    // background check the page must register its callback again, or pushes
    // from the phone (such as a setting turned off) never reach the page.
    startBleRestoreWatch() {
      if (this.state.bleRestoreTimer !== null) return
      this.state.bleRestoreTimer = setInterval(() => this.restoreBleOnTick(), BLE_RESTORE_MS)
      if (this.state.bleRestoreTimer && typeof this.state.bleRestoreTimer.unref === 'function') {
        this.state.bleRestoreTimer.unref()
      }
    },

    restoreBleReceive() {
      try {
        const app = typeof getApp === 'function' ? getApp() : null
        const globalData = app && app._options && app._options.globalData
        const restore = globalData && globalData.restoreBleReceive
        if (typeof restore === 'function') restore()
      } catch (e) {
        logger.log('BLE receive restore failed: ' + e)
      }
    },

    restoreBleOnTick() {
      // App Service checks usually start on the minute. Skip that boundary so
      // a restore does not replace the callback while the check starts.
      const sec = new Date().getSeconds()
      if (sec >= 57 || sec <= 3) return
      this.restoreBleReceive()
    },

    // The App Service polls every 15 minutes only while the phone setting is
    // on. The permission is asked for when the user opts in, never at install.
    syncBackgroundService(cfg) {
      const want = !!(cfg && cfg.backgroundAlerts)
      if (!want) {
        this.state.bgWanted = false
        this.state.bgDenied = false
        if (this.state.bgStarted || !this.state.bgStopped) {
          // Stop once per page session as well: a service started in an older
          // session must stop when the phone setting is now off.
          this.state.bgStarted = false
          this.state.bgStopped = true
          try {
            stopAppService({ file: BG_SERVICE_FILE, complete_func: () => {} })
          } catch (e) {
            logger.log('background stop unavailable: ' + e)
          }
        }
        return
      }
      this.state.bgStopped = false
      if (this.state.bgStarted || this.state.bgStarting || this.state.bgWanted || this.state.bgDenied) return
      this.state.bgWanted = true
      let authorized = false
      try {
        const checked = queryPermission({ permissions: [BG_PERMISSION] })
        authorized = Array.isArray(checked) && checked[0] === 2
      } catch (e) {
        authorized = false
      }
      if (authorized) {
        this.state.bgWanted = false
        this.startBackgroundService()
        return
      }
      try {
        const asked = requestPermission({
          permissions: [BG_PERMISSION],
          callback: (result) => {
            const ok = Array.isArray(result) ? result[0] === 2 : result === 2
            this.state.bgWanted = false
            const stillOn = !!(this.state.config && this.state.config.backgroundAlerts)
            if (ok && stillOn) {
              this.startBackgroundService()
            } else if (!ok && stillOn) {
              this.state.bgDenied = true
              logger.log('background permission denied')
            }
          }
        })
        if (asked === 1) {
          this.state.bgWanted = false
          this.state.bgDenied = true
          logger.log('background permission unavailable')
        } else if (asked === 2) {
          this.state.bgWanted = false
          this.startBackgroundService()
        }
      } catch (e) {
        this.state.bgWanted = false
        logger.log('background permission unavailable: ' + e)
      }
    },

    startBackgroundService() {
      if (this.state.bgStarted || this.state.bgStarting) return
      if (!this.state.config || !this.state.config.backgroundAlerts) return
      this.state.bgStarting = true
      try {
        const code = startAppService({
          file: BG_SERVICE_FILE,
          complete_func: (res) => {
            this.state.bgStarting = false
            this.state.bgStarted = !!(res && res.result)
            if (!this.state.bgStarted) logger.log('background service did not start')
          }
        })
        // 0 is success. Other codes (3 = no permission, 5 = not supported,
        // and so on) mean the callback will not run, so free the start guard.
        if (code !== 0 && code !== true && code !== undefined) {
          this.state.bgStarting = false
          logger.log('background service did not start: code ' + code)
        }
      } catch (e) {
        this.state.bgStarting = false
        logger.log('background service unavailable: ' + e)
      }
    },

    // The phone's settings page cannot always reach the side service. When it
    // asks for a station check it leaves the request in storage, and the watch
    // app picks it up here the moment it opens.
    collectPendingTest() {
      this.request({ method: 'GET_PENDING_TEST', params: {} })
        .then((data) => {
          if (!data || !data.pending) return
          logger.log('answered a settings check: ' + (data.result && data.result.ok))
        })
        .catch(() => {})
    },

    // The settings page can also ask for the account's station list; this picks
    // the parked request up and the side service stores the answer for it.
    collectPendingStations() {
      this.request({ method: 'GET_PENDING_STATIONS', params: {} })
        .then((data) => {
          if (!data || !data.pending) return
          logger.log('listed stations for the settings page')
        })
        .catch(() => {})
    },

    onResume() {
      this.restoreBleReceive()
      // The first resume follows onInit, which already started the reading and
      // config requests. Leave that first load alone so its timeout stays armed.
      if (!this.state.wasPaused) {
        this.startTimers()
        return
      }
      this.state.wasPaused = false
      // Come back from the Zepp app with a station ID filled in, or just reopen.
      // Anything still in flight when the app was backgrounded is abandoned: its
      // answer may never come, and `loading` would otherwise block every later
      // refresh until the app was relaunched.
      if (this.state.loading) {
        this.state.loading = false
        this.state.loadSeq++
        this.clearRequestTimeout()
      }
      if (this.state.config && isConfigured(this.state.config)) this.load(false)
      this.startTimers()
    },

    onPause() {
      this.state.wasPaused = true
      // Keep bleRestoreTimer: a paused page still needs the phone's setting
      // push to reach onCall. Refresh timers stop while in the background.
      this.stopTimers()
    },

    onDestroy() {
      this.stopTimers()
      if (this.state.bleRestoreTimer) {
        clearInterval(this.state.bleRestoreTimer)
        this.state.bleRestoreTimer = null
      }
      try {
        offGesture()
      } catch (e) {
        // the runtime may already have torn the listener down
      }
      try {
        offKey()
      } catch (e) {
        // the runtime may already have torn the listener down
      }
      try {
        offDigitalCrown()
      } catch (e) {
        // the runtime may already have torn the listener down
      }
    },

    build() {
      this.state.paintCache = {}
      this.state.stationBtns = []
      hmUI.createWidget(hmUI.widget.FILL_RECT, {
        x: 0,
        y: 0,
        w: W,
        h: H,
        color: COLOR_BG
      })

      const w = this.state.widgets
      const text = (r, extra) => label(Object.assign({ x: r.x, y: r.y, w: r.w, h: r.h, text_size: r.font }, extra))

      w.title = text(L.title, { color: COLOR_DIM })
      w.cond = text(L.cond, { color: COLOR_ACCENT })

      // Page 1 (temperature) has its own taller slot; pages 2-6 share three rows:
      // a big number, an accent line, a dim line. The forecast adds an hourly row.
      w.temp = text(L.temp)
      w.feels = text(L.feels, { color: COLOR_DIM })
      w.big = text(L.big)
      w.mid = text(L.mid, { color: COLOR_ACCENT })
      w.small = text(L.small, { color: COLOR_DIM })
      w.hourly = text(L.hourly, { color: COLOR_DIM })

      // Status block: takes the whole screen when there is no reading to show.
      w.status = text(L.status, { color: COLOR_TEXT, text_style: hmUI.text_style.WRAP })

      // One dim line under the dots, for a stale reading, a weather alert, or a
      // message from the station page.
      w.note = text(L.note, { color: COLOR_WARN })
      w.note.setProperty(hmUI.prop.VISIBLE, false)

      // History page: twelve small bars, bottom aligned, hidden on other pages.
      this.state.historyBars = []
      for (let i = 0; i < L.historyChart.bars; i++) {
        const r = historyBar(L, i)
        const bar = hmUI.createWidget(hmUI.widget.FILL_RECT, {
          x: r.x,
          y: r.y,
          w: r.w,
          h: r.h,
          radius: 2,
          color: COLOR_BTN
        })
        bar.setProperty(hmUI.prop.VISIBLE, false)
        this.state.historyBars.push(bar)
      }

      const B = L.buttons
      w.prev = makeButton('\u2039', B.prev, B.font, () => this.turn(-1))
      w.refresh = makeButton('\u21bb', B.refresh, B.font, () => this.load(true))
      w.next = makeButton('\u203a', B.next, B.font, () => this.turn(1))

      // Last page (support): a thank-you, nothing to buy and nothing gated.
      w.supTitle = text(L.supTitle, { color: COLOR_TEXT })
      w.supBody = text(L.supBody, { color: COLOR_DIM, text_style: hmUI.text_style.WRAP })

      // The station page draws up to five tappable rows. They stay hidden on
      // every other page.
      for (let i = 0; i < L.stations.count; i++) {
        const r = stationRow(L, i)
        const btn = hmUI.createWidget(hmUI.widget.BUTTON, {
          x: r.x,
          y: r.y,
          w: r.w,
          h: r.h,
          radius: Math.floor(Math.min(r.w, r.h) / 2),
          text: '',
          text_size: L.stations.font,
          color: COLOR_TEXT,
          normal_color: COLOR_BTN,
          press_color: COLOR_ACCENT,
          click_func: () => this.selectStation(i)
        })
        btn.setProperty(hmUI.prop.VISIBLE, false)
        this.state.stationBtns.push(btn)
      }

      // Page dots
      for (let i = 0; i < PAGES; i++) {
        this.state.dots.push(
          hmUI.createWidget(hmUI.widget.FILL_RECT, {
            x: dotX(L, i, PAGES),
            y: L.dots.y,
            w: L.dots.size,
            h: L.dots.size,
            radius: Math.floor(L.dots.size / 2),
            color: i === 0 ? COLOR_ACCENT : COLOR_BTN
          })
        )
      }

      // Wide retry button for the error state.
      w.retry = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: L.retry.x,
        y: L.retry.y,
        w: L.retry.w,
        h: L.retry.h,
        radius: L.retry.radius,
        text: getText('retry'),
        text_size: L.retry.font,
        color: 0x000000,
        normal_color: COLOR_ACCENT,
        press_color: 0x26a69a,
        click_func: () => this.load(true)
      })

      this.bindGestures()
      this.bindKeys()
      this.bindCrown()
      this.startTimers()
      this.showPage(this.state.page)
      this.paintStatus()
      if (this.state.view) this.paintView()
      this.paintSupport()
    },

    // Swipe left for the next page, swipe right for the previous one. On the
    // first page a right swipe is left to the system, which closes the app.
    bindGestures() {
      try {
        onGesture({
          callback: (event) => {
            if (event === GESTURE_LEFT) {
              this.turn(1)
              return true
            }
            if (event === GESTURE_RIGHT) {
              if (this.state.page === 0) return false
              this.turn(-1)
              return true
            }
            return false
          }
        })
      } catch (e) {
        // Older firmware: the < and > buttons still page through the screens.
        logger.log('gestures unavailable: ' + e)
      }
    },

    // The simulator has a keyboard and a crown instead of a touchscreen, and
    // watches with side buttons page the same way. KEY_DOWN and a clockwise
    // crown turn go forward; KEY_UP and a counter-clockwise turn go back.
    bindKeys() {
      try {
        onKey({
          callback: (key, keyEvent) => {
            if (keyEvent !== KEY_EVENT_CLICK) return false
            if (key === KEY_DOWN) {
              this.turn(1)
              return true
            }
            if (key === KEY_UP) {
              this.turn(-1)
              return true
            }
            return false
          }
        })
      } catch (e) {
        logger.log('keys unavailable: ' + e)
      }
    },

    bindCrown() {
      let travelled = 0
      try {
        onDigitalCrown({
          callback: (key, degree) => {
            if (key !== KEY_HOME) return
            travelled += degree
            if (travelled <= -CROWN_STEP_DEGREES) {
              travelled = 0
              this.turn(1)
            } else if (travelled >= CROWN_STEP_DEGREES) {
              travelled = 0
              this.turn(-1)
            }
          }
        })
      } catch (e) {
        logger.log('crown unavailable: ' + e)
      }
    },

    // The age line and the auto refresh both only run while the page is visible.
    // Do not clear request timers here: build() and the first onResume() follow
    // onInit(), whose startup requests still need their timeouts.
    startTimers() {
      if (this.state.ageTimer) {
        clearInterval(this.state.ageTimer)
        this.state.ageTimer = null
      }
      if (this.state.refreshTimer) {
        clearTimeout(this.state.refreshTimer)
        this.state.refreshTimer = null
      }
      this.state.ageTimer = setInterval(() => this.refreshAge(), AGE_TICK_MS)
      this.scheduleAutoRefresh()
    },

    stopTimers() {
      if (this.state.ageTimer) {
        clearInterval(this.state.ageTimer)
        this.state.ageTimer = null
      }
      if (this.state.refreshTimer) {
        clearTimeout(this.state.refreshTimer)
        this.state.refreshTimer = null
      }
      if (this.state.requestTimer) {
        clearTimeout(this.state.requestTimer)
        this.state.requestTimer = null
      }
      this.clearStationsTimeout()
    },

    // A reply that never comes must not leave `loading` set for ever: the button
    // and every auto refresh would be ignored until the app was relaunched.
    armRequestTimeout() {
      this.clearRequestTimeout()
      this.state.requestTimer = setTimeout(() => {
        this.state.requestTimer = null
        if (!this.state.loading) return
        this.state.loading = false
        this.state.error = ERR.TIMEOUT
        this.state.errorText = ''
        this.paintStatus()
        this.scheduleAutoRefresh()
      }, REQUEST_TIMEOUT_MS)
    },

    clearRequestTimeout() {
      if (!this.state.requestTimer) return
      clearTimeout(this.state.requestTimer)
      this.state.requestTimer = null
    },

    armStationsTimeout() {
      this.clearStationsTimeout()
      this.state.stationsTimer = setTimeout(() => {
        this.state.stationsTimer = null
        this.state.stationsSeq++
        this.state.stationsLoading = false
        this.state.stationChanging = false
        this.state.stationsError = ERR.TIMEOUT
        this.state.stationsErrorText = ''
        if (this.state.page === PAGE.STATIONS) this.paintStatus()
      }, REQUEST_TIMEOUT_MS)
    },

    clearStationsTimeout() {
      if (!this.state.stationsTimer) return
      clearTimeout(this.state.stationsTimer)
      this.state.stationsTimer = null
    },

    scheduleAutoRefresh() {
      if (this.state.refreshTimer) {
        clearTimeout(this.state.refreshTimer)
        this.state.refreshTimer = null
      }
      const cfg = this.state.config
      if (!cfg || !cfg.autoRefresh) return
      this.state.refreshTimer = setTimeout(() => {
        this.state.refreshTimer = null
        this.load(true)
      }, refreshIntervalMs(cfg))
    },

    refreshAge() {
      if (!this.state.view) return
      this.paintHeader()
    },

    // A reading is stale either because a fetch failed or because the station has
    // gone quiet for longer than it ever does.
    isStale() {
      const v = this.state.view
      if (!v) return false
      if (this.state.stale) return true
      return !!(v.updatedAt && Date.now() / 1000 - v.updatedAt > STALE_AFTER_S)
    },

    // Everything describePage() needs, including a fresh clock.
    ctx() {
      return {
        t: getText,
        nowMs: Date.now(),
        stale: this.isStale(),
        trends: this.state.trends,
        forecast: this.state.forecast,
        history: this.state.history
      }
    },

    invalidateForecast() {
      this.state.forecast = null
      this.state.forecastAt = 0
      this.state.forecastLoading = false
      this.state.forecastSeq++
    },

    invalidateStations() {
      this.clearStationsTimeout()
      this.state.stationsSeq++
      this.state.stations = []
      this.state.stationsAt = 0
      this.state.stationsLoading = false
      this.state.stationChanging = false
      this.state.stationPage = 0
      this.state.stationsError = ''
      this.state.stationsErrorText = ''
    },

    invalidateReading() {
      this.state.loadSeq++
      this.state.loading = false
      this.clearRequestTimeout()
    },

    onCall(req) {
      const params = (req && req.params) || {}
      if (params.config) {
        const before = this.state.config
        const next = normalizeConfig(params.config)
        const configChanged = !!before && (
          before.units !== next.units || before.stationId !== next.stationId || before.token !== next.token
        )
        const stationChanged = !!before && before.stationId !== next.stationId
        const tokenChanged = !!before && before.token !== next.token
        const unitsChanged = !!before && before.units !== next.units
        this.state.config = next
        if (configChanged) {
          this.invalidateForecast()
          this.invalidateReading()
        }
        if (stationChanged || tokenChanged || unitsChanged) {
          clearHistory()
          this.state.history = null
        }
        const ready = isConfigured(next) && hasToken(next)
        if (stationChanged || tokenChanged || !ready) {
          this.state.view = null
          this.state.trends = {}
          clearCachedView()
          clearLastReading()
        }
        if (tokenChanged) this.invalidateStations()
        if (!before || before.cardLine !== next.cardLine) saveCardConfig(next.cardLine)
        if (!before || before.backgroundAlerts !== next.backgroundAlerts) this.syncBackgroundService(next)
        if (!before || before.refreshMinutes !== next.refreshMinutes || before.autoRefresh !== next.autoRefresh) {
          this.scheduleAutoRefresh()
        }
        this.paintStatus()
        // The side service already fetches and pushes WEATHER after a settings
        // change, so the watch must not ask for it again here.
        if (this.pageNeedsForecast(this.state.page)) this.ensureForecast(false)
      }
      if (params.ok !== undefined) this.applyResult(params)
    },

    load(force) {
      if (this.state.loading) return
      const seq = this.state.loadSeq + 1
      this.state.loadSeq = seq
      this.state.loading = true
      this.state.error = null
      this.state.errorText = ''
      this.paintStatus()
      this.armRequestTimeout()
      if (force && this.pageNeedsForecast(this.state.page)) this.ensureForecast(true)
      this.request({ method: 'GET_WEATHER', params: { force: !!force } })
        .then((data) => {
          if (seq !== this.state.loadSeq) return
          this.applyResult(data)
        })
        .catch(() => {
          if (seq !== this.state.loadSeq) return
          this.clearRequestTimeout()
          this.state.loading = false
          this.state.error = ERR.NETWORK
          this.paintStatus()
          this.scheduleAutoRefresh()
        })
    },

    // The forecast is only needed on the two pages that draw it. Opening those
    // pages asks for it once, and it is kept for the phone's forecast cache
    // lifetime so swiping back and forth does not repeat the request.
    pageNeedsForecast(page) {
      return page === PAGE.FORECAST || page === PAGE.SUNTIMES
    },

    ensureForecast(force) {
      if (!this.pageNeedsForecast(this.state.page)) return
      if (this.state.forecastLoading) return
      const recent = this.state.forecastAt && Date.now() - this.state.forecastAt < FORECAST_TTL_MS
      if (!force && this.state.forecast && recent) return
      this.loadForecast(force)
    },

    loadForecast(force) {
      const seq = this.state.forecastSeq
      this.state.forecastLoading = true
      this.request({ method: 'FETCH_FORECAST', params: { force: !!force } })
        .then((data) => {
          if (seq !== this.state.forecastSeq) return
          this.state.forecastLoading = false
          this.applyForecast(data)
        })
        .catch(() => {
          if (seq === this.state.forecastSeq) this.state.forecastLoading = false
        })
    },

    applyForecast(data) {
      const params = data || {}
      // Never let a forecast reply replace a newer config choice.
      if (params.config && !this.state.config) this.state.config = normalizeConfig(params.config)
      if (params.ok && Array.isArray(params.days)) {
        this.state.forecast = params
        this.state.forecastAt = Date.now()
      } else if (params.stale && Array.isArray(params.stale.days)) {
        this.state.forecast = params.stale
        this.state.forecastAt = Date.now()
      }
      if (this.pageNeedsForecast(this.state.page) && this.state.view) this.paintView()
    },

    // Stations are fetched when the station page is opened: most launches never
    // need the account list, so they do not spend a request on it.
    ensureStations() {
      if (this.state.stationsLoading || this.state.stationChanging) return
      const recent = this.state.stationsAt && Date.now() - this.state.stationsAt < STATIONS_TTL_MS
      if (this.state.stations.length > 0 && recent) return
      const seq = this.state.stationsSeq
      this.state.stationsLoading = true
      this.state.stationsError = ''
      this.state.stationsErrorText = ''
      this.armStationsTimeout()
      this.paintStatus()
      this.request({ method: 'LIST_STATIONS', params: {} })
        .then((data) => {
          if (seq !== this.state.stationsSeq) return
          this.clearStationsTimeout()
          this.state.stationsLoading = false
          const params = data || {}
          if (params.ok && Array.isArray(params.stations)) {
            this.state.stations = params.stations
            this.state.stationsAt = Date.now()
            this.state.stationsError = ''
            this.state.stationPage = this.stationPageForCurrent()
          } else {
            this.state.stationsError = params.error || ERR.NETWORK
            this.state.stationsErrorText = params.message || ''
            this.state.stationsAt = 0
          }
          if (this.state.page === PAGE.STATIONS) this.paintStatus()
        })
        .catch(() => {
          if (seq !== this.state.stationsSeq) return
          this.clearStationsTimeout()
          this.state.stationsLoading = false
          this.state.stationsError = ERR.NETWORK
          this.state.stationsAt = 0
          if (this.state.page === PAGE.STATIONS) this.paintStatus()
        })
    },

    // Up to five rows. When the account has more than five stations, four rows
    // show stations and the fifth row pages to the next stations, so every
    // station stays reachable without a typed ID.
    stationPageSize() {
      const list = this.state.stations || []
      return list.length > L.stations.count ? L.stations.count - 1 : L.stations.count
    },

    stationPageCount() {
      const list = this.state.stations || []
      const size = this.stationPageSize()
      return Math.max(1, Math.ceil(list.length / Math.max(1, size)))
    },

    stationPageForCurrent() {
      const list = this.state.stations || []
      if (list.length <= L.stations.count) return 0
      const current = this.state.config && this.state.config.stationId
      const size = this.stationPageSize()
      for (let i = 0; i < list.length; i++) {
        if (list[i].id === current) return Math.floor(i / size)
      }
      return 0
    },

    visibleStations() {
      const list = this.state.stations || []
      const size = this.stationPageSize()
      const pages = this.stationPageCount()
      const page = Math.max(0, Math.min(pages - 1, this.state.stationPage || 0))
      return list.slice(page * size, page * size + size)
    },

    nextStationPage() {
      const pages = this.stationPageCount()
      if (pages <= 1) return
      this.state.stationPage = ((this.state.stationPage || 0) + 1) % pages
      this.paintStatus()
    },

    stationMessage() {
      if (this.state.stationChanging) return getText('stationsLoading')
      const err = this.state.stationsError
      if (err === ERR.NO_TOKEN) return getText('noTokenHelp')
      if (err === ERR.NO_STATION) return getText('noStationHelp')
      if (err === ERR.AUTH) return getText('authHelp')
      if (err === ERR.BAD_DATA) return getText('noStations')
      if (err === ERR.TIMEOUT) return getText('timeoutHelp')
      if (err) return this.state.stationsErrorText || getText('unreachable')
      if (this.state.stationsLoading) return getText('stationsLoading')
      if (this.state.stations && this.state.stations.length > 0) return ''
      return this.state.stationsAt ? getText('noStations') : getText('stationsLoading')
    },

    selectStation(index) {
      if (this.state.stationChanging) return
      const list = this.visibleStations()
      const station = list[index]
      if (!station) {
        if (index === list.length && this.stationPageCount() > 1) this.nextStationPage()
        return
      }
      const cfg = this.state.config
      if (cfg && station.id === cfg.stationId) return
      const seq = this.state.stationsSeq
      this.state.stationChanging = true
      this.state.stationsError = ''
      this.state.stationsErrorText = ''
      this.armStationsTimeout()
      this.paintStatus()
      this.request({ method: 'SET_STATION', params: { stationId: station.id } })
        .then((data) => {
          if (seq !== this.state.stationsSeq) return
          this.clearStationsTimeout()
          this.state.stationChanging = false
          if (!data || !data.ok) {
            this.state.stationsError = (data && data.error) || ERR.NETWORK
            this.state.stationsErrorText = (data && data.message) || ''
            if (this.state.page === PAGE.STATIONS) this.paintStatus()
            return
          }
          this.state.config = normalizeConfig(data.config)
          this.state.view = null
          this.state.stationsAt = 0
          clearCachedView()
          clearLastReading()
          this.invalidateForecast()
          this.invalidateReading()
          this.paintStatus()
          this.load(true)
        })
        .catch(() => {
          if (seq !== this.state.stationsSeq) return
          this.clearStationsTimeout()
          this.state.stationChanging = false
          this.state.stationsError = ERR.NETWORK
          if (this.state.page === PAGE.STATIONS) this.paintStatus()
        })
    },

    applyResult(data) {
      this.clearRequestTimeout()
      this.state.loading = false
      const params = data || {}
      if (params.config) {
        const before = this.state.config
        const next = normalizeConfig(params.config)
        if (before && before.cardLine !== next.cardLine) saveCardConfig(next.cardLine)
        if (before && before.backgroundAlerts !== next.backgroundAlerts) this.syncBackgroundService(next)
        this.state.config = next
      }
      const prev = readLastReading()
      if (params.ok) {
        // Compared with the reading already stored, before this one replaces it.
        this.state.trends = trendsBetween(prev, params, Date.now())
        const tempTrend = tempTrendBetween(prev, params)
        this.state.view = params
        this.state.error = null
        this.state.stale = false
        const changed = !prev || prev.v !== SNAPSHOT_VERSION ||
          prev.stationId !== params.stationId || prev.units !== params.units ||
          prev.updatedAt !== params.updatedAt
        if (changed) {
          saveLastReading(params, { trend: tempTrend })
          saveCachedView(params)
        }
        this.state.history = recordHistory(params)
        if (isNewLightningAlert(prev, params)) vibrateOnce()
        this.paintView()
        this.paintSupport()
      } else {
        this.state.error = params.error || ERR.NETWORK
        // No arrow on numbers whose predecessor was never seen.
        this.state.trends = {}
        if (params.message) this.state.errorText = params.message
        if (params.stale) {
          this.state.view = params.stale
          this.state.stale = true
          this.paintView()
        }
      }
      this.paintStatus()
      this.scheduleAutoRefresh()
      if (this.pageNeedsForecast(this.state.page)) this.ensureForecast(false)
    },

    paintHeader(described) {
      const w = this.state.widgets
      const v = this.state.view
      if (!w.cond || !v) return
      const d = described || describeHeader(v, this.ctx())
      const cache = this.state.paintCache
      setText(w.title, d.title, cache, 'title')
      setText(w.cond, d.cond, cache, 'cond')
      setProp(w.cond, hmUI.prop.COLOR, this.isStale() ? COLOR_WARN : COLOR_ACCENT, cache, 'condColor')
    },

    paintView() {
      const v = this.state.view
      if (!v) return
      const w = this.state.widgets
      const cache = this.state.paintCache
      const d = describePage(this.state.page, v, this.ctx())
      this.paintHeader(d)
      // Only the widgets this page draws are set; the others keep their old text
      // and stay hidden until their own page is painted.
      pageWidgets(this.state.page).forEach((name) => {
        if (d[name] !== undefined) setText(w[name], d[name], cache, name)
      })
      this.paintHistoryChart(!this.state.statusShown)
    },

    paintHistoryChart(pageVisible) {
      const bars = this.state.historyBars || []
      if (!bars.length) return
      const cache = this.state.paintCache
      const show = pageVisible && this.state.page === PAGE.HISTORY
      if (!show) {
        bars.forEach((bar, i) => setProp(bar, hmUI.prop.VISIBLE, false, cache, 'hist:' + i + ':visible'))
        return
      }
      const summary = historySummary(this.state.history)
      const c = L.historyChart
      bars.forEach((bar, i) => {
        const info = summary.bars[i] || { active: false, fraction: 0 }
        const fraction = info.active ? Math.max(0.18, Math.min(1, info.fraction)) : 0.06
        const h = Math.max(2, Math.round(c.h * fraction))
        const r = historyBar(L, i)
        setProp(bar, hmUI.prop.VISIBLE, true, cache, 'hist:' + i + ':visible')
        setProp(bar, hmUI.prop.X, r.x, cache, 'hist:' + i + ':x')
        setProp(bar, hmUI.prop.Y, r.y + c.h - h, cache, 'hist:' + i + ':y')
        setProp(bar, hmUI.prop.W, r.w, cache, 'hist:' + i + ':w')
        setProp(bar, hmUI.prop.H, h, cache, 'hist:' + i + ':h')
        setProp(bar, hmUI.prop.COLOR, info.active ? COLOR_ACCENT : COLOR_BTN, cache, 'hist:' + i + ':color')
      })
    },

    paintStationButtons(pageVisible) {
      const list = this.visibleStations()
      const pages = this.stationPageCount()
      const pager = pages > 1
      const page = Math.max(0, Math.min(pages - 1, this.state.stationPage || 0))
      const current = this.state.config && this.state.config.stationId
      const cache = this.state.paintCache
      this.state.stationBtns.forEach((btn, i) => {
        const isPager = pager && i === list.length
        const visible = pageVisible && this.state.page === PAGE.STATIONS && (i < list.length || isPager)
        setProp(btn, hmUI.prop.VISIBLE, visible, cache, 'station:' + i + ':visible')
        if (!visible) return
        if (isPager) {
          const arrow = page + 1 < pages ? '\u203a' : '\u21bb'
          setText(btn, getText('moreStations') + '  ' + (page + 1) + '/' + pages + ' ' + arrow, cache, 'station:' + i + ':text')
          return
        }
        const station = list[i]
        setText(btn, (station.id === current ? '\u2713 ' : '') + station.name, cache, 'station:' + i + ':text')
      })
    },

    paintStatus() {
      const w = this.state.widgets
      if (!w.status) return
      const cache = this.state.paintCache
      const hasView = !!this.state.view
      const cfg = this.state.config
      // A setup problem or a rejected token needs the whole screen; a refresh
      // that failed does not, because the last reading is still worth showing.
      const blocking = this.state.error === ERR.NO_STATION ||
        this.state.error === ERR.NO_TOKEN ||
        this.state.error === ERR.AUTH ||
        this.state.error === ERR.BAD_STATION ||
        (cfg && !isConfigured(cfg))
      const keepData = hasView && !blocking
      let message = ''
      let retry = false

      if (!keepData) {
        if (this.state.loading && !hasView) {
          message = getText('fetching')
        } else if (this.state.error === ERR.NO_STATION || (cfg && !isConfigured(cfg))) {
          message = getText('noStationHelp')
        } else if (this.state.error === ERR.NO_TOKEN) {
          message = getText('noTokenHelp')
        } else if (this.state.error === ERR.AUTH) {
          message = getText('authHelp')
          retry = true
        } else if (this.state.error === ERR.BAD_STATION) {
          message = getText('badStationHelp')
        } else if (this.state.error === ERR.BAD_DATA) {
          message = getText('badDataHelp')
          retry = true
        } else if (this.state.error === ERR.TIMEOUT) {
          message = getText('timeoutHelp')
          retry = true
        } else if (this.state.error === ERR.HTTP || this.state.error === ERR.NETWORK) {
          message = this.state.errorText || getText('unreachable')
          retry = true
        } else if (!hasView && !this.state.loading) {
          message = getText('noReading')
          retry = true
        }
      }

      const showStatus = !!message
      this.state.statusShown = showStatus
      setProp(w.status, hmUI.prop.VISIBLE, showStatus, cache, 'statusVisible')
      setText(w.status, message, cache, 'statusText')
      setProp(w.retry, hmUI.prop.VISIBLE, showStatus && retry, cache, 'retryVisible')

      const pageVisible = !showStatus
      PAGE_WIDGETS.forEach((n) => {
        if (w[n]) setProp(w[n], hmUI.prop.VISIBLE, pageVisible && this.namesOnPage(n), cache, n + ':visible')
      })
      setProp(w.cond, hmUI.prop.VISIBLE, hasView, cache, 'condVisible')
      // Until the station's name is known the title is the app's own name, the
      // line the first-run screen shows, never an empty or undefined value.
      setProp(w.title, hmUI.prop.VISIBLE, true, cache, 'titleVisible')
      if (!hasView) setText(w.title, getText('tempest'), cache, 'title')
      this.state.dots.forEach((d, i) => {
        setProp(d, hmUI.prop.COLOR, i === this.state.page ? COLOR_ACCENT : COLOR_BTN, cache, 'dot:' + i + ':color')
        setProp(d, hmUI.prop.VISIBLE, pageVisible, cache, 'dot:' + i + ':visible')
      })
      const controls = ['prev', 'next', 'refresh']
      controls.forEach((n) => {
        if (w[n]) setProp(w[n], hmUI.prop.VISIBLE, pageVisible, cache, n + ':visible')
      })

      // Numbers stay on screen under a failed refresh, so one dim line says why
      // they are the old ones. A lightning alert is more urgent than that line,
      // and the station page uses it for loading or error messages.
      let note = ''
      let noteColor = COLOR_WARN
      if (keepData && this.state.page !== PAGE.SUPPORT) {
        if (this.state.page === PAGE.STATIONS) {
          note = this.stationMessage()
          noteColor = COLOR_DIM
          if (!note && hasLightningAlert(this.state.view)) {
            note = getText('lightningAlert')
            noteColor = COLOR_WARN
          }
        } else if (hasLightningAlert(this.state.view)) {
          note = getText('lightningAlert')
        } else if (this.state.error) {
          note = getText('lastRefreshFailed')
        }
      }
      if (w.note) {
        setProp(w.note, hmUI.prop.VISIBLE, !!note, cache, 'noteVisible')
        if (note) {
          setText(w.note, note, cache, 'noteText')
          setProp(w.note, hmUI.prop.COLOR, noteColor, cache, 'noteColor')
        }
      }
      this.paintStationButtons(pageVisible)
      this.paintHistoryChart(pageVisible)
    },

    paintSupport() {
      const w = this.state.widgets
      if (!w.supBody) return
      // The screen shows exactly the support text and nothing else.
      if (this.state.paintCache.supTitle !== '') {
        setText(w.supTitle, '')
        this.state.paintCache.supTitle = ''
      }
      setText(w.supBody, getText('supportText'), this.state.paintCache, 'supBody')
    },

    namesOnPage(name) {
      return pageWidgets(this.state.page).indexOf(name) !== -1
    },

    showPage(n) {
      this.state.page = ((n % PAGES) + PAGES) % PAGES
      // paintStatus() owns visibility (it knows whether a status message is up)
      // and the dot colours, so a swipe during an error cannot draw over it.
      this.paintStatus()
      if (this.state.view) this.paintView()
      if (this.pageNeedsForecast(this.state.page)) this.ensureForecast(false)
      if (this.state.page === PAGE.STATIONS) this.ensureStations()
    },

    turn(dir) {
      this.showPage(this.state.page + dir)
    }
  })
)
