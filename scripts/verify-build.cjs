// Checks the built package, not just the sources it was built from.
//
//   node scripts/verify-build.cjs [path/to.zab]
//
// Every other gate reads the tree. This one opens the .zab the workflow is
// about to publish and asserts that each device package inside it carries the
// version, app id, permissions and module paths app.json declares. Needs
// `unzip` on PATH (present on GitHub's ubuntu runners and in Git Bash).
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const PAGE_I18N = path.join(ROOT, 'page/i18n')
const SETTING_I18N = path.join(ROOT, 'setting/i18n')

// Every .po file beside en-US is a locale zeus writes into the package too.
function localeNames(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.po'))
    .map((name) => name.slice(0, -3))
    .sort()
}

function unzip(args) {
  const result = spawnSync('unzip', args, { maxBuffer: 32 * 1024 * 1024 })
  if (result.error) throw new Error('unzip is required to verify the build: ' + result.error.message)
  if (result.status !== 0) {
    throw new Error('unzip ' + args.join(' ') + ' failed: ' + String(result.stderr || '').trim())
  }
  return result.stdout
}

function entries(zipPath) {
  return String(unzip(['-Z1', zipPath]))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function member(zipPath, name) {
  return unzip(['-p', zipPath, name])
}

function json(zipPath, name) {
  const raw = member(zipPath, name)
  try {
    return JSON.parse(String(raw))
  } catch (e) {
    throw new Error(name + ' in ' + path.basename(zipPath) + ' is not JSON')
  }
}

// What app.json says every package inside the .zab must agree with. This build
// has one target ("default"); a second one would need its name passed in, or the
// packages for it would be measured against the wrong module paths.
function expectedFrom(appJson) {
  const app = appJson.app
  return {
    appId: app.appId,
    name: app.version.name,
    code: app.version.code,
    permissions: (appJson.permissions || []).slice(),
    page: appJson.targets.default.module.page.pages[0],
    sideService: appJson.targets.default.module['app-side'].path,
    setting: appJson.targets.default.module.setting.path,
    widget: appJson.targets.default.module['app-widget'].widgets[0].path,
    appService: ((appJson.targets.default.module['app-service'] || {}).services || [])[0] || ''
  }
}

// manifest.json at the root of the .zab: one entry per device package.
function checkManifest(manifest, expected) {
  const problems = []
  if (!manifest || manifest.configVersion !== 'v3') problems.push('manifest configVersion is not v3')
  const zpks = manifest && Array.isArray(manifest.zpks) ? manifest.zpks : []
  if (zpks.length === 0) problems.push('manifest lists no device packages')

  const shapes = []
  zpks.forEach((entry) => {
    const where = 'manifest package ' + (entry && entry.name)
    if (!entry || !/^[0-9a-f]+\.zpk$/.test(String(entry.name))) problems.push(where + ' has no name')
    const version = (entry && entry.version) || {}
    if (version.name !== expected.name) problems.push(where + ' is version ' + version.name)
    if (Number(version.code) !== Number(expected.code)) problems.push(where + ' is code ' + version.code)
    ;((entry && entry.platforms) || []).forEach((p) => {
      if (p && p.screenType && shapes.indexOf(p.screenType) === -1) shapes.push(p.screenType)
    })
  })
  if (shapes.indexOf('round') === -1) problems.push('the package carries no round-screen build')
  if (shapes.indexOf('square') === -1) problems.push('the package carries no square-screen build')
  return problems
}

// app.json as it appears inside one device package.
function checkInnerApp(app, expected) {
  const problems = []
  if (!app || !app.app) return ['a device package has no app manifest']
  if (app.app.appId !== expected.appId) problems.push('appId is ' + app.app.appId + ', not ' + expected.appId)
  if (app.app.version.name !== expected.name) problems.push('version is ' + app.app.version.name)
  if (Number(app.app.version.code) !== Number(expected.code)) problems.push('version code is ' + app.app.version.code)

  const permissions = Array.isArray(app.permissions) ? app.permissions : []
  expected.permissions.forEach((p) => {
    if (permissions.indexOf(p) === -1) problems.push('permission ' + p + ' is missing')
  })

  const module = app.module || {}
  const pages = (module.page && module.page.pages) || []
  if (pages.indexOf(expected.page) === -1) problems.push('page ' + expected.page + ' is missing')
  if (!module['app-side'] || module['app-side'].path !== expected.sideService) {
    problems.push('app-side ' + expected.sideService + ' is missing')
  }
  if (!module.setting || module.setting.path !== expected.setting) {
    problems.push('setting ' + expected.setting + ' is missing')
  }
  const widgets = (module['app-widget'] && module['app-widget'].widgets) || []
  if (!Array.isArray(widgets) || widgets.length === 0) problems.push('the shortcut card is missing')
  else if (widgets[0].path !== expected.widget) problems.push('the shortcut card points at ' + widgets[0].path)
  if (expected.appService) {
    const services = (module['app-service'] && module['app-service'].services) || []
    if (services.indexOf(expected.appService) === -1) {
      problems.push('app-service ' + expected.appService + ' is missing')
    }
  }
  return problems
}

// The names a compiled module carries: its imported bindings and literals. Zeus
// writes them as separate runs, so a whole run is a name and a substring of a
// longer one never matches.
function identifiers(bytes) {
  const found = []
  let run = ''
  for (const byte of bytes) {
    if (byte >= 32 && byte < 127) {
      run += String.fromCharCode(byte)
    } else {
      if (run.length >= 3) found.push(run)
      run = ''
    }
  }
  if (run.length >= 3) found.push(run)
  return found
}

// A page asks its own translation file through getText from '@zos/i18n'. The
// settings page's gettext from the bare 'i18n' module resolves to nothing on a
// watch, so every label drawn from it is the word "undefined": 2.9.3 shipped
// that, and only a wearer could see it. The compiled page module keeps the name
// of the binding it imported, so `gettext` inside a page bundle is that mistake.
function checkPageI18n(bytes, where) {
  const names = identifiers(bytes)
  const problems = []
  if (names.indexOf('@zos/i18n') === -1) {
    problems.push(where + ' does not import @zos/i18n, so no page string can be translated')
  }
  if (names.indexOf('getText') === -1) {
    problems.push(where + ' never asks getText, so no page string can be translated')
  }
  if (names.indexOf('gettext') !== -1) {
    problems.push(where + " asks gettext, the settings page's module, instead of @zos/i18n's getText")
  }
  return problems
}

// The strings a .po file declares: `raw` is the text between the quotes with
// its escapes intact, which is how zeus copies it into the settings bundle, and
// `text` is the same string as the phone reads it.
function poStrings(source) {
  const pairs = []
  let id = null
  String(source)
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .forEach((line) => {
      if (line.indexOf('msgid "') === 0) {
        id = line.slice(7, line.lastIndexOf('"'))
      } else if (line.indexOf('msgstr "') === 0 && id !== null) {
        const raw = line.slice(8, line.lastIndexOf('"'))
        pairs.push({
          id: id,
          raw: raw,
          text: raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\'/g, "'")
        })
        id = null
      }
    })
  return pairs
}

// The phone settings page carries its own translation table: zeus inlines
// setting/i18n/en-US.po into setting.js as a gettextFactory table, so the page
// never needs a runtime module to resolve a label. A build that dropped a string
// would leave a field blank or a button unnamed, and only the phone would see
// it, so every string the .po declares must be inside the shipped page.
function checkSettingsI18n(bundle, pairs, where) {
  const text = String(bundle)
  const problems = []
  pairs.forEach((pair) => {
    // zeus switches between single- and double-quoted JS strings and escapes
    // only the quote that wraps the text, so also look for both quoted forms.
    const single = pair.text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    const double = pair.text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    if (
      text.indexOf(pair.raw) === -1 &&
      text.indexOf(pair.text) === -1 &&
      text.indexOf(single) === -1 &&
      text.indexOf(double) === -1
    ) {
      problems.push(where + ' is missing the ' + pair.id + ' string')
    }
  })
  return problems
}

// The watch reads its page strings from the locale table zeus writes beside the
// compiled page: a big-endian u32 string count, then that many big-endian u32
// offsets into the UTF-8 text that follows, one per message in sorted key order.
function btxtStrings(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (buf.length < 4) throw new Error('the locale file is too short to hold a string table')
  const count = buf.readUInt32BE(0)
  const tableEnd = 4 + count * 4
  if (tableEnd > buf.length) {
    throw new Error('the locale file claims ' + count + ' strings but is only ' + buf.length + ' bytes')
  }
  const strings = []
  for (let i = 0; i < count; i++) {
    const start = buf.readUInt32BE(4 + i * 4)
    const end = i + 1 < count ? buf.readUInt32BE(4 + (i + 1) * 4) : buf.length
    if (start < tableEnd || end < start || end > buf.length) {
      throw new Error('the locale string at index ' + i + ' has an invalid range')
    }
    strings.push(buf.subarray(start, end).toString('utf8'))
  }
  return strings
}

// Every locale on disk must also be declared in app.json, or zeus leaves it
// out of the build while the translation files still look complete.
function localeProblems(appJson, pageLocales, settingLocales) {
  const declared = Object.keys((appJson && appJson.i18n) || {})
  const problems = []
  const seen = {}
  const requireDeclared = (locale, where) => {
    if (declared.indexOf(locale) !== -1 || seen[locale + where]) return
    seen[locale + where] = true
    problems.push('app.json i18n does not declare ' + locale + ' for ' + where)
  }
  pageLocales.forEach((locale) => requireDeclared(locale, 'page/i18n'))
  settingLocales.forEach((locale) => requireDeclared(locale, 'setting/i18n'))
  declared.forEach((locale) => {
    if (pageLocales.indexOf(locale) === -1) {
      problems.push('app.json i18n declares ' + locale + ', but page/i18n/' + locale + '.po is missing')
    }
    if (settingLocales.indexOf(locale) === -1) {
      problems.push('app.json i18n declares ' + locale + ', but setting/i18n/' + locale + '.po is missing')
    }
  })
  const fallback = appJson && appJson.defaultLanguage
  if (fallback && declared.indexOf(fallback) === -1) {
    problems.push('app.json defaultLanguage ' + fallback + ' is not declared in i18n')
  }
  return problems
}

// Every page string in page/i18n/en-US.po must be in the locale table each
// device package ships, or the watch draws a blank label or the raw key.
function checkPageLocale(locale, pairs, where) {
  let strings
  try {
    strings = btxtStrings(locale)
  } catch (e) {
    return [where + ' is unreadable: ' + (e && e.message ? e.message : e)]
  }
  const problems = []
  pairs.forEach((pair) => {
    if (strings.indexOf(pair.text) === -1) {
      problems.push(where + ' is missing the ' + pair.id + ' string')
    }
  })
  return problems
}

// What README.md says the last verified build wrote: "12 per-device packages:
// round 360, 416, ... and square 320 x 380, ...". verify() compares that
// sentence with the archive it opened, so a build that adds or drops a watch
// cannot leave the README describing the package that came before it.
function statedBuild(readme) {
  const stated = /(\d+) per-device packages:([^.\n]*)/.exec(readme)
  if (!stated) return null
  const tail = stated[2]
  const at = tail.indexOf('and square ')
  if (at === -1) return null
  const round = (tail.slice(0, at).match(/\d+/g) || []).map(Number)
  const square = []
  const pairs = tail.slice(at + 'and square '.length).match(/(\d+)\s*x\s*(\d+)/g) || []
  pairs.forEach((pair) => {
    const size = pair.match(/(\d+)\s*x\s*(\d+)/)
    square.push([Number(size[1]), Number(size[2])])
  })
  return { count: Number(stated[1]), round: round, square: square }
}

// Every resolution the archive carries, per screen shape, as plain numbers.
function buildResolutions(manifest) {
  const round = []
  const square = []
  const zpks = (manifest && manifest.zpks) || []
  zpks.forEach((entry) => {
    ;((entry && entry.platforms) || []).forEach((platform) => {
      const size = String((platform && platform.screenResolution) || '').match(/^(\d+)x(\d+)$/)
      if (!size) return
      const w = Number(size[1])
      const h = Number(size[2])
      if (platform.screenType === 'round') {
        if (round.indexOf(w) === -1) round.push(w)
      } else if (platform.screenType === 'square' && !square.some((pair) => pair[0] === w && pair[1] === h)) {
        square.push([w, h])
      }
    })
  })
  return { count: zpks.length, round: round, square: square }
}

function buildProblems(stated, manifest) {
  const problems = []
  if (!stated) return problems
  const actual = buildResolutions(manifest)
  if (actual.count !== stated.count) {
    problems.push(`README says ${stated.count} per-device packages, the archive has ${actual.count}`)
  }
  const sorted = (list) => list.slice().sort((a, b) => a - b)
  if (sorted(stated.round).join(',') !== sorted(actual.round).join(',')) {
    problems.push(`README says round ${sorted(stated.round).join(', ')}, the archive has ${sorted(actual.round).join(', ')}`)
  }
  const shape = (pairs) =>
    pairs
      .map((pair) => pair[0] + 'x' + pair[1])
      .sort()
      .join(', ')
  if (shape(stated.square) !== shape(actual.square)) {
    problems.push(`README says square ${shape(stated.square)}, the archive has ${shape(actual.square)}`)
  }
  return problems
}

function packageJson(zpkPath) {
  // A device package holds app.json next to device.zip; older zeus versions put
  // the manifest inside device.zip instead.
  if (entries(zpkPath).indexOf('app.json') !== -1) return json(zpkPath, 'app.json')
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-verify-')), 'device.zip')
  fs.writeFileSync(tmp, member(zpkPath, 'device.zip'))
  const app = json(tmp, 'app.json')
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true })
  return app
}

