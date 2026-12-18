import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'

const { storeMock } = vi.hoisted(() => ({
  storeMock: { findUserById: vi.fn(), updateUser: vi.fn() },
}))
vi.mock('../store.js', () => ({
  store: () => storeMock,
  storeMode: () => 'file',
  toSafeUser: value => value,
}))
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.userId = '64f000000000000000000001'; next() },
}))
vi.mock('./billing.js', () => ({ cancelUserSubscriptions: vi.fn() }))

import router from './me.js'

const userId = '64f000000000000000000001'
async function withServer(fn) {
  const app = express()
  app.use(express.json())
  app.use('/me', router)
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1')
    instance.once('error', reject)
    instance.once('listening', () => resolve(instance))
  })
  try { return await fn(`http://127.0.0.1:${server.address().port}`) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

beforeEach(() => {
  storeMock.findUserById.mockReset()
  storeMock.updateUser.mockReset()
  storeMock.findUserById.mockResolvedValue({
    id: userId,
    preferences: { mobilePlaybook: 'old', mobileResponseStyle: 'concise', theme: 'dark' },
  })
  storeMock.updateUser.mockImplementation(async (_id, update) => ({ id: userId, ...update }))
})
afterEach(() => vi.restoreAllMocks())

describe('hosted preference boundary', () => {
  it('PATCHes only explicit hosted keys and preserves unspecified hosted values', async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/me`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: { mobilePlaybook: '  new rules  ' } }),
      })
      expect(response.status).toBe(200)
    })
    expect(storeMock.updateUser).toHaveBeenCalledWith(userId, {
      preferences: { mobilePlaybook: 'new rules', mobileResponseStyle: 'concise' },
    })
  })

  it.each(['theme', 'sttLanguage', 'profile', 'desktopTheme'])('rejects device/local key %s instead of broadcasting it', async key => {
    await withServer(async base => {
      const response = await fetch(`${base}/me`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: { [key]: 'private' } }),
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: expect.any(String) })
    })
    expect(storeMock.updateUser).not.toHaveBeenCalled()
  })

  it('validates hosted value types and response styles without changing the route error shape', async () => {
    await withServer(async base => {
      const response = await fetch(`${base}/me`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: { mobileResponseStyle: 'essay' } }),
      })
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: expect.any(String) })
    })
  })
})
