import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'
import mongoose from 'mongoose'

const { storeMock, sessionModel, documentModel, companionModel, cancelSubscriptions } = vi.hoisted(() => ({
  storeMock: {
    findUserById: vi.fn(),
    deleteUser: vi.fn(),
  },
  sessionModel: { deleteMany: vi.fn() },
  documentModel: { deleteMany: vi.fn() },
  companionModel: { deleteMany: vi.fn() },
  cancelSubscriptions: vi.fn(),
}))

vi.mock('../store.js', () => ({ store: () => storeMock, storeMode: () => 'mongo', toSafeUser: value => value }))
vi.mock('../middleware/auth.js', () => ({ requireAuth: (req, _res, next) => { req.userId = '64f000000000000000000001'; next() } }))
vi.mock('./billing.js', () => ({ cancelUserSubscriptions: (...args) => cancelSubscriptions(...args) }))
vi.mock('../models/Session.js', () => ({ Session: sessionModel }))
vi.mock('../models/Document.js', () => ({ Document: documentModel }))
vi.mock('../models/LiveCompanion.js', () => ({ LiveCompanion: companionModel }))

import router from './me.js'

const userId = '64f000000000000000000001'

const withServer = createTestServer('/me', router)

let transaction
beforeEach(() => {
  for (const mock of [storeMock.findUserById, storeMock.deleteUser, sessionModel.deleteMany, documentModel.deleteMany, companionModel.deleteMany, cancelSubscriptions]) mock.mockReset()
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
