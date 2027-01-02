import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  commissionFor, commissionRefundAdjustment, normalizeGrowthEvent,
  parseCreditPacks, parsePromoCodes,
} from './commercial.js'
import { reserveCreditFallback } from './creditMeter.js'
import { settleMeteredUsage } from './usageLeaseExecutor.js'
import { store } from './store.js'
import { useTemporaryFileStore } from './test-utils/fileStoreFixture.js'
import {
  claimReferral, ensureReferralProfile, getReferralDashboard, recordGrowthEvent,
  recordRefund, recordSettlement,
} from './commercialService.js'

describe('commercial accounting rules', () => {
  it('pays commission only when fees and AI cost are known and margin is positive', () => {
    expect(commissionFor({ grossMinor: 1000, feesMinor: 100, aiCostMinor: 200, enabled: true, rateBps: 1000 }))
      .toMatchObject({ netMinor: 700, eligible: true, commissionMinor: 70 })
    expect(commissionFor({ grossMinor: 1000, feesMinor: null, aiCostMinor: null, enabled: true, rateBps: 1000 }))
      .toMatchObject({ marginKnown: false, eligible: false, commissionMinor: 0 })
    expect(commissionFor({ grossMinor: 1000, feesMinor: 900, aiCostMinor: 200, enabled: true, rateBps: 1000 }))
      .toMatchObject({ netMinor: -100, eligible: false, commissionMinor: 0 })
  })

  it('reverses commission on refunds without exceeding the original award', () => {
    expect(commissionRefundAdjustment({ originalCommissionMinor: 70, grossMinor: 1000, refundMinor: 500 })).toBe(-35)
    expect(commissionRefundAdjustment({ originalCommissionMinor: 70, grossMinor: 1000, refundMinor: 1000 })).toBe(-70)
  })

  it('validates bounded event schemas and credit/promo configuration', () => {
    expect(() => normalizeGrowthEvent({ event: 'payment_verified', sessionId: 's' })).toThrow()
    const event = normalizeGrowthEvent({ event: 'discovery_source', sessionId: 'session-1', utm_source: 'newsletter', url: 'https://private.invalid' })
    expect(event.attribution).toEqual({ utm_source: 'newsletter' })
    expect(normalizeGrowthEvent({ event: 'discovery_source', sessionId: 'session-2', utm_source: 'https://private.invalid' }).attribution).toEqual({})
    expect(parseCreditPacks({ STRIPE_CREDIT_PACKS: JSON.stringify([{ id: 'practice', priceId: 'price_test', llmCalls: 10, sttSeconds: 600, amountMinor: 499, currency: 'usd' }]) }))
      .toEqual([{ id: 'practice', priceId: 'price_test', llmCalls: 10, sttSeconds: 600, amountMinor: 499, currency: 'usd' }])
    expect(parsePromoCodes({ COMMERCIAL_PROMO_CODES: JSON.stringify([{ code: 'founders10', percentOff: 10, maxRedemptions: 2 }]) }))
      .toEqual([{ code: 'FOUNDERS10', percentOff: 10, amountOffMinor: null, maxRedemptions: 2, active: true }])
  })
})

