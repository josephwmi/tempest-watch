// Works out which release a run publishes, and whether there is anything to do.
//
//   node scripts/release-tag.cjs
//
// Reads the GitHub Actions environment (GITHUB_REF_TYPE, GITHUB_REF_NAME,
// REPUBLISH, DRY_RUN), asks the local tags and gh what the last published
// release was, writes `tag=`, `exists=` and `replace=` to $GITHUB_OUTPUT, and
// exits 1 with a ::error:: line when the run must not publish. This lives here
// rather than in the workflow's shell so the cases below are unit tested by
// `npm test`.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')

// How many releases and tags the baseline search reads. The highest code is
// practically always near the top of the list, and a bound keeps a slow API
// from holding up a publish.
const DEPTH = 20

// A pushed tag (or a run started from a tag) has to be the version the package
// will claim. Every other trigger (a push to main, a manual run on main) takes
// the tag from app.json.
//
// A pushed tag that finds its release already there is a real mistake unless the
// run asked to replace its asset. A push to main that finds it is just a push
// without a version bump, so it skips instead of failing.
//
// A new release must carry a version code above every code already published:
// the watch app store keys on it, so a package with an equal or lower code never
// installs as an update. A baseline that cannot be read refuses the publish
// rather than passing blind, because this check is the last thing between a
// stale code and the store. A replacement is the same version re-cut, so it
// skips that check. The lookup is injected so this can be tested without gh.
function planRelease(trigger, releaseExists, previous) {
  const fromTag = trigger.refType === 'tag'
  const tag = fromTag ? trigger.refName : 'v' + trigger.version

  if (fromTag && tag !== 'v' + trigger.version) {
    return { error: 'tag ' + tag + ' does not match app.json (' + trigger.version + ')' }
  }

  const exists = !!releaseExists(tag)

  // A dry run is a build check, not a publish: it neither skips nor creates.
  if (trigger.dryRun) return { tag: tag, exists: false, replace: false, dryRun: true }

  if (exists && !trigger.replace) {
    if (fromTag) return { error: 'release ' + tag + ' already exists', tag: tag }
    return { tag: tag, exists: true, replace: false }
  }

  const replace = exists && !!trigger.replace

  // Looked up only when a new release will actually be published, so a skipped
  // push to main costs one gh call instead of two. A replacement is the same
  // version, so its own code is not a bar to clear.
  if (!replace) {
    const found = readPrevious(previous)
    const code = Number(trigger.code)
    if (found.skipped) {
      return {
        error:
          'cannot read the last published release (' + found.skipped +
          '): refusing to publish without the version-code check',
        tag: tag
      }
    }
    const previousCode = found.previous ? Number(found.previous.code) : NaN
    if (isFinite(code) && isFinite(previousCode) && code <= previousCode) {
      return {
        error:
          'version code ' + code + ' is not newer than ' + previousCode +
          ' in ' + found.previous.tag + ': bump app.version.code',
        tag: tag
      }
    }
  }

  return { tag: tag, exists: false, replace: replace }
}

// The third argument to planRelease is either the baseline itself (a {tag, code}
// object or null, which is what the tests pass) or a lookup result that also
// carries why it came back empty.
function readPrevious(value) {
  const found = typeof value === 'function' ? value() : value
  if (found && (found.previous !== undefined || found.skipped !== undefined)) {
    return { previous: found.previous || null, skipped: found.skipped || '' }
  }
  return { previous: found || null, skipped: '' }
}

function appVersion() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app
  return { name: app.version.name, code: app.version.code }
}

// Why a gh call produced nothing. An empty result is not the same as "there is
// no previous release": the guard is skipped either way, and an unauthenticated
// gh is the ordinary way that happens, so the caller has to be able to say so.
// gh prints its own hint, so that text is matched rather than the exit code.
// On a runner it names no login at all: it asks for GH_TOKEN instead, which
// says nothing about a host or a login, so that hint is matched too.
function classifyGhFailure(result) {
  if (result && result.error && result.error.code === 'ENOENT') return 'not installed'
  const text = String(((result && result.stderr) || '') + ((result && result.stdout) || '')).toLowerCase()
  if (
    text.indexOf('gh auth login') !== -1 ||
    text.indexOf('not logged into any github hosts') !== -1 ||
    text.indexOf('set the gh_token environment variable') !== -1
  ) {
    return 'not authenticated'
  }
  return 'unreadable'
}

// The release carrying the highest code among those that could be read.
//
// `gh release list --limit 1` answers with the newest *created* release, which
// is not the one with the highest code once a hotfix is published after a larger
// version: comparing against it would wave a duplicate code through. Codes only
// move forward, so the maximum is the baseline, whichever release happens to
// carry it.
function highestCode(releases) {
  let best = null
  for (const release of releases || []) {
    if (!release || !release.tag) continue
    const code = Number(release.code)
    if (!isFinite(code)) continue
    if (!best || code > best.code) best = { tag: release.tag, code: code }
  }
  return best
}

