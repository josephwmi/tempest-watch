// Starts the next version: bumps app.json, opens a changelog entry for it and
// regenerates the preview page.
//
//   npm run release:prepare <version>
//   npm run release:prepare <version> --code <higher-code>
//   npm run release:prepare <version> --dry-run
//
// It does not invent the changelog words: it inserts the heading and leaves the
// bullets for you. `node scripts/release-notes.cjs --write` then updates every
// document that names the version, and regenerates the preview page.
//
// Nothing is written until the bump is known to be safe: the code must be above
// every published release (read from the local tags and from gh), the tree must
// be the one that was published, and the working tree must be clean. A check
// that could not run is said out loud rather than passing quietly. The decisions
// are pure and unit tested; `npm run release:doctor` answers the same questions
// about a checkout without writing anything.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const NOTES = require('./release-notes.cjs')
const { previousReleaseLookup } = require('./release-tag.cjs')

const ROOT = path.join(__dirname, '..')
const APP = path.join(ROOT, 'app.json')
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md')

// The checks `npm run check` runs that can pass before the changelog entry is
// filled in. --check-entry is deliberately not here: release:prepare leaves the
// entry empty on purpose, and CI refuses that until it has words. The code check
// comes first, because the bump has just written that code: a code that is not
// the one the version derives rolls the bump back instead of being committed.
const POST_CHECKS = [
  ['check-version-code.cjs', []],
  ['check-i18n.cjs', []],
  ['make-preview.cjs', ['--check']]
]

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

function usage() {
  console.error('usage: node scripts/prepare-release.cjs <version> [--code N] [--dry-run] [--allow-dirty] [--allow-stale]')
}

function parseArgs(argv) {
  const opts = { version: '', code: undefined, dryRun: false, allowDirty: false, allowStale: false, error: '' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--code') {
      const value = argv[++i]
      opts.code = value === undefined ? NaN : Number(value)
      continue
    }
    if (arg === '--dry-run') {
      opts.dryRun = true
      continue
    }
    if (arg === '--allow-dirty') {
      opts.allowDirty = true
      continue
    }
    if (arg === '--allow-stale') {
      opts.allowStale = true
      continue
    }
    if (arg.charAt(0) === '-') {
      opts.error = 'unknown option ' + arg
      continue
    }
    if (!opts.version) opts.version = arg
  }
  return opts
}

// The store's version code, derived from the version so the two cannot drift:
// major*10000 + minor*100 + patch. A version newer than the published one then
// always carries a higher code, which is the only thing the store checks.
function codeForVersion(version) {
  const parts = parseVersion(version)
  if (!parts) return NaN
  if (parts[1] > 99 || parts[2] > 99) return NaN
  return parts[0] * 10000 + parts[1] * 100 + parts[2]
}

