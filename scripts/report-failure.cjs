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

// The open-or-comment decision, with the gh caller injectable so the branches
// can be tested without a repository. Returns the issue it commented on, if any,
// and the result of the call that acted on the report.
function report(title, body, gh) {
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
  return { existing: existing, result: result }
}

function main() {
  const title = process.env.FAILURE_TITLE
  const body = process.env.FAILURE_BODY || ''
  if (!title) {
    console.error('FAILURE_TITLE is not set')
    process.exit(1)
  }

  const outcome = report(title, body, gh)
  if (outcome.result.status !== 0) {
    console.error(String(outcome.result.stderr || outcome.result.stdout || 'gh failed').trim())
    process.exit(1)
  }
  console.log(outcome.existing ? 'commented on issue #' + outcome.existing.number : 'opened an issue')
}

module.exports = { findIssue, report }

if (require.main === module) main()
