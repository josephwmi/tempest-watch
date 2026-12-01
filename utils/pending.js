// The settings page cannot always reach the side service, so a connection check
// is parked in settings storage and answered when the watch app next opens.
// Request and answer use separate keys and carry a timestamp, so a stale answer
// can never be mistaken for the result of a new attempt. No @zos imports: this
// file is unit tested in Node.

// An answer older than this belongs to a previous attempt and is ignored.
export const ANSWER_TTL_MS = 60000
// A request may sit in storage until the user next opens the watch app, so it
// lives much longer than the answer that comes back.
export const REQUEST_TTL_MS = 600000

function nowMs(now) {
  return typeof now === 'number' ? now : Date.now()
}

export function packRequest(stationId, token, now) {
  return {
    stationId: String(stationId == null ? '' : stationId).trim(),
    token: String(token == null ? '' : token).trim(),
    at: nowMs(now)
  }
}

export function packAnswer(result, now) {
  return { result: result || null, at: nowMs(now) }
}

// Tolerant reader: bad JSON reads as nothing pending.
export function parse(raw) {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return value && typeof value === 'object' ? value : null
  } catch (e) {
    return null
  }
}

// A request is usable only if it names a station and is recent.
export function isRequest(entry, now, ttl) {
  if (!entry || !entry.stationId) return false
  return isFresh(entry, now, ttl || REQUEST_TTL_MS)
}

// An answer is usable only if it carries a result and is recent.
export function isAnswer(entry, now, ttl) {
  if (!entry || !entry.result) return false
  return isFresh(entry, now, ttl || ANSWER_TTL_MS)
}

// Timestamps from the watch and the phone share one clock; a small backwards
// jump (clock skew) still counts as fresh, an old entry does not.
export function isFresh(entry, now, ttl) {
  if (!entry || typeof entry.at !== 'number') return false
  const limit = ttl || ANSWER_TTL_MS
  const age = nowMs(now) - entry.at
  return age <= limit && age >= -limit
}
