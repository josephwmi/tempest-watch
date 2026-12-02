// Answers "can I cut a release from this checkout, right now?"
//
//   npm run release:doctor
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

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
}

function main() {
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

    const auth = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' })
    const state = parseAuthStatus(String(auth.stdout || '') + String(auth.stderr || ''))
    if (!state.loggedIn) {
      add('fail', 'gh is not authenticated: run gh auth login')
    } else {
      add('ok', 'gh is authenticated as ' + state.account + ' (' + (state.scopes.join(', ') || 'no scopes reported') + ')')
      if (state.missingScopes.length) {
        add('warn', 'gh is missing the ' + state.missingScopes.join(', ') +
          ' scope: gh auth refresh -h github.com -s ' + state.missingScopes.join(','))
      }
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
    if (count > 0) add('fail', count + ' commit' + (count === 1 ? '' : 's') + ' behind origin/main: update before preparing a version')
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
      add('fail', 'cannot read the last published release (' + lookup.skipped + '): the version-code guard would be skipped')
    } else {
      if (lookup.ghProblem) add('warn', 'read the baseline from the local tag ' + lookup.previous.tag + ': gh said "' + lookup.ghProblem + '"')
      if (lookup.previous.tag !== 'v' + app.version.name) {
        add('fail', 'app.json is ' + app.version.name + ', the last published release is ' + lookup.previous.tag +
          ': this tree is behind the release')
      } else {
        add('ok', 'app.json is ' + app.version.name + ', matching ' + lookup.previous.tag + ' (code ' + lookup.previous.code + ')')
      }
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

module.exports = { versionAtLeast, parseAuthStatus, MIN_GH }

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error(e && e.message ? e.message : e)
    process.exit(1)
  }
}
