import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FEATURES, PLAN_IDS, PLANS } from './catalog.js'

// docs/ENTITLEMENTS.md is the human-facing copy of the matrix. This test makes
// the document part of the contract: adding a feature or changing a gate without
// updating the doc fails CI instead of quietly drifting.
const DOC = new URL('../../docs/ENTITLEMENTS.md', import.meta.url)
// A Windows checkout carries CRLF. Normalize before parsing, or every table cell
// keeps a trailing \r and the comparison fails on the developer's machine only.
const read = () => readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')
const markdown = read()

function matrixRows(text = markdown) {
  const section = text.split('## Matrix')[1]?.split('## Plan summary')[0] || ''
  return section.split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('|'))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
    .filter(cells => cells[0] && !/^-{2,}$/.test(cells[0]) && cells[0] !== 'Feature')
}

function summaryRows(text = markdown) {
  const section = text.split('## Plan summary')[1]?.split('## Deliberate choices')[0] || ''
  return section.split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('|'))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
    .filter(cells => cells[0] && !/^-{2,}$/.test(cells[0]) && cells[0] !== 'Plan')
}

const truthy = cell => cell === '✓'

describe('docs/ENTITLEMENTS.md matches the catalog', () => {
  it('parses identically on a CRLF checkout', () => {
    const crlf = markdown.replace(/\n/g, '\r\n')
    expect(matrixRows(crlf)).toEqual(matrixRows())
    expect(summaryRows(crlf)).toEqual(summaryRows())
  })

  it('documents every feature exactly once', () => {
    const documented = matrixRows().map(cells => cells[0]).sort()
    expect(documented).toEqual(Object.keys(FEATURES).sort())
  })

  it('agrees on each plan flag, enforcement level and release status', () => {
    const rows = new Map(matrixRows().map(cells => [cells[0], cells]))
    for (const [feature, definition] of Object.entries(FEATURES)) {
      const cells = rows.get(feature)
      expect(cells, `missing row for ${feature}`).toBeDefined()
      PLAN_IDS.forEach((planId, index) => {
        expect(truthy(cells[index + 1]), `${feature}/${planId} documented wrong`).toBe(definition.plans[planId])
      })
      expect(cells[5], `${feature} enforcement`).toBe(definition.enforced)
      expect(cells[6], `${feature} status`).toBe(definition.status)
    }
  })

  it('states the launch prices and allowances it claims as proposals', () => {
    const rows = new Map(summaryRows().map(cells => [cells[0].toLowerCase(), cells]))
    const monthly = planId => `₹${(PLANS[planId].prices.INR.month / 100).toLocaleString('en-IN')}`
    for (const planId of PLAN_IDS) {
      const row = rows.get(PLANS[planId].label.toLowerCase())
      expect(row, `missing summary row for ${planId}`).toBeDefined()
      expect(row[1], `${planId} price`).toBe(planId === 'free' ? '₹0' : monthly(planId))
      expect(row[2], `${planId} managed units`).toContain(String(PLANS[planId].allowances.llmCalls).replace(/\B(?=(\d{3})+(?!\d))/g, ','))
    }
  })

  it('keeps the honest framing: proposals, enforcement caveat and no unlimited claim', () => {
    expect(markdown).toMatch(/proposed launch prices pending commercial validation/i)
    expect(markdown).toMatch(/Client-side gating is never the payment boundary/)
    expect(markdown).toMatch(/No unlimited tier/)
    expect(markdown).not.toMatch(/unlimited managed/i)
  })
})
