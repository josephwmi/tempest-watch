import * as hmUI from '@zos/ui'
import { log as Logger } from '@zos/utils'
import { BasePage } from '@zeppos/zml/base-page'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { onGesture, offGesture, GESTURE_LEFT, GESTURE_RIGHT } from '@zos/interaction'
import { gettext } from 'i18n'

import { AUTO_REFRESH_MS, ERR, isConfigured, normalizeConfig } from '../utils/constants'

import { PAGE, PAGES, describePage, pageWidgets, PAGE_WIDGETS } from './content'
import { computeLayout, dotX } from './metrics'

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
// A reading older than this is labelled stale even when nothing failed: Tempest
// reports about once a minute, so this much silence means something is wrong.
const STALE_AFTER_S = 15 * 60

function label(opts) {
  return hmUI.createWidget(hmUI.widget.TEXT, Object.assign({
    color: COLOR_TEXT,
    align_h: hmUI.align.CENTER_H,
    align_v: hmUI.align.CENTER_V,
    text_style: hmUI.text_style.NONE
  }, opts))
}

function setText(widget, text) {
  if (!widget) return
  const value = text === null || text === undefined ? '--' : String(text)
  widget.setProperty(hmUI.prop.TEXT, value)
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
      config: null,
      error: null,
      errorText: '',
      loading: false,
      page: 0,
      widgets: {},
      dots: [],
      stale: false,
      ageTimer: null,
      refreshTimer: null
    },

    onInit() {
      logger.log('page onInit')
      this.request({ method: 'GET_CONFIG', params: {} })
        .then((data) => {
          this.state.config = normalizeConfig(data && data.config)
          this.paintStatus()
          if (isConfigured(this.state.config)) this.load(false)
          this.collectPendingTest()
        })
        .catch(() => {
          this.state.config = normalizeConfig({})
          this.paintStatus()
        })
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

    onResume() {
      // Come back from the Zepp app with a station ID filled in, or just reopen.
      if (this.state.config && isConfigured(this.state.config)) this.load(false)
      this.startTimers()
    },

    onPause() {
      // Nothing to refresh while the app is in the background.
      this.stopTimers()
    },

    onDestroy() {
      this.stopTimers()
      try {
        offGesture()
      } catch (e) {
        // the runtime may already have torn the listener down
      }
    },

    build() {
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

      // Page 1 (temperature) has its own taller slot; pages 2-5 share three rows:
      // a big number, an accent line, a dim line.
      w.temp = text(L.temp)
      w.feels = text(L.feels, { color: COLOR_DIM })
      w.big = text(L.big)
      w.mid = text(L.mid, { color: COLOR_ACCENT })
      w.small = text(L.small, { color: COLOR_DIM })

      // Status block: shown when there is no reading to show.
      w.status = text(L.status, { color: COLOR_TEXT, text_style: hmUI.text_style.WRAP })

      const B = L.buttons
      w.prev = makeButton('\u2039', B.prev, B.font, () => this.turn(-1))
      w.refresh = makeButton('\u21bb', B.refresh, B.font, () => this.load(true))
      w.next = makeButton('\u203a', B.next, B.font, () => this.turn(1))

      // Last page (support): a thank-you, nothing to buy and nothing gated.
      w.supTitle = text(L.supTitle, { color: COLOR_TEXT })
      w.supBody = text(L.supBody, { color: COLOR_DIM, text_style: hmUI.text_style.WRAP })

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
        text: gettext('retry'),
        text_size: L.retry.font,
        color: 0x000000,
        normal_color: COLOR_ACCENT,
        press_color: 0x26a69a,
        click_func: () => this.load(true)
      })

      this.bindGestures()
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

    // The age line and the auto refresh both only run while the page is visible.
    startTimers() {
      this.stopTimers()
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
      }, AUTO_REFRESH_MS)
    },

    refreshAge() {
      if (!this.state.view) return
      this.paintHeader()
    },

    // Everything describePage() needs, including a fresh clock. The badge shows
    // when the last fetch failed, and turns itself on as a reading goes stale.
    ctx() {
      const v = this.state.view
      const tooOld = !!(v && v.updatedAt && Date.now() / 1000 - v.updatedAt > STALE_AFTER_S)
      return {
        t: gettext,
        nowMs: Date.now(),
        stale: this.state.stale || tooOld,
        forecast: this.state.forecast
      }
    },

    onCall(req) {
      const params = (req && req.params) || {}
      if (params.config) {
        this.state.config = normalizeConfig(params.config)
        this.paintStatus()
        this.scheduleAutoRefresh()
      }
      if (params.ok !== undefined) this.applyResult(params)
    },

    load(force) {
      if (this.state.loading) return
      this.state.loading = true
      this.state.error = null
      this.state.errorText = ''
      this.paintStatus()
      this.request({ method: 'GET_WEATHER', params: { force: !!force } })
        .then((data) => {
          this.applyResult(data)
          this.loadForecast(force)
        })
        .catch(() => {
          this.state.loading = false
          this.state.error = ERR.NETWORK
          this.paintStatus()
          this.scheduleAutoRefresh()
        })
    },

    // The forecast is a second, slower request: the reading shows as soon as it
    // arrives, and the forecast page fills in when its own answer lands.
    loadForecast(force) {
      this.request({ method: 'FETCH_FORECAST', params: { force: !!force } })
        .then((data) => this.applyForecast(data))
        .catch(() => {})
    },

    applyForecast(data) {
      const params = data || {}
      if (params.config) this.state.config = normalizeConfig(params.config)
      if (params.ok && Array.isArray(params.days)) {
        this.state.forecast = params
      } else if (params.stale && Array.isArray(params.stale.days)) {
        this.state.forecast = params.stale
      }
      if (this.state.page === PAGE.FORECAST && this.state.view) this.paintView()
    },

    applyResult(data) {
      this.state.loading = false
      const params = data || {}
      if (params.config) this.state.config = normalizeConfig(params.config)
      if (params.ok) {
        this.state.view = params
        this.state.error = null
        this.state.stale = false
        this.paintView()
        this.paintSupport()
      } else {
        this.state.error = params.error || ERR.NETWORK
        if (params.message) this.state.errorText = params.message
        if (params.stale) {
          this.state.view = params.stale
          this.state.stale = true
          this.paintView()
        }
      }
      this.paintStatus()
      this.scheduleAutoRefresh()
    },

    paintHeader() {
      const w = this.state.widgets
      const v = this.state.view
      if (!w.cond || !v) return
      const d = describePage(this.state.page, v, this.ctx())
      setText(w.title, d.title)
      setText(w.cond, d.cond)
      w.cond.setProperty(hmUI.prop.COLOR, this.state.stale ? COLOR_WARN : COLOR_ACCENT)
    },

    paintView() {
      const v = this.state.view
      if (!v) return
      const w = this.state.widgets
      const d = describePage(this.state.page, v, this.ctx())

      this.paintHeader()
      // Only the fields this page draws are set; the others keep their old text
      // and stay hidden until their own page is painted.
      const fields = ['temp', 'feels', 'big', 'mid', 'small']
      fields.forEach((name) => {
        if (d[name] !== undefined) setText(w[name], d[name])
      })
    },

    paintStatus() {
      const w = this.state.widgets
      if (!w.status) return
      const hasView = !!this.state.view
      const cfg = this.state.config
      let message = ''
      let retry = false

      if (this.state.loading && !hasView) {
        message = gettext('fetching')
      } else if (this.state.error === ERR.NO_STATION || (cfg && !isConfigured(cfg))) {
        message = gettext('noStationHelp')
      } else if (this.state.error === ERR.NO_TOKEN) {
        message = gettext('noTokenHelp')
      } else if (this.state.error === ERR.AUTH) {
        message = gettext('authHelp')
        retry = true
      } else if (this.state.error === ERR.BAD_STATION) {
        message = gettext('badStationHelp')
      } else if (this.state.error === ERR.BAD_DATA) {
        message = gettext('badDataHelp')
        retry = true
      } else if (this.state.error === ERR.TIMEOUT) {
        message = gettext('timeoutHelp')
        retry = true
      } else if (this.state.error === ERR.HTTP || this.state.error === ERR.NETWORK) {
        message = this.state.errorText || gettext('unreachable')
        retry = true
      } else if (!hasView && !this.state.loading) {
        message = gettext('noReading')
        retry = true
      }

      const showStatus = !!message
      w.status.setProperty(hmUI.prop.VISIBLE, showStatus)
      w.status.setProperty(hmUI.prop.TEXT, message)
      w.retry.setProperty(hmUI.prop.VISIBLE, showStatus && retry)

      const pageVisible = !showStatus
      PAGE_WIDGETS.forEach((n) => {
        if (w[n]) w[n].setProperty(hmUI.prop.VISIBLE, pageVisible && this.namesOnPage(n))
      })
      w.cond.setProperty(hmUI.prop.VISIBLE, hasView)
      w.title.setProperty(hmUI.prop.VISIBLE, true)
      this.state.dots.forEach((d, i) => {
        d.setProperty(hmUI.prop.COLOR, i === this.state.page ? COLOR_ACCENT : COLOR_BTN)
        d.setProperty(hmUI.prop.VISIBLE, pageVisible)
      })
      const controls = ['prev', 'next', 'refresh']
      controls.forEach((n) => {
        if (w[n]) w[n].setProperty(hmUI.prop.VISIBLE, pageVisible)
      })
    },

    paintSupport() {
      const w = this.state.widgets
      if (!w.supBody) return
      // The screen shows exactly the support text and nothing else.
      setText(w.supTitle, '')
      setText(w.supBody, gettext('supportText'))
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
    },

    turn(dir) {
      this.showPage(this.state.page + dir)
    }
  })
)
