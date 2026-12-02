// Works out which release a run publishes, and whether there is anything to do.
//
//   node scripts/release-tag.cjs
//
// Reads the GitHub Actions environment (GITHUB_EVENT_NAME, GITHUB_REF_TYPE,
// GITHUB_REF_NAME, REPUBLISH, DRY_RUN), asks gh whether that release already
// exists and what the last one was, writes `tag=`, `exists=` and `replace=` to
// $GITHUB_OUTPUT, and exits 1 with a ::error:: line when the run must not
// publish. This lives here rather than in the workflow's shell so the cases
// below are unit tested by `npm test`.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')

// A pushed tag (or a run started from a tag) has to be the version the package
// will claim. Every other trigger (a push to main, a manual run on main) takes
// the tag from app.json.
//
// A pushed tag that finds its release already there is a real mistake unless the
// run asked to replace its asset. A push to main that finds it is just a push
// without a version bump, so it skips instead of failing.
//
// A new release must also carry a version code above the last one: the watch
// app store keys on it, so a package with an equal or lower code never installs
// as an update. A replacement is the same version re-cut, so it skips that
// check. Both lookups are injected so this can be tested without gh.
function planRelease(trigger, releaseExists, previousRelease) {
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
    const previous = typeof previousRelease === 'function' ? previousRelease() : previousRelease
    const code = Number(trigger.code)
    const previousCode = previous ? Number(previous.code) : NaN
    if (isFinite(code) && isFinite(previousCode) && code <= previousCode) {
      return {
        error:
          'version code ' + code + ' is not newer than ' + previousCode +
          ' in ' + previous.tag + ': bump app.version.code',
        tag: tag
      }
    }
  }

  return { tag: tag, exists: false, replace: replace }
}

function appVersion() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app
  return { name: app.version.name, code: app.version.code }
}

// The newest published release, and the version code inside its app.json. Any
// failure reads as "no previous release": an API hiccup must not block a
// publish, and the check is still covered by the unit tests.
function previousRelease(repo) {
  const list = spawnSync('gh', ['release', 'list', '--limit', '1', '--json', 'tagName'], {
    encoding: 'utf8'
  })
  if (list.status !== 0 || !list.stdout) return null
  let tag = ''
  try {
    const releases = JSON.parse(list.stdout)
    tag = (releases[0] && releases[0].tagName) || ''
  } catch (e) {
    return null
  }
  if (!tag || !repo) return null

  const raw = spawnSync(
    'gh',
    ['api', 'repos/' + repo + '/contents/app.json?ref=' + tag, '-H', 'Accept: application/vnd.github.raw'],
    { encoding: 'utf8' }
  )
  if (raw.status !== 0 || !raw.stdout) return null
  try {
    const previous = JSON.parse(raw.stdout).app.version
    return { tag: tag, code: previous.code }
  } catch (e) {
    return null
  }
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

  const result = planRelease(
    trigger,
    function (tag) {
      return spawnSync('gh', ['release', 'view', tag], { stdio: 'ignore' }).status === 0
    },
    function () {
      return previousRelease(process.env.GITHUB_REPOSITORY || '')
    }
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
  if (result.dryRun) console.log('dry run: building ' + result.tag + ' without publishing')
  else if (result.replace) console.log('republishing ' + result.tag + ' (replacing the package)')
  else if (result.exists) console.log(result.tag + ' is already published: nothing to do')
  else console.log('publishing ' + result.tag + ' (code ' + trigger.code + ')')
}

module.exports = { planRelease, previousRelease }

if (require.main === module) main()
