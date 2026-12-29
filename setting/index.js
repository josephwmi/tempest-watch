import { gettext } from 'i18n'
import {
  CACHE_KEY,
  CARD_LINES,
  DEFAULT_CONFIG,
  FORECAST_CACHE_KEY,
  PENDING_KEY,
  PENDING_RESULT_KEY,
  SETTINGS_KEY,
  STATIONS_REQUEST_KEY,
  STATIONS_RESULT_KEY,
  extractStationId,
  hasToken,
  isConfigured,
  normalizeConfig
} from '../utils/constants'
import { isAnswer, packRequest, parse } from '../utils/pending'
import { isStationsAnswer, packStationsRequest } from '../utils/stations'

// The phone settings runtime (app-settings 1.0.1) binds a Select to a
// settings key. It ignores a plain `value` prop, so the first paint would show
// an empty box. Keep one small scalar key for each Select next to the JSON
// config; the side service still reads only SETTINGS_KEY.
const MIRROR_KEYS = {
  stationId: 'tempestSettingStation',
  units: 'tempestSettingUnits',
  refresh: 'tempestSettingRefresh',
  cardLine: 'tempestSettingCardLine',
  backgroundAlerts: 'tempestSettingBackgroundAlerts'
}

function reloadPage(delay) {
  if (typeof location === 'undefined' || !location || typeof location.reload !== 'function') return
  setTimeout(() => {
    try {
      location.reload()
    } catch (e) {
      // the config is intact even if the reload is blocked
    }
  }, delay)
}

const card = {
  padding: '14px 16px',
  marginBottom: '12px',
  border: '1px solid #e3e7ee',
  borderRadius: '10px',
  backgroundColor: '#ffffff'
}

const hint = {
  fontSize: '12px',
  color: '#7a8494',
  lineHeight: '18px',
  marginTop: '6px'
}

const body = {
  fontSize: '13px',
  color: '#3a4350',
  lineHeight: '19px'
}

// How long a parked check waits for the watch before the button gives up.
const ANSWER_TIMEOUT_MS = 20000
// How often the page looks for a result the watch wrote while it was open.
const POLL_MS = 1000

function readCfg(props) {
  const raw = props.settingsStorage.getItem(SETTINGS_KEY)
  if (!raw) return normalizeConfig({})
  try {
    return normalizeConfig(JSON.parse(raw))
  } catch (e) {
    return normalizeConfig({})
  }
}

function mirrorValues(cfg) {
  return {
    stationId: cfg.stationId,
    units: cfg.units,
    refresh: cfg.autoRefresh ? String(cfg.refreshMinutes) : 'off',
    cardLine: cfg.cardLine,
    backgroundAlerts: cfg.backgroundAlerts ? 'on' : 'off'
  }
}

// Returns how many keys were missing or stale. A reload after that resets the
// runtime's Select widgets, which keep their first value until remounted.
function syncMirrors(props, cfg) {
  const values = mirrorValues(cfg)
  let changed = 0
  for (const name of Object.keys(MIRROR_KEYS)) {
    const key = MIRROR_KEYS[name]
    try {
      if (props.settingsStorage.getItem(key) !== values[name]) {
        props.settingsStorage.setItem(key, values[name])
        changed++
      }
    } catch (e) {
      // the main JSON config still works if a scalar copy cannot be saved
    }
  }
  return changed
}

function storeCfg(props, cfg) {
  props.settingsStorage.setItem(SETTINGS_KEY, JSON.stringify(cfg))
  syncMirrors(props, cfg)
}

function readStorage(props, key) {
  try {
    return parse(props.settingsStorage.getItem(key))
  } catch (e) {
    return null
  }
}

