import { describe, expect, it } from 'vitest'
import { evaluateLedger } from './verify-execution-ledger.mjs'

const valid = `# Ledger
## Requirements
| ID | Requirement | Status | Evidence | Blocker / next action |
| --- | --- | --- | --- | --- |
| CONN-1 | Gateway owner isolation | Verified | commit abc1234, gateway A/B tests 7/7 in CI | — |
| CONN-2 | Composio live trial | Blocked — external | Implemented offline (351dff1) | Dedicated Composio + Google account from account owner |
## Implemented but not used
| Item | Disposition |
| --- | --- |
| spike | superseded |
## Genuine external blockers
- Composio credentials
`

describe('evaluateLedger', () => {
  it('accepts a well-formed ledger', () => {
    const { problems, rowCount } = evaluateLedger(valid)
    expect(problems).toEqual([])
    expect(rowCount).toBe(2)
  })

  it('flags missing sections', () => {
    const { problems } = evaluateLedger('# Ledger\n## Requirements\n')
    expect(problems.join(' ')).toMatch(/missing required section/)
  })

  it('flags unknown statuses and duplicate IDs', () => {
    const broken = valid.replace('Verified', 'Done').replace('CONN-2', 'CONN-1')
    const { problems } = evaluateLedger(broken)
    expect(problems.join(' ')).toMatch(/unknown status/)
    expect(problems.join(' ')).toMatch(/duplicate/)
  })

  it('rejects Verified rows without commit/PR evidence', () => {
    const broken = valid.replace('commit abc1234, gateway A/B tests 7/7 in CI', 'works great')
    const { problems } = evaluateLedger(broken)
    expect(problems.join(' ')).toMatch(/CONN-1.*Verified/)
  })

  it('requires a disposition on every implemented-but-not-used register row', () => {
    const broken = valid.replace('| spike | superseded |', '| spike | — |')
    const { problems } = evaluateLedger(broken)
    expect(problems.join(' ')).toMatch(/spike.*disposition/)
  })

  it('rejects Blocked rows without a named blocker', () => {
    const broken = valid.replace('Dedicated Composio + Google account from account owner', '—')
    const { problems } = evaluateLedger(broken)
    expect(problems.join(' ')).toMatch(/CONN-2.*Blocked/)
  })
})
