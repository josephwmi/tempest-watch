// Keeps the version numbers honest.
//
//   node scripts/release-notes.cjs               check the docs against app.json
//   node scripts/release-notes.cjs --write       fix the version lines in place
//   node scripts/release-notes.cjs --check-entry fail when the changelog entry is empty
//
// app.json is the single source of truth. The README, the install guides, the
// preview page, package.json and package-lock.json have all drifted from it
// before; this script is the one place that decides what they should say, so
// they cannot drift apart again. --write fixes what it can and then checks
// again, so it only reports a problem it could not repair.
//
// The version in docs/app-preview.html belongs to scripts/make-preview.cjs,
// which rewrites that page from page/content.js: this script only checks its
// release links and calls that generator from --write, so one line has one
// writer.
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
const version = appJson.app.version.name
const tag = 'v' + version

const DOCS = ['README.md', 'docs/INSTALL.md', 'docs/INSTALL-ALT.md', 'docs/app-preview.html']
const docPaths = DOCS.map((f) => path.join(ROOT, f))
const readmePath = path.join(ROOT, 'README.md')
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

// The republish example names the tag to republish, which is this release, so
// it follows the version like the badges do.
const REF_RULES = (at) => [
  { test: /--ref v\d+\.\d+\.\d+/g, want: `--ref v${at}` }
]

// The "cut a release" example names the version to prepare, which is the one
// after this one: naming this version would document a command that refuses to
// run. A placeholder, or a newer version, is left exactly as it is.
const PREPARE_EXAMPLE = /release:prepare ((?:\d+\.\d+\.\d+)|<next-version>)/g

// The versions the documentation may name besides the current one: releases it
// is telling the history of (the README and the alternate install guide).
const HISTORY = ['1.2.0', '1.3.0', '2.0.0', '2.1.0']

// The shapes the rules above own, so the backstop below does not report one of
// them a second time.
const OWNED = [
  /release:prepare\s*$/,
  /--ref\s+v?$/,
  /version-$/,
  /release-v$/,
  /releases\/(tag|download)\/$/,
  /1138029-Tempest-$/
]

function newer(a, b) {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i]
  }
  return false
}

// The stale examples in one text, and that text with every one of them fixed.
// The prepare example becomes the placeholder rather than a guessed version,
// because the next release is not known here. Pure, so the tests use them
// without touching the documentation.
function exampleProblems(source, at) {
  const problems = []
  for (const rule of REF_RULES(at)) {
    for (const example of source.match(rule.test) || []) {
      if (example !== rule.want) problems.push(`${example} should be ${rule.want}`)
    }
  }
  for (const example of source.match(PREPARE_EXAMPLE) || []) {
    const named = example.slice('release:prepare '.length)
    if (named !== '<next-version>' && !newer(named, at)) {
      problems.push(`${example} is not newer than ${at}: use release:prepare <next-version>`)
    }
  }
  return problems
}

function setExamples(source, at) {
  let out = source
  for (const rule of REF_RULES(at)) out = out.replace(rule.test, rule.want)
  out = out.replace(PREPARE_EXAMPLE, (example, named) =>
    named === '<next-version>' || newer(named, at) ? example : 'release:prepare <next-version>'
  )
  return out
}

// A version the documentation names that is neither this release nor one it is
// telling the history of, in a sentence no rule above knows. The rules only
// know the shapes somebody taught them; this catches the next one.
function versionProblems(source, at) {
  const problems = []
  const re = /(^|[^\w.])v?(\d+\.\d+\.\d+)(?![\w]|\.\d)/g
  let match
  while ((match = re.exec(source))) {
    const named = match[2]
    const before = source.slice(0, match.index + match[1].length)
    if (OWNED.some((owned) => owned.test(before))) continue
    if (named === at || HISTORY.indexOf(named) !== -1 || newer(named, at)) continue
    problems.push(`names ${named}, which is neither ${at} nor a release it is telling the history of`)
  }
  return problems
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
    for (const problem of versionProblems(src, version)) {
      problems.push(`${path.relative(ROOT, file)} ${problem}`)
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

  // The preview page's screens and version belong to its generator: it writes
  // both from page/content.js, so this script never edits that line itself.
  const preview = spawnSync(process.execPath, [path.join(__dirname, 'make-preview.cjs')], {
    stdio: 'inherit'
  })
  if (preview.status !== 0) {
    console.error('docs/app-preview.html was not regenerated')
    process.exit(preview.status || 1)
  }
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

// The release page is the changelog entry, so an entry holding only the empty
// bullet release:prepare inserts would publish "-" as the notes. --notes and
// --check-entry refuse it; the bump itself may leave it empty for whoever
// fills it in.
function entryProblems(text, want) {
  const body = notesSection(text, want)
  if (!body) return []
  const words = body
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .join('')
  if (words) return []
  return [`CHANGELOG.md has no words for ${want} yet: fill in the "## ${want}" entry`]
}

if (process.argv.includes('--notes')) {
  const changelog = fs.readFileSync(changelogPath, 'utf8')
  const body = notesSection(changelog, version)
  const words = entryProblems(changelog, version)
  if (!body) {
    console.error(`CHANGELOG.md has no ${version} entry to publish`)
    process.exit(1)
  }
  if (words.length) {
    words.forEach((word) => console.error(word))
    process.exit(1)
  }
  process.stdout.write(body + '\n')
  process.exit(0)
}

if (process.argv.includes('--write')) {
  write()
  console.log(`version lines set to ${version}`)
}

if (process.argv.includes('--check-entry')) {
  const words = entryProblems(fs.readFileSync(changelogPath, 'utf8'), version)
  if (words.length) {
    words.forEach((word) => console.error(word))
    process.exit(1)
  }
  console.log(`CHANGELOG.md has words for ${version}`)
  process.exit(0)
}

const problems = check()
module.exports = {
  notesSection,
  check,
  version,
  exampleProblems,
  setExamples,
  entryProblems,
  versionProblems,
  DOCS
}

// Only the command line reports: requiring this file from the tests must not
// print, let alone exit, when the documentation is stale.
if (require.main === module) {
  if (problems.length) {
    console.error('Docs are out of step with app.json (' + version + '):')
    problems.forEach((p) => console.error('  - ' + p))
    console.error('Run: node scripts/release-notes.cjs --write (a stray old version in prose has to be edited by hand)')
    process.exit(1)
  }

  console.log(`README, install guides, preview page, changelog, package.json and package-lock.json match app.json: ${version}`)
  console.log(`  release: ${releaseLink}`)
  console.log(`  package: ${assetLink}`)
}
