// Regenerates the nine watch screens in docs/app-preview.html from the same
// page/content.js the watch draws with, so the preview cannot describe an older
// UI. The prose around them stays hand-written.
//
//   node scripts/make-preview.cjs           rewrite the screens
//   node scripts/make-preview.cjs --check   exit 1 if they are out of date
//
// The sample reading is fed through utils/format.js, so the numbers on the page
// are the numbers the watch would show for that payload in metric.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const ROOT = path.join(__dirname, '..')
const FILE = path.join(ROOT, 'docs/app-preview.html')
const PO = path.join(ROOT, 'page/i18n/en-US.po')

// The preview draws the 480 watch at 260 px wide.
const SCALE = 260 / 480
const WATCH = 480

const CAPTIONS = [
  ['1 · Temperature', 'What you leave it on. Condition and age above, comfort word under the number.'],
  ['2 · Wind', 'Average, compass direction with degrees, and the gust.'],
  ['3 · Air', 'Humidity, dew point, pressure with its rising or falling word.'],
  ['4 · Sun, rain, lightning', 'The last line becomes a strike count with its distance during a storm; otherwise it is the solar reading.'],
  ['5 · Sunrise and sunset', "The station's own clock times for today, and how much daylight the day has."],
  ['6 · Forecast', "Today's high and low from Tempest's daily forecast, its conditions and rain chance; tomorrow underneath, then the next hours with rain chance."],
  ['7 · History', 'Last 24 hours of readings saved on the watch: the high/low range and a small temperature bar chart.'],
  ['8 · Stations', 'Stations from your account. Tap one to switch; the current one is marked. More than five stations page with the last row.'],
  ['9 · Support', 'The thank-you note, shown exactly as written. Nothing is gated behind it.']
]

const T0 = 1700000000

const OBS = {
  status: { status_code: 0 },
  station_id: 123,
  station_name: 'Backyard',
  obs: [{
    timestamp: T0,
    air_temperature: 24.4,
    relative_humidity: 58,
    wind_avg: 3.4,
    wind_gust: 5.1,
    wind_direction: 315,
    sea_level_pressure: 1013.2,
    feels_like: 25.1,
    dew_point: 15.3,
    uv: 6,
    solar_radiation: 420,
    precip_accum_local_day: 2.4,
    precip_accum_last_1hr: 0,
    lightning_strike_count_last_1hr: 0,
    lightning_strike_last_distance: 12,
    lightning_strike_last_epoch: T0 - 2 * 86400,
    pressure_trend: 'rising'
  }]
}

const FORECAST = {
  units: { units_temp: 'c' },
  forecast: {
    daily: [
      {
        day_start_local: T0,
        air_temp_high: 26.2,
        air_temp_low: 15.4,
        precip_probability: 10,
        sunrise: T0 + 7 * 3600,
        sunset: T0 + 16 * 3600,
        conditions: 'Partly cloudy'
      },
      {
        day_start_local: T0 + 86400,
        air_temp_high: 25,
        air_temp_low: 14.2,
        precip_probability: 20,
        sunrise: T0 + 86400 + 7 * 3600 + 120,
        sunset: T0 + 86400 + 16 * 3600 - 180,
        conditions: 'Clear'
      }
    ],
    hourly: [
      { time: T0 + 3600, air_temperature: 25.4, precip_probability: 5 },
      { time: T0 + 7200, air_temperature: 26.0, precip_probability: 5 },
      { time: T0 + 10800, air_temperature: 24.8, precip_probability: 10 },
      { time: T0 + 14400, air_temperature: 23.5, precip_probability: 10 }
    ]
  }
}

