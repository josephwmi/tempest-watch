// app.json's version code must be the code its version derives.
//
//   node scripts/check-version-code.cjs
//
// The watch app store only installs an update whose code is above the published
// one, and release:prepare derives the code from the version (major*10000 +
// minor*100 + patch) so the two cannot drift. A code edited by hand breaks that
// quietly: the version still parses, the package still builds, and the store
// refuses the update weeks later. This runs from `npm run check`, which CI runs
// on every push.
const fs = require('fs')
const path = require('path')
const { codeForVersion } = require('./prepare-release.cjs')

const ROOT = path.join(__dirname, '..')

// The problem, or null when the code is the one the version derives.
function codeMismatch(version) {
  const name = version && version.name
  const derived = codeForVersion(name)
  if (!isFinite(derived)) {
    return 'version ' + name + ' cannot derive a version code: use x.y.z with the minor and patch under 100'
  }
  if (Number(version.code) !== derived) {
    return 'app.json has version code ' + version.code + ' but ' + name + ' derives ' + derived +
      ': run npm run release:prepare for the next version instead of editing the code'
  }
  return null
}

function main() {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app
  const problem = codeMismatch(app.version)
  if (problem) {
    console.error(problem)
    process.exit(1)
  }
  console.log('app.json version code ' + app.version.code + ' is the code ' + app.version.name +
    ' derives (major*10000 + minor*100 + patch)')
}

module.exports = { codeMismatch }

if (require.main === module) main()
