// Shortcut card: the last reading, on the negative screen, one tap from the app.
//
// A card has no connection of its own, so it draws the snapshot page/index.js
// stores after every successful update. Only taps are delivered to a card, and a
// tap here opens the app.
import { createWidget, widget, prop, align, text_style, getAppWidgetSize } from '@zos/ui'
import { push } from '@zos/router'
import { getText } from '@zos/i18n'
import { log as Logger } from '@zos/utils'

import { readLastReading, readCardConfig } from '../utils/watchstore'
import { readingLines } from '../utils/lastreading'

const logger = Logger.getLogger('tempest-card')

const COLOR_BG = 0x000000
const COLOR_TEXT = 0xffffff
const COLOR_DIM = 0x8a94a6
const COLOR_WARN = 0xffb74d

AppWidget({
  state: { big: null, feels: null, small: null },

  onInit() {
    logger.log('card onInit')
  },

  build() {
    try {
      // Card coordinates are relative to its own top-left corner.
      const size = getAppWidgetSize()
      const w = size.w
      const h = size.h

      createWidget(widget.FILL_RECT, { x: 0, y: 0, w: w, h: h, color: COLOR_BG })
      // The card itself is the button: no text, just the tap target.
      createWidget(widget.BUTTON, {
        x: 0,
        y: 0,
        w: w,
        h: h,
        text: '',
        normal_color: COLOR_BG,
        press_color: 0x1b2430,
        click_func: () => this.openApp()
      })

      this.state.big = createWidget(widget.TEXT, {
        x: 0,
        y: Math.round(h * 0.12),
        w: w,
        h: Math.round(h * 0.32),
        color: COLOR_TEXT,
        text_size: Math.max(22, Math.round(h * 0.30)),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.NONE,
        text: '--'
      })
      this.state.feels = createWidget(widget.TEXT, {
        x: 0,
        y: Math.round(h * 0.44),
        w: w,
        h: Math.round(h * 0.16),
        color: COLOR_DIM,
        text_size: Math.max(11, Math.round(h * 0.12)),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.NONE,
        text: ''
      })
      this.state.small = createWidget(widget.TEXT, {
        x: 0,
        y: Math.round(h * 0.60),
        w: w,
        h: Math.round(h * 0.16),
        color: COLOR_DIM,
        text_size: Math.max(11, Math.round(h * 0.11)),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.NONE,
        text: ''
      })
      this.refresh()
    } catch (e) {
      logger.log('card build failed: ' + e)
    }
  },

  onResume() {
    this.refresh()
  },

  refresh() {
    try {
      const cardConfig = readCardConfig()
      const lines = readingLines(readLastReading(), Date.now(), undefined, {
        t: getText,
        cardLine: cardConfig && cardConfig.cardLine
      })
      if (this.state.big) this.state.big.setProperty(prop.TEXT, lines.big)
      if (this.state.feels) this.state.feels.setProperty(prop.TEXT, lines.feels)
      if (!this.state.small) return
      this.state.small.setProperty(prop.TEXT, lines.small)
      this.state.small.setProperty(prop.COLOR, lines.stale ? COLOR_WARN : COLOR_DIM)
    } catch (e) {
      logger.log('card refresh failed: ' + e)
    }
  },

  openApp() {
    try {
      push({ url: 'page/index' })
    } catch (e) {
      logger.log('card tap failed: ' + e)
    }
  },

  onPause() {},

  onDestroy() {}
})
