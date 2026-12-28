// Shared between the watch page, the phone side service and the settings page.
// Keep this file free of any @zos/* imports.

export const SETTINGS_KEY = 'tempestConfig'
export const CACHE_KEY = 'tempestCache'
export const FORECAST_CACHE_KEY = 'tempestForecastCache'
// One-off check requested from the settings page, answered by the side service.
// Request and answer live under separate keys so neither can overwrite the other.
export const PENDING_KEY = 'tempestPendingTest'
export const PENDING_RESULT_KEY = 'tempestPendingResult'

// Personal Access Token from tempestwx.com -> Settings -> Data Authorizations.
// Required: swd.weatherflow.com answers every request without a token with
// HTTP 401 {"status_code":401,"status_message":"UNAUTHORIZED"} (checked
// 2026-11-24), so the app needs both the station ID and the token.
export const DEFAULT_CONFIG = {
  stationId: '',
  token: '',
  units: 'imperial', // 'imperial' (F, mph, inHg, in) or 'metric' (C, km/h, hPa, mm)
  autoRefresh: true // refetch while the watch app is open
}

export const API_HOST = 'https://swd.weatherflow.com/swd/rest/observations/station/'
// https://apidocs.tempestwx.com/reference/get_better-forecast
// -> { forecast: { daily: [...], hourly: [...] }, units: {...} }
export const FORECAST_URL = 'https://swd.weatherflow.com/swd/rest/better_forecast'
// https://apidocs.tempestwx.com/reference/get_stations
// -> { stations: [ { station_id, name, ... } ] } — every station a token can read,
// which is what lets the settings page offer a picker instead of a typed ID.
export const STATIONS_URL = 'https://swd.weatherflow.com/swd/rest/stations'
// The settings page cannot make HTTP calls of its own, so "list my stations" is
// parked here and answered by the side service when the watch app next opens.
export const STATIONS_REQUEST_KEY = 'tempestStationsRequest'
export const STATIONS_RESULT_KEY = 'tempestStationsResult'

// A reading older than this is treated as stale by the page and the shortcut
// card: Tempest reports about once a minute, so this much silence means trouble.
export const STALE_AFTER_S = 15 * 60

// Smallest change worth an arrow on the wind and pressure lines, per display
// unit. Below this the reading is treated as unchanged: Tempest updates about
// once a minute, and a hundredth of an inch is noise.
export const WIND_TREND_MIN = { mph: 0.5, 'km/h': 1 }
export const PRESSURE_TREND_MIN = { inHg: 0.01, hPa: 0.3 }

// Two readings further apart than this are not a trend: the previous reading is
// whatever the shortcut card kept, which can be from yesterday. Comparing those
// would point an arrow at a day's change and call it the last refresh's.
export const TREND_MAX_GAP_S = 10 * 60

// The phone caches a reading for a minute, a forecast for half an hour.
export const CACHE_TTL_MS = 60000
export const FORECAST_TTL_MS = 1800000
// The watch asks the account's station list again after this long.
export const STATIONS_TTL_MS = 600000
// How often the open watch app asks for a fresh reading when auto refresh is on.
export const AUTO_REFRESH_MS = 300000

// `message` is what we show; `status` is what the app uses.
export const ERR = {
  NO_STATION: 'NO_STATION',
  NO_TOKEN: 'NO_TOKEN',
  BAD_STATION: 'BAD_STATION',
  AUTH: 'AUTH',
  HTTP: 'HTTP',
  NETWORK: 'NETWORK',
  TIMEOUT: 'TIMEOUT',
  BAD_DATA: 'BAD_DATA'
}

export function normalizeConfig(raw) {
  const cfg = Object.assign({}, DEFAULT_CONFIG, raw || {})
  cfg.stationId = String(cfg.stationId == null ? '' : cfg.stationId).trim()
  cfg.token = String(cfg.token == null ? '' : cfg.token).trim()
  cfg.units = cfg.units === 'metric' ? 'metric' : 'imperial'
  cfg.autoRefresh = cfg.autoRefresh !== false
  return cfg
}

// A station ID is set (digits only).
export function isConfigured(cfg) {
  return !!(cfg && /^\d+$/.test(cfg.stationId))
}

// A token is set. Tempest rejects requests without one, so nothing is fetched
// until this is true.
export function hasToken(cfg) {
  return !!(cfg && typeof cfg.token === 'string' && cfg.token.trim().length > 0)
}

// Both pieces Tempest needs are present.
export function isReady(cfg) {
  return isConfigured(cfg) && hasToken(cfg)
}

// Accepts a bare id, a URL containing the id, or a JSON blob pasted by mistake.
export function extractStationId(input) {
  const s = String(input == null ? '' : input).trim()
  if (/^\d+$/.test(s)) return s
  const m = s.match(/(?:station\/|station_id["':\s=]+)(\d{3,})/i)
  return m ? m[1] : s
}