// One file inside a device package's device.zip, or null when the package or
// the file is missing. The archive is written out because unzip cannot read a
// member from another zip.
function deviceMember(zpkPath, name, dir) {
  if (entries(zpkPath).indexOf('device.zip') === -1) return null
  const inner = path.join(dir, 'device.zip')
  fs.writeFileSync(inner, member(zpkPath, 'device.zip'))
  const bytes = entries(inner).indexOf(name) === -1 ? null : member(inner, name)
  fs.rmSync(inner, { force: true })
  return bytes
}

// The compiled page module inside a device package, or null when the package
// carries none: its strings are what the watch draws, so they are read here.
function pageBundle(zpkPath, pagePath, dir) {
  return deviceMember(zpkPath, pagePath + '.bin', dir)
}

// The compiled settings page inside a device package, or null when the package
// carries none: its strings are inlined there, so they are read here.
function settingsBundle(zpkPath, settingPath, dir) {
  if (entries(zpkPath).indexOf('app-side.zip') === -1) return null
  const inner = path.join(dir, 'app-side.zip')
  fs.writeFileSync(inner, member(zpkPath, 'app-side.zip'))
  // setting/index compiles to setting.js beside app-side.js, named after the
  // module, not after its entry file.
  const name = path.basename(path.dirname(settingPath)) + '.js'
  const text = entries(inner).indexOf(name) === -1 ? null : String(member(inner, name))
  fs.rmSync(inner, { force: true })
  return text
}