function unescapePo(text) {
  return text.replace(/\\(n|"|\\)/g, (m, c) => (c === 'n' ? '\n' : c))
}

// English strings, straight from the file the watch loads.
function readPo(file) {
  const src = fs.readFileSync(file, 'utf8')
  const map = {}
  // \r?\n: a Windows checkout of the .po carries CRLF, and a regex that only
  // accepts LF silently reads no strings at all (the preview then shows keys).
  const re = /msgid "((?:[^"\\]|\\.)*)"\r?\nmsgstr "((?:[^"\\]|\\.)*)"/g
  let match
  while ((match = re.exec(src))) map[unescapePo(match[1])] = unescapePo(match[2])
  return map
}

// Copy utils/ and page/ into a temporary ES module tree so Node can import the
// watch's own files: they use extensionless imports, which its loader rejects.
function stageSources() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-preview-'))
  for (const sub of ['utils', 'page']) {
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

function px(value) {
  return (Math.round(value * SCALE * 10) / 10).toFixed(1) + 'px'
}

function esc(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function dots(page) {
  let out = ''
  for (let i = 0; i < CAPTIONS.length; i++) out += i === page ? '<i class="on"></i>' : '<i></i>'
  return out
}

function screen(page, described, lines, layout) {
  const out = []
  out.push('      <div class="screen">')
  out.push('        <div class="watch">')
  out.push(`          <div class="w-title" style="top:${px(layout.title.y)}">${esc(described.title)}</div>`)
  out.push(`          <div class="w-cond" style="top:${px(layout.cond.y)}">${esc(described.cond)}</div>`)
  for (const row of lines) {
    const style = row.inline
      ? ` style="left:${px(row.at.x)};width:${px(row.at.w)};top:${px(row.at.y)};` +
        (row.cls === 'w-bar'
          ? `height:${px(row.at.h)};background:var(--${row.at.color})"`
          : `font-size:${px(row.at.font)}"`)
      : ''
    out.push(`          <div class="${row.cls}"${style}>${esc(row.text)}</div>`)
  }
  out.push('          <div class="btns"><span>‹</span><span>↻</span><span>›</span></div>')
  out.push(`          <div class="dots">${dots(page)}</div>`)
  out.push('        </div>')
  out.push(`        <div class="cap"><b>${esc(CAPTIONS[page][0])}</b>${esc(CAPTIONS[page][1])}</div>`)
  out.push('      </div>')
  return out.join('\n')
}

function replaceRegion(src, name, body) {
  const start = `<!-- ${name}:start -->`
  const end = `<!-- ${name}:end -->`
  const a = src.indexOf(start)
  const b = src.indexOf(end)
  if (a === -1 || b === -1 || b < a) {
    throw new Error(`docs/app-preview.html is missing the ${start} / ${end} markers`)
  }
  return src.slice(0, a + start.length) + '\n' + body + '\n' + src.slice(b)
}

async function build() {
  const dir = stageSources()
  const [content, format, metrics, historyMod] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'page/content.js')).href),
    import(pathToFileURL(path.join(dir, 'utils/format.js')).href),
    import(pathToFileURL(path.join(dir, 'page/metrics.js')).href),
    import(pathToFileURL(path.join(dir, 'utils/history.js')).href)
  ])

  const po = readPo(PO)
  const t = (key) => (Object.prototype.hasOwnProperty.call(po, key) ? po[key] : key)

  const config = { units: 'metric' }
  const vm = format.toViewModel(OBS, config)
  const forecast = format.toForecastViewModel(FORECAST, config)
  // The sun and rain screen is the one place a storm is worth drawing, so it
  // gets the lightning of a passing storm; the rest shows the calm reading.
  const storm = Object.assign({}, vm, { strikesLastHour: 3, lastStrikeDistance: 12 })

  // Twelve seconds after the reading: the age line says "now", as it would.
  const historySamples = []
  for (let i = 0; i < 12; i++) {
    historySamples.push({ t: T0 - (11 - i) * 2 * 3600, temp: 18 + Math.sin(i / 2) * 5 + i * 0.3 })
  }
  const opts = { t, nowMs: (T0 + 12) * 1000, forecast, history: {
    stationId: '123', units: 'metric', tempUnit: '\u00b0C', samples: historySamples
  } }
  const layout = metrics.computeLayout(WATCH, WATCH, true)

  const stations = [
    { id: '123', name: 'Backyard' },
    { id: '456', name: 'Roof' }
  ]
  const block = []
  for (let page = 0; page < CAPTIONS.length; page++) {
    const described = content.describePage(page, page === 3 ? storm : vm, opts)
    let lines = []
    if (page === content.PAGE.TEMP) {
      lines = [
        { cls: 'w-temp', text: described.temp },
        { cls: 'w-feels', text: described.feels }
      ]
    } else if (page === content.PAGE.FORECAST) {
      lines = [
        { cls: 'w-big', text: described.big },
        { cls: 'w-mid', text: described.mid },
        { cls: 'w-small', text: described.small },
        { cls: 'w-hourly', text: described.hourly, inline: true, at: layout.hourly }
      ]
    } else if (page === content.PAGE.HISTORY) {
      lines = [
        { cls: 'w-big', text: described.big },
        { cls: 'w-mid', text: described.mid },
        { cls: 'w-small', text: described.small }
      ]
      const chart = layout.historyChart
      const summary = historyMod.historySummary(opts.history)
      summary.bars.forEach((bar, i) => {
        const fraction = bar.active ? Math.max(0.18, Math.min(1, bar.fraction)) : 0.06
        const h = Math.max(1, chart.h * fraction)
        const x = chart.x + i * (chart.barW + chart.gap)
        lines.push({
          cls: 'w-bar',
          text: '',
          inline: true,
          at: { x: x, y: chart.y + chart.h - h, w: chart.barW, h: h, font: 1, color: bar.active ? 'accent' : 'dim' }
        })
      })
    } else if (page === content.PAGE.STATIONS) {
      lines = stations.map((station, i) => ({
        cls: 'w-line',
        text: (i === 0 ? '\u2713 ' : '') + station.name,
        inline: true,
        at: Object.assign({ font: layout.stations.font }, metrics.stationRow(layout, i))
      }))
    } else if (page === content.PAGE.SUPPORT) {
      lines = [{ cls: 'w-note', text: t('supportText') }]
    } else {
      lines = [
        { cls: 'w-big', text: described.big },
        { cls: 'w-mid', text: described.mid },
        { cls: 'w-small', text: described.small }
      ]
    }
    block.push(screen(page, described, lines, layout))
  }

  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const version = app.app.version.name

  let html = fs.readFileSync(FILE, 'utf8')
  html = replaceRegion(html, 'screens', block.join('\n\n'))
  html = html.replace(/version \d+\.\d+\.\d+\./, `version ${version}.`)
  return html
}

build()
  .then((expected) => {
    const check = process.argv.includes('--check')
    const actual = fs.readFileSync(FILE, 'utf8')
    if (actual === expected) {
      console.log('docs/app-preview.html screens match page/content.js')
      return
    }
    if (check) {
      console.error('docs/app-preview.html screens are out of date: run node scripts/make-preview.cjs')
      process.exit(1)
    }
    fs.writeFileSync(FILE, expected)
    console.log('docs/app-preview.html screens regenerated from page/content.js')
  })
  .catch((err) => {
    console.error(err.message || err)
    process.exit(1)
  })
