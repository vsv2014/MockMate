import { describe, expect, it } from 'vitest'
import {
  ANNUAL_FREE_MONTHS, BASE_CURRENCY, CATALOG_VERSION, CURRENCIES, FEATURES, MARGIN_GUARDRAILS,
  PLANS, PLAN_IDS, PUBLIC_FREE_ASSETS, REFERENCE_COSTS, CatalogError, entitlementDetailFor,
  entitlementsFor, normalizeCurrency, normalizeInterval, normalizePlanId, planAllows, priceAfterDiscount,
  priceFor, publicCatalog, referenceCostFor, validateCatalog,
} from './catalog.js'

describe('commercial catalog integrity', () => {
  it('validates structurally, including the paid-tier ladder', () => {
    expect(validateCatalog()).toBe(true)
  })

  it('exposes the proposed India-first launch prices verbatim', () => {
    expect(priceFor({ planId: 'byok' })).toMatchObject({ currency: 'INR', interval: 'month', amountMinor: 20000 })
    expect(priceFor({ planId: 'student' }).amountMinor).toBe(100000)
    expect(priceFor({ planId: 'pro' }).amountMinor).toBe(200000)
    expect(priceFor({ planId: 'free' })).toMatchObject({ amountMinor: 0, purchasable: false })
  })

  it('keeps annual prices at whole months with the configured free months', () => {
    for (const planId of PLAN_IDS) {
      const monthly = priceFor({ planId, interval: 'month' }).amountMinor
      const annual = priceFor({ planId, interval: 'year' })
      expect(annual.amountMinor).toBe(monthly * (12 - ANNUAL_FREE_MONTHS))
      expect(annual.monthlyEquivalentMinor).toBe(Math.round(annual.amountMinor / 12))
    }
  })

  it('never derives a foreign price from a runtime exchange rate', () => {
    // Explicit regional amounts: a currency change must not silently scale INR.
    const inr = priceFor({ planId: 'pro', currency: 'INR' }).amountMinor
    const usd = priceFor({ planId: 'pro', currency: 'USD' }).amountMinor
    expect(usd).not.toBe(inr)
    expect(Object.keys(CURRENCIES).every(code => PLANS.pro.prices[code])).toBe(true)
  })

  it('rejects unknown plans, currencies and intervals', () => {
    expect(() => priceFor({ planId: 'enterprise' })).toThrow(CatalogError)
    expect(() => priceFor({ planId: 'pro', currency: 'XYZ' })).toThrow(/Unsupported currency/)
    expect(() => priceFor({ planId: 'pro', interval: 'week' })).toThrow(/Unsupported interval/)
  })

  it('maps legacy stored plan names forward instead of failing open to free', () => {
    expect(normalizePlanId('max')).toBe('pro')
    expect(normalizePlanId('PRO')).toBe('pro')
    expect(normalizePlanId('basic')).toBe('byok')
    expect(normalizePlanId(null)).toBe('free')
    expect(normalizePlanId('nonsense')).toBeNull()
  })

  it('normalizes currency and interval case-insensitively', () => {
    expect(normalizeCurrency('inr')).toBe('INR')
    expect(normalizeCurrency(undefined)).toBe(BASE_CURRENCY)
    expect(normalizeInterval('YEAR')).toBe('year')
  })
})

