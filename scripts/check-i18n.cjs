// Every string the app asks for must exist in its .po files, and nothing else.
//
//   node scripts/check-i18n.cjs
//
// A missing msgid draws the raw key on the watch ("noTokenHelp"), which is the
// kind of thing only the wearer notices; a msgid nothing asks for is a string
// that has already drifted. Both fail. Every locale beside en-US is checked too,
// so a language cannot silently drop or rename a key. The page's own strings
// include the ones page/content.js picks at runtime, so those are collected by
// running the pure module with a recording gettext rather than by grepping for
// quoted words.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const ROOT = path.join(__dirname, '..')
const MODULES = [
  { name: 'watch', dir: 'page/i18n', files: ['page/index.js'], content: 'page/content.js' },
  { name: 'settings', dir: 'setting/i18n', files: ['setting/index.js'] }
]
// The app name comes from app.json's i18n block, not from gettext().
const ALLOWED_UNUSED = ['tempest']

function poKeys(source) {
  const keys = []
  const re = /^msgid \"((?:[^\"\\\\]|\\\\.)*)\"\r?$/gm
  let match
  while ((match = re.exec(source))) {
    if (match[1] === '') continue
    if (keys.indexOf(match[1]) === -1) keys.push(match[1])
  }
  return keys
}

// The page asks the current language with getText from @zos/i18n, the settings
// page with gettext from 'i18n': both spellings name a string the app asks for.
function gettextKeys(source) {
  const keys = []
  const re = /\bget(?:text|Text)\('([^']+)'\)/g
  let match
  while ((match = re.exec(source))) if (keys.indexOf(match[1]) === -1) keys.push(match[1])
  return keys
}

// Copy the pure modules to a temp tree so Node can import them despite the
// extensionless imports.
function stage(dirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-i18n-'))
  for (const sub of dirs) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true })
    for (const name of fs.readdirSync(path.join(ROOT, sub))) {
      if (!name.endsWith('.js')) continue
      const src = fs.readFileSync(path.join(ROOT, sub, name), 'utf8')
      fs.writeFileSync(
        path.join(dir, sub, name),
        src.replace(/from '(\.\.?\/[^']+)'/g, (m, p) => (/\.js$/.test(p) ? m : `from '${p}.js'`))
      )
    }
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
  return dir
}

function enumKeys(source, name) {
  const block = source.match(new RegExp(name + '\\s*=\\s*\\{([^}]*)\\}'))
  if (!block) return []
  return Array.from(block[1].matchAll(/'([^']+)'/g)).map((m) => m[1])
}