// Rebuilt from scratch every time so the labels and the result line always
// reflect the current state (the settings page re-renders on every change).
function render(page) {
  const props = page.state.props
  const cfg = page.state.cfg
  const testLine = page.state.testResult

  const savedLine = !isConfigured(cfg)
    ? gettext('notSetYet')
    : gettext('savedStation') + ' ' + cfg.stationId + (hasToken(cfg) ? '' : ' ' + gettext('tokenMissing'))

  return View({ style: { padding: '16px', backgroundColor: '#f5f7fa' } }, [
    View({ style: card }, [
      Text({ style: { fontSize: '17px', fontWeight: 'bold', color: '#1a1a1a' } }, [gettext('title')]),
      Text({ style: Object.assign({}, hint, { marginTop: '8px' }) }, [gettext('intro')]),
      View({ style: { marginTop: '10px' } }, [
        TextInput({
          label: gettext('stationId'),
          value: cfg.stationId,
          subStyle: { color: '#1a1a1a', fontSize: '15px' },
          onChange: (val) => {
            page.state.cfg = normalizeConfig(
              Object.assign({}, page.state.cfg, { stationId: extractStationId(val) })
            )
            page.state.notice = ''
            page.state.confirmClear = false
            storeCfg(props, page.state.cfg)
            page.rerender()
          }
        })
      ]),
      View({ style: { marginTop: '8px' } }, [
        TextInput({
          label: gettext('token'),
          // The saved token is never put back into the input. The field shows
          // only what the user is typing now, so a glance at the phone cannot
          // read the saved secret.
          value: page.state.tokenDraft,
          placeholder: hasToken(cfg) ? gettext('tokenPlaceholderSaved') : gettext('tokenPlaceholder'),
          subStyle: { color: '#1a1a1a', fontSize: '15px' },
          onChange: (val) => {
            page.state.tokenDraft = String(val || '')
            page.state.cfg = normalizeConfig(
              Object.assign({}, page.state.cfg, { token: String(val || '').trim() })
            )
            page.state.stations = []
            page.state.stationsNote = ''
            page.state.notice = ''
            page.state.confirmClear = false
            storeCfg(props, page.state.cfg)
            page.rerender()
          }
        })
      ]),
      hasToken(cfg)
        ? Text({ style: hint }, [gettext('tokenHidden')])
        : null,
      Text({ style: hint }, [gettext('whereToFind')]),
      hasToken(cfg)
        ? View({ style: { marginTop: '8px' } }, [
            Button({
              label: gettext('clearToken'),
              style: {
                fontSize: '13px',
                borderRadius: '20px',
                background: '#eef2f7',
                color: '#3a4350',
                width: '100%'
              },
              onClick: () => page.clearToken()
            })
          ])
        : null,
      // A token can read more than one station, so offer the list instead of
      // asking the user to find an ID on the website.
      View({ style: { marginTop: '12px' } }, [
        Button({
          label: gettext('listStations'),
          style: {
            fontSize: '14px',
            borderRadius: '22px',
            background: '#0d7ea8',
            color: 'white',
            width: '100%'
          },
          onClick: () => page.loadStations()
        })
      ]),
      page.state.stations.length > 0
        ? View({ style: { marginTop: '10px' } }, [
            Select({
              label: gettext('pickStation'),
              value: cfg.stationId,
              settingsKey: MIRROR_KEYS.stationId,
              options: page.state.stations.map((station) => ({
                name: station.name,
                value: station.id
              })),
              onChange: (val) => {
                page.state.cfg = normalizeConfig(
                  Object.assign({}, page.state.cfg, { stationId: extractStationId(val) })
                )
                page.state.notice = ''
                page.state.confirmClear = false
                storeCfg(props, page.state.cfg)
                page.rerender()
              }
            })
          ])
        : null,
      page.state.stationsNote ? Text({ style: hint }, [page.state.stationsNote]) : null
    ]),
    View({ style: card }, [
      Select({
        label: gettext('units'),
        value: cfg.units,
        settingsKey: MIRROR_KEYS.units,
        options: [
          { name: gettext('unitsImperial'), value: 'imperial' },
          { name: gettext('unitsMetric'), value: 'metric' }
        ],
        onChange: (val) => {
          page.state.cfg = normalizeConfig(Object.assign({}, page.state.cfg, { units: val }))
          page.state.notice = ''
          page.state.confirmClear = false
          storeCfg(props, page.state.cfg)
          page.rerender()
        }
      }),
      View({ style: { marginTop: '10px' } }, [
        Select({
          label: gettext('autoRefresh'),
          value: cfg.autoRefresh ? String(cfg.refreshMinutes) : 'off',
          settingsKey: MIRROR_KEYS.refresh,
          options: [
            { name: gettext('autoOff'), value: 'off' },
            { name: gettext('auto1'), value: '1' },
            { name: gettext('auto5'), value: '5' },
            { name: gettext('auto15'), value: '15' },
            { name: gettext('auto30'), value: '30' }
          ],
          onChange: (val) => {
            const off = val === 'off'
            page.state.cfg = normalizeConfig(
              Object.assign({}, page.state.cfg, off
                ? { autoRefresh: false }
                : { autoRefresh: true, refreshMinutes: Number(val) })
            )
            page.state.notice = ''
            page.state.confirmClear = false
            storeCfg(props, page.state.cfg)
            page.rerender()
          }
        })
      ]),
      Text({ style: hint }, [gettext('autoHint')]),
      View({ style: { marginTop: '10px' } }, [
        Select({
          label: gettext('cardLine'),
          value: CARD_LINES.indexOf(cfg.cardLine) !== -1 ? cfg.cardLine : 'feels',
          settingsKey: MIRROR_KEYS.cardLine,
          options: [
            { name: gettext('cardFeels'), value: 'feels' },
            { name: gettext('cardRain'), value: 'rain' },
            { name: gettext('cardWind'), value: 'wind' },
            { name: gettext('cardTrend'), value: 'trend' }
          ],
          onChange: (val) => {
            page.state.cfg = normalizeConfig(Object.assign({}, page.state.cfg, { cardLine: val }))
            page.state.notice = ''
            page.state.confirmClear = false
            storeCfg(props, page.state.cfg)
            page.rerender()
          }
        })
      ]),
      Text({ style: hint }, [gettext('cardHint')])
    ]),
    View({ style: card }, [
      Select({
        label: gettext('backgroundAlerts'),
        value: cfg.backgroundAlerts ? 'on' : 'off',
        settingsKey: MIRROR_KEYS.backgroundAlerts,
        options: [
          { name: gettext('bgOff'), value: 'off' },
          { name: gettext('bgOn'), value: 'on' }
        ],
        onChange: (val) => {
          page.state.cfg = normalizeConfig(
            Object.assign({}, page.state.cfg, { backgroundAlerts: val === 'on' })
          )
          page.state.notice = ''
          page.state.confirmClear = false
          storeCfg(props, page.state.cfg)
          page.rerender()
        }
      }),
      Text({ style: hint }, [gettext('bgHint')])
    ]),
    View({ style: card }, [
      Text({ style: body }, [savedLine]),
      View({ style: { marginTop: '10px' } }, [
        Button({
          label: page.state.testing ? gettext('checkingShort') : gettext('test'),
          style: {
            fontSize: '14px',
            borderRadius: '22px',
            background: page.state.testing ? '#9fb3c8' : '#0d7ea8',
            color: 'white',
            width: '100%'
          },
          onClick: () => page.testConnection()
        })
      ]),
      testLine
        ? Text(
            {
              style: Object.assign({}, hint, {
                color: page.state.testOk ? '#2f6f4f' : '#8a3b2f',
                fontSize: '13px',
                marginTop: '10px'
              })
            },
            [testLine]
          )
        : null,
      page.state.notice ? Text({ style: hint }, [page.state.notice]) : null,
      View({ style: { marginTop: '10px' } }, [
        Button({
          label: page.state.confirmClear ? gettext('confirmClear') : gettext('clearData'),
          style: {
            fontSize: '13px',
            borderRadius: '20px',
            background: page.state.confirmClear ? '#8a3b2f' : '#eef2f7',
            color: page.state.confirmClear ? 'white' : '#3a4350',
            width: '100%'
          },
          onClick: () => page.clearData()
        })
      ]),
      Text({ style: hint }, [gettext('clearHint')])
    ]),
    View({ style: card }, [
      Text({ style: body }, [gettext('howToRead')]),
      Text({ style: hint }, [gettext('swipeHint')])
    ])
  ])
}

