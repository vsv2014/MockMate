// Runtime-neutral escaping for untrusted evidence. These helpers protect the
// surrounding prompt envelope; callers must still retain an explicit untrusted-
// data instruction and must not treat escaping as complete prompt-injection defense.

const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const escapeAngles = value => value.replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Scan complete angle-bracket tokens instead of running a greedy expression over
// the whole untrusted body. Besides being linear on malformed input, processing
// each token independently prevents a later valid envelope from being hidden by
// an earlier unrelated '<'.
function escapeEnvelopeTags(value, tag) {
  const tagPattern = new RegExp(`\\b${escapeRegExp(tag)}\\b`, 'i')
  const parts = []
  let cursor = 0
  while (cursor < value.length) {
    const start = value.indexOf('<', cursor)
    if (start < 0) break
    const end = value.indexOf('>', start + 1)
    if (end < 0) break
    const token = value.slice(start, end + 1)
    parts.push(value.slice(cursor, start))
    parts.push(tagPattern.test(token) ? escapeAngles(token) : token)
    cursor = end + 1
  }
  parts.push(value.slice(cursor))
  return parts.join('')
}

/** Escape metadata without allowing it to forge labels or provenance fields. */
export function escapeEvidenceMetadata(value, { provenanceDelimiter = false } = {}) {
  const escaped = String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/[\r\n]+/g, ' ')
  // Retrieval provenance uses U+00B7 as a field separator. Document metadata
  // does not have that separator, so only the retrieval profile changes it.
  return provenanceDelimiter ? escaped.replace(/·/g, '•') : escaped
}

/**
 * Escape an evidence body for a specific envelope profile.
 *
 * lineLabels: 'all' protects document labels; 'provenance' protects retrieval
 * source labels without changing ordinary bracketed evidence text.
 */
export function escapeEvidenceText(value, {
  envelopeTag = '',
  escapeAmpersand = false,
  normalizeNewlines = false,
  lineLabels = 'none',
} = {}) {
  let escaped = String(value ?? '')
  if (escapeAmpersand) escaped = escaped.replace(/&/g, '&amp;')
  if (normalizeNewlines) escaped = escaped.replace(/\r\n?/g, '\n')

  if (envelopeTag) {
    // Match complete tag-like tokens, including attributes, whitespace,
    // self-closing forms, and mixed case. Escaping only the exact literal tag
    // would leave trivial envelope-injection variants in document text.
    escaped = escapeEnvelopeTags(escaped, envelopeTag)
  }
  if (lineLabels === 'all') escaped = escaped.replace(/^([ \t]*)\[/gm, '$1&#91;')
  if (lineLabels === 'provenance') {
    escaped = escaped.replace(/^(\s*)\[(\d+\s*·)/gm, '$1&#91;$2')
  }
  return escaped
}
