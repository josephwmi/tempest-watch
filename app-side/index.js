import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import {
  API_HOST,
  CACHE_KEY,
  CACHE_TTL_MS,
  ERR,
  FORECAST_CACHE_KEY,
  FORECAST_TTL_MS,
  FORECAST_URL,
  PENDING_KEY,
  PENDING_RESULT_KEY,
  SETTINGS_KEY,
  extractStationId,
  hasToken,
  isConfigured,
  normalizeConfig
} from '../utils/constants'
import { toForecastViewModel, toViewModel } from '../utils/format'
import { packAnswer, parse, isRequest } from '../utils/pending'

function readConfig() {
  const raw = settingsLib.getItem(SETTINGS_KEY)
  if (!raw) return normalizeConfig({})
  try {
    return normalizeConfig(JSON.parse(raw))
  } catch (e) {
    return normalizeConfig({})
  }
}

function readStore(key) {
  const raw = settingsLib.getItem(key)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch (e) {
    return null
  }
}

function writeStore(key, payload) {
  try {
    settingsLib.setItem(key, JSON.stringify(payload))
  } catch (e) {
    // cache is best effort
  }
}

function removeStore(key) {
  try {
    settingsLib.removeItem(key)
  } catch (e) {
    // nothing else to do
  }
}

function buildObservationUrl(cfg) {
  const id = encodeURIComponent(extractStationId(cfg.stationId))
  // WeatherFlow requires a token on every request; it accepts ?token=... or a
  // Bearer header. Use the query form because it is what their own examples show.
  return API_HOST + id + '?token=' + encodeURIComponent(cfg.token)
}

function buildForecastUrl(cfg) {
  const id = encodeURIComponent(extractStationId(cfg.stationId))
  return FORECAST_URL + '?station_id=' + id + '&token=' + encodeURIComponent(cfg.token)
}

// Shared response handling: HTTP status and Tempest's own status_code both
// become one of our error codes.
function readResponse(response, cfg) {
  const status = response && response.status
  let body = response && response.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch (e) {
      body = null
    }
  }
  if (status === 401 || status === 403) {
    return { ok: false, error: ERR.AUTH, message: 'Tempest rejected the access token' }
  }
  if (status === 404) {
    return { ok: false, error: ERR.BAD_STATION, message: 'Station ' + cfg.stationId + ' not found' }
  }
  if (status && status >= 400) {
    return { ok: false, error: ERR.HTTP, message: 'Tempest returned HTTP ' + status }
  }
  const apiStatus = body && body.status && body.status.status_code
  if (apiStatus && apiStatus !== 0) {
    return {
      ok: false,
      error: apiStatus === 401 ? ERR.AUTH : ERR.HTTP,
      message: (body.status && body.status.status_message) || 'Tempest API error'
    }
  }
  if (!body) {
    return { ok: false, error: ERR.BAD_DATA, message: 'Tempest returned an empty body' }
  }
  return { ok: true, payload: body }
}

function failedRequest(error) {
  const msg = (error && (error.message || error.toString())) || 'unknown'
  // A request that timed out is a different problem from no connection at all:
  // the watch says so instead of blaming the phone's signal.
  if (/timeout|timed out/i.test(msg)) {
    return { ok: false, error: ERR.TIMEOUT, message: 'Tempest did not answer in time' }
  }
  return { ok: false, error: ERR.NETWORK, message: 'No connection to Tempest' }
}

// Zepp's fetch understands url, method, headers and body only: its own `timeout`
// option is ignored, so the deadline is enforced here or the watch waits for ever.
const REQUEST_TIMEOUT_MS = 12000

