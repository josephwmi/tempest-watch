// Answers "can I cut a release from this checkout, right now?"
//
//   npm run release:doctor
//   npm run release:doctor -- --ci
//
// Read-only: it asks the same questions release:prepare asks and prints the
// answers, so the reason a bump refuses — gh missing, gh logged out, a tree
// behind the release, uncommitted work, stale docs — is visible before anything
// is written. Exits 1 when something has to be fixed first.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { previousReleaseLookup } = require('./release-tag.cjs')
const notes = require('./release-notes.cjs')
const { repoSlug } = require('./prepare-release.cjs')
const { compareVersions } = require('./version.cjs')

const ROOT = path.join(__dirname, '..')

// The version whose `gh auth status` output and flags the release scripts are
// written against. Older versions still work for most commands, but the login
// hint this tooling matches on has moved before.
const MIN_GH = '2.40.0'

function versionAtLeast(actual, minimum) {
  const a = String(actual || '').replace(/^v/, '').split('.').map(Number)
  const b = String(minimum || '').replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const x = a[i] || 0
    const y = b[i] || 0
    if (x !== y) return x > y
  }
  return true
}

// What `gh auth status` says, whether it exits zero or not: a missing scope is
// reported with exit code 1, and still carries a logged-in account.
function parseAuthStatus(text) {
  const source = String(text || '')
  const state = { loggedIn: false, account: '', scopes: [], missingScopes: [] }
  const logged = source.match(/Logged in to \S+ account (\S+)/i)
  if (logged) {
    state.loggedIn = true
    state.account = logged[1]
  }
  const quoted = (line) => (line.match(/'[^']+'/g) || []).map((s) => s.replace(/'/g, ''))
  const scopes = source.match(/Token scopes: ([^\r\n]+)/i)
  if (scopes) state.scopes = quoted(scopes[1])
  const missing = source.match(/Missing required token scopes: ([^\r\n]+)/i)
  if (missing) state.missingScopes = quoted(missing[1])
  return state
}

// `--ci` says the checkout is a branch in a workflow, not the machine that will
// cut the release: there is no personal gh login there, and a branch sits behind
// main until it merges. Those two checks report and step aside instead of failing
// the push. Everything else still fails, because a tree behind the published
// release or a drifted doc is a mistake wherever it is found.
function parseArgs(argv) {
  const opts = { ci: false, error: '' }
  for (const arg of argv) {
    if (arg === '--ci') opts.ci = true
    if (arg !== '--ci' && arg.charAt(0) === '-') opts.error = 'unknown option ' + arg
  }
  return opts
}

// app.json against the last published release. Behind it means the bump was cut
// from an old tree, which is a mistake anywhere. Ahead of it is the window
// between a bump commit and the publish that follows: CI runs inside that window
// and reports it, but on a machine release:prepare refuses the tree as stale, so
// there the doctor fails rather than promising a bump that would be refused.
function releaseComparison(current, tag, ci) {
  const order = compareVersions(current, String(tag || '').replace(/^v/, ''))
  if (order < 0) {
    return {
      status: 'fail',
      text: 'app.json is ' + current + ', the last published release is ' + tag + ': this tree is behind the release'
    }
  }
  if (order > 0) {
    if (ci) {
      return {
        status: 'warn',
        text: 'app.json is ' + current + ', ahead of the last published release ' + tag + ': that release is still to be published'
      }
    }
    return {
      status: 'fail',
      text: 'app.json is ' + current + ', ahead of the last published release ' + tag +
        ': publish it first, or release:prepare refuses this tree as stale'
    }
  }
  return null
}

// A workflow checkout has no personal login, so there the missing one is said
// out loud and the GH_TOKEN the workflow sets is what makes the published
// release readable; on a machine it is the login the bump needs. The baseline
// warning names the same remedy, so the two cannot drift apart.
const NO_LOGIN_CI = 'gh has no login in this checkout: set GH_TOKEN to read the published release here'
const NO_LOGIN_LOCAL = 'gh is not authenticated: run gh auth login'

function authVerdict(state, ci) {
  if (state.loggedIn) {
    return {
      status: 'ok',
      text: 'gh is authenticated as ' + state.account + ' (' + (state.scopes.join(', ') || 'no scopes reported') + ')'
    }
  }
  if (ci) {
    return { status: 'skip', text: NO_LOGIN_CI }
  }
  return { status: 'fail', text: NO_LOGIN_LOCAL }
}

// Why the baseline came from a local tag, and what to do about it, which
// depends on where the doctor runs. Anything else gh printed is passed through,
// since only its login hints are understood.
function ghWhy(problem, ci) {
  if (problem === 'not authenticated') return ci ? NO_LOGIN_CI : NO_LOGIN_LOCAL
  return 'gh said "' + problem + '"'
}

// With nothing readable to compare against, the failure says what is missing and
// the remedy for it, the same one the baseline warning names.
function missingBaseline(skipped, ci) {
  return 'cannot read the last published release (' + ghWhy(skipped, ci) +
    '): the version-code guard would be skipped'
}

