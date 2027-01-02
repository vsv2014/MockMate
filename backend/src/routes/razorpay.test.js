import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleRazorpayEvent, verifyRazorpaySignature } from './razorpay.js'
import { store } from '../store.js'
import { useTemporaryFileStore } from '../test-utils/fileStoreFixture.js'

const pack = { id: 'practice', llmCalls: 10, sttSeconds: 600, amountMinor: 499, currency: 'inr' }

describe('Razorpay readiness', () => {
  let fixture
  let previous
  beforeEach(async () => {
    previous = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-razorpay-')
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key'
    process.env.RAZORPAY_KEY_SECRET = 'test-secret'
    process.env.RAZORPAY_WEBHOOK_SECRET = 'webhook-secret'
    process.env.RAZORPAY_SUBSCRIPTION_PLAN_ID = 'plan_test'
    process.env.RAZORPAY_CREDIT_PACKS = JSON.stringify([pack])
  })
  afterEach(async () => {
    await fixture.cleanup()
    process.env = previous
  })

  it('verifies the raw-body HMAC and rejects tampering', () => {
    const body = Buffer.from('{"id":"order_1"}')
    const signature = crypto.createHmac('sha256', 'webhook-secret').update(body).digest('hex')
    expect(verifyRazorpaySignature(body, signature, 'webhook-secret')).toBe(true)
    expect(verifyRazorpaySignature(body, signature, 'wrong-secret')).toBe(false)
    expect(verifyRazorpaySignature(Buffer.from('{"id":"order_2"}'), signature, 'webhook-secret')).toBe(false)
  })

  it('revalidates a paid order and applies its credits exactly once', async () => {
    const user = await store().createUser({ email: 'razorpay@example.invalid' })
    const order = {
      id: 'order_1', status: 'paid', amount: 499, currency: 'INR',
      notes: { mockmateUserId: user.id, creditPack: 'practice' },
    }
    const request = async path => {
      expect(path).toBe('/orders/order_1')
      return order
    }
    const event = { event: 'order.paid', payload: { order: { entity: { id: 'order_1' } } } }
    await handleRazorpayEvent(event, { request })
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)
    await handleRazorpayEvent(event, { request })
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(10)
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
  })

  it('does not activate an order whose amount does not match server configuration', async () => {
    const user = await store().createUser({ email: 'razorpay-mismatch@example.invalid' })
    const request = async () => ({
      id: 'order_bad', status: 'paid', amount: 500, currency: 'INR',
      notes: { mockmateUserId: user.id, creditPack: 'practice' },
    })
    await expect(handleRazorpayEvent({ event: 'order.paid', payload: { order: { entity: { id: 'order_bad' } } } }, { request }))
      .rejects.toThrow('amount or currency')
    expect(await store().getCreditBalance(user.id, 'llm')).toBe(0)
  })

  it('activates a recurring plan only for a captured payment linked to the configured subscription', async () => {
    const user = await store().createUser({ email: 'razorpay-subscription@example.invalid' })
    await store().putCommercialRecord({
      id: 'subscription:razorpay:sub_1', kind: 'subscription', userId: user.id,
      data: { providerEventId: 'sub_1', planId: 'plan_test', status: 'authenticated' },
    })
    const current = {
      id: 'sub_1', plan_id: 'plan_test', status: 'active', paid_count: 1, total_count: 12,
      current_end: 1_800_000_000, notes: { mockmateUserId: user.id },
    }
    const request = async path => {
      if (path === '/subscriptions/sub_1') return current
      if (path === '/subscriptions?count=100&skip=0') return { items: [current] }
      if (path === '/payments/pay_1') return {
        id: 'pay_1', status: 'captured', subscription_id: 'sub_1', amount: 200000, currency: 'INR',
      }
      throw new Error(`Unexpected request: ${path}`)
    }
    const event = { event: 'subscription.charged', payload: {
      subscription: { entity: { id: 'sub_1' } }, payment: { entity: { id: 'pay_1' } },
    } }
    await handleRazorpayEvent(event, { request })
    expect((await store().findUserById(user.id)).plan).toBe('pro')
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
    await handleRazorpayEvent(event, { request })
    expect(await store().listCommercialRecords({ kind: 'revenue', userId: user.id })).toHaveLength(1)
  })

  it('grants the configured tier instead of notes and rejects a mismatched captured amount', async () => {
    process.env.RAZORPAY_PLAN_ID_STUDENT_INR_MONTH = 'plan_student'
    const user = await store().createUser({ email: 'razorpay-student@example.invalid' })
    await store().putCommercialRecord({ id: 'subscription:razorpay:sub_student', kind: 'subscription', userId: user.id,
      data: { planId: 'plan_student', mockmatePlan: 'student', amountMinor: 100000, currency: 'INR', status: 'authenticated' } })
    let amount = 100
    const current = { id: 'sub_student', plan_id: 'plan_student', status: 'active', notes: { mockmateUserId: user.id, mockmatePlan: 'pro' } }
    const request = async path => {
      if (path === '/subscriptions/sub_student') return current
      if (path === '/subscriptions?count=100&skip=0') return { items: [current] }
      if (path === '/payments/pay_student') return { id: 'pay_student', status: 'captured', subscription_id: 'sub_student', amount, currency: 'INR' }
      throw new Error(`Unexpected request: ${path}`)
    }
    const event = { event: 'subscription.charged', payload: { subscription: { entity: { id: 'sub_student' } }, payment: { entity: { id: 'pay_student' } } } }
    expect(await handleRazorpayEvent(event, { request })).toMatchObject({ activated: false, reason: 'subscription_amount_or_currency_mismatch' })
    expect((await store().findUserById(user.id)).plan).toBe('free')
    amount = 100000
    expect(await handleRazorpayEvent(event, { request })).toMatchObject({ activated: true })
    expect((await store().findUserById(user.id)).plan).toBe('student')
  })

  it('waits for a processed refund before changing credits or the ledger', async () => {
    const user = await store().createUser({ email: 'razorpay-refund@example.invalid' })
    await store().applyCreditPurchase(user.id, { purchaseId: 'razorpay:order_refund', llmCalls: 10, sttSeconds: 0 })
    const order = {
      id: 'order_refund', status: 'paid', amount: 499, currency: 'INR', payment_id: 'pay_refund',
      notes: { mockmateUserId: user.id, creditPack: 'practice' },
    }
    await handleRazorpayEvent({ event: 'order.paid', payload: { order: { entity: order } } }, {
      request: async () => order,
    })
    let refundStatus = 'created'
    const request = async path => {
      if (path === '/refunds/rf_1') return { id: 'rf_1', status: refundStatus, payment_id: 'pay_refund', amount: 499 }
      if (path === '/payments/pay_refund') return { id: 'pay_refund', order_id: 'order_refund', status: 'captured' }
      throw new Error(`Unexpected request: ${path}`)
    }
    const event = { event: 'refund.created', payload: { refund: { entity: { id: 'rf_1' } } } }
    await handleRazorpayEvent(event, { request })
    expect((await store().getUsage(user.id, 'lifetime')).creditFrozen).not.toBe(true)
    expect(await store().listCommercialRecords({ kind: 'refund', userId: user.id })).toHaveLength(0)

    refundStatus = 'processed'
    await handleRazorpayEvent({ event: 'refund.processed', payload: { refund: { entity: { id: 'rf_1' } } } }, { request })
    expect((await store().getUsage(user.id, 'lifetime')).creditFrozen).toBe(true)
    expect(await store().listCommercialRecords({ kind: 'refund', userId: user.id })).toHaveLength(1)
  })
})
