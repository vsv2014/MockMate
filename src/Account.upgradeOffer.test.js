import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLANS, formatAmountMinor, priceFor } from '../shared/commercial/catalog.js'

// The in-app upgrade offer is the only place the desktop asks a customer for
// money. It used to say "⚡ Upgrade to Pro" with no price at all, and a hand-typed
// price would be free to drift from the catalog the server charges against
// (audit F-02/F-07 line of defects). These assertions keep the offer derived.
const source = readFileSync(new URL('./Account.jsx', import.meta.url), 'utf8')

describe('in-app upgrade offer', () => {
  it('derives the price, label and allowance from the catalog', () => {
    expect(source).toMatch(/priceFor\(\{ planId: UPGRADE_TARGET, interval: 'month' \}\)/)
    expect(source).toMatch(/formatAmountMinor\(UPGRADE_PRICE\.amountMinor/)
    expect(source).toMatch(/PLANS\[UPGRADE_TARGET\]\.allowances\.llmCalls/)
    // No hard-coded rupee amount for the offer.
    expect(source).not.toMatch(/₹\s?[0-9][0-9,]*\s*\/\s*month'\s*\}\s*</)
    expect(source).not.toMatch(/'⚡ Upgrade to Pro'/)
  })

  it('offers the plan the catalog actually sells as the next tier up', () => {
    expect(PLANS.pro.purchasable).toBe(true)
    const price = priceFor({ planId: 'pro', interval: 'month' })
    expect(price.planId).toBe('pro')
    expect(formatAmountMinor(price.amountMinor, price.currency)).toBe('₹2,000')
    expect(price.purchasable).toBe(true)
  })

  it('keeps the offer conditional on the account not already holding it', () => {
    expect(source).toMatch(/\{planId !== 'pro' && \(/)
    expect(source).toMatch(/UPGRADE_BUTTON/)
    expect(source).toMatch(/UPGRADE_SUMMARY/)
  })
})