describe('durable commercial ledger', () => {
  let fixture
  let previousEnv
  beforeEach(async () => {
    previousEnv = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-commercial-')
  })
  afterEach(async () => {
    await fixture.cleanup()
    process.env = previousEnv
  })

  it('applies a credit purchase once and refunds an unused credit lease exactly once', async () => {
    const user = await store().createUser({ email: 'credits@example.invalid' })
    const purchase = { purchaseId: 'stripe:cs_test_1', llmCalls: 10, sttSeconds: 600 }
    expect((await store().applyCreditPurchase(user.id, purchase)).applied).toBe(true)
    expect((await store().applyCreditPurchase(user.id, purchase)).applied).toBe(false)
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)

    const reservation = await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 4, now: 1_000 })
    expect(reservation).toMatchObject({ kind: 'creditLlm', period: 'lifetime' })
    await settleMeteredUsage(store(), reservation, { refundUnits: 4, now: () => 1_001 })
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)

    const consumed = await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 10, now: 1_002 })
    await settleMeteredUsage(store(), consumed, { refundUnits: 0, now: () => 1_003 })
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(0)
    expect(await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 1, now: 1_004 })).toBeNull()

    const second = await store().applyCreditPurchase(user.id, { purchaseId: 'stripe:cs_test_2', llmCalls: 3, sttSeconds: 0 })
    expect(second.applied).toBe(true)
    await store().freezeCredits(user.id)
    expect(await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 1, now: 1_005 })).toBeNull()
  })

  it('blocks self-referrals and attributes a settled sale only after margin reconciliation', async () => {
    process.env.COMMERCIAL_COMMISSION_ENABLED = '1'
    process.env.COMMERCIAL_REFERRAL_RATE_BPS = '1000'
    const referrer = await store().createUser({ email: 'referrer@example.invalid' })
    const buyer = await store().createUser({ email: 'buyer@example.invalid' })
    const profile = await ensureReferralProfile(referrer.id)
    await expect(claimReferral(referrer.id, { code: profile.data.code })).rejects.toMatchObject({ code: 'SELF_REFERRAL' })
    await claimReferral(buyer.id, { code: profile.data.code })

    const sale = await recordSettlement({
      provider: 'stripe', eventId: 'cs_test_sale', userId: buyer.id, referralCode: profile.data.code,
      purchaseKind: 'one_time', currency: 'usd', grossMinor: 1000, feesMinor: 100, aiCostMinor: 200,
      paymentIntentId: 'pi_test_sale',
    })
    expect(sale.record.data).toMatchObject({ netMinor: 700, status: 'settled' })
    expect((await recordSettlement({
      provider: 'stripe', eventId: 'cs_test_sale', userId: buyer.id, currency: 'usd', grossMinor: 1000,
    })).duplicate).toBe(true)
    let dashboard = await getReferralDashboard(referrer.id)
    expect(dashboard.actual).toMatchObject({ referrals: 1, paidReferrals: 1, grossMinor: 1000, commissionMinor: 70 })

    await recordRefund({ provider: 'stripe', eventId: 'rf_test_1', paymentIntentId: 'pi_test_sale', refundMinor: 1000 })
    dashboard = await getReferralDashboard(referrer.id)
    expect(dashboard.actual).toMatchObject({ refundsMinor: 1000, commissionMinor: 0 })
  })

  it('keeps unknown-cost revenue visible but ineligible for commission', async () => {
    const buyer = await store().createUser({ email: 'unknown-cost@example.invalid' })
    const result = await recordSettlement({
      provider: 'stripe', eventId: 'cs_unknown', userId: buyer.id, currency: 'inr',
      grossMinor: 499, feesMinor: null, aiCostMinor: null,
    })
    expect(result.record.data).toMatchObject({ status: 'pending_reconciliation', netMinor: null })
    const records = await store().listCommercialRecords({ kind: 'commission', userId: buyer.id })
    expect(records).toHaveLength(0)
  })

  it('redacts public growth data and removes non-financial records on account deletion', async () => {
    const user = await store().createUser({ email: 'privacy@example.invalid' })
    await recordGrowthEvent({
      userId: user.id, event: 'activation', sessionId: 'raw-session-value', eventId: 'activation-1',
      attribution: { utm_source: 'github', ip: '192.0.2.1', userAgent: 'private-agent', url: 'https://private.invalid' },
    })
    const growth = await store().listCommercialRecords({ kind: 'growth', userId: user.id })
    expect(growth).toHaveLength(1)
    expect(growth[0].data.sessionHash).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(growth[0].data)).not.toContain('raw-session-value')
    expect(JSON.stringify(growth[0].data)).not.toContain('192.0.2.1')
    expect(JSON.stringify(growth[0].data)).not.toContain('private-agent')

    await recordSettlement({ provider: 'stripe', eventId: 'cs_privacy', userId: user.id, currency: 'usd', grossMinor: 100 })
    await store().deleteUser(user.id)
    expect(await store().listCommercialRecords({ kind: 'growth', userId: user.id })).toHaveLength(0)
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
  })
})
