import { describe, expect, it } from 'vitest'
import {
  CheckoutError, configuredPrices, planForProviderPriceId, priceEnvKeys, resolveCheckout,
} from './checkoutPlans.js'

const env = values => Object.freeze({ ...values })

describe('server-owned checkout resolution', () => {
  it('resolves a fully configured plan from catalog amount plus env price ID', () => {
    const resolved = resolveCheckout({
      provider: 'stripe', planId: 'student', currency: 'INR', interval: 'month',
      env: env({ STRIPE_PRICE_ID_STUDENT_INR_MONTH: 'price_student_in' }),
    })
    expect(resolved).toMatchObject({
      provider: 'stripe', planId: 'student', currency: 'INR', interval: 'month',
      amountMinor: 100000, priceId: 'price_student_in', envKey: 'STRIPE_PRICE_ID_STUDENT_INR_MONTH',
    })
  })

  it('prefers the most specific env key and falls back in a documented order', () => {
    const specific = resolveCheckout({
      provider: 'stripe', planId: 'pro', currency: 'USD', interval: 'year',
      env: env({ STRIPE_PRICE_ID_PRO_USD_YEAR: 'price_exact', STRIPE_PRICE_ID_PRO: 'price_any' }),
    })
    expect(specific.priceId).toBe('price_exact')
    const currencyFallback = resolveCheckout({
      provider: 'stripe', planId: 'pro', currency: 'USD', interval: 'month',
      env: env({ STRIPE_PRICE_ID_PRO_USD: 'price_usd', STRIPE_PRICE_ID_PRO: 'price_any' }),
    })
    expect(currencyFallback.priceId).toBe('price_usd')
    const planFallback = resolveCheckout({
      provider: 'stripe', planId: 'pro', currency: 'INR', interval: 'month',
      env: env({ STRIPE_PRICE_ID_PRO: 'price_any' }),
    })
    expect(planFallback.priceId).toBe('price_any')
  })

  it('does not reuse a monthly or INR shorthand for another interval or currency', () => {
    const aliases = { STRIPE_PRICE_ID_PRO: 'price_inr', STRIPE_PRICE_ID_PRO_USD: 'price_month' }
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', currency: 'USD', interval: 'year', env: aliases })).toThrow(CheckoutError)
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', currency: 'EUR', env: aliases })).toThrow(CheckoutError)
    expect(planForProviderPriceId('stripe', 'price_month', aliases)).toMatchObject({ currency: 'USD', interval: 'month' })
  })

  it('rejects a provider price ID shared by distinct plan tuples', () => {
    const ambiguous = { STRIPE_PRICE_ID_PRO_INR_MONTH: 'same_price', STRIPE_PRICE_ID_STUDENT_INR_MONTH: 'same_price' }
    expect(planForProviderPriceId('stripe', 'same_price', ambiguous)).toBeNull()
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', env: ambiguous })).toThrow(expect.objectContaining({ status: 503, code: 'PRICE_CONFIGURATION_AMBIGUOUS' }))
    expect(configuredPrices('stripe', ambiguous)).toEqual([])
  })

  it('keeps the legacy single-price configuration working for pro/month in INR only', () => {
    const legacy = env({ STRIPE_PRICE_ID: 'price_legacy' })
    expect(resolveCheckout({ provider: 'stripe', planId: 'pro', env: legacy }).priceId).toBe('price_legacy')
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'student', env: legacy })).toThrow(CheckoutError)
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', currency: 'USD', env: legacy })).toThrow(/not enabled for checkout/)
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', interval: 'year', env: legacy })).toThrow(/not enabled for checkout/)
  })

  it('never lets a client choose the amount', () => {
    const resolved = resolveCheckout({
      provider: 'stripe', planId: 'byok', amountMinor: 1, amount: 1, priceId: 'price_attacker',
      env: env({ STRIPE_PRICE_ID_BYOK_INR_MONTH: 'price_byok' }),
    })
    expect(resolved.amountMinor).toBe(20000)
    expect(resolved.priceId).toBe('price_byok')
  })

  it('fails closed with a 503 and the exact env key when a price is not configured', () => {
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', env: env({}) }))
      .toThrow(expect.objectContaining({ status: 503, code: 'PRICE_NOT_CONFIGURED' }))
    try {
      resolveCheckout({ provider: 'razorpay', planId: 'student', env: env({}) })
    } catch (error) {
      expect(error.detail).toContain('RAZORPAY_PLAN_ID_STUDENT_INR_MONTH')
      expect(error.detail).not.toMatch(/secret|key_/i)
    }
  })

  it('rejects the free plan, unknown plans, currencies and intervals as 400s', () => {
    const configured = env({ STRIPE_PRICE_ID_PRO_INR_MONTH: 'price_pro' })
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'free', env: configured }))
      .toThrow(expect.objectContaining({ status: 400, code: 'PLAN_NOT_PURCHASABLE' }))
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'enterprise', env: configured }))
      .toThrow(expect.objectContaining({ status: 400 }))
    expect(() => resolveCheckout({ provider: 'stripe', planId: 'pro', currency: 'XYZ', env: configured }))
      .toThrow(expect.objectContaining({ status: 400 }))
    expect(() => resolveCheckout({ provider: 'paypal', planId: 'pro', env: configured }))
      .toThrow(expect.objectContaining({ code: 'PROVIDER_UNSUPPORTED' }))
  })

  it('carries annual pricing as whole months', () => {
    const resolved = resolveCheckout({
      provider: 'razorpay', planId: 'pro', interval: 'year',
      env: env({ RAZORPAY_PLAN_ID_PRO_INR_YEAR: 'plan_pro_year' }),
    })
    expect(resolved.amountMinor).toBe(2000000)
    expect(resolved.monthlyEquivalentMinor).toBe(Math.round(2000000 / 12))
  })
})

