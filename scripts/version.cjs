// The version and the store code it derives, in one place.
//
// release:prepare derives the code, release:doctor compares versions, and
// check-version-code insists the code in app.json is the derived one. If each
// carried its own copy, the three answers could drift apart, which is the bug
// check-version-code exists to catch.
function parseVersion(text) {
  const m = String(text == null ? '' : text).trim().match(/^(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function compareVersions(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return 0
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  }
  return 0
}

// The store's version code, derived from the version so the two cannot drift:
// major*10000 + minor*100 + patch. A version newer than the published one then
// always carries a higher code, which is the only thing the store checks.
function codeForVersion(version) {
  const parts = parseVersion(version)
  if (!parts) return NaN
  if (parts[1] > 99 || parts[2] > 99) return NaN
  return parts[0] * 10000 + parts[1] * 100 + parts[2]
}

module.exports = { parseVersion, compareVersions, codeForVersion }