// Run page/content.js with a recording t and drive every branch that resolves a
// string: each page, the condition/comfort/trend maps, and the empty states.
async function pageKeys() {
  const dir = stage(['utils', 'page'])
  const [content, format, lastreading] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'page/content.js')).href),
    import(pathToFileURL(path.join(dir, 'utils/format.js')).href),
    import(pathToFileURL(path.join(dir, 'utils/lastreading.js')).href)
  ])
  const source = fs.readFileSync(path.join(ROOT, 'page/content.js'), 'utf8')
  const seen = []
  const opts = {
    t: (key) => {
      if (seen.indexOf(key) === -1) seen.push(key)
      return key
    },
    nowMs: 1700000000000,
    trends: { wind: 'rising', pressure: 'falling' },
    stale: true
  }
  const obs = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/observation.json'), 'utf8'))
  const forecast = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/forecast.json'), 'utf8'))
  const vm = format.toViewModel(obs, { units: 'metric' })
  const days = format.toForecastViewModel(forecast, { units: 'metric' })

  // One variant per branch that picks a string: night, dusk, a recent strike,
  // rain, and each comfort verdict. Without them the check cannot tell a string
  // that is unused from one this matrix never reaches.
  const nowS = opts.nowMs / 1000
  const variants = [
    vm,
    Object.assign({}, vm, { stationName: '' }),
    Object.assign({}, vm, { strikesLastHour: 3 }),
    Object.assign({}, vm, { rainLastHour: 0.4 }),
    Object.assign({}, vm, { strikesLastHour: 0, lastStrikeEpoch: nowS - 3600, lastStrikeDistance: 12, lastStrikeUnit: 'km' }),
    Object.assign({}, vm, { solar: 0 }),
    Object.assign({}, vm, { solar: 50 }),
    Object.assign({}, vm, { units: 'metric', temp: 40 }),
    Object.assign({}, vm, { units: 'metric', temp: 30, humidity: 75 }),
    Object.assign({}, vm, { units: 'metric', temp: 1, wind: 20 }),
    Object.assign({}, vm, { units: 'metric', temp: 22, rainLastHour: 0 }),
    Object.assign({}, vm, { units: 'metric', temp: 8 })
  ]
  // A forecast whose first day is "now", so Today/Tomorrow resolve too.
  const current = {
    units: 'metric',
    tempUnit: '\u00b0C',
    days: [
      { start: nowS, high: 20, low: 10, precip: 5, sunrise: nowS - 6 * 3600, sunset: nowS + 6 * 3600, conditions: 'Clear' },
      { start: nowS + 86400, high: 21, low: 11, precip: 10, sunrise: 0, sunset: 0, conditions: 'Rain' }
    ]
  }
  const history = {
    stationId: '123', units: 'metric', tempUnit: '\u00b0C',
    samples: [{ t: nowS - 3600, temp: 18 }, { t: nowS, temp: 22 }]
  }
  for (let page = 0; page < content.PAGES; page++) {
    for (const variant of variants) content.describePage(page, variant, opts)
    content.describePage(page, vm, Object.assign({}, opts, { forecast: days }))
    content.describePage(page, vm, Object.assign({}, opts, { forecast: current }))
    content.describePage(page, vm, Object.assign({}, opts, { forecast: null }))
    content.describePage(page, vm, Object.assign({}, opts, { history: history }))
  }
  content.describePage(content.PAGE.TEMP, null, opts)

  enumKeys(source, 'CONDITION_MSG').forEach((k) => content.conditionText(opts, k))
  enumKeys(source, 'FORECAST_CONDITION_MSG').forEach((k) => content.forecastConditionText(opts, k))
  enumKeys(source, 'COMFORT_MSG').forEach((k) => content.comfortText(opts, k))
  enumKeys(source, 'TREND_MSG').forEach((k) => content.trendText(opts, k))
  content.conditionText(opts, null)

  // The shortcut card's middle-line choices use the same page translation
  // table, so drive every option through readingLines as well.
  const snap = lastreading.snapshotOf(vm)
  const cardSnap = Object.assign({}, snap, {
    rainDay: 0.1, rainUnit: 'in', trend: 'rising'
  })
  for (const cardLine of ['feels', 'rain', 'wind', 'trend']) {
    lastreading.readingLines(cardSnap, nowS * 1000, undefined, { t: opts.t, cardLine: cardLine })
  }
  lastreading.readingLines(Object.assign({}, cardSnap, { trend: 'falling' }), nowS * 1000, undefined, { t: opts.t, cardLine: 'trend' })
  lastreading.readingLines(Object.assign({}, cardSnap, { trend: 'steady' }), nowS * 1000, undefined, { t: opts.t, cardLine: 'trend' })
  lastreading.readingLines(Object.assign({}, cardSnap, { trend: '' }), nowS * 1000, undefined, { t: opts.t, cardLine: 'trend' })
  return seen
}

function localeFiles(dir) {
  return fs
    .readdirSync(path.join(ROOT, dir))
    .filter((name) => name.endsWith('.po'))
    .sort()
}

async function collect() {
  const report = []
  for (const mod of MODULES) {
    const used = []
    for (const file of mod.files) {
      gettextKeys(fs.readFileSync(path.join(ROOT, file), 'utf8')).forEach((k) => {
        if (used.indexOf(k) === -1) used.push(k)
      })
    }
    if (mod.content) {
      ;(await pageKeys()).forEach((k) => {
        if (used.indexOf(k) === -1) used.push(k)
      })
    }
    for (const file of localeFiles(mod.dir)) {
      const locale = file.slice(0, -3)
      const po = mod.dir + '/' + file
      const known = poKeys(fs.readFileSync(path.join(ROOT, po), 'utf8'))
      report.push({
        name: mod.name + ' ' + locale,
        po: po,
        used: used,
        missing: used.filter((k) => known.indexOf(k) === -1),
        unused: known.filter((k) => used.indexOf(k) === -1 && ALLOWED_UNUSED.indexOf(k) === -1)
      })
    }
  }
  return report
}

module.exports = { poKeys, gettextKeys, collect }

if (require.main === module) {
  collect()
    .then((report) => {
      let failed = 0
      report.forEach((r) => {
        console.log(r.name + ': ' + r.used.length + ' strings used, ' + (r.used.length - r.missing.length) + ' translated')
        r.missing.forEach((k) => {
          failed++
          console.error('  missing in ' + r.po + ': ' + k)
        })
        r.unused.forEach((k) => {
          failed++
          console.error('  unused in ' + r.po + ': ' + k)
        })
      })
      if (failed) {
        console.error('\n' + failed + ' string problem(s)')
        process.exit(1)
      }
    })
    .catch((e) => {
      console.error(e && e.message ? e.message : e)
      process.exit(1)
    })
}