function requestJson(url, cfg) {
  return new Promise(function (resolve) {
    let settled = false
    let timer = null
    function finish(result) {
      if (settled) return
      settled = true
      if (timer && typeof clearTimeout === 'function') clearTimeout(timer)
      resolve(result)
    }
    if (typeof setTimeout === 'function') {
      timer = setTimeout(function () {
        finish({ ok: false, error: ERR.TIMEOUT, message: 'Tempest did not answer in time' })
      }, REQUEST_TIMEOUT_MS)
    }
    fetch({
      url: url,
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
      .then(function (response) {
        finish(readResponse(response, cfg))
      })
      .catch(function (error) {
        finish(failedRequest(error))
      })
  })
}

// One call to Tempest, mapped to { ok: true, payload } or { ok: false, error, message }.
function fetchObservation(cfg) {
  return requestJson(buildObservationUrl(cfg), cfg).then(function (result) {
    if (!result.ok) return result
    const body = result.payload
    if (!Array.isArray(body.obs) || body.obs.length === 0) {
      return { ok: false, error: ERR.BAD_DATA, message: 'No observations in response' }
    }
    return result
  })
}

function fetchForecast(cfg) {
  return requestJson(buildForecastUrl(cfg), cfg)
}

function getWeather(res, force) {
  const cfg = readConfig()
  if (!isConfigured(cfg)) {
    res(null, {
      ok: false,
      error: ERR.NO_STATION,
      message: 'Set your Tempest station ID in the Zepp app',
      config: cfg
    })
    return
  }
  if (!hasToken(cfg)) {
    res(null, {
      ok: false,
      error: ERR.NO_TOKEN,
      message: 'Set your Tempest access token in the Zepp app',
      config: cfg
    })
    return
  }
  const cache = readStore(CACHE_KEY)
  const fresh = cache && cache.stationId === cfg.stationId &&
    Date.now() - (cache.fetchedAt || 0) < CACHE_TTL_MS
  if (!force && fresh) {
    res(null, Object.assign({ ok: true, cached: true, config: cfg }, cache.view))
    return
  }
  fetchObservation(cfg).then(function (result) {
    if (!result.ok) {
      // Keep showing the last good reading rather than an empty screen.
      const stale = cache && cache.stationId === cfg.stationId ? cache.view : null
      res(null, {
        ok: false,
        error: result.error,
        message: result.message,
        config: cfg,
        stale: stale
      })
      return
    }
    const view = toViewModel(result.payload, cfg)
    if (!view) {
      res(null, { ok: false, error: ERR.BAD_DATA, message: 'Could not read the observation', config: cfg })
      return
    }
    writeStore(CACHE_KEY, { stationId: cfg.stationId, fetchedAt: Date.now(), view: view })
    res(null, Object.assign({ ok: true, config: cfg }, view))
  })
}

// The daily forecast the watch's last page shows. Cached far longer than the
// reading: Tempest refreshes it a few times an hour at most.
function getForecast(res, force) {
  const cfg = readConfig()
  if (!isConfigured(cfg)) {
    res(null, { ok: false, error: ERR.NO_STATION, message: 'Set your Tempest station ID in the Zepp app', config: cfg })
    return
  }
  if (!hasToken(cfg)) {
    res(null, { ok: false, error: ERR.NO_TOKEN, message: 'Set your Tempest access token in the Zepp app', config: cfg })
    return
  }
  const cache = readStore(FORECAST_CACHE_KEY)
  const fresh = cache && cache.stationId === cfg.stationId &&
    Date.now() - (cache.fetchedAt || 0) < FORECAST_TTL_MS
  if (!force && fresh) {
    res(null, Object.assign({ ok: true, cached: true, config: cfg }, cache.view))
    return
  }
  fetchForecast(cfg).then(function (result) {
    if (!result.ok) {
      const stale = cache && cache.stationId === cfg.stationId ? cache.view : null
      res(null, { ok: false, error: result.error, message: result.message, config: cfg, stale: stale })
      return
    }
    const view = toForecastViewModel(result.payload, cfg)
    if (!view) {
      res(null, { ok: false, error: ERR.BAD_DATA, message: 'No daily forecast in the response', config: cfg })
      return
    }
    writeStore(FORECAST_CACHE_KEY, { stationId: cfg.stationId, fetchedAt: Date.now(), view: view })
    res(null, Object.assign({ ok: true, config: cfg }, view))
  })
}

// The settings page asks for a check; this is the only place on the phone that
// does HTTP, so the test uses exactly the code path the watch uses.
function testConnection(res, params) {
  const cfg = normalizeConfig({
    stationId: params && params.stationId,
    token: params && params.token
  })
  if (!isConfigured(cfg)) {
    res(null, { ok: false, error: ERR.NO_STATION, message: 'Enter a station ID first.' })
    return
  }
  if (!hasToken(cfg)) {
    res(null, {
      ok: false,
      error: ERR.NO_TOKEN,
      message: 'Enter your personal access token. Tempest needs it for every request.'
    })
    return
  }
  fetchObservation(cfg).then(function (result) {
    if (!result.ok) {
      res(null, { ok: false, error: result.error, message: result.message })
      return
    }
    const view = toViewModel(result.payload, cfg)
    if (!view) {
      res(null, { ok: false, error: ERR.BAD_DATA, message: 'The station answered but the reading was empty.' })
      return
    }
    const t = view.temp === null ? '--' : Math.round(view.temp) + view.tempUnit
    res(null, {
      ok: true,
      stationName: view.stationName || cfg.stationId,
      message:
        'Connected: ' + (view.stationName || cfg.stationId) + ' \u2014 ' + t + ', ' +
        (view.humidity === null ? '--' : view.humidity + '% RH')
    })
  })
}

// The settings page cannot always reach this service, so it leaves the check it
// wants in settings storage. The watch app asks for it the moment it opens, and
// the answer is written under its own key for the settings page to show.
function takePendingTest() {
  let raw = null
  try {
    raw = settingsLib.getItem(PENDING_KEY)
  } catch (e) {
    return null
  }
  const request = parse(raw)
  removeStore(PENDING_KEY)
  if (!isRequest(request)) return null
  return request
}

function answerPendingTest(result) {
  try {
    settingsLib.setItem(PENDING_RESULT_KEY, JSON.stringify(packAnswer(result)))
  } catch (e) {
    // nothing else to do; the settings page will simply not see a result
  }
}

function getPendingTest(res, service) {
  const pending = takePendingTest()
  if (!pending) {
    res(null, { pending: false })
    return
  }
  // The service is passed in so the answer can also be pushed to a listening
  // settings page; `this` used to be undefined here and the push never happened.
  testConnection(
    function (err, data) {
      if (err) return
      answerPendingTest(data)
      res(null, { pending: true, result: data })
      try {
        if (service && typeof service.call === 'function') {
          service.call({ method: 'TEST_RESULT', params: data })
        }
      } catch (e) {
        // the settings page may not be listening; the stored answer covers that
      }
    },
    pending
  )
}

function getConfig(res) {
  res(null, { config: readConfig() })
}

AppSideService(
  BaseSideService({
    onInit() {},
    onRequest(req, res) {
      if (req.method === 'GET_WEATHER') {
        getWeather(res, req.params && req.params.force)
      } else if (req.method === 'FETCH_FORECAST') {
        getForecast(res, req.params && req.params.force)
      } else if (req.method === 'GET_CONFIG') {
        getConfig(res)
      } else if (req.method === 'TEST_CONNECTION') {
        testConnection(res, req.params)
      } else if (req.method === 'GET_PENDING_TEST') {
        getPendingTest(res, this)
      } else {
        res(null, { ok: false, error: ERR.NETWORK, message: 'Unknown request: ' + req.method })
      }
    },
    // The settings page on the phone writes to settingsStorage; push the change
    // to the watch and refresh straight away.
    onSettingsChange() {
      const cfg = readConfig()
      this.call({ method: 'CONFIG_CHANGED', params: { config: cfg } })
      if (isConfigured(cfg)) {
        getWeather(
          function (err, data) {
            if (err) return
            this.call({ method: 'WEATHER', params: data })
          }.bind(this),
          true
        )
      }
    },
    onRun() {},
    onDestroy() {}
  })
)
