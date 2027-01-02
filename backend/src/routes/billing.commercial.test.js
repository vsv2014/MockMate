import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleStripeEvent } from './billing.js'
import { store } from '../store.js'
import { useTemporaryFileStore } from '../test-utils/fileStoreFixture.js'

const pack = { id: 'practice', priceId: 'price_test', llmCalls: 10, sttSeconds: 600, amountMinor: 499, currency: 'usd' }
const stripe = {
  paymentIntents: { retrieve: async () => ({ latest_charge: { balance_transaction: { fee: 49 } } }) },
  subscriptions: { retrieve: async () => ({ id: 'sub_1', status: 'active', metadata: {}, items: { data: [{ price: { id: 'price_legacy' } }] } }) },
}

describe('verified Stripe commercial events', () => {
  let fixture
  let previous
  beforeEach(async () => {
    previous = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-billing-commercial-')
    process.env.STRIPE_CREDIT_PACKS = JSON.stringify([pack])
    process.env.STRIPE_PRICE_ID = 'price_legacy'
  })
  afterEach(async () => {
    await fixture.cleanup()
    process.env = previous
  })

  function session(user, overrides = {}) {
    return {
      id: 'cs_credit_1', mode: 'payment', payment_status: 'paid', client_reference_id: user.id,
      customer: 'cus_1', amount_total: pack.amountMinor, currency: 'usd', payment_intent: 'pi_credit_1',
      metadata: { creditPack: pack.id }, ...overrides,
    }
  }

  it('activates credits once only for a paid, exact-match checkout and records a refund freeze', async () => {
    const user = await store().createUser({ email: 'stripe-credit@example.invalid' })
    const event = { type: 'checkout.session.completed', data: { object: session(user) } }
    await handleStripeEvent(event, stripe)
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)
    expect(await store().getCreditBalance(user.id, 'stt')).toBe(600)
    await handleStripeEvent(event, stripe)
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
    expect(await store().listCommercialRecords({ kind: 'credit_purchase', userId: user.id })).toHaveLength(1)

    await handleStripeEvent({
      type: 'refund.created',
      data: { object: { id: 'rf_credit_1', amount: 499, payment_intent: 'pi_credit_1', customer: 'cus_1', status: 'succeeded' } },
    }, stripe)
    expect((await store().getUsage(user.id, 'lifetime')).creditFrozen).toBe(true)
    expect(await store().listCommercialRecords({ kind: 'refund', userId: user.id })).toHaveLength(1)
  })

  it('rejects an amount mismatch and does not activate an unpaid session', async () => {
    const user = await store().createUser({ email: 'stripe-mismatch@example.invalid' })
    await expect(handleStripeEvent({
      type: 'checkout.session.completed', data: { object: session(user, { amount_total: 500 }) },
    }, stripe)).rejects.toThrow('amount or currency')
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(0)

    await handleStripeEvent({
      type: 'checkout.session.completed', data: { object: session(user, { id: 'cs_unpaid', payment_status: 'unpaid' }) },
    }, stripe)
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(0)
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(0)
  })

  it('does not apply a pending Stripe refund to the ledger', async () => {
    const user = await store().createUser({ email: 'stripe-pending-refund@example.invalid' })
    await handleStripeEvent({
      type: 'checkout.session.completed', data: { object: session(user) },
    }, stripe)
    const pendingStripe = {
      ...stripe,
      refunds: { retrieve: async () => ({ id: 'rf_pending', status: 'pending', amount: 499, payment_intent: 'pi_credit_1', customer: 'cus_1' }) },
    }
    await handleStripeEvent({
      type: 'refund.created',
      data: { object: { id: 'rf_pending', status: 'pending', amount: 499, payment_intent: 'pi_credit_1', customer: 'cus_1' } },
    }, pendingStripe)
    expect(await store().listCommercialRecords({ kind: 'refund', userId: user.id })).toHaveLength(0)
    expect((await store().getUsage(user.id, 'lifetime')).creditFrozen).not.toBe(true)
  })

  it('does not grant pro for an unknown active subscription price or metadata claim', async () => {
    const created = await store().createUser({ email: 'stripe-unknown@example.invalid' })
    const user = await store().updateUser(created.id, { stripeCustomerId: 'cus_unknown' })
    const unknown = { ...stripe, subscriptions: { retrieve: async () => ({
      id: 'sub_unknown', status: 'active', metadata: { mockmatePlan: 'pro' }, items: { data: [{ price: 'unknown_price' }] },
    }) } }
    await handleStripeEvent({ type: 'invoice.payment_succeeded', data: { object: {
      id: 'in_unknown', subscription: 'sub_unknown', customer: 'cus_unknown', amount_paid: 1200, currency: 'usd',
    } } }, unknown)
    expect((await store().findUserById(user.id)).plan).toBe('free')
  })

  it('reconciles a verified subscription invoice into plan and actual revenue', async () => {
    const created = await store().createUser({ email: 'stripe-sub@example.invalid' })
    const user = await store().updateUser(created.id, { stripeCustomerId: 'cus_sub' })
    await handleStripeEvent({
      type: 'invoice.payment_succeeded',
      data: { object: {
        id: 'in_sub_1', subscription: 'sub_1', customer: 'cus_sub', amount_paid: 1200,
        currency: 'usd', payment_intent: 'pi_sub_1',
      } },
    }, stripe)
    expect((await store().findUserById(user.id)).plan).toBe('pro')
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
  })
})