// The baseline from the tags this checkout already has. Every release is a tag,
// and the tag carries the app.json it shipped, so after `git fetch --tags` the
// comparison needs no network, no token and no scopes.
function previousFromTags(dir) {
  const at = dir || ROOT
  const list = spawnSync('git', ['tag', '--list', 'v*', '--sort=-v:refname'], {
    cwd: at,
    encoding: 'utf8'
  })
  if (list.status !== 0 || !list.stdout) return null
  const tags = String(list.stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, DEPTH)
  const releases = []
  for (const tag of tags) {
    const raw = spawnSync('git', ['show', tag + ':app.json'], { cwd: at, encoding: 'utf8' })
    if (raw.status !== 0 || !raw.stdout) continue
    try {
      releases.push({ tag: tag, code: JSON.parse(raw.stdout).app.version.code })
    } catch (e) {}
  }
  return highestCode(releases)
}

// The baseline from GitHub: every release it lists, read at its own tag.
function ghPrevious(repo) {
  const list = spawnSync('gh', ['release', 'list', '--limit', String(DEPTH), '--json', 'tagName'], {
    encoding: 'utf8'
  })
  if (list.status !== 0 || !list.stdout) {
    return { previous: null, skipped: classifyGhFailure(list) }
  }
  let tags = []
  try {
    tags = JSON.parse(list.stdout)
      .map((release) => release.tagName)
      .filter(Boolean)
  } catch (e) {
    return { previous: null, skipped: 'unreadable' }
  }
  if (!tags.length) return { previous: null, skipped: '' }
  if (!repo) return { previous: null, skipped: 'unreadable' }

  const releases = []
  for (const tag of tags) {
    const raw = spawnSync(
      'gh',
      ['api', 'repos/' + repo + '/contents/app.json?ref=' + tag, '-H', 'Accept: application/vnd.github.raw'],
      { encoding: 'utf8' }
    )
    if (raw.status !== 0 || !raw.stdout) continue
    try {
      releases.push({ tag: tag, code: JSON.parse(raw.stdout).app.version.code })
    } catch (e) {}
  }
  const best = highestCode(releases)
  return best ? { previous: best, skipped: '' } : { previous: null, skipped: 'unreadable' }
}

// The highest published code known to either source, plus what went wrong with
// gh. A checkout with tags still gets a real check when gh is missing or logged
// out; only a checkout with neither is left with nothing to compare against.
function previousReleaseLookup(repo) {
  const local = previousFromTags()
  const remote = repo ? ghPrevious(repo) : { previous: null, skipped: '' }
  const ghProblem = remote.skipped || ''
  const candidate = remote.previous && (!local || remote.previous.code >= local.code) ? remote.previous : local
  if (!candidate) return { previous: null, skipped: ghProblem, source: '', ghProblem: ghProblem }
  return {
    previous: candidate,
    skipped: '',
    source: candidate === remote.previous ? 'github' : 'tags',
    ghProblem: ghProblem
  }
}

function previousRelease(repo) {
  return previousReleaseLookup(repo).previous
}

function stepSummary(lines) {
  const file = process.env.GITHUB_STEP_SUMMARY
  if (!file) return
  try {
    fs.appendFileSync(file, lines.join('\n') + '\n')
  } catch (e) {}
}

function main() {
  const version = appVersion()
  const trigger = {
    refType: process.env.GITHUB_REF_TYPE || '',
    refName: process.env.GITHUB_REF_NAME || '',
    version: version.name,
    code: version.code,
    replace: process.env.REPUBLISH === 'true',
    dryRun: process.env.DRY_RUN === 'true'
  }

  let cached = null
  const lookup = function () {
    if (!cached) cached = previousReleaseLookup(process.env.GITHUB_REPOSITORY || '')
    return cached
  }

  const result = planRelease(
    trigger,
    function (tag) {
      return spawnSync('gh', ['release', 'view', tag], { stdio: 'ignore' }).status === 0
    },
    lookup
  )

  if (result.error) {
    console.log('::error::' + result.error)
    process.exit(1)
  }

  const output = process.env.GITHUB_OUTPUT
  if (output) {
    fs.appendFileSync(
      output,
      'tag=' + result.tag + '\nexists=' + result.exists + '\nreplace=' + result.replace + '\n'
    )
  }

  const found = cached
  const baseline = found && found.previous
  if (result.dryRun) console.log('dry run: building ' + result.tag + ' without publishing')
  else if (result.replace) console.log('republishing ' + result.tag + ' (replacing the package)')
  else if (result.exists) console.log(result.tag + ' is already published: nothing to do')
  else if (baseline) {
    console.log(
      'publishing ' + result.tag + ' (code ' + trigger.code + '), above code ' + baseline.code +
        ' in ' + baseline.tag + (found.source === 'tags' ? ' (from the local tag)' : '')
    )
  } else console.log('publishing ' + result.tag + ' (code ' + trigger.code + '), no earlier release to compare with')

  if (!result.exists && !result.dryRun) {
    stepSummary([
      '### Release ' + result.tag,
      '',
      '- version code: ' + trigger.code,
      baseline
        ? '- compared with: ' + baseline.tag + ' (code ' + baseline.code + ', ' + found.source + ')'
        : '- compared with: nothing (first release)'
    ])
  }
}

module.exports = {
  planRelease,
  previousRelease,
  previousReleaseLookup,
  previousFromTags,
  classifyGhFailure,
  highestCode
}

if (require.main === module) main()