// A branch is behind main until it merges, which is why CI reports the count
// instead of failing; the same count on a machine about to cut the release is
// the mistake this check exists for.
function behindVerdict(count, ci) {
  const n = Number(count) || 0
  if (n <= 0) return null
  const text = n + ' commit' + (n === 1 ? '' : 's') + ' behind origin/main'
  if (ci) return { status: 'skip', text: text + ': a branch is behind main until it merges' }
  return { status: 'fail', text: text + ': update before preparing a version' }
}

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.error) {
    console.error(opts.error + ': only --ci is accepted')
    process.exit(1)
  }
  const results = []
  const add = (status, text) => results.push({ status: status, text: text })

  // gh itself.
  const gh = spawnSync('gh', ['--version'], { encoding: 'utf8' })
  if (gh.status !== 0) {
    add('fail', 'gh is not installed, or not on PATH: install it, then open a new terminal')
  } else {
    const found = (String(gh.stdout).match(/(\d+\.\d+\.\d+)/) || [])[1] || ''
    if (versionAtLeast(found, MIN_GH)) add('ok', 'gh ' + found)
    else add('warn', 'gh ' + found + ' is older than ' + MIN_GH + ': upgrade before the login hint moves again')

    const probe = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' })
    const state = parseAuthStatus(String(probe.stdout || '') + String(probe.stderr || ''))
    const login = authVerdict(state, opts.ci)
    add(login.status, login.text)
    if (state.loggedIn && state.missingScopes.length) {
      add('warn', 'gh is missing the ' + state.missingScopes.join(', ') +
        ' scope: gh auth refresh -h github.com -s ' + state.missingScopes.join(','))
    }
  }

  // The working tree: the bump rewrites version lines under it.
  const status = git(['status', '--porcelain'])
  const dirty = String(status.stdout || '').split(/\r?\n/).filter((line) => line.trim())
  if (status.status !== 0) add('warn', 'git status could not be read: is this a git checkout?')
  else if (dirty.length) add('fail', dirty.length + ' uncommitted change' + (dirty.length === 1 ? '' : 's') + ': commit or stash before preparing a version')
  else add('ok', 'the working tree is clean')

  // How far from main: preparing from behind the release is the usual mistake.
  const fetched = git(['fetch', '--quiet', 'origin'])
  if (fetched.status !== 0) add('warn', 'could not reach origin: comparing with the last fetched origin/main')
  const behind = git(['rev-list', '--count', 'HEAD..origin/main'])
  const shared = git(['merge-base', 'HEAD', 'origin/main'])
  if (behind.status === 0 && shared.status !== 0) {
    add('warn', 'this checkout shares no history with origin/main: the branch comparison does not apply')
  } else if (behind.status === 0) {
    const count = Number(String(behind.stdout).trim() || 0)
    const drift = behindVerdict(count, opts.ci)
    if (drift) add(drift.status, drift.text)
    else add('ok', 'not behind origin/main')
  }

  // app.json against the published release, through the same lookup the bump uses.
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app
  const repo = repoSlug()
  if (!repo) {
    add('warn', 'no origin remote: the published release cannot be checked')
  } else {
    const lookup = previousReleaseLookup(repo)
    if (!lookup.previous) {
      add('fail', missingBaseline(lookup.skipped, opts.ci))
    } else {
      if (lookup.ghProblem) add('warn', 'read the baseline from the local tag ' + lookup.previous.tag + ': ' + ghWhy(lookup.ghProblem, opts.ci))
      const compared = releaseComparison(app.version.name, lookup.previous.tag, opts.ci)
      if (compared) add(compared.status, compared.text)
      else add('ok', 'app.json is ' + app.version.name + ' (code ' + app.version.code + '), matching ' + lookup.previous.tag +
        ' (published code ' + lookup.previous.code + ')')
    }
  }

  // The docs CI checks, through the same function CI runs.
  const problems = notes.check()
  if (problems.length) {
    add('fail', 'the docs have drifted from app.json (' + problems.length + ' problem' + (problems.length === 1 ? '' : 's') + ')')
    problems.forEach((problem) => add('', '       - ' + problem))
  } else {
    add('ok', 'the README, install guides, preview page, package files and changelog heading match app.json')
  }

  const width = 5
  for (const result of results) {
    console.log((result.status || '  ').padEnd(width) + result.text)
  }
  const failed = results.filter((result) => result.status === 'fail').length
  const warned = results.filter((result) => result.status === 'warn').length
  console.log('')
  if (failed) {
    console.log(failed + ' thing' + (failed === 1 ? '' : 's') + ' must be fixed before release:prepare.')
    process.exit(1)
  }
  console.log('Ready to prepare a version' + (warned ? ' (' + warned + ' warning' + (warned === 1 ? '' : 's') + ' above)' : '') + '.')
}

module.exports = {
  versionAtLeast,
  parseAuthStatus,
  parseArgs,
  releaseComparison,
  authVerdict,
  ghWhy,
  missingBaseline,
  behindVerdict,
  MIN_GH
}

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error(e && e.message ? e.message : e)
    process.exit(1)
  }
}
