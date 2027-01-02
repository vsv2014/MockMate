import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { storeMock } = vi.hoisted(() => ({
  storeMock: {
    listCommercialRecords: vi.fn(),
    updateCommercialRecord: vi.fn(),
  },
}))

vi.mock('../store.js', () => ({ store: () => storeMock }))

import { cancelRazorpaySubscriptionsForUser } from './razorpay.js'

const userId = '64f000000000000000000001'
const record = (id, providerEventId, status) => ({ id, userId, data: { providerEventId, status } })

function respond(status, body = {}) {
  return { ok: status < 400, status, json: async () => body }
}

let fetchMock
beforeEach(() => {
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key'
  process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret'
  storeMock.listCommercialRecords.mockReset()
  storeMock.updateCommercialRecord.mockReset().mockResolvedValue({})
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.RAZORPAY_KEY_ID
  delete process.env.RAZORPAY_KEY_SECRET
})

describe('cancelRazorpaySubscriptionsForUser (account deletion)', () => {
  it('cancels each open subscription and skips closed ones', async () => {
    storeMock.listCommercialRecords.mockResolvedValue([
      record('r1', 'sub_open', 'active'),
      record('r2', 'sub_done', 'completed'),
      record('r3', 'sub_pending', 'pending'),
    ])
    fetchMock.mockImplementation(async () => respond(200, { status: 'cancelled' }))

    const result = await cancelRazorpaySubscriptionsForUser(userId)

    expect(result).toEqual({ cancelled: 2 })
    const urls = fetchMock.mock.calls.map(([url]) => url)
    expect(urls).toEqual([
      'https://api.razorpay.com/v1/subscriptions/sub_open/cancel',
      'https://api.razorpay.com/v1/subscriptions/sub_pending/cancel',
    ])
    expect(storeMock.updateCommercialRecord).toHaveBeenCalledWith('r1', { data: { providerEventId: 'sub_open', status: 'cancelled' } })
  })

  it('does nothing and makes no gateway call when no subscription is open', async () => {
    storeMock.listCommercialRecords.mockResolvedValue([record('r2', 'sub_done', 'cancelled')])
    expect(await cancelRazorpaySubscriptionsForUser(userId)).toEqual({ cancelled: 0 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('treats a subscription Razorpay already closed as done', async () => {
    storeMock.listCommercialRecords.mockResolvedValue([record('r1', 'sub_open', 'active')])
    fetchMock
      .mockResolvedValueOnce(respond(400, {}))
      .mockResolvedValueOnce(respond(200, { status: 'expired' }))

    expect(await cancelRazorpaySubscriptionsForUser(userId)).toEqual({ cancelled: 1 })
    expect(storeMock.updateCommercialRecord).toHaveBeenCalledWith('r1', { data: { providerEventId: 'sub_open', status: 'expired' } })
  })

  it('fails closed when cancel fails and the subscription is still open', async () => {
    storeMock.listCommercialRecords.mockResolvedValue([record('r1', 'sub_open', 'active')])
    fetchMock
      .mockResolvedValueOnce(respond(500, {}))
      .mockResolvedValueOnce(respond(200, { status: 'active' }))

    await expect(cancelRazorpaySubscriptionsForUser(userId)).rejects.toMatchObject({ status: 502 })
    expect(storeMock.updateCommercialRecord).not.toHaveBeenCalled()
  })

  it('fails closed with 503 when open subscriptions exist but Razorpay is not configured', async () => {
    delete process.env.RAZORPAY_KEY_ID
    storeMock.listCommercialRecords.mockResolvedValue([record('r1', 'sub_open', 'active')])
    await expect(cancelRazorpaySubscriptionsForUser(userId)).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