describe('reverse price lookup for webhooks', () => {
  const providerEnv = env({
    STRIPE_PRICE_ID_BYOK_INR_MONTH: 'price_byok',
    STRIPE_PRICE_ID_STUDENT_INR_MONTH: 'price_student',
    STRIPE_PRICE_ID_PRO_INR_MONTH: 'price_pro',
    RAZORPAY_PLAN_ID_STUDENT_INR_MONTH: 'plan_student',
  })

  it('maps a trusted price ID back to exactly that plan', () => {
    expect(planForProviderPriceId('stripe', 'price_student', providerEnv)).toMatchObject({ planId: 'student', currency: 'INR', interval: 'month' })
    expect(planForProviderPriceId('razorpay', 'plan_student', providerEnv)).toMatchObject({ planId: 'student' })
    expect(planForProviderPriceId('stripe', 'price_pro', providerEnv).planId).toBe('pro')
  })

  it('returns null for unknown, empty or cross-provider IDs instead of guessing a tier', () => {
    expect(planForProviderPriceId('stripe', 'price_unknown', providerEnv)).toBeNull()
    expect(planForProviderPriceId('stripe', '', providerEnv)).toBeNull()
    expect(planForProviderPriceId('razorpay', 'price_student', providerEnv)).toBeNull()
    expect(planForProviderPriceId('stripe', 'plan_student', providerEnv)).toBeNull()
  })
})

describe('readiness diagnostics', () => {
  it('lists configured prices without exposing their values', () => {
    const entries = configuredPrices('stripe', { STRIPE_PRICE_ID_PRO_INR_MONTH: 'price_secret_value' })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ planId: 'pro', currency: 'INR', interval: 'month', source: 'explicit' })
    expect(JSON.stringify(entries)).not.toContain('price_secret_value')
  })

  it('builds env keys in a stable, documented shape', () => {
    expect(priceEnvKeys({ provider: 'stripe', planId: 'student', currency: 'INR', interval: 'month' })).toEqual([
      'STRIPE_PRICE_ID_STUDENT_INR_MONTH', 'STRIPE_PRICE_ID_STUDENT_INR', 'STRIPE_PRICE_ID_STUDENT',
    ])
  })
})
