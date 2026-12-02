// Checks that the links this repository owns still resolve.
//
//   node scripts/check-links.cjs
//
// Only links to this repository are checked: release tags and download URLs go
// stale when a release is renamed or an asset is replaced, while
// tempestwx.com and the Zepp docs are somebody else's to keep alive. Run weekly
// from .github/workflows/links.yml, so rot shows up as a red run rather than as
// a user's dead download.
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const REPO = 'josephwmi/tempest-watch'
const DOCS = ['README.md', 'docs/INSTALL.md', 'docs/INSTALL-ALT.md', 'docs/app-preview.html']
// The URL that every install guide points at, built here because no document
// can contain this release's name before the release exists.
const ASSET_NAME = 'tempest-watch-balance2.zab'

function isRepoUrl(url) {
  const escaped = REPO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp('^https://(api\\.)?github\\.com/(repos/)?' + escaped + '($|[/?#])').test(url)
}

// Every repository-owned URL in one document, in order, without duplicates.
// Trailing punctuation is trimmed: markdown ends links with `)` and sentences
// with `.`.
function extractUrls(text) {
  const out = []
  const re = /https?:\/\/[^\s)"'<>\]]+/g
  let match = re.exec(text)
  while (match) {
    const url = match[0].replace(/[.,;:]+$/, '')
    if (isRepoUrl(url) && out.indexOf(url) === -1) out.push(url)
    match = re.exec(text)
  }
  return out
}

function documentedUrls() {
  const urls = []
  DOCS.forEach((rel) => {
    const file = path.join(ROOT, rel)
    if (!fs.existsSync(file)) return
    extractUrls(fs.readFileSync(file, 'utf8')).forEach((url) => {
      if (urls.indexOf(url) === -1) urls.push(url)
    })
  })
  return urls
}

// Every repository-owned URL with the documents that carry it, in the order the
// documents are read. One URL can appear in several guides, and a failing link
// that names its documents says which page has to change.
function documentedSources() {
  const sources = []
  const byUrl = new Map()
  DOCS.forEach((rel) => {
    const file = path.join(ROOT, rel)
    if (!fs.existsSync(file)) return
    extractUrls(fs.readFileSync(file, 'utf8')).forEach((url) => {
      if (!byUrl.has(url)) {
        const entry = { url: url, docs: [] }
        byUrl.set(url, entry)
        sources.push(entry)
      }
      byUrl.get(url).docs.push(rel)
    })
  })
  return sources
}

function currentVersion() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8')).app.version.name
}

function releaseUrls(version) {
  return [
    'https://github.com/' + REPO + '/releases/tag/v' + version,
    'https://github.com/' + REPO + '/releases/download/v' + version + '/' + ASSET_NAME
  ]
}

// HEAD first; GitHub answers a few routes with 405/403 to HEAD only.
async function statusOf(url) {
  let response = await fetch(url, { method: 'HEAD', redirect: 'follow' })
  if (response.status === 405 || response.status === 403) {
    response = await fetch(url, { method: 'GET', redirect: 'follow' })
  }
  return response.status
}

async function main() {
  const version = currentVersion()
  const entries = releaseUrls(version)
    .map((url) => ({ url: url, docs: ['app.json'] }))
    .concat(documentedSources())
  let failed = 0

  for (const entry of entries) {
    const url = entry.url
    let status = 0
    try {
      status = await statusOf(url)
    } catch (e) {
      status = 0
    }
    const ok = status >= 200 && status < 400
    if (!ok) failed++
    console.log((ok ? 'ok   ' : 'FAIL ') + String(status).padEnd(4) + url + '  <- ' + entry.docs.join(', '))
  }

  if (failed) {
    console.log('\n' + failed + ' of ' + entries.length + ' links did not resolve')
    process.exit(1)
  }
  console.log('\nall ' + entries.length + ' repository links resolve')
}

module.exports = { extractUrls, isRepoUrl, documentedSources, releaseUrls, ASSET_NAME, DOCS }

if (require.main === module) {
  main().catch((e) => {
    console.log('::error::' + (e && e.message ? e.message : e))
    process.exit(1)
  })
}
