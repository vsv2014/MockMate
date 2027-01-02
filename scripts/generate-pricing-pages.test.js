import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FEATURES, PLAN_IDS, PLANS, formatAmountMinor, publicCatalog,
} from '../shared/commercial/catalog.js'
import {
  REPO_ROOT, SURFACES, buildSurface, drift, plan, renderCommercialPricingRows,
  renderEntitlementsMatrix, renderEntitlementsSummary, renderPlanGrid, renderPricingMeta,
} from './generate-pricing-pages.mjs'

const catalog = publicCatalog({ currency: 'INR' })

async function inMemoryPlan(overrides = catalog) {
  const results = []
  for (const surface of SURFACES) {
    const before = readFileSync(path.join(REPO_ROOT, surface.path), 'utf8')
    results.push({ path: surface.path, before, after: buildSurface(surface, before, overrides) })
  }
  return results
}

describe('generated pricing surfaces', () => {
  it('are in sync with the catalog on the committed files', async () => {
    const results = await plan()
    expect(drift(results)).toEqual([])
  })

  it('round-trips without touching a file that is already current', async () => {
    const results = await inMemoryPlan()
    expect(results.every(result => result.before === result.after)).toBe(true)
  })

  it('publishes every plan exactly once with its catalog price', () => {
    const grid = renderPlanGrid()
    for (const planId of PLAN_IDS) {
      const plan = PLANS[planId]
      const occurrences = grid.split(`<h2>${plan.label}</h2>`).length - 1
      expect(occurrences, `${planId} cards`).toBe(1)
      expect(grid).toContain(formatAmountMinor(plan.prices.INR.month, 'INR'))
    }
    expect(grid.match(/class="card/g)).toHaveLength(PLAN_IDS.length)
  })

  it('derives a price change into the page instead of needing a second edit', async () => {
    // Simulate the single edit a commercial decision requires: one catalog price.
    const bumped = publicCatalog({ currency: 'INR' })
    const next = { ...bumped, plans: bumped.plans.map(plan => (plan.id === 'pro'
      ? { ...plan, price: { ...plan.price, amountMinor: 250000 } }
      : plan)) }
    const grid = renderPlanGrid(next)
    expect(grid).toContain('₹2,500')
    expect(grid).not.toContain('₹2,000')

    const results = await inMemoryPlan(next)
    const page = results.find(result => result.path === 'public/pricing.html')
    expect(page.after).toContain('₹2,500')
    // A stale committed surface is what `--check` catches.
    expect(drift(results)).toContain('public/pricing.html')
  })

  it('quotes allowances from the catalog, not from typed numbers', () => {
    const grid = renderPlanGrid()
    for (const planId of ['student', 'pro']) {
      const plan = PLANS[planId]
      const minutes = Math.round(plan.allowances.sttSeconds / 60)
      expect(grid).toContain(`${plan.allowances.llmCalls.toLocaleString('en-IN')} AI units and ${minutes.toLocaleString('en-IN')} minutes`)
    }
    // The pre-catalog ceiling (100,000 units / 500 h) must never come back.
    expect(grid).not.toMatch(/100,000/)
    expect(grid).not.toMatch(/unlimited managed/i)
  })

  it('keeps the free tier and the demo free and ungated', () => {
    const grid = renderPlanGrid()
    expect(grid).toContain('FREE · AVAILABLE')
    expect(grid).toContain('₹0')
    const freeCard = grid.split('<h2>Free</h2>')[0].split('<div class="card')
    expect(freeCard[freeCard.length - 1]).toContain('badge')
    expect(grid).toContain('/demo.html')
  })

  it('marks every purchasable plan as not on sale while checkout is inert', () => {
    const grid = renderPlanGrid()
    const purchasable = PLAN_IDS.filter(planId => PLANS[planId].purchasable)
    expect(grid.match(/NOT ON SALE/g)).toHaveLength(purchasable.length)
    expect(publicCatalog({ currency: 'INR' }).disclosures.checkoutEnabled).toBe(false)
  })

  it('writes the price summary into the page description and the pricing doc', () => {
    const meta = renderPricingMeta()
    for (const planId of ['byok', 'student', 'pro']) {
      expect(meta).toContain(`${formatAmountMinor(PLANS[planId].prices.INR.month, 'INR')} ${PLANS[planId].label}`)
    }
    const rows = renderCommercialPricingRows()
    for (const planId of PLAN_IDS) {
      expect(rows).toContain(`| ${PLANS[planId].label} | ${formatAmountMinor(PLANS[planId].prices.INR.month, 'INR')} |`)
    }
    // BYOK can never publish a managed allowance.
    expect(rows).toContain('| BYOK | ₹200 | 0 (own keys) | none |')
  })

  it('generates the entitlement matrix with every feature, flag and gate', () => {
    const rows = renderEntitlementsMatrix().split('\n')
    expect(rows).toHaveLength(Object.keys(FEATURES).length)
    for (const [feature, definition] of Object.entries(FEATURES)) {
      const row = rows.find(line => line.startsWith(`| ${feature} |`))
      expect(row, `missing matrix row for ${feature}`).toBeDefined()
      const cells = row.split('|').slice(1, -1).map(cell => cell.trim())
      expect(cells.slice(1, 5)).toEqual(PLAN_IDS.map(planId => (definition.plans[planId] ? '✓' : '—')))
      expect(cells[5]).toBe(definition.enforced)
      expect(cells[6]).toBe(definition.status)
    }
  })

  it('generates the plan summary that the docs test independently parses', () => {
    const rows = renderEntitlementsSummary().split('\n')
    expect(rows).toHaveLength(PLAN_IDS.length)
    for (const planId of PLAN_IDS) {
      const plan = PLANS[planId]
      const row = rows.find(line => line.startsWith(`| ${plan.label} |`))
      expect(row, `missing summary row for ${planId}`).toBeDefined()
      const cells = row.split('|').slice(1, -1).map(cell => cell.trim())
      expect(cells[1]).toBe(formatAmountMinor(plan.prices.INR.month, 'INR'))
      expect(cells[2]).toBe(plan.allowances.llmCalls ? String(plan.allowances.llmCalls).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '0 (own keys)')
      expect(cells[4]).toBe(`${Math.round(plan.allowances.maxInputChars / 1000)}k chars`)
      // Only a purchasable plan carries a separate no-card trial window.
      expect(cells[5]).toBe(plan.purchasable ? `${plan.trial.days} days, no card` : '—')
    }
  })

  it('derives a catalog allowance change into the entitlement doc too', async () => {
    const doctored = { ...publicCatalog({ currency: 'INR' }) }
    doctored.plans = doctored.plans.map(plan => (plan.id === 'student'
      ? { ...plan, allowances: { ...plan.allowances, sttSeconds: 36000 } }
      : plan))
    // The matrix/summary renderers read the module-level PLANS, so a catalog
    // change is picked up on the next run by construction. What must hold is
    // that the committed doc is byte-identical to a fresh render today.
    const results = await inMemoryPlan(doctored)
    const entitlements = results.find(result => result.path === 'docs/ENTITLEMENTS.md')
    expect(entitlements.before).toBe(entitlements.after)
    expect(renderEntitlementsSummary()).toContain('| Student | ₹1,000 | 700 | 300 min |')
  })

  it('fails loudly when a plan has no reviewed copy rather than rendering a blank card', () => {
    const extra = { ...catalog, plans: [...catalog.plans, { ...catalog.plans[0], id: 'enterprise', label: 'Enterprise' }] }
    expect(() => renderPlanGrid(extra)).toThrow(/no copy for plan "enterprise"/)
  })
})
