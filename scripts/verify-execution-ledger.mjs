// Deterministic checker for EXECUTION_CHECKLIST.md (see AGENTS.md,
// "Execution ledger"). Pure evaluator + thin CLI; no network, no writes.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const REQUIRED_SECTIONS = [
  '## Requirements',
  '## Implemented but not used',
  '## Genuine external blockers',
]
export const ALLOWED_STATUSES = [
  'Verified',
  'Implemented',
  'Blocked — external',
  'By-design not wired',
  'Advisory only',
  'Rejected',
]
const COMMIT_REF_RE = /[0-9a-f]{7,40}|#\d+/

export function evaluateLedger(markdown) {
  const problems = []
  const text = String(markdown ?? '')
  for (const section of REQUIRED_SECTIONS) {
    if (!text.includes(section)) problems.push(`missing required section: ${section}`)
  }
  const rows = []
  let inRequirements = false
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('## ')) { inRequirements = trimmed === '## Requirements'; continue }
    if (!inRequirements || !trimmed.startsWith('|')) continue
    const cells = trimmed.split('|').slice(1, -1).map(cell => cell.trim().replace(/`/g, ''))
    if (!cells.length || cells[0] === 'ID' || cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue
    rows.push(cells)
  }
  if (!rows.length) problems.push('no requirement rows found')
  const seen = new Set()
  for (const cells of rows) {
    const [id, , status, evidence = '', blocker = ''] = cells
    if (!id) { problems.push('requirement row without an ID'); continue }
    if (seen.has(id)) problems.push(`duplicate requirement ID: ${id}`)
    seen.add(id)
    if (!ALLOWED_STATUSES.includes(status))
      problems.push(`${id}: unknown status "${status}" (allowed: ${ALLOWED_STATUSES.join(' | ')})`)
    if (status === 'Verified' && !COMMIT_REF_RE.test(evidence))
      problems.push(`${id}: Verified rows must cite a commit or PR reference in Evidence`)
    if (status === 'Verified' && evidence.replace(/—/g, '').trim().length < 20)
      problems.push(`${id}: Verified rows must carry concrete evidence, not a placeholder`)
    if (status === 'Blocked — external' && (!blocker || blocker === '—'))
      problems.push(`${id}: Blocked rows must name the external dependency / human action`)
  }
  return { problems, rowCount: rows.length }
}

async function main() {
  const target = process.argv[2] || 'EXECUTION_CHECKLIST.md'
  let markdown
  try { markdown = await readFile(target, 'utf8') }
  catch { console.error(`Execution ledger not found: ${target}`); return 1 }
  const { problems, rowCount } = evaluateLedger(markdown)
  if (problems.length) {
    console.error(`Execution ledger check failed (${problems.length} problem(s)):`)
    for (const problem of problems) console.error(`  - ${problem}`)
    return 1
  }
  console.log(`Execution ledger OK: ${rowCount} requirements, all statuses valid, evidence present.`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => process.exit(code)).catch(() => process.exit(1))
}
