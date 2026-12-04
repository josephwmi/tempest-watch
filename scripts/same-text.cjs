// Whether two texts say the same thing. A Windows checkout can materialise a
// file with CRLF while the generator that wrote it wrote LF, and git stores one
// text either way, so a byte comparison would report such a checkout as an
// out-of-date file when only the line endings differ.
function sameText(a, b) {
  const lf = (text) => String(text).replace(/\r\n/g, '\n')
  return lf(a) === lf(b)
}

module.exports = { sameText }
