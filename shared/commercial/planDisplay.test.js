import { describe, expect, it } from 'vitest'
import {
  CURRENCIES, PLAN_IDS, PLANS, formatAmountMinor, isPaidPlan, planLabelFor,
} from './catalog.js'

// The desktop renderer used to collapse every stored plan id through a
// `plan === 'pro' ? 'Pro' : 'Free'` ternary (src/Account.jsx, src/Dashboard.jsx).
// The catalog ships four plans, so a paying Student or BYOK subscriber was shown
// "Free plan" and offered an upgrade to the plan they had already bought. These
// helpers are the single display mapping; the source-level assertions live in
// src/Account.planLabel.test.js.
describe('plan display mapping', () => {
  it('names every plan the server can return', () => {
    for (const planId of PLAN_IDS) {
      expect(planLabelFor(planId)).toBe(PLANS[planId].label)
    }
  })

  it('resolves legacy aliases to their bounded successor', () => {
    // `max` was merged into Pro; a stored legacy value must label as Pro.
    expect(planLabelFor('max')).toBe('Pro')
    expect(planLabelFor('basic')).toBe('BYOK')
    expect(planLabelFor(' PRO ')).toBe('Pro')
  })

  it('fails closed to Free for missing or unknown plans', () => {
    expect(planLabelFor(undefined)).toBe('Free')
    expect(planLabelFor('')).toBe('Free')
    expect(planLabelFor('enterprise-unlimited')).toBe('Free')
    expect(planLabelFor(null)).toBe('Free')
  })

  it('distinguishes paid plans from the free tier', () => {
    expect(isPaidPlan('free')).toBe(false)
    expect(isPaidPlan(undefined)).toBe(false)
    expect(isPaidPlan('bogus')).toBe(false)
    for (const planId of PLAN_IDS.filter(id => PLANS[id].purchasable)) {
      expect(isPaidPlan(planId), planId).toBe(true)
    }
    expect(isPaidPlan('student')).toBe(true)
    expect(isPaidPlan('byok')).toBe(true)
    expect(isPaidPlan('max')).toBe(true)
  })
})

describe('amount formatting from minor units', () => {
  it('formats the published launch prices exactly as the pages show them', () => {
    expect(formatAmountMinor(0, 'INR')).toBe('₹0')
    expect(formatAmountMinor(PLANS.byok.prices.INR.month, 'INR')).toBe('₹200')
    expect(formatAmountMinor(PLANS.student.prices.INR.month, 'INR')).toBe('₹1,000')
    expect(formatAmountMinor(PLANS.pro.prices.INR.month, 'INR')).toBe('₹2,000')
  })

  it('defaults to the base currency and honors other currencies', () => {
    expect(formatAmountMinor(20000)).toBe('₹200')
    expect(formatAmountMinor(400, 'USD')).toBe('$4')
    expect(formatAmountMinor(1200, 'USD')).toBe('$12')
    expect(formatAmountMinor(1000, 'EUR')).toBe('€10')
  })

  it('keeps sub-unit precision only when a price actually has it', () => {
    expect(formatAmountMinor(1050, 'INR')).toBe('₹10.50')
    expect(formatAmountMinor(999, 'INR')).toBe('₹9.99')
    expect(formatAmountMinor(120000, 'INR')).toBe('₹1,200')
  })

  it('refuses values that cannot be a price instead of printing NaN', () => {
    expect(() => formatAmountMinor('200', 'INR')).toThrow(/amount/i)
    expect(() => formatAmountMinor(1.5, 'INR')).toThrow(/amount/i)
    expect(() => formatAmountMinor(-100, 'INR')).toThrow(/amount/i)
    expect(() => formatAmountMinor(Number.NaN, 'INR')).toThrow(/amount/i)
    expect(() => formatAmountMinor(20000, 'GBP')).toThrow(/currency/i)
  })

  it('covers every catalog currency with a symbol', () => {
    for (const [code, currency] of Object.entries(CURRENCIES)) {
      expect(formatAmountMinor(100000, code).startsWith(currency.symbol), code).toBe(true)
    }
  })
})
