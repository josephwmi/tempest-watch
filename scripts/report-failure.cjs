// Puts a failed scheduled or release run where somebody will see it.
//
//   node scripts/report-failure.cjs
//
// One open issue per workflow title, commented on by every later failure, so the
// history stays in one place. Reads FAILURE_TITLE, FAILURE_BODY and GH_TOKEN from
// the environment; the workflows used to carry two copies of this shell.
const { spawnSync } = require('child_process')

function findIssue(issues, title) {
  return (Array.isArray(issues) ? issues : []).filter((issue) => issue && issue.title === title)[0] || null
}

function gh(args) {
  return spawnSync('gh', args, { encoding: 'utf8' })
}

function main() {
  const title = process.env.FAILURE_TITLE
  const body = process.env.FAILURE_BODY || ''
  if (!title) {
    console.error('FAILURE_TITLE is not set')
    process.exit(1)
  }

  const list = gh(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title'])
  let existing = null
  if (list.status === 0 && list.stdout) {
    try {
      existing = findIssue(JSON.parse(list.stdout), title)
    } catch (e) {
      // A listing failure only costs the deduplication, not the report.
    }
  }

  const result = existing
    ? gh(['issue', 'comment', String(existing.number), '--body', body])
    : gh(['issue', 'create', '--title', title, '--body', body])
  if (result.status !== 0) {
    console.error(String(result.stderr || result.stdout || 'gh failed').trim())
    process.exit(1)
  }
  console.log(existing ? 'commented on issue #' + existing.number : 'opened an issue')
}

module.exports = { findIssue }

if (require.main === module) main()
