import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'
import mongoose from 'mongoose'

const { storeMock, sessionModel, documentModel, companionModel, cancelSubscriptions, cancelRazorpay } = vi.hoisted(() => ({
  storeMock: {
    findUserById: vi.fn(),
    deleteUser: vi.fn(),
    revokeUserTokens: vi.fn(),
  },
  sessionModel: { deleteMany: vi.fn() },
  documentModel: { deleteMany: vi.fn() },
  companionModel: { deleteMany: vi.fn() },
  cancelSubscriptions: vi.fn(),
  cancelRazorpay: vi.fn(),
}))

vi.mock('../store.js', () => ({ store: () => storeMock, storeMode: () => 'mongo', toSafeUser: value => value }))
vi.mock('../middleware/auth.js', () => ({ requireAuth: (req, _res, next) => { req.userId = '64f000000000000000000001'; next() } }))
vi.mock('./billing.js', () => ({ cancelUserSubscriptions: (...args) => cancelSubscriptions(...args) }))
vi.mock('./razorpay.js', () => ({ cancelRazorpaySubscriptionsForUser: (...args) => cancelRazorpay(...args) }))
vi.mock('../models/Session.js', () => ({ Session: sessionModel }))
vi.mock('../models/Document.js', () => ({ Document: documentModel }))
vi.mock('../models/LiveCompanion.js', () => ({ LiveCompanion: companionModel }))

import router from './me.js'

const userId = '64f000000000000000000001'

const withServer = createTestServer('/me', router)

let transaction
beforeEach(() => {
  for (const mock of [storeMock.findUserById, storeMock.deleteUser, storeMock.revokeUserTokens, sessionModel.deleteMany, documentModel.deleteMany, companionModel.deleteMany, cancelSubscriptions, cancelRazorpay]) mock.mockReset()
  storeMock.revokeUserTokens.mockResolvedValue(true)
  cancelSubscriptions.mockResolvedValue({ cancelled: 0 })
  cancelRazorpay.mockResolvedValue({ cancelled: 0 })
  storeMock.findUserById.mockResolvedValue({ id: userId, email: 'test@example.invalid' })
  storeMock.deleteUser.mockResolvedValue(true)
  for (const model of [sessionModel, documentModel, companionModel]) {
    model.deleteMany.mockReturnValue({ session: vi.fn().mockResolvedValue({ deletedCount: 1 }) })
  }
  transaction = { withTransaction: vi.fn(async callback => callback()), endSession: vi.fn(async () => {}) }
  vi.spyOn(mongoose, 'startSession').mockResolvedValue(transaction)
})
afterEach(() => vi.restoreAllMocks())

describe('DELETE /me companion cleanup', () => {
  it('never overlaps operations on one MongoDB transaction session', async () => {
    let inFlight = false
    const completed = []
    for (const [name, model] of [['sessions', sessionModel], ['documents', documentModel], ['companions', companionModel]]) {
      model.deleteMany.mockReturnValue({ session: vi.fn(async supplied => {
        expect(supplied).toBe(transaction)
        if (inFlight) throw new Error('Concurrent transaction operation')
        inFlight = true
        await Promise.resolve()
        completed.push(name)
        inFlight = false
        return { deletedCount: 1 }
      }) })
    }
    storeMock.deleteUser.mockImplementation(async (_id, { session }) => {
      expect(session).toBe(transaction)
      expect(inFlight).toBe(false)
      expect(completed).toEqual(['sessions', 'documents', 'companions'])
      return true
    })
    await withServer(async base => {
      const response = await fetch(`${base}/me`, { method: 'DELETE' })
      expect(response.status).toBe(200)
    })
  })

  it('deletes active companion snapshots in the same account-deletion transaction', async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/me`, { method: 'DELETE' })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
    })

    expect(companionModel.deleteMany).toHaveBeenCalledWith({ owner: userId })
    expect(sessionModel.deleteMany).toHaveBeenCalledWith({ user: userId })
    expect(documentModel.deleteMany).toHaveBeenCalledWith({ user: userId })
    expect(storeMock.deleteUser).toHaveBeenCalledWith(userId, { session: transaction })
    expect(transaction.endSession).toHaveBeenCalledOnce()
  })
})

describe('DELETE /me billing and token ordering', () => {
  it('revokes tokens, cancels Stripe and Razorpay, and only then purges data', async () => {
    const order = []
    storeMock.revokeUserTokens.mockImplementation(async () => { order.push('revoke'); return true })
    cancelSubscriptions.mockImplementation(async () => { order.push('stripe'); return { cancelled: 0 } })
    cancelRazorpay.mockImplementation(async () => { order.push('razorpay'); return { cancelled: 1 } })
    storeMock.deleteUser.mockImplementation(async () => { order.push('delete-user'); return true })
    await withServer(async base => {
      const res = await fetch(`${base}/me`, { method: 'DELETE' })
      expect(res.status).toBe(200)
    })
    expect(cancelRazorpay).toHaveBeenCalledWith(userId)
    expect(order).toEqual(['revoke', 'stripe', 'razorpay', 'delete-user'])
  })

  it('aborts deletion when Razorpay cannot cancel an open subscription (fail closed)', async () => {
    cancelRazorpay.mockRejectedValue(Object.assign(new Error('Razorpay request failed'), { status: 502 }))
    await withServer(async base => {
      const res = await fetch(`${base}/me`, { method: 'DELETE' })
      expect(res.status).toBe(502)
    })
    expect(storeMock.deleteUser).not.toHaveBeenCalled()
    expect(sessionModel.deleteMany).not.toHaveBeenCalled()
  })

  it('reports 503 and keeps data when Razorpay is not configured but subscriptions are open', async () => {
    cancelRazorpay.mockRejectedValue(Object.assign(new Error('not configured'), { status: 503 }))
    await withServer(async base => {
      const res = await fetch(`${base}/me`, { method: 'DELETE' })
      expect(res.status).toBe(503)
    })
    expect(storeMock.deleteUser).not.toHaveBeenCalled()
  })
})
