import { beforeEach, describe, expect, it, vi } from 'vitest'

const { storeMock, records, findByCustomer } = vi.hoisted(() => {
  const records = new Map()
  const findByCustomer = vi.fn()
  return {
    records,
    findByCustomer,
    storeMock: {
      putCommercialRecord: vi.fn(async record => {
        if (records.has(record.id)) return { record: records.get(record.id), created: false }
        const saved = { id: record.id, kind: record.kind, data: record.data }
        records.set(record.id, saved)
        return { record: saved, created: true }
      }),
      updateCommercialRecord: vi.fn(async (id, patch) => {
        const row = records.get(id)
        if (!row) return null
        Object.assign(row, patch)
        return row
      }),
      findUserByStripeCustomerId: findByCustomer,
    },
  }
})

vi.mock('../store.js', () => ({ store: () => storeMock }))
vi.mock('stripe', () => ({
  default: class {
    constructor() {
      this.webhooks = { constructEvent: (body) => JSON.parse(String(body)) }
    }
  },
}))

import { stripeWebhook } from './billing.js'

function fakeRes() {
  const res = { statusCode: 200, body: undefined }
  res.status = code => { res.statusCode = code; return res }
  res.json = payload => { res.body = payload; return res }
  res.send = payload => { res.body = payload; return res }
  res.end = () => res
  return res
}

const event = { id: 'evt_test_1', type: 'customer.subscription.updated', data: { object: { customer: 'cus_1' } } }
const deliver = async (body = event) => {
  const res = fakeRes()
  await stripeWebhook({ body: JSON.stringify(body), headers: { 'stripe-signature': 'x' } }, res)
  return res
}

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fixture'
  records.clear()
  storeMock.putCommercialRecord.mockClear()
  storeMock.updateCommercialRecord.mockClear()
  findByCustomer.mockReset().mockResolvedValue(null)
})

describe('Stripe webhook event deduplication', () => {
  it('processes a new event once and marks it processed', async () => {
    const res = await deliver()
    expect(res.statusCode).toBe(200)
    expect(findByCustomer).toHaveBeenCalledTimes(1)
    expect(records.get('stripe-event:evt_test_1').data.status).toBe('processed')
  })

  it('does not process a redelivered, already-processed event again', async () => {
    await deliver()
    const res = await deliver()
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ received: true, duplicate: true })
    expect(findByCustomer).toHaveBeenCalledTimes(1)
  })

  it('marks a failed attempt as failed and processes the redelivery', async () => {
    findByCustomer.mockRejectedValueOnce(new Error('store unavailable'))
    const first = await deliver()
    expect(first.statusCode).toBe(500)
    expect(records.get('stripe-event:evt_test_1').data.status).toBe('failed')

    const second = await deliver()
    expect(second.statusCode).toBe(200)
    expect(findByCustomer).toHaveBeenCalledTimes(2)
    expect(records.get('stripe-event:evt_test_1').data.status).toBe('processed')
  })

  it('answers 409 while another delivery holds a fresh lease, so Stripe retries later', async () => {
    records.set('stripe-event:evt_test_1', { id: 'stripe-event:evt_test_1', kind: 'stripe_event', data: { type: event.type, status: 'processing', startedAt: Date.now() } })
    const res = await deliver()
    expect(res.statusCode).toBe(409)
    expect(findByCustomer).not.toHaveBeenCalled()
  })

  it('takes over a stale lease left by a crashed delivery', async () => {
    records.set('stripe-event:evt_test_1', { id: 'stripe-event:evt_test_1', kind: 'stripe_event', data: { type: event.type, status: 'processing', startedAt: Date.now() - 120_000 } })
    const res = await deliver()
    expect(res.statusCode).toBe(200)
    expect(findByCustomer).toHaveBeenCalledTimes(1)
    expect(records.get('stripe-event:evt_test_1').data.status).toBe('processed')
  })
})