// The next version must be new and moving forward; the code must too, because
// the watch app store ignores a package whose code is not higher. --code still
// overrides it for the odd reseed.
function planBump(current, next, code) {
  if (!parseVersion(next)) return { error: 'version must be three numbers, like 1.2.3; got ' + next }
  if (compareVersions(next, current.name) <= 0) {
    return { error: next + ' is not newer than ' + current.name }
  }
  const bumped = typeof code === 'number' ? code : codeForVersion(next)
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
  const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' })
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
function skipWhy(problem) {
  if (problem === 'not installed') return 'gh is not installed'
  if (problem === 'not authenticated') return 'gh is not authenticated: run gh auth login'
  return 'gh could not read the last release'
}

function skipNote(problem) {
  if (!problem) return ''
  return 'note: skipped the version-code check, ' + skipWhy(problem) + '.'
}

// What to tell the person running the bump: nothing when a full comparison ran,
// a note when only the local tags could be read, and a note when nothing could.
function lookupNotes(lookup) {
  const notes = []
  if (!lookup) return notes
  if (lookup.skipped) {
    const note = skipNote(lookup.skipped)
    if (note) notes.push(note)
  } else if (lookup.previous && lookup.ghProblem) {
    notes.push('note: compared with the local tag ' + lookup.previous.tag + ' because ' + skipWhy(lookup.ghProblem) + '.')
  }
  return notes
}

// Preparing from a tree that predates the last release produces a version whose
// notes and diff miss whatever shipped since. The app.json in front of you has
// to be the one that was published before the next one can be cut from it.
function staleProblem(current, previous) {
  if (!previous) return null
  if (previous.tag === 'v' + current) return null
  return 'this tree is ' + current + ' but the last published release is ' + previous.tag +
    ': update before preparing the next version (or pass --allow-stale)'
}

// Uncommitted work would be swept into the release commit or lost in the
// rollback, and the version lines are rewritten underneath it.
function dirtyProblem(statusText) {
  const lines = String(statusText || '')
    .split(/\r?\n/)
    .filter((line) => line.trim())
  if (!lines.length) return null
  const many = lines.length !== 1
  return 'the working tree has ' + lines.length + ' uncommitted change' + (many ? 's' : '') +
    ': commit or stash ' + (many ? 'them' : 'it') + ', or pass --allow-dirty'
}

// Every refusal, in one place, so the tests can drive it with a lookup and a
// `git status` string instead of a network and a checkout.
function planPreparation(current, next, options) {
  const opts = options || {}
  const plan = planBump(current, next, opts.code)
  if (plan.error) return { error: plan.error, notes: [] }

  const previous = opts.previous || null
  const notes = lookupNotes({ previous: previous, skipped: opts.skipped, ghProblem: opts.ghProblem })
  const codeProblem = checkCode(plan.code, previous)
  if (codeProblem) return { error: codeProblem, notes: notes }

  if (!opts.allowStale) {
    const stale = staleProblem(current.name, previous)
    if (stale) return { error: stale, notes: notes }
  }
  if (!opts.allowDirty) {
    const dirty = dirtyProblem(opts.dirty)
    if (dirty) return { error: dirty, notes: notes }
  }
  return { plan: plan, notes: notes }
}

function gitStatus() {
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
  return status.status === 0 ? status.stdout : ''
}

function runPostChecks() {
  for (const [file, flags] of POST_CHECKS) {
    const result = spawnSync(process.execPath, [path.join(__dirname, file)].concat(flags), {
      cwd: ROOT,
      stdio: 'inherit'
    })
    if (result.status !== 0) {
      return { failed: file + (flags.length ? ' ' + flags.join(' ') : ''), status: result.status || 1 }
    }
  }
  return { failed: '', status: 0 }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.error) {
    console.error(opts.error)
    usage()
    process.exit(1)
  }
  if (!opts.version) {
    usage()
    process.exit(1)
  }

  const app = JSON.parse(fs.readFileSync(APP, 'utf8'))
  const repo = repoSlug()
  const lookup = repo
    ? previousReleaseLookup(repo)
    : { previous: null, skipped: '', source: '', ghProblem: '' }

  const outcome = planPreparation(app.app.version, opts.version, {
    code: opts.code,
    previous: lookup.previous,
    skipped: lookup.skipped,
    ghProblem: lookup.ghProblem,
    dirty: opts.allowDirty ? '' : gitStatus(),
    allowDirty: opts.allowDirty,
    allowStale: opts.allowStale
  })

  outcome.notes.forEach((note) => console.error(note))
  if (outcome.error) {
    console.error(outcome.error)
    process.exit(1)
  }

  const plan = outcome.plan
  if (opts.dryRun) {
    const previous = lookup.previous
    console.log('dry run: nothing was written')
    console.log('  app.json: ' + app.app.version.name + ' -> ' + plan.name +
      ' (code ' + app.app.version.code + ' -> ' + plan.code + ')')
    console.log('  compared with: ' + (previous ? previous.tag + ' (code ' + previous.code + ', ' + lookup.source + ')' : 'nothing'))
    console.log('  changelog: a new "' + plan.name + '" entry, bullets left for you')
    console.log('  then: release-notes.cjs --write rewrites the README, install guides, preview page and package files')
    return
  }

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
    cwd: ROOT,
    stdio: 'inherit'
  })
  if (wrote.status !== 0) {
    restore()
    console.error('A step failed, so every file it writes was put back')
    process.exit(wrote.status || 1)
  }

  // The bump rewrote every version line in the tree; check what CI checks now,
  // rather than leaving a red run after the commit.
  const verified = runPostChecks()
  if (verified.failed) {
    restore()
    console.error('A check failed after the bump (' + verified.failed + '), so every file it writes was put back')
    process.exit(verified.status || 1)
  }

  console.log('\napp.json is now ' + plan.name + ' (code ' + plan.code + ').')
  console.log('Fill in the CHANGELOG.md entry (npm run check refuses an empty one), then commit: the merge publishes ' + plan.name + '.')
}

module.exports = {
  parseVersion,
  compareVersions,
  codeForVersion,
  planBump,
  bumpAppJson,
  insertChangelog,
  checkCode,
  skipNote,
  lookupNotes,
  staleProblem,
  dirtyProblem,
  planPreparation,
  parseArgs,
  repoSlug,
  POST_CHECKS
}

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error(e && e.message ? e.message : e)
    process.exit(1)
  }
}
