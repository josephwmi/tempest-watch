// Starts the next version: bumps app.json, opens a changelog entry for it and
// regenerates the preview page.
//
//   npm run release:prepare <version>
//   npm run release:prepare <version> --code <higher-code>
//
// It does not invent the changelog words: it inserts the heading and leaves the
// bullets for you. `node scripts/release-notes.cjs --write` then updates every
// document that names the version, and regenerates the preview page. The
// version code is refused before anything is written when it is not above the
// last published release (read with gh; a check that cannot run is reported
// rather than passing quietly, and it is skipped when there is no remote or no
// release yet). Both helpers are pure and unit tested.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const NOTES = require('./release-notes.cjs')
const { previousReleaseLookup } = require('./release-tag.cjs')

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
  if (!parseVersion(next)) return { error: 'version must be three numbers, like 1.2.3; got ' + next }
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

// The repository 'owner/name' from origin, or '' when there is no remote: a
// shallow or offline checkout still prepares a bump, just without the check.
function repoSlug() {
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' })
  if (remote.status !== 0 || !remote.stdout) return ''
  const match = String(remote.stdout)
    .trim()
    .match(/github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/)
  return match ? match[1] + '/' + match[2] : ''
}

// The published package's code must move forward: the watch app store ignores
// an update whose code is not above the last published one. Caught here, before
// the bump is committed, rather than at publish time. Pure, so the tests use
// it without gh; no previous release means nothing to compare with.
function checkCode(code, previous) {
  if (!previous) return null
  if (Number(code) <= Number(previous.code)) {
    return 'version code ' + code + ' is not newer than ' + previous.code + ' in ' + previous.tag +
      ': pass --code above it'
  }
  return null
}

// Said out loud when the check could not run. Silence is indistinguishable from
// "the code is fine", and a skipped guard is how a stale code reaches the store.
function skipNote(problem) {
  if (!problem) return ''
  const why =
    problem === 'not installed'
      ? 'gh is not installed'
      : problem === 'not authenticated'
        ? 'gh is not authenticated: run gh auth login'
        : 'gh could not read the last release'
  return 'note: skipped the version-code check, ' + why + '.'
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

  // The code must move forward before anything is written.
  const repo = repoSlug()
  const lookup = repo ? previousReleaseLookup(repo) : { previous: null, skipped: '' }
  const codeProblem = checkCode(plan.code, lookup.previous)
  if (codeProblem) {
    console.error(codeProblem)
    process.exit(1)
  }
  const note = skipNote(lookup.skipped)
  if (note) console.error(note)

  // Every file the step below can write is put back if it fails: a
  // half-bumped tree is worse than none.
  const touched = [APP, CHANGELOG, path.join(ROOT, 'package.json'), path.join(ROOT, 'package-lock.json')]
    .concat(NOTES.DOCS.map((file) => path.join(ROOT, file)))
  const before = new Map()
  for (const file of touched) if (fs.existsSync(file)) before.set(file, fs.readFileSync(file))
  const restore = () => {
    for (const [file, bytes] of before) fs.writeFileSync(file, bytes)
  }

  fs.writeFileSync(APP, bumpAppJson(before.get(APP).toString('utf8'), plan))
  fs.writeFileSync(CHANGELOG, insertChangelog(before.get(CHANGELOG).toString('utf8'), plan.name))

  const wrote = spawnSync(process.execPath, [path.join(__dirname, 'release-notes.cjs'), '--write'], {
    stdio: 'inherit'
  })
  if (wrote.status !== 0) {
    restore()
    console.error('A step failed, so every file it writes was put back')
    process.exit(wrote.status || 1)
  }

  console.log('\napp.json is now ' + plan.name + ' (code ' + plan.code + ').')
  console.log('Fill in the CHANGELOG.md entry, then commit: the merge publishes ' + plan.name + '.')
}

module.exports = { parseVersion, compareVersions, planBump, bumpAppJson, insertChangelog, checkCode, skipNote }

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error(e && e.message ? e.message : e)
    process.exit(1)
  }
}
