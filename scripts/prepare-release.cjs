// Starts the next version: bumps app.json and opens a changelog entry for it.
//
//   npm run release:prepare 2.8.0
//   npm run release:prepare 2.8.0 --code 19
//
// It does not invent the changelog words: it inserts the heading and leaves the
// bullets for you. `node scripts/release-notes.cjs --write` then updates every
// document that names the version. Both helpers are pure and unit tested.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const APP = path.join(ROOT, 'app.json')
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md')

function parseVersion(text) {
  const m = String(text == null ? '' : text).trim().match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function compareVersions(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return 0
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  }
  return 0
}

// The next version must be new and moving forward; the code must too, because
// the watch app store ignores a package whose code is not higher.
function planBump(current, next, code) {
  if (!parseVersion(next)) return { error: 'version must look like 2.8.0, got ' + next }
  if (compareVersions(next, current.name) <= 0) {
    return { error: next + ' is not newer than ' + current.name }
  }
  const bumped = typeof code === 'number' ? code : Number(current.code) + 1
  if (!isFinite(bumped) || bumped <= Number(current.code)) {
    return { error: 'version code must be above ' + current.code }
  }
  return { name: next.trim(), code: bumped }
}

// app.json is patched in place rather than re-serialised: its formatting and
// line endings are part of the diff, and a whole-file rewrite hides the change.
function bumpAppJson(source, plan) {
  return source
    .replace(/("version"\s*:\s*\{[^}]*?"code"\s*:\s*)\d+/, '$1' + plan.code)
    .replace(/("version"\s*:\s*\{[^}]*?"name"\s*:\s*")[^"]*(")/, '$1' + plan.name + '$2')
}

// The new entry goes above the newest one, with a bullet to fill in. The file's
// own line ending is kept: a Windows checkout is CRLF, and writing LF into it
// would mix the two in one file.
function insertChangelog(text, version) {
  if (new RegExp('^## ' + version.replace(/\./g, '\\.') + '\r?$', 'm').test(text)) return text
  const first = text.search(/^## /m)
  if (first === -1) throw new Error('CHANGELOG.md has no "## <version>" entry to insert above')
  const eol = text.indexOf('\r\n') === -1 ? '\n' : '\r\n'
  const entry = '## ' + version + eol + eol + '- ' + eol + eol
  return text.slice(0, first) + entry + text.slice(first)
}

function main() {
  const next = process.argv[2]
  if (!next || next.startsWith('-')) {
    console.error('usage: node scripts/prepare-release.cjs <version> [--code N]')
    process.exit(1)
  }
  const app = JSON.parse(fs.readFileSync(APP, 'utf8'))
  const codeArg = process.argv.indexOf('--code')
  const code = codeArg === -1 ? undefined : Number(process.argv[codeArg + 1])

  const plan = planBump(app.app.version, next, code)
  if (plan.error) {
    console.error(plan.error)
    process.exit(1)
  }

  const appBefore = fs.readFileSync(APP)
  const logBefore = fs.readFileSync(CHANGELOG)
  fs.writeFileSync(APP, bumpAppJson(appBefore.toString('utf8'), plan))
  fs.writeFileSync(CHANGELOG, insertChangelog(logBefore.toString('utf8'), plan.name))

  const wrote = spawnSync(process.execPath, [path.join(__dirname, 'release-notes.cjs'), '--write'], {
    stdio: 'inherit'
  })
  if (wrote.status !== 0) {
    // A half-bumped tree is worse than none: put the two files back.
    fs.writeFileSync(APP, appBefore)
    fs.writeFileSync(CHANGELOG, logBefore)
    console.error('The documentation check failed, so app.json and CHANGELOG.md were restored')
    process.exit(wrote.status || 1)
  }

  console.log('\napp.json is now ' + plan.name + ' (code ' + plan.code + ').')
  console.log('Fill in the CHANGELOG.md entry, then commit: the merge publishes ' + plan.name + '.')
}

module.exports = { parseVersion, compareVersions, planBump, bumpAppJson, insertChangelog }

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error(e && e.message ? e.message : e)
    process.exit(1)
  }
}
