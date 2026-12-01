// Works out which release a run publishes, and whether there is anything to do.
//
//   node scripts/release-tag.cjs
//
// Reads the GitHub Actions environment (GITHUB_EVENT_NAME, GITHUB_REF_TYPE,
// GITHUB_REF_NAME), asks gh whether that release already exists, writes
// `tag=` and `exists=` to $GITHUB_OUTPUT, and exits 1 with a ::error:: line
// when the run must not publish. This lives here rather than in the workflow's
// shell so the cases below are unit tested by `npm test`, not only by a run.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')

// A pushed tag has to be the version the package will claim. Every other
// trigger (a push to main, a manual run) takes the tag from app.json.
//
// A pushed tag that finds its release already there is a real mistake. A push
// to main that finds it is just a push without a version bump, so it skips
// instead of failing. `releaseExists(tag)` is injected so this can be tested
// without gh.
function planRelease(trigger, releaseExists) {
  const fromTag = trigger.event === 'push' && trigger.refType === 'tag'
  const tag = fromTag ? trigger.refName : 'v' + trigger.version

  if (fromTag && tag !== 'v' + trigger.version) {
    return { error: 'tag ' + tag + ' does not match app.json (' + trigger.version + ')' }
  }

  const exists = !!releaseExists(tag)
  if (fromTag && exists) return { error: 'release ' + tag + ' already exists', tag: tag }
  return { tag: tag, exists: exists }
}

function main() {
  const trigger = {
    event: process.env.GITHUB_EVENT_NAME || '',
    refType: process.env.GITHUB_REF_TYPE || '',
    refName: process.env.GITHUB_REF_NAME || '',
    version: JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app.version.name
  }

  const result = planRelease(trigger, function (tag) {
    return spawnSync('gh', ['release', 'view', tag], { stdio: 'ignore' }).status === 0
  })

  if (result.error) {
    console.log('::error::' + result.error)
    process.exit(1)
  }

  const output = process.env.GITHUB_OUTPUT
  if (output) fs.appendFileSync(output, 'tag=' + result.tag + '\nexists=' + result.exists + '\n')
  if (result.exists) console.log(result.tag + ' is already published: nothing to do')
  else console.log('publishing ' + result.tag)
}

module.exports = { planRelease }

if (require.main === module) main()
