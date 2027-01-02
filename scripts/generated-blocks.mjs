// Marker-block helpers shared by the generated-docs and release-metadata
// generators. Kept dependency-free on purpose: importing
// generate-docs-facts.mjs pulls in the architecture analyzer (and @babel/parser)
// just to replace a marker block, which broke offline/CI release checks.

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Replace the inner content of one `GENERATED: <name>` block. Exactly one
 * block must exist; anything else is a docs-structure error, not drift. */
export function applyGeneratedBlock(markdown, name, inner) {
  const pattern = new RegExp(
    `(<!-- BEGIN GENERATED: ${escapeRegExp(name)} -->\\n)[\\s\\S]*?(<!-- END GENERATED: ${escapeRegExp(name)} -->)`,
    'g',
  )
  const matches = String(markdown).match(pattern) || []
  if (matches.length !== 1) {
    throw new Error(`expected exactly one GENERATED block "${name}", found ${matches.length}`)
  }
  return String(markdown).replace(pattern, `$1${String(inner).trim()}\n$2`)
}

/** Replace the inner text of one inline `generated:<name>` fact. */
export function applyInlineFact(markdown, name, value) {
  const pattern = new RegExp(
    `<!-- generated:${escapeRegExp(name)} -->[\\s\\S]*?<!-- /generated:${escapeRegExp(name)} -->`,
    'g',
  )
  const matches = String(markdown).match(pattern) || []
  if (matches.length !== 1) {
    throw new Error(`expected exactly one inline generated fact "${name}", found ${matches.length}`)
  }
  return String(markdown).replace(
    pattern,
    `<!-- generated:${name} -->${value}<!-- /generated:${name} -->`,
  )
}

export function updateMarkdown(markdown, { blocks = {}, inlines = {} } = {}) {
  // Docs checked out on Windows carry CRLF; normalize to LF for matching,
  // then restore the file's own line-ending style so an in-sync CRLF file
  // compares byte-identical (no phantom drift, no whole-file churn).
  const eol = String(markdown).includes('\r\n') ? '\r\n' : '\n'
  let updated = String(markdown).replace(/\r\n/g, '\n')
  for (const [name, inner] of Object.entries(blocks)) {
    updated = applyGeneratedBlock(updated, name, inner)
  }
  for (const [name, value] of Object.entries(inlines)) {
    updated = applyInlineFact(updated, name, value)
  }
  return eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated
}