describe('commercial catalog allowances', () => {
  it('bounds every managed allowance — no unlimited tier exists', () => {
    for (const planId of PLAN_IDS) {
      const { llmCalls, sttSeconds } = PLANS[planId].allowances
      expect(Number.isSafeInteger(llmCalls)).toBe(true)
      expect(Number.isSafeInteger(sttSeconds)).toBe(true)
      expect(llmCalls).toBeLessThan(100000)
      expect(sttSeconds).toBeLessThan(1000000)
    }
  })

  it('gives BYOK no managed AI or voice units because the user pays the provider', () => {
    expect(PLANS.byok.allowances).toMatchObject({ llmCalls: 0, sttSeconds: 0 })
    expect(entitlementsFor('byok').managedAi).toBe(false)
    expect(entitlementsFor('byok').byok).toBe(true)
  })

  it('keeps paid tiers strictly increasing in price and never decreasing in allowance', () => {
    const ladder = PLAN_IDS.filter(id => PLANS[id].purchasable).map(id => PLANS[id])
    for (let i = 1; i < ladder.length; i += 1) {
      expect(ladder[i].prices.INR.month).toBeGreaterThan(ladder[i - 1].prices.INR.month)
      expect(ladder[i].allowances.llmCalls).toBeGreaterThanOrEqual(ladder[i - 1].allowances.llmCalls)
      expect(ladder[i].allowances.sttSeconds).toBeGreaterThanOrEqual(ladder[i - 1].allowances.sttSeconds)
    }
  })

  it('holds every paid plan inside the reference-cost guardrail', () => {
    for (const planId of PLAN_IDS.filter(id => PLANS[id].purchasable)) {
      const reference = referenceCostFor(planId)
      expect(reference.revenueMinor).toBeGreaterThan(0)
      expect(reference.cogsMinor / reference.revenueMinor).toBeLessThanOrEqual(MARGIN_GUARDRAILS.maxReferenceCostRatio)
      expect(reference.contributionMinor).toBeGreaterThan(MARGIN_GUARDRAILS.minMonthlyMarginMinor)
    }
  })

  it('prices consumption from the shared reference cost model, not magic numbers', () => {
    const student = referenceCostFor('student')
    expect(student.llmMinor).toBe(PLANS.student.allowances.llmCalls * REFERENCE_COSTS.managedLlmUnitMinor)
    expect(student.sttMinor).toBe(Math.ceil(PLANS.student.allowances.sttSeconds / 60) * REFERENCE_COSTS.managedSttMinuteMinor)
    expect(student.ttsMinor).toBe(0) // no managed TTS minutes are included at launch
    expect(student.paymentFeeMinor).toBeGreaterThan(0)
  })

  it('states a per-user spending cap for each paid tier', () => {
    for (const planId of PLAN_IDS.filter(id => PLANS[id].purchasable)) {
      expect(MARGIN_GUARDRAILS.spendingCapMinorPerUserMonth[planId]).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('commercial catalog entitlements', () => {
  it('covers every feature for every plan with a boolean', () => {
    for (const planId of PLAN_IDS) {
      const entitlements = entitlementsFor(planId)
      expect(Object.keys(entitlements).sort()).toEqual(Object.keys(FEATURES).sort())
      expect(Object.values(entitlements).every(value => typeof value === 'boolean')).toBe(true)
    }
  })

  it('never entitles an unreleased feature', () => {
    expect(FEATURES.recording.status).toBe('unreleased')
    for (const planId of PLAN_IDS) expect(planAllows(planId, 'recording')).toBe(false)
  })

  it('keeps core practice useful on the free plan instead of manufacturing upgrades', () => {
    for (const feature of ['solo', 'archRehearsal', 'interviewKits', 'resumeStudio', 'jobs', 'sessionHistory', 'referrals', 'byok']) {
      expect(planAllows('free', feature)).toBe(true)
    }
  })

  it('gates only hosted/collaborative surfaces, not local practice quality', () => {
    expect(planAllows('free', 'connectors')).toBe(false)
    expect(planAllows('free', 'phoneCompanion')).toBe(false)
    expect(planAllows('student', 'phoneCompanion')).toBe(true)
    expect(planAllows('pro', 'advancedWorkflows')).toBe(true)
    expect(planAllows('student', 'advancedWorkflows')).toBe(false)
  })

  it('records real enforcement status so client-side gating is never mistaken for security', () => {
    const detail = entitlementDetailFor('pro')
    expect(detail.solo.enforced).toBe('server')
    expect(detail.exports.enforced).toBe('client')
    expect(detail.prioritySupport.enforced).toBe('none')
    expect(Object.values(detail).every(entry => ['server', 'client', 'none'].includes(entry.enforced))).toBe(true)
  })

  it('leaves institutional dashboards to a quoted agreement only', () => {
    for (const planId of PLAN_IDS) expect(planAllows(planId, 'institutionalDashboards')).toBe(false)
  })
})

describe('promotions', () => {
  it('applies percentage and amount discounts without going negative', () => {
    const price = priceFor({ planId: 'pro' })
    expect(priceAfterDiscount(price, { percentOff: 50 }).amountMinor).toBe(100000)
    expect(priceAfterDiscount(price, { amountOffMinor: 25000 }).amountMinor).toBe(175000)
    expect(priceAfterDiscount(price, { percentOff: 100, amountOffMinor: 500 }).amountMinor).toBe(0)
    expect(priceAfterDiscount(price, { percentOff: 25 }).discountAmountMinor).toBe(50000)
  })

  it('rejects invalid discount input rather than clamping silently', () => {
    const price = priceFor({ planId: 'pro' })
    expect(() => priceAfterDiscount(price, { percentOff: 101 })).toThrow(CatalogError)
    expect(() => priceAfterDiscount(price, { percentOff: -1 })).toThrow(CatalogError)
    expect(() => priceAfterDiscount(price, { amountOffMinor: 1.5 })).toThrow(CatalogError)
  })
})

describe('public catalog projection', () => {
  it('exposes prices, allowances and entitlements without internal configuration', () => {
    const catalog = publicCatalog()
    const serialized = JSON.stringify(catalog)
    expect(catalog.version).toBe(CATALOG_VERSION)
    expect(catalog.plans.map(plan => plan.id)).toEqual([...PLAN_IDS])
    expect(catalog.disclosures.checkoutEnabled).toBe(false)
    expect(catalog.disclosures.managedCallsAreBounded).toBe(true)
    // No env names, price IDs, provider keys or margin internals may leak.
    expect(serialized).not.toMatch(/priceId|STRIPE_|RAZORPAY_|envKey|secret|referenceCost|contributionMinor|spendingCap/i)
    for (const plan of catalog.plans) {
      expect(plan.price).toBeDefined()
      expect(plan.annual.interval).toBe('year')
      expect(plan.allowances.llmCalls).toBe(PLANS[plan.id].allowances.llmCalls)
    }
  })

  it('honours a requested currency and flags it as selected', () => {
    const catalog = publicCatalog({ currency: 'usd' })
    expect(catalog.currency).toBe('USD')
    expect(catalog.plans.find(plan => plan.id === 'pro').price.currency).toBe('USD')
    expect(catalog.currencies.find(entry => entry.selected).code).toBe('USD')
  })

  it('keeps the nine public MIT skills free and ungated in every projection', () => {
    expect(PUBLIC_FREE_ASSETS.mitSkills).toMatchObject({ count: 9, licence: 'MIT', priceMinor: 0, gated: false })
    expect(publicCatalog().publicAssets.mitSkills.gated).toBe(false)
  })
})
