// A short, watch-local temperature history for the History page. No @zos
// imports: `node --test` checks the collection and chart buckets.
export const HISTORY_KEY = 'tempestHistory'
export const HISTORY_HOURS = 24
export const HISTORY_BUCKETS = 12
export const HISTORY_MAX_SAMPLES = 96

function isNum(v) {
  return typeof v === 'number' && isFinite(v)
}

// Adds one reading to the history. A repeated timestamp returns `history`
// unchanged, so the page can skip the storage write. A different station or
// unit system starts a fresh history instead of mixing incomparable numbers.
export function addHistorySample(history, view) {
  if (!view || !isNum(view.temp) || !isNum(view.updatedAt) || view.updatedAt <= 0) {
    return history || null
  }
  const stationId = view.stationId || ''
  const units = view.units || ''
  const tempUnit = view.tempUnit || ''
  let next = null
  if (
    history &&
    history.stationId === stationId &&
    history.units === units &&
    Array.isArray(history.samples)
  ) {
    next = {
      stationId: stationId,
      units: units,
      tempUnit: tempUnit || history.tempUnit || '',
      samples: history.samples.slice()
    }
  } else {
    next = { stationId: stationId, units: units, tempUnit: tempUnit, samples: [] }
  }

  const sample = { t: view.updatedAt, temp: view.temp }
  const last = next.samples[next.samples.length - 1]
  if (last && last.t === sample.t) {
    if (last.temp === sample.temp) return history
    last.temp = sample.temp
    return next
  }
  // A late answer for an older reading must not reorder the line.
  if (last && sample.t < last.t) return history
  next.samples.push(sample)
  const cutoff = sample.t - HISTORY_HOURS * 3600
  next.samples = next.samples.filter((s) => s.t >= cutoff)
  if (next.samples.length > HISTORY_MAX_SAMPLES) {
    next.samples = next.samples.slice(next.samples.length - HISTORY_MAX_SAMPLES)
  }
  return next
}

function emptyBars() {
  const bars = []
  for (let i = 0; i < HISTORY_BUCKETS; i++) bars.push({ active: false, fraction: 0 })
  return bars
}

// 24-hour high/low and twelve chart bars, oldest to newest. Bars with no
// reading stay inactive so the page can draw a faint baseline.
export function historySummary(history) {
  const samples = history && Array.isArray(history.samples)
    ? history.samples.filter((s) => s && isNum(s.t) && isNum(s.temp)).slice()
    : []
  if (samples.length === 0) {
    return {
      high: null,
      low: null,
      tempUnit: (history && history.tempUnit) || '',
      samples: 0,
      bars: emptyBars()
    }
  }
  samples.sort((a, b) => a.t - b.t)
  const latest = samples[samples.length - 1].t
  const cutoff = latest - HISTORY_HOURS * 3600
  const inWindow = samples.filter((s) => s.t >= cutoff)
  const use = inWindow.length ? inWindow : samples.slice(-1)
  let high = use[0].temp
  let low = use[0].temp
  const buckets = []
  for (let i = 0; i < HISTORY_BUCKETS; i++) buckets.push({ sum: 0, count: 0 })
  // Spread the bars over the observed part of the 24-hour window, with a
  // one-hour minimum so a pair of readings two minutes apart do not land in
  // the same slot. The high/low above still cover the full 24 hours.
  const oldest = use[0].t
  const span = Math.max(latest - oldest, 3600)
  use.forEach((s) => {
    if (s.temp > high) high = s.temp
    if (s.temp < low) low = s.temp
    let index = Math.floor(((s.t - oldest) / span) * HISTORY_BUCKETS)
    if (index < 0) index = 0
    if (index >= HISTORY_BUCKETS) index = HISTORY_BUCKETS - 1
    buckets[index].sum += s.temp
    buckets[index].count++
  })
  const range = high - low
  const bars = buckets.map((bucket) => {
    if (!bucket.count) return { active: false, fraction: 0 }
    const average = bucket.sum / bucket.count
    const fraction = range > 0.2
      ? 0.18 + 0.82 * ((average - low) / range)
      : 0.55
    return { active: true, fraction: Math.max(0.18, Math.min(1, fraction)) }
  })
  return {
    high: high,
    low: low,
    tempUnit: (history && history.tempUnit) || '',
    samples: use.length,
    bars: bars
  }
}
