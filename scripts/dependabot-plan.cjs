// Decides whether a Dependabot pull request may merge itself once CI is green.
//
//   node scripts/dependabot-plan.cjs
//
// Reads the PR title, the dependency names and the update type from the
// environment (the workflow fills them from dependabot/fetch-metadata) and writes
// `merge=true|false` to $GITHUB_OUTPUT. Only a patch or minor update of a single
// dependency merges itself: a major bump, or a grouped PR that moves several
// packages at once, is held for a person. Unit tested by `npm test`.
function planUpdate(input) {
  const title = String((input && input.title) || '')
  const names = String((input && input.names) || '')
  const type = String((input && input.type) || '')

  // Grouped PRs are titled "Bump the dev group with 3 updates" (or "across 1
  // directory"), and fetch-metadata lists every dependency they move.
  const grouped = / group (with|across) /.test(title) || names.indexOf(',') !== -1
  if (grouped) return { merge: false, reason: 'a grouped update needs a person' }

  if (type === 'version-update:semver-patch' || type === 'version-update:semver-minor') {
    return { merge: true, reason: type }
  }
  return { merge: false, reason: (type || 'an unknown update type') + ' needs a person' }
}

function main() {
  const result = planUpdate({
    title: process.env.TITLE,
    names: process.env.NAMES,
    type: process.env.UPDATE_TYPE
  })
  const output = process.env.GITHUB_OUTPUT
  if (output) require('fs').appendFileSync(output, 'merge=' + result.merge + '\n')
  console.log((result.merge ? 'merging: ' : 'holding: ') + result.reason)
}

module.exports = { planUpdate }

if (require.main === module) main()