function verify(filePath) {
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const expected = expectedFrom(appJson)
  const problems = []
  const settingsLocales = localeNames(SETTING_I18N).map((locale) => ({
    locale: locale,
    pairs: poStrings(fs.readFileSync(path.join(SETTING_I18N, locale + '.po'), 'utf8'))
  }))
  settingsLocales.forEach((entry) => {
    if (entry.pairs.length === 0) {
      problems.push('setting/i18n/' + entry.locale + '.po has no strings to check the settings page against')
    }
  })
  const pageLocales = localeNames(PAGE_I18N).map((locale) => ({
    locale: locale,
    pairs: poStrings(fs.readFileSync(path.join(PAGE_I18N, locale + '.po'), 'utf8'))
  }))
  pageLocales.forEach((entry) => {
    if (entry.pairs.length === 0) {
      problems.push('page/i18n/' + entry.locale + '.po has no strings to check the page locale against')
    }
  })
  localeProblems(
    appJson,
    pageLocales.map((entry) => entry.locale),
    settingsLocales.map((entry) => entry.locale)
  ).forEach((p) => problems.push(p))

  const names = entries(filePath)
  if (names.indexOf('manifest.json') === -1) throw new Error('the .zab has no manifest.json')
  const manifest = json(filePath, 'manifest.json')
  checkManifest(manifest, expected).forEach((p) => problems.push(p))

  // The README describes the same build this archive is: a watch added or
  // dropped by a build would otherwise leave it listing the old package.
  const stated = statedBuild(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'))
  buildProblems(stated, manifest).forEach((p) => problems.push(p))

  // A package the manifest does not name would still sit in the archive.
  names
    .filter((name) => /\.zpk$/.test(name))
    .forEach((name) => {
      if (!manifest.zpks.some((entry) => entry.name === name)) {
        problems.push(name + ' is in the package but not in manifest.json')
      }
    })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tempest-verify-'))
  try {
    manifest.zpks.forEach((entry) => {
      if (names.indexOf(entry.name) === -1) {
        problems.push(entry.name + ' is listed in manifest.json but missing from the package')
        return
      }
      const zpkPath = path.join(dir, entry.name)
      const bytes = member(filePath, entry.name)
      fs.writeFileSync(zpkPath, bytes)
      // The file name is the md5 of the package: a mismatch means the archive
      // was assembled with a stale or corrupted member.
      const md5 = crypto.createHash('md5').update(bytes).digest('hex')
      if (entry.md5 && md5 !== entry.md5) problems.push(entry.name + ' has md5 ' + md5 + ', not ' + entry.md5)
      checkInnerApp(packageJson(zpkPath), expected).forEach((p) =>
        problems.push(entry.name + ': ' + p)
      )
      // The page's own strings are part of the package, not of the sources: a
      // page that asked the wrong translation module shipped every label as the
      // word "undefined" and every other check stayed green.
      const page = pageBundle(zpkPath, expected.page, dir)
      if (page === null) {
        problems.push(entry.name + ': the page bundle is missing')
      } else {
        checkPageI18n(page, entry.name + ' page').forEach((p) => problems.push(p))
      }
      // The page's own translation tables: zeus writes every
      // page/i18n/<locale>.po into device.zip as assets/raw/locale/<locale>.btxt,
      // and the watch reads its labels from the table for the watch language.
      pageLocales.forEach((loc) => {
        const localePath = 'assets/raw/locale/' + loc.locale + '.btxt'
        const bytes = deviceMember(zpkPath, localePath, dir)
        const where = entry.name + ' page locale' + (loc.locale === 'en-US' ? '' : ' ' + loc.locale)
        if (bytes === null) {
          problems.push(entry.name + ': the page locale ' + localePath + ' is missing')
        } else {
          checkPageLocale(bytes, loc.pairs, where).forEach((p) => problems.push(p))
        }
      })
      const settings = settingsBundle(zpkPath, expected.setting, dir)
      if (settings === null) {
        problems.push(entry.name + ': the settings page is missing')
      } else {
        settingsLocales.forEach((loc) => {
          const where = entry.name + ' settings page' + (loc.locale === 'en-US' ? '' : ' ' + loc.locale)
          checkSettingsI18n(settings, loc.pairs, where).forEach((p) => problems.push(p))
        })
      }
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }

  return { problems, packages: manifest.zpks.length }
}

function main() {
  const arg = process.argv[2]
  let file = arg
  if (!file) {
    if (!fs.existsSync(DIST)) {
      console.error('No .zab given and dist/ does not exist: run npx zeus build first')
      process.exit(1)
    }
    const found = fs.readdirSync(DIST).filter((f) => f.endsWith('.zab')).sort()
    if (found.length !== 1) {
      console.error('Expected one .zab in dist/, found ' + found.length)
      process.exit(1)
    }
    file = path.join(DIST, found[0])
  }

  let result
  try {
    result = verify(file)
  } catch (e) {
    console.log('::error::' + (e && e.message ? e.message : e))
    process.exit(1)
  }
  if (result.problems.length) {
    result.problems.forEach((p) => console.log('::error::' + p))
    console.log('\n' + path.basename(file) + ' does not match app.json')
    process.exit(1)
  }
  console.log(
    path.basename(file) + ': ' + result.packages + ' device packages carry the app.json version, ' +
    'app id, permissions, module paths, the @zos/i18n page strings, every page locale string and ' +
    'every settings string in every language'
  )
}

module.exports = {
  expectedFrom,
  checkManifest,
  checkInnerApp,
  checkPageI18n,
  poStrings,
  btxtStrings,
  checkPageLocale,
  checkSettingsI18n,
  localeProblems,
  statedBuild,
  buildProblems
}

if (require.main === module) main()
