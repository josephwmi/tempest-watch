// Keeps the version numbers honest.
//
//   node scripts/release-notes.cjs          check the docs against app.json
//   node scripts/release-notes.cjs --write  fix the version lines in place
//
// app.json is the single source of truth. The README, the install guides, the
// preview page, package.json and package-lock.json have all drifted from it
// before; this script is the one place that decides what they should say, so
// they cannot drift apart again. --write fixes what it can and then checks
// again, so it only reports a problem it could not repair.
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
const version = appJson.app.version.name
const tag = 'v' + version

const DOCS = ['README.md', 'docs/INSTALL.md', 'docs/INSTALL-ALT.md', 'docs/app-preview.html']
const docPaths = DOCS.map((f) => path.join(ROOT, f))
const readmePath = path.join(ROOT, 'README.md')
const previewPath = path.join(ROOT, 'docs/app-preview.html')
const pkgPath = path.join(ROOT, 'package.json')
const lockPath = path.join(ROOT, 'package-lock.json')
const changelogPath = path.join(ROOT, 'CHANGELOG.md')

const releaseLink = `https://github.com/josephwmi/tempest-watch/releases/tag/${tag}`
const assetLink = `https://github.com/josephwmi/tempest-watch/releases/download/${tag}/tempest-watch-balance2.zab`

// README: the two badges, the release lines and the "Current version" line.
const README_RULES = [
  { test: /version-\d+\.\d+\.\d+-/, want: `version-${version}-` },
  { test: /release-v\d+\.\d+\.\d+-/, want: `release-${tag}-` },
  { test: /Current version: \*\*\d+\.\d+\.\d+\*\*/, want: `Current version: **${version}**` }
]
// The preview page names the version in prose: "Zepp OS 5, version 2.5.0."
const PREVIEW_RULE = { test: /version \d+\.\d+\.\d+\./, want: `version ${version}.` }

// The "how to cut a release" examples name the version too: the command that
// prepares it and the tag a republish runs from. They go stale the same way the
// badges do, so --write fixes them and check() reports them.
const EXAMPLE_RULES = (at) => [
  { test: /release:prepare \d+\.\d+\.\d+/g, want: `release:prepare ${at}` },
  { test: /--ref v\d+\.\d+\.\d+/g, want: `--ref v${at}` }
]

// The stale examples in one text, and that text with every one of them at this
// version. Pure, so the tests can use them without touching the documentation.
function exampleProblems(source, at) {
  const problems = []
  for (const rule of EXAMPLE_RULES(at)) {
    for (const example of source.match(rule.test) || []) {
      if (example !== rule.want) problems.push(`${example} should be ${rule.want}`)
    }
  }
  return problems
}

function setExamples(source, at) {
  let out = source
  for (const rule of EXAMPLE_RULES(at)) out = out.replace(rule.test, rule.want)
  return out
}

const releaseRef = /releases\/(tag|download)\/v\d+\.\d+\.\d+/g

