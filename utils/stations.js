// The station picker: which stations a Tempest token can read, and the one-off
// request the settings page parks for the watch to answer.
//
// GET https://swd.weatherflow.com/swd/rest/stations?token=<token>
//   -> { status, stations: [ { station_id, name, public_name, ... } ] }
//
// No @zos imports: `node --test` checks the parsing and the freshness rules.
import { STATIONS_URL } from './constants'
import { isFresh, REQUEST_TTL_MS, ANSWER_TTL_MS } from './pending'

export function stationsUrl(token) {
  return STATIONS_URL + '?token=' + encodeURIComponent(String(token == null ? '' : token).trim())
}

// The picker's options. Entries without an id are useless (the app fetches by
// id), and a station with no name still needs a label.
export function toStationList(payload) {
  const list = payload && Array.isArray(payload.stations) ? payload.stations : []
  const out = []
  list.forEach((station) => {
    if (!station) return
    const id = station.station_id || station.id
    if (!id) return
    const name = station.name || station.public_name || station.location_name || 'Station ' + id
    out.push({ id: String(id), name: String(name) })
  })
  return out
}

// Asking for the list is a request the watch answers, like a connection test.
export function packStationsRequest(now) {
  return { at: typeof now === 'number' ? now : Date.now() }
}

export function packStationsAnswer(stations, now) {
  return {
    stations: Array.isArray(stations) ? stations : [],
    at: typeof now === 'number' ? now : Date.now()
  }
}

export function isStationsRequest(entry, now, ttl) {
  if (!entry) return false
  return isFresh(entry, now, ttl || REQUEST_TTL_MS)
}

export function isStationsAnswer(entry, now, ttl) {
  if (!entry || !Array.isArray(entry.stations)) return false
  return isFresh(entry, now, ttl || ANSWER_TTL_MS)
}
