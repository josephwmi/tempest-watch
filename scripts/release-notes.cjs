// Keeps the version numbers honest.
//
//   node scripts/release-notes.cjs          check the docs against app.json
//   node scripts/release-notes.cjs --write  fix the version lines in place
//
// app.json is the single source of truth. The README, the install guides and
// package.json have all drifted from it before; this script is the one place
// that decides what they should say, so they cannot drift apart again.
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
const version = appJson.app.version.name
const tag = 'v' + version

const readmePath = path.join(ROOT, 'README.md')
const docPaths = ['README.md', 'docs/INSTALL.md', 'docs/INSTALL-ALT.md'].map((f) => path.join(ROOT, f))
const pkgPath = path.join(ROOT, 'package.json')

const wanted = [
  { test: /version-\d+\.\d+\.\d+-/, want: `version-${version}-` },
  { test: /release-v\d+\.\d+\.\d+-/, want: `release-${tag}-` },
  { test: /Current version: \*\*\d+\.\d+\.\d+\*\*/, want: `Current version: **${version}**` }
]

const releaseLink = `https://github.com/josephwmi/tempest-watch/releases/tag/${tag}`
const assetLink = `https://github.com/josephwmi/tempest-watch/releases/download/${tag}/tempest-watch-balance2.zab`

const problems = []

let readme = fs.readFileSync(readmePath, 'utf8')
for (const rule of wanted) {
  const match = readme.match(rule.test)
  if (!match) problems.push(`README missing: ${rule.want}`)
  else if (match[0] !== rule.want) problems.push(`README stale: ${match[0]} should be ${rule.want}`)
}

// Every release link anywhere in the documentation must point at this version.
const releaseRef = /releases\/(tag|download)\/v\d+\.\d+\.\d+/g
for (const file of docPaths) {
  const src = fs.readFileSync(file, 'utf8')
  const refs = src.match(releaseRef) || []
  for (const ref of refs) {
    if (ref.indexOf('/' + tag) === -1) {
      problems.push(`${path.relative(ROOT, file)} points at ${ref}, not ${tag}`)
    }
  }
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
if (pkg.version !== version) problems.push(`package.json is ${pkg.version}, app.json is ${version}`)

if (process.argv.includes('--write')) {
  for (const file of docPaths) {
    let src = fs.readFileSync(file, 'utf8')
    src = src.replace(/version-\d+\.\d+\.\d+-/g, `version-${version}-`)
    src = src.replace(/release-v\d+\.\d+\.\d+-/g, `release-${tag}-`)
    src = src.replace(/Current version: \*\*\d+\.\d+\.\d+\*\*/g, `Current version: **${version}**`)
    src = src.replace(/releases\/tag\/v\d+\.\d+\.\d+/g, `releases/tag/${tag}`)
    src = src.replace(/releases\/download\/v\d+\.\d+\.\d+/g, `releases/download/${tag}`)
    fs.writeFileSync(file, src)
  }
  pkg.version = version
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  console.log(`version lines set to ${version}`)
}

if (problems.length) {
  console.error('Docs are out of step with app.json (' + version + '):')
  problems.forEach((p) => console.error('  - ' + p))
  console.error('Run: node scripts/release-notes.cjs --write')
  process.exit(1)
}

console.log(`README, install guides and package.json match app.json: ${version}`)
console.log(`  release: ${releaseLink}`)
console.log(`  package: ${assetLink}`)