function check() {
  const problems = []

  const readme = fs.readFileSync(readmePath, 'utf8')
  for (const rule of README_RULES) {
    const match = readme.match(rule.test)
    if (!match) problems.push(`README missing: ${rule.want}`)
    else if (match[0] !== rule.want) problems.push(`README stale: ${match[0]} should be ${rule.want}`)
  }

  const preview = fs.readFileSync(previewPath, 'utf8')
  const shown = preview.match(PREVIEW_RULE.test)
  if (!shown) problems.push(`docs/app-preview.html missing: ${PREVIEW_RULE.want}`)
  else if (shown[0] !== PREVIEW_RULE.want) {
    problems.push(`docs/app-preview.html stale: ${shown[0]} should be ${PREVIEW_RULE.want}`)
  }

  // Every release link anywhere in the documentation must point at this version.
  for (const file of docPaths) {
    const src = fs.readFileSync(file, 'utf8')
    const refs = src.match(releaseRef) || []
    for (const ref of refs) {
      if (ref.indexOf('/' + tag) === -1) {
        problems.push(`${path.relative(ROOT, file)} points at ${ref}, not ${tag}`)
      }
    }
    // The built package's file name carries the version too.
    const names = src.match(/1138029-Tempest-\d+\.\d+\.\d+-/g) || []
    for (const name of names) {
      if (name !== `1138029-Tempest-${version}-`) {
        problems.push(`${path.relative(ROOT, file)} names ${name}, not 1138029-Tempest-${version}-`)
      }
    }
    for (const problem of exampleProblems(src, version)) {
      problems.push(`${path.relative(ROOT, file)}: ${problem}`)
    }
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  if (pkg.version !== version) problems.push(`package.json is ${pkg.version}, app.json is ${version}`)

  // The newest changelog entry is the release being cut. --write cannot invent
  // the words, so this one only ever reports.
  const changelog = fs.readFileSync(changelogPath, 'utf8')
  const top = changelog.match(/^## (.+)$/m)
  if (!top) problems.push('CHANGELOG.md has no "## <version>" entry')
  else if (top[1].trim() !== version) {
    problems.push(`CHANGELOG.md starts at ${top[1].trim()}, app.json is ${version}`)
  }

  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
  if (lock.version !== version) {
    problems.push(`package-lock.json is ${lock.version}, app.json is ${version}`)
  }
  const lockRoot = lock.packages && lock.packages['']
  if (lockRoot && lockRoot.version !== version) {
    problems.push(`package-lock.json packages[""] is ${lockRoot.version}, app.json is ${version}`)
  }

  return problems
}

function write() {
  for (const file of docPaths) {
    let src = fs.readFileSync(file, 'utf8')
    src = src.replace(/version-\d+\.\d+\.\d+-/g, `version-${version}-`)
    src = src.replace(/release-v\d+\.\d+\.\d+-/g, `release-${tag}-`)
    src = src.replace(/Current version: \*\*\d+\.\d+\.\d+\*\*/g, `Current version: **${version}**`)
    src = src.replace(/version \d+\.\d+\.\d+\./g, `version ${version}.`)
    src = src.replace(/releases\/tag\/v\d+\.\d+\.\d+/g, `releases/tag/${tag}`)
    src = src.replace(/releases\/download\/v\d+\.\d+\.\d+/g, `releases/download/${tag}`)
    src = src.replace(/1138029-Tempest-\d+\.\d+\.\d+-/g, `1138029-Tempest-${version}-`)
    src = setExamples(src, version)
    fs.writeFileSync(file, src)
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  pkg.version = version
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')

  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
  lock.version = version
  if (lock.packages && lock.packages['']) lock.packages[''].version = version
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
}

// The body of the changelog entry for a version, without its heading: the
// release page already carries the version as its title. Used by the release
// workflow so the page says what the changelog says instead of a generated
// commit list.
function notesSection(text, want) {
  const start = text.indexOf('## ' + want)
  if (start === -1) return ''
  const after = text.slice(start)
  const lineEnd = after.indexOf('\n')
  if (lineEnd === -1) return ''
  const body = after.slice(lineEnd + 1)
  const next = body.indexOf('\n## ')
  return (next === -1 ? body : body.slice(0, next)).trim()
}

if (process.argv.includes('--notes')) {
  const body = notesSection(fs.readFileSync(changelogPath, 'utf8'), version)
  if (!body) {
    console.error(`CHANGELOG.md has no ${version} entry to publish`)
    process.exit(1)
  }
  process.stdout.write(body + '\n')
  process.exit(0)
}

if (process.argv.includes('--write')) {
  write()
  console.log(`version lines set to ${version}`)
}

const problems = check()
module.exports = { notesSection, check, version, exampleProblems, setExamples }

// Only the command line reports: requiring this file from the tests must not
// print, let alone exit, when the documentation is stale.
if (require.main === module) {
  if (problems.length) {
    console.error('Docs are out of step with app.json (' + version + '):')
    problems.forEach((p) => console.error('  - ' + p))
    console.error('Run: node scripts/release-notes.cjs --write')
    process.exit(1)
  }

  console.log(`README, install guides, preview page, changelog, package.json and package-lock.json match app.json: ${version}`)
  console.log(`  release: ${releaseLink}`)
  console.log(`  package: ${assetLink}`)
}
