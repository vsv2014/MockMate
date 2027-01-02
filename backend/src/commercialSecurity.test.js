import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimReferral, ensureReferralProfile, recordRefund, recordSettlement } from './commercialService.js'
import { reserveCreditFallback } from './creditMeter.js'
import { store } from './store.js'
import { useTemporaryFileStore } from './test-utils/fileStoreFixture.js'

describe('commercial replay and refund safeguards', () => {
  let fixture
  let previous
  beforeEach(async () => {
    previous = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-commercial-security-')
  })
  afterEach(async () => {
    await fixture.cleanup()
    process.env = previous
  })

  it('rejects replay of a revenue event under a different owner', async () => {
    const buyer = await store().createUser({ email: 'owner@example.invalid' })
    const other = await store().createUser({ email: 'other@example.invalid' })
    await recordSettlement({ provider: 'stripe', eventId: 'cs_owner', userId: buyer.id, currency: 'usd', grossMinor: 100 })
    await expect(recordSettlement({ provider: 'stripe', eventId: 'cs_owner', userId: other.id, currency: 'usd', grossMinor: 100 }))
      .rejects.toMatchObject({ code: 'COMMERCIAL_OWNERSHIP_CONFLICT' })
  })

  it('freezes credit redemption after a credit refund and keeps replay idempotent', async () => {
    const user = await store().createUser({ email: 'refund-credit@example.invalid' })
    await store().applyCreditPurchase(user.id, { purchaseId: 'stripe:cs_refund', llmCalls: 5, sttSeconds: 0 })
    await recordSettlement({ provider: 'stripe', eventId: 'cs_refund', userId: user.id, purchaseKind: 'credit', currency: 'usd', grossMinor: 500, paymentIntentId: 'pi_refund' })
    const reservation = await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 2 })
    // Settle through the public executor so the counter and lease stay consistent.
    const { settleMeteredUsage } = await import('./usageLeaseExecutor.js')
    await settleMeteredUsage(store(), reservation, { refundUnits: 0, now: () => 1000 })
    await recordRefund({ provider: 'stripe', eventId: 'rf_credit', paymentIntentId: 'pi_refund', refundMinor: 500 })
    expect((await store().getUsage(user.id, 'lifetime')).creditFrozen).toBe(true)
    expect(await reserveCreditFallback(store(), { userId: user.id, kind: 'llm', units: 1 })).toBeNull()
    await recordRefund({ provider: 'stripe', eventId: 'rf_credit', paymentIntentId: 'pi_refund', refundMinor: 500 })
    expect(await store().listCommercialRecords({ kind: 'refund', userId: user.id })).toHaveLength(1)
  })

  it('does not allow a self-referral claim to overwrite an existing attribution', async () => {
    const user = await store().createUser({ email: 'self-referral@example.invalid' })
    const profile = await ensureReferralProfile(user.id)
    await expect(claimReferral(user.id, { code: profile.data.code })).rejects.toMatchObject({ code: 'SELF_REFERRAL' })
    expect(await store().getCommercialRecord(`referral_claim:${user.id}`)).toBeNull()
  })
})