AppSettingsPage({
  state: {
    props: null,
    cfg: DEFAULT_CONFIG,
    testing: false,
    testOk: false,
    testResult: '',
    requestAt: 0,
    stations: [],
    stationsAt: 0,
    stationsNote: '',
    tokenDraft: '',
    notice: '',
    confirmClear: false,
    watchTimer: null,
    pollTimer: null
  },

    // Remove the token without touching the station ID, units or caches. The
    // field is blank again, so a typed draft cannot put the old token back.
    clearToken() {
      if (!this.state.props) return
      this.state.cfg = normalizeConfig(Object.assign({}, this.state.cfg, { token: '' }))
      this.state.tokenDraft = ''
      this.state.testResult = ''
      this.state.testOk = false
      this.state.notice = gettext('tokenCleared')
      this.state.stations = []
      this.state.stationsNote = ''
      storeCfg(this.state.props, this.state.cfg)
      this.rerender()
    },

    // Two taps: clear everything this page stores, plus the phone-side caches,
    // so a lost or shared phone can be reset without hunting for each key.
    clearData() {
      if (!this.state.props) return
      if (!this.state.confirmClear) {
        this.state.confirmClear = true
        this.state.notice = ''
        this.rerender()
        return
      }
      this.state.cfg = normalizeConfig({})
      this.state.tokenDraft = ''
      this.state.confirmClear = false
      this.state.testing = false
      this.state.testOk = false
      this.state.testResult = ''
      this.state.stations = []
      this.state.stationsAt = 0
      this.state.stationsNote = ''
      this.state.notice = gettext('clearedData')
      this.clearWatchTimer()
      this.stopPolling()
      storeCfg(this.state.props, this.state.cfg)
      for (const key of [
        CACHE_KEY, FORECAST_CACHE_KEY, PENDING_KEY, PENDING_RESULT_KEY,
        STATIONS_REQUEST_KEY, STATIONS_RESULT_KEY
      ]) {
        try {
          this.state.props.settingsStorage.removeItem(key)
        } catch (e) {
          // keep clearing the remaining keys
        }
      }
      this.startPolling()
      this.rerender()
      // Select widgets keep their old value when the config changes under
      // them. Reload once so every choice shows the reset default again.
      reloadPage(250)
    },

  rerender() {
    if (!this.state.props || !this.state.props.rerender) return
    this.state.props.rerender()
  },

  clearWatchTimer() {
    if (this.state.watchTimer && typeof clearTimeout === 'function') clearTimeout(this.state.watchTimer)
    this.state.watchTimer = null
  },

  // Give up after a while instead of leaving the line on "checking" for ever.
  armTimeout() {
    this.clearWatchTimer()
    if (typeof setTimeout !== 'function') return
    this.state.watchTimer = setTimeout(() => {
      this.state.watchTimer = null
      if (!this.state.testing) return
      this.state.testing = false
      this.state.testOk = false
      this.state.testResult = gettext('errNoAnswer')
      this.rerender()
    }, ANSWER_TIMEOUT_MS)
  },

  // The answer lives under its own key, so reading it can never destroy the
  // request the watch has not collected yet.
  clearAnswer() {
    try {
      this.state.props.settingsStorage.setItem(PENDING_RESULT_KEY, '')
    } catch (e) {
      // storage refused: the freshness check in readAnswer still protects us
    }
  },

  finish(result) {
    this.clearWatchTimer()
    this.clearAnswer()
    this.stopPolling()
    this.state.testing = false
    this.state.testOk = !!(result && result.ok)
    this.state.testResult = (result && result.message) || ''
    this.rerender()
  },

  readAnswer() {
    if (!this.state.props) return
    const answer = readStorage(this.state.props, PENDING_RESULT_KEY)
    if (!isAnswer(answer)) return
    // An answer written before this attempt was started belongs to an older one.
    if (this.state.requestAt && answer.at < this.state.requestAt) return
    this.finish(answer.result)
  },

  stopPolling() {
    if (this.state.pollTimer && typeof clearInterval === 'function') clearInterval(this.state.pollTimer)
    this.state.pollTimer = null
  },

  startPolling() {
    if (typeof setInterval !== 'function') return
    this.stopPolling()
    this.state.pollTimer = setInterval(() => {
      this.readAnswer()
      this.readStations()
    }, POLL_MS)
  },

  // A quick check of the station, run on the phone by the side service.
  testConnection() {
    const cfg = this.state.cfg
    if (!isConfigured(cfg)) {
      this.state.testOk = false
      this.state.testResult = gettext('enterIdFirst')
      this.rerender()
      return
    }
    if (!hasToken(cfg)) {
      this.state.testOk = false
      this.state.testResult = gettext('enterTokenFirst')
      this.rerender()
      return
    }

    // The settings page cannot rely on HTTP of its own, and the channel to the
    // side service is not always there. So the check is written as a one-off
    // request that the watch app collects: open the app on the watch while this
    // line is showing, and the result comes back here within a few seconds.
    storeCfg(this.state.props, cfg)
    const request = packRequest(cfg.stationId, cfg.token)
    this.state.requestAt = request.at
    this.clearAnswer()
    try {
      this.state.props.settingsStorage.setItem(PENDING_KEY, JSON.stringify(request))
    } catch (e) {
      // if this fails the direct channel below is the only way left
    }

    this.state.testing = true
    this.state.testOk = false
    this.state.testResult = gettext('checkingOnWatch')
    this.rerender()

    this.armTimeout()
    this.startPolling()

    // Best effort: if the channel does exist, ask straight away.
    try {
      if (this.state.props && this.state.props.messageBuilder) {
        this.state.props.messageBuilder
          .call({
            method: 'TEST_CONNECTION',
            params: { stationId: extractStationId(cfg.stationId), token: cfg.token }
          })
          .then((res) => {
            const r = (res && res.result) || {}
            if (!r.message) return
            this.finish(r)
          })
          .catch(() => {})
      }
    } catch (e) {
      // No channel on this Zepp app version; the watch route above still works.
    }
  },

  // Ask the side service for the stations this token can read. Same two routes
  // as the connection test: the direct channel when it exists, and a request
  // parked in storage that the watch app answers on its next open.
  loadStations() {
    if (!this.state.props) return
    if (!hasToken(this.state.cfg)) {
      this.state.stationsNote = gettext('enterTokenFirst')
      this.rerender()
      return
    }

    const request = packStationsRequest()
    this.state.stationsAt = request.at
    this.state.stationsNote = gettext('stationsAsking')
    try {
      this.state.props.settingsStorage.setItem(STATIONS_REQUEST_KEY, JSON.stringify(request))
      this.state.props.settingsStorage.setItem(STATIONS_RESULT_KEY, '')
    } catch (e) {
      // if this fails the direct channel below is the only way left
    }
    this.rerender()

    try {
      if (this.state.props.messageBuilder) {
        this.state.props.messageBuilder
          .call({ method: 'LIST_STATIONS', params: {} })
          .then((res) => {
            const r = (res && res.result) || {}
            if (r.ok && Array.isArray(r.stations)) {
              this.showStations(r.stations)
            } else if (r.message) {
              this.state.stationsNote = r.message
              this.rerender()
            }
          })
          .catch(() => {})
      }
    } catch (e) {
      // No channel on this Zepp app version; the watch route above still works.
    }
  },

  showStations(stations) {
    this.state.stations = stations
    this.state.stationsNote = stations.length === 1
      ? gettext('oneStation')
      : gettext('pickStationHint')
    this.rerender()
  },

  // A list the watch fetched while this page was waiting.
  readStations() {
    if (!this.state.props) return
    const answer = readStorage(this.state.props, STATIONS_RESULT_KEY)
    if (!isStationsAnswer(answer)) return
    if (this.state.stationsAt && answer.at < this.state.stationsAt) return
    try {
      this.state.props.settingsStorage.setItem(STATIONS_RESULT_KEY, '')
    } catch (e) {
      // the freshness check above still prevents a repeat
    }
    this.showStations(answer.stations)
  },

  // Fired when the side service pushes a fresh result for the watch.
  onMessage(msg) {
    if (msg && msg.method === 'TEST_RESULT') this.finish(msg.params)
  },

  // Leaving the settings page must take the one-second poll with it: there is no
  // result left to wait for once the page is gone.
  onDestroy() {
    this.stopPolling()
    this.clearWatchTimer()
  },

  build(props) {
    this.state.props = props
    this.state.cfg = readCfg(props)
    // Upgrade configs saved before the scalar Select keys existed. Reload once
    // so the selects show the values instead of an empty first paint.
    const filled = syncMirrors(props, this.state.cfg)
    if (filled > 0 && !this.mirrorReload) {
      this.mirrorReload = true
      reloadPage(150)
    }
    // The settings app runs build() again on every storage change and on every
    // rerender. Keep the token draft, notice and the two-tap confirm flag in
    // state so a rebuild does not wipe them mid-action.
    // A result the watch app collected while the settings page was closed.
    this.readAnswer()
    this.readStations()
    this.startPolling()
    return render(this)
  }
})
