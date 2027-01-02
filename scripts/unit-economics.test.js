import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MIX, PricingError, buildMatrix, buildUnitEconomics, customerProviderCost, formatMatrix, resolvePricing,
} from './unit-economics.mjs'
import { PLANS, REFERENCE_COSTS } from '../shared/commercial/catalog.js'

describe('pricing input discipline', () => {
  it('labels an absent pricing file as reference costs instead of pretending they are measured', () => {
    const { source, costs } = resolvePricing(null)
    expect(source).toBe('reference')
    expect(costs.managedLlmUnitMinor).toBe(REFERENCE_COSTS.managedLlmUnitMinor)
  })

  it('rejects a partial measured pricing file rather than blending measured and reference', () => {
    expect(() => resolvePricing({ managedLlmUnitMinor: 7 })).toThrow(PricingError)
    try {
      resolvePricing({ managedLlmUnitMinor: 7 })
    } catch (error) {
      expect(error.missing).toContain('managedSttMinuteMinor')
      expect(error.missing).toContain('paymentFeePercent')
    }
  })

  it('accepts a complete measured pricing file and marks it measured', () => {
    const complete = {
      managedLlmUnitMinor: 7, managedSttMinuteMinor: 30, managedTtsMinuteMinor: 10,
      storageGbMonthMinor: 1000, hostingPerActiveUserMinor: 800, supportPerUserMinor: 1500,
      paymentFeePercent: 2, paymentFeeGstPercent: 18, refundRatePercent: 1,
    }
    const { source, costs } = resolvePricing(complete)
    expect(source).toBe('measured')
    expect(costs.managedLlmUnitMinor).toBe(7)
  })
})

describe('per-customer provider cost', () => {
  it('incurs no AI or voice provider spend for BYOK — only hosted storage', () => {
    const byok = customerProviderCost('byok', { utilization: 1 })
    expect(byok).toMatchObject({ llmMinor: 0, sttMinor: 0, ttsMinor: 0 })
    expect(byok.providerMinor).toBe(byok.storageMinor)
    expect(byok.providerMinor).toBeGreaterThan(0) // hosted storage is still a real cost
  })

  it('scales linearly with utilization of the bounded allowance', () => {
    const typical = customerProviderCost('student', { utilization: 0.5 })
    const heavy = customerProviderCost('student', { utilization: 1 })
    expect(typical.llmMinor).toBe(PLANS.student.allowances.llmCalls * 0.5 * REFERENCE_COSTS.managedLlmUnitMinor)
    expect(heavy.llmMinor).toBe(2 * typical.llmMinor)
    expect(heavy.sttMinor).toBe(Math.ceil(PLANS.student.allowances.sttSeconds / 60) * REFERENCE_COSTS.managedSttMinuteMinor)
    expect(heavy.providerMinor).toBeGreaterThan(typical.providerMinor)
  })

  it('never exceeds the fully consumed allowance, even with absurd utilization input', () => {
    const capped = customerProviderCost('pro', { utilization: 50 })
    const full = customerProviderCost('pro', { utilization: 1 })
    expect(capped.providerMinor).toBe(full.providerMinor)
  })
})

describe('plan-level P&L', () => {
  it('bills a fixed hosting baseline even for a single customer', () => {
    const one = buildUnitEconomics({ customers: 1 })
    expect(one.totals.fixedMinor).toBeGreaterThan(0)
    expect(one.totals.netMinor).toBeLessThan(0) // honest: one customer cannot carry infra
  })

  it('improves margin as fixed cost amortises across customers', () => {
    const hundred = buildUnitEconomics({ customers: 100, profile: 'typical' })
    const thousand = buildUnitEconomics({ customers: 1000, profile: 'typical' })
    expect(thousand.totals.marginPercent).toBeGreaterThan(hundred.totals.marginPercent)
  })

  it('earns less at heavy usage than light usage at the same price', () => {
    const light = buildUnitEconomics({ customers: 1000, profile: 'light' })
    const heavy = buildUnitEconomics({ customers: 1000, profile: 'heavy' })
    expect(heavy.totals.providerMinor).toBeGreaterThan(light.totals.providerMinor)
    expect(heavy.totals.netMinor).toBeLessThan(light.totals.netMinor)
    expect(heavy.totals.marginPercent).toBeLessThan(light.totals.marginPercent)
  })

  it('keeps every plan contribution positive at full allowance consumption', () => {
    for (const planId of ['byok', 'student', 'pro']) {
      const row = buildUnitEconomics({ customers: 1000, profile: 'heavy', mix: { [planId]: 1 } }).perPlan[0]
      expect(row.contributionMinor).toBeGreaterThan(0)
    }
  })

  it('normalises an arbitrary plan mix to shares', () => {
    const result = buildUnitEconomics({ customers: 100, mix: { byok: 2, pro: 2 } })
    expect(result.perPlan.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 10)
    expect(result.customers).toBe(100)
  })

  it('rejects unknown profiles, plans and customer counts', () => {
    expect(() => buildUnitEconomics({ profile: 'enterprise' })).toThrow(PricingError)
    expect(() => buildUnitEconomics({ mix: { platinum: 1 } })).toThrow(PricingError)
    expect(() => buildUnitEconomics({ customers: 0 })).toThrow(PricingError)
    expect(() => buildUnitEconomics({ customers: 1.5 })).toThrow(PricingError)
  })

  it('charges more in payment fees for international settlement', () => {
    const domestic = buildUnitEconomics({ customers: 1000, paymentProvider: 'domestic' })
    const international = buildUnitEconomics({ customers: 1000, paymentProvider: 'international' })
    expect(international.totals.paymentFeeMinor).toBeGreaterThan(domestic.totals.paymentFeeMinor)
  })
})

describe('matrix output', () => {
  it('covers 1, 100 and 1,000 customers across all three usage profiles', () => {
    const rows = buildMatrix({ customers: [1, 100, 1000] })
    expect(rows).toHaveLength(9)
    expect(new Set(rows.map(row => row.customers))).toEqual(new Set([1, 100, 1000]))
    expect(new Set(rows.map(row => row.profile))).toEqual(new Set(['light', 'typical', 'heavy']))
  })

  it('states the pricing source in the rendered table so results cannot be mistaken for measured', () => {
    const text = formatMatrix(buildMatrix({ customers: [100], profiles: ['typical'] }), 'reference')
    expect(text).toMatch(/REFERENCE provider costs/)
    expect(text).toMatch(/no free-tier assumption/)
    expect(text).toMatch(/BYOK/)
  })

  it('uses the default mix of 40% BYOK / 40% Student / 20% Pro', () => {
    expect(DEFAULT_MIX).toEqual({ byok: 0.4, student: 0.4, pro: 0.2 })
  })
})
