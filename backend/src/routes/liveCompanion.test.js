import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'

const { companionMock } = vi.hoisted(() => ({
  companionMock: {
    create: vi.fn(),
    findOneAndUpdate: vi.fn(),
    findOne: vi.fn(),
    deleteOne: vi.fn(),
  },
}))

vi.mock('../models/LiveCompanion.js', () => ({ LiveCompanion: companionMock }))
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, res, next) => {
    const userId = req.get('x-test-user')
    if (!userId) return res.status(401).json({ error: 'Authentication required.' })
    req.userId = userId
    next()
  },
}))

import router, { formatCompanionCode, hashCompanionCode, normalizeCompanionCode, sanitizeCompanionSnapshot } from './liveCompanion.js'

const ownerA = '64f000000000000000000001'
const ownerB = '64f000000000000000000002'
const companionId = '64f000000000000000000010'

async function withServer(fn) {
  const app = express()
  app.use(express.json())
  app.use('/companion', router)
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1')
    instance.once('error', reject)
    instance.on('listening', () => resolve(instance))
  })
  try { return await fn(`http://127.0.0.1:${server.address().port}`) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

const post = (base, path, body = {}, userId = ownerA) => fetch(`${base}/companion${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Test-User': userId },
  body: JSON.stringify(body),
})

let originalSecret
beforeEach(() => {
  originalSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'live-companion-test-secret-live-companion-test-secret'
  for (const mock of Object.values(companionMock)) mock.mockReset()
})
afterEach(() => {
  vi.restoreAllMocks()
  if (originalSecret === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = originalSecret
})

describe('authenticated, ephemeral phone companion routes', () => {
  it('requires an authenticated account for pairing, polling, snapshot updates, and revocation', async () => {
    await withServer(async base => {
      const requests = [
        fetch(`${base}/companion/pairings`, { method: 'POST' }),
        fetch(`${base}/companion/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'ABCD-EFGH-JK23' }) }),
        fetch(`${base}/companion/${companionId}`),
        fetch(`${base}/companion/${companionId}/snapshot`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'Q', status: 'waiting' }) }),
        fetch(`${base}/companion/${companionId}`, { method: 'DELETE' }),
      ]
      const responses = await Promise.all(requests)
      expect(responses.map(response => response.status)).toEqual([401, 401, 401, 401, 401])
      for (const response of responses) {
        expect(response.headers.get('cache-control')).toBe('no-store')
        await response.body?.cancel()
      }
      expect(companionMock.create).not.toHaveBeenCalled()
      expect(companionMock.findOneAndUpdate).not.toHaveBeenCalled()
      expect(companionMock.findOne).not.toHaveBeenCalled()
      expect(companionMock.deleteOne).not.toHaveBeenCalled()
    })
  })

  it('fails closed with generic no-store responses when hosted relay storage is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await withServer(async base => {
      companionMock.create.mockRejectedValueOnce(new Error('sensitive Mongo connection detail'))
      const create = await post(base, '/pairings')
      expect(create.status).toBe(503)
      expect(create.headers.get('cache-control')).toBe('no-store')
      expect(await create.json()).toMatchObject({ error: expect.stringContaining('Could not create a phone-companion code') })

      companionMock.findOneAndUpdate.mockRejectedValueOnce(new Error('sensitive Mongo connection detail'))
      const pair = await post(base, '/pair', { code: 'ABCD-EFGH-JK23' })
      expect(pair.status).toBe(503)
      expect(await pair.json()).toMatchObject({ error: expect.stringContaining('Could not pair this phone') })

      companionMock.findOne.mockRejectedValueOnce(new Error('sensitive Mongo connection detail'))
      const read = await fetch(`${base}/companion/${companionId}`, { headers: { 'X-Test-User': ownerA } })
      expect(read.status).toBe(503)
      expect(await read.json()).toMatchObject({ error: expect.stringContaining('Could not refresh the phone companion') })

      companionMock.findOneAndUpdate.mockRejectedValueOnce(new Error('sensitive Mongo connection detail'))
      const publish = await fetch(`${base}/companion/${companionId}/snapshot`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Test-User': ownerA },
        body: JSON.stringify({ question: 'Current question', status: 'waiting' }),
      })
      expect(publish.status).toBe(503)
      expect(await publish.json()).toMatchObject({ error: expect.stringContaining('Could not send the latest hint') })

      companionMock.deleteOne.mockRejectedValueOnce(new Error('sensitive Mongo connection detail'))
      const stop = await fetch(`${base}/companion/${companionId}`, { method: 'DELETE', headers: { 'X-Test-User': ownerA } })
      expect(stop.status).toBe(503)
      const stopBody = await stop.json()
      expect(stopBody).toMatchObject({ error: expect.stringContaining('Could not stop the phone companion') })
      expect(JSON.stringify(stopBody)).not.toContain('sensitive Mongo connection detail')
      for (const response of [pair, read, publish, stop]) expect(response.headers.get('cache-control')).toBe('no-store')
    })
  })

  it('creates a one-use code but stores only its account-secret HMAC', async () => {
    companionMock.create.mockImplementation(async doc => ({ _id: companionId, ...doc }))
    await withServer(async base => {
      const response = await post(base, '/pairings')
      expect(response.status).toBe(201)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const body = await response.json()
      expect(body.id).toBe(companionId)
      expect(body.code).toMatch(/^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){2}$/)
      expect(companionMock.create).toHaveBeenCalledOnce()
      const stored = companionMock.create.mock.calls[0][0]
      expect(stored).toMatchObject({ owner: ownerA, status: 'waiting' })
      expect(stored.codeHash).toBe(hashCompanionCode(body.code))
      expect(stored.codeHash).not.toBe(body.code.replace(/-/g, ''))
      expect(stored.codeExpiresAt.getTime()).toBeLessThan(stored.expiresAt.getTime())
    })
  })

  it('normalizes grouped codes and atomically pairs only the owning account once', async () => {
    const record = {
      _id: companionId,
      snapshotRevision: 0,
      snapshot: null,
      expiresAt: new Date(Date.now() + 60_000),
    }
    companionMock.findOneAndUpdate.mockResolvedValue(record)
    await withServer(async base => {
      const response = await post(base, '/pair', { code: 'abcd-efgh-jk23' })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ companionId, status: 'paired', snapshot: null })
      const [filter, update] = companionMock.findOneAndUpdate.mock.calls[0]
      expect(filter).toMatchObject({
        owner: ownerA,
        codeHash: hashCompanionCode('ABCDEFGHJK23'),
        status: 'waiting',
      })
      expect(filter.codeExpiresAt.$gt).toBeInstanceOf(Date)
      expect(filter.expiresAt.$gt).toBeInstanceOf(Date)
      expect(update).toMatchObject({ $set: { status: 'paired' }, $unset: { codeHash: 1, codeExpiresAt: 1 } })

      companionMock.findOneAndUpdate.mockClear()
      companionMock.findOneAndUpdate.mockResolvedValue(null)
      const wrongAccount = await post(base, '/pair', { code: 'ABCD-EFGH-JK23' }, ownerB)
      expect(wrongAccount.status).toBe(404)
      expect(companionMock.findOneAndUpdate.mock.calls[0][0].owner).toBe(ownerB)
    })
  })

  it('rejects malformed and expired/used codes without exposing account or code existence', async () => {
    companionMock.findOneAndUpdate.mockResolvedValue(null)
    await withServer(async base => {
      const malformed = await post(base, '/pair', { code: 'ABCD-0000-JK23' })
      expect(malformed.status).toBe(404)
      expect(await malformed.json()).toMatchObject({ error: expect.stringContaining('invalid, expired, already used') })
      expect(companionMock.findOneAndUpdate).not.toHaveBeenCalled()
      const expired = await post(base, '/pair', { code: 'ABCD-EFGH-JK23' })
      expect(expired.status).toBe(404)
      expect(companionMock.findOneAndUpdate).toHaveBeenCalledOnce()
    })
  })

  it('stores only a bounded, allowlisted latest snapshot after the phone is paired', async () => {
    const normalized = sanitizeCompanionSnapshot({
      questionId: 'q-1', question: 'What is your approach?', status: 'ready',
      hint: {
        opener: 'First explain the trade-off.', keyPoints: ['Measure impact', 'Communicate'],
        fullAnswer: 'A concise answer.', resume: 'not accepted', profile: { name: 'not accepted' },
      },
      transcript: [{ text: 'not accepted' }], audio: 'not accepted', recentScreen: 'not accepted',
    }, new Date('2026-12-17T00:00:00.000Z'))
    expect(normalized.value).toEqual({
      questionId: 'q-1', question: 'What is your approach?', status: 'ready',
      hint: {
        opener: 'First explain the trade-off.', keyPoints: ['Measure impact', 'Communicate'],
        watchOut: '', fullAnswer: 'A concise answer.', confidence: '', incomplete: false,
      },
      updatedAt: new Date('2026-12-17T00:00:00.000Z'),
    })
    const saved = { snapshotRevision: 4 }
    companionMock.findOneAndUpdate.mockResolvedValue(saved)
    await withServer(async base => {
      const response = await fetch(`${base}/companion/${companionId}/snapshot`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Test-User': ownerA },
        body: JSON.stringify({
          question: 'What is your approach?', status: 'ready',
          hint: { opener: 'First explain the trade-off.', resume: 'not accepted' },
          transcript: [{ text: 'not accepted' }],
        }),
      })
      expect(response.status).toBe(200)
      const [filter, update] = companionMock.findOneAndUpdate.mock.calls[0]
      expect(filter).toMatchObject({ _id: companionId, owner: ownerA, status: 'paired' })
      expect(filter.expiresAt.$gt).toBeInstanceOf(Date)
      expect(update.$set.snapshot).toMatchObject({ question: 'What is your approach?', status: 'ready', hint: { opener: 'First explain the trade-off.' } })
      expect(update.$set.snapshot.resume).toBeUndefined()
      expect(update.$set.snapshot.transcript).toBeUndefined()
    })
  })

  it('reports a waiting pairing as expired after its code deadline', async () => {
    const codeExpiresAt = new Date(Date.now() - 1000)
    companionMock.findOne.mockResolvedValue({
      status: 'waiting', codeExpiresAt, expiresAt: new Date(Date.now() + 60_000),
      snapshotRevision: 0, snapshot: null,
    })
    await withServer(async base => {
      const response = await fetch(`${base}/companion/${companionId}`, { headers: { 'X-Test-User': ownerA } })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ status: 'expired', codeExpiresAt: codeExpiresAt.toISOString() })
      expect(companionMock.findOne.mock.calls[0][0]).toMatchObject({ _id: companionId, owner: ownerA })
    })
  })

  it('does not reveal a companion across account boundaries and deletes on stop', async () => {
    companionMock.findOne.mockResolvedValue(null)
    companionMock.deleteOne.mockResolvedValue({ deletedCount: 1 })
    await withServer(async base => {
      const hidden = await fetch(`${base}/companion/${companionId}`, { headers: { 'X-Test-User': ownerB } })
      expect(hidden.status).toBe(404)
      expect(companionMock.findOne.mock.calls[0][0].owner).toBe(ownerB)
      const stopped = await fetch(`${base}/companion/${companionId}`, { method: 'DELETE', headers: { 'X-Test-User': ownerA } })
      expect(stopped.status).toBe(200)
      expect(companionMock.deleteOne).toHaveBeenCalledWith({ _id: companionId, owner: ownerA })
    })
  })
})

describe('companion pairing code helpers', () => {
  it('accepts only 12 unambiguous base32 characters and formats them', () => {
    expect(normalizeCompanionCode(' abcd-efgh-jk23 ')).toBe('ABCDEFGHJK23')
    expect(normalizeCompanionCode('ABCD EFGH JK23')).toBe('ABCDEFGHJK23')
    expect(formatCompanionCode('abcdefghjk23')).toBe('ABCD-EFGH-JK23')
    expect(normalizeCompanionCode('ABCD-0000-JK23')).toBe('')
    expect(normalizeCompanionCode('ABCD-EFGH-JK23X')).toBe('')
    expect(() => hashCompanionCode('bad')).toThrow('Invalid companion pairing code')
  })
})
