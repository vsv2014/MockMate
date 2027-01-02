import { describe, expect, it } from 'vitest'
import {
  billingCapabilities, checkoutSuccessUrl, razorpayCreditCheckoutReady,
  razorpaySubscriptionCheckoutReady, stripeCreditCheckoutReady, stripeSubscriptionCheckoutReady,
} from './billingConfig.js'

const pack = { id: 'practice', priceId: 'price_test', llmCalls: 10, sttSeconds: 60, amountMinor: 499, currency: 'usd' }
const razorpayPack = { ...pack, priceId: undefined }

describe('billing flow readiness', () => {
  it('requires a verified webhook before advertising Stripe checkout', () => {
    const env = { STRIPE_SECRET_KEY: 'sk_test', STRIPE_PRICE_ID: 'price_test', STRIPE_CREDIT_PACKS: JSON.stringify([pack]) }
    expect(stripeSubscriptionCheckoutReady(env)).toBe(false)
    expect(stripeCreditCheckoutReady(env)).toBe(false)
    expect(billingCapabilities(env).stripeCheckout).toBe(false)
    expect(billingCapabilities(env).stripeCreditCheckout).toBe(false)
    expect(stripeSubscriptionCheckoutReady({ ...env, STRIPE_WEBHOOK_SECRET: 'whsec_test' })).toBe(true)
    expect(stripeCreditCheckoutReady({ ...env, STRIPE_WEBHOOK_SECRET: 'whsec_test' })).toBe(true)
  })

  it('does not report Razorpay checkout without webhook and pack configuration', () => {
    const env = { RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'secret', RAZORPAY_CREDIT_PACKS: JSON.stringify([razorpayPack]), RAZORPAY_SUBSCRIPTION_PLAN_ID: 'plan_test' }
    expect(razorpayCreditCheckoutReady(env)).toBe(false)
    expect(razorpaySubscriptionCheckoutReady(env)).toBe(false)
    const ready = { ...env, RAZORPAY_WEBHOOK_SECRET: 'whsec_test' }
    expect(razorpayCreditCheckoutReady(ready)).toBe(true)
    expect(razorpaySubscriptionCheckoutReady(ready)).toBe(true)
  })

  it('recognizes per-plan checkout only when the webhook is configured', () => {
    const stripe = { STRIPE_SECRET_KEY: 'sk_test', STRIPE_PRICE_ID_STUDENT_INR_MONTH: 'price_student' }
    const razorpay = { RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'secret', RAZORPAY_PLAN_ID_BYOK_INR_MONTH: 'plan_byok' }
    expect(stripeSubscriptionCheckoutReady(stripe)).toBe(false)
    expect(razorpaySubscriptionCheckoutReady(razorpay)).toBe(false)
    expect(stripeSubscriptionCheckoutReady({ ...stripe, STRIPE_WEBHOOK_SECRET: 'whsec_test' })).toBe(true)
    expect(razorpaySubscriptionCheckoutReady({ ...razorpay, RAZORPAY_WEBHOOK_SECRET: 'whsec_test' })).toBe(true)
  })

  it('treats malformed pack configuration as unavailable rather than throwing from /auth/me', () => {
    expect(billingCapabilities({ STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_CREDIT_PACKS: '{bad' }).stripeCreditCheckout).toBe(false)
  })
})

describe('Stripe checkout return URL', () => {
  it('adds the session placeholder without corrupting an existing query or fragment', () => {
    expect(checkoutSuccessUrl({ BILLING_SUCCESS_URL: 'https://app.example.test/upgraded?source=stripe#done' }))
      .toBe('https://app.example.test/upgraded?source=stripe&session_id={CHECKOUT_SESSION_ID}#done')
  })

  it('replaces an old session parameter instead of creating duplicates', () => {
    expect(checkoutSuccessUrl({ BILLING_SUCCESS_URL: 'https://app.example.test/upgraded?session_id=old' }))
      .toBe('https://app.example.test/upgraded?session_id={CHECKOUT_SESSION_ID}')
  })
})
