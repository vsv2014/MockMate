import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'

const { sessionMock } = vi.hoisted(() => ({
  sessionMock: {
    find: vi.fn(),
    findOneAndUpdate: vi.fn(),
    exists: vi.fn(),
    countDocuments: vi.fn(),
    create: vi.fn(),
  },
}))

vi.mock('../models/Session.js', () => ({ Session: sessionMock, MAX_HOSTED_SESSIONS: 500 }))
// The route tests use one verified owner, as the existing account-route
// fixtures do; authentication middleware itself is covered separately.
vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.userId = '64f000000000000000000001'; next() },
}))

import router from './sessions.js'
import { SESSION_LIMITS } from '../sessionDraft.js'

const owner = '64f000000000000000000001'
const sessionId = '64f000000000000000000010'
const withServer = createTestServer('/sessions', router)

function patch(base, body) {
  return fetch(`${base}/sessions/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  sessionMock.find.mockReset()
  sessionMock.findOneAndUpdate.mockReset()
  sessionMock.exists.mockReset()
  sessionMock.countDocuments.mockReset()
  sessionMock.create.mockReset()
})

describe('hosted session revision checks', () => {
  it('includes notes in owned history summaries without selecting transcripts', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ _id: sessionId, user: owner, notes: 'History notes', revision: 0 }]),
    }
    sessionMock.find.mockReturnValue(query)
    await withServer(async base => {
      const response = await fetch(`${base}/sessions`)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ sessions: [{ notes: 'History notes', revision: 0 }] })
      expect(sessionMock.find).toHaveBeenCalledWith({ user: owner })
      expect(query.select).toHaveBeenCalledWith(expect.stringContaining('notes'))
      expect(query.select).toHaveBeenCalledWith(expect.not.stringContaining('transcript'))
    })
  })

  it('rejects missing and malformed expectedRevision values before any write', async () => {
    await withServer(async base => {
      const invalidValues = [undefined, null, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]
      for (const expectedRevision of invalidValues) {
        const response = await patch(base, { notes: 'must not overwrite', ...(expectedRevision === undefined ? {} : { expectedRevision }) })
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ code: 'revision_required' })
      }
      expect(sessionMock.findOneAndUpdate).not.toHaveBeenCalled()
      expect(sessionMock.exists).not.toHaveBeenCalled()
    })
  })

  it('atomically applies an owned notes patch at the expected revision', async () => {
    sessionMock.findOneAndUpdate.mockResolvedValue({ _id: sessionId, user: owner, revision: 5, notes: 'Review the follow-up question.' })
    await withServer(async base => {
      const response = await patch(base, { expectedRevision: 4, notes: '  Review the follow-up question.  ' })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ session: { revision: 5, notes: 'Review the follow-up question.' } })
      expect(sessionMock.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: sessionId, user: owner, revision: 4 },
        { $set: { notes: 'Review the follow-up question.' }, $inc: { revision: 1 } },
        { new: true, runValidators: true },
      )
    })
  })

  it('returns 409 for a stale owned revision without silently adopting the write', async () => {
    sessionMock.findOneAndUpdate.mockResolvedValue(null)
    sessionMock.exists.mockResolvedValue({ _id: sessionId, user: owner })
    await withServer(async base => {
      const response = await patch(base, { expectedRevision: 2, transcript: [] })
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'revision_conflict' })
      expect(sessionMock.exists).toHaveBeenCalledWith({ _id: sessionId, user: owner })
    })
  })

  it('returns 404 when the requested owned session no longer exists', async () => {
    sessionMock.findOneAndUpdate.mockResolvedValue(null)
    sessionMock.exists.mockResolvedValue(null)
    await withServer(async base => {
      const response = await patch(base, { expectedRevision: 2, notes: '' })
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Session not found.' })
    })
  })

  it('treats a legacy row with no revision as zero inside the atomic predicate', async () => {
    sessionMock.findOneAndUpdate.mockResolvedValue({ _id: sessionId, user: owner, revision: 1, notes: '' })
    await withServer(async base => {
      const response = await patch(base, { expectedRevision: 0, notes: '' })
      expect(response.status).toBe(200)
      expect(sessionMock.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: sessionId,
          user: owner,
          $or: [{ revision: 0 }, { revision: { $exists: false } }],
        },
        { $set: { notes: '' }, $inc: { revision: 1 } },
        { new: true, runValidators: true },
      )
    })
  })

  it('uses the shared notes limit and rejects non-text notes before writing', async () => {
    sessionMock.findOneAndUpdate.mockResolvedValue({ _id: sessionId, user: owner, revision: 1, notes: 'x'.repeat(SESSION_LIMITS.notes) })
    await withServer(async base => {
      const invalid = await patch(base, { expectedRevision: 0, notes: { text: 'no' } })
      expect(invalid.status).toBe(400)
      expect(sessionMock.findOneAndUpdate).not.toHaveBeenCalled()

      const response = await patch(base, { expectedRevision: 0, notes: `  ${'x'.repeat(SESSION_LIMITS.notes + 20)}  ` })
      expect(response.status).toBe(200)
      const update = sessionMock.findOneAndUpdate.mock.calls[0][1]
      expect(update.$set.notes).toHaveLength(SESSION_LIMITS.notes)
    })
  })
})

describe('hosted session creation cap', () => {
  const create = base => fetch(`${base}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'solo' }),
  })
  const slotQuery = rows => ({
    select: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(rows) }),
  })

  it('rejects creation at the cap before inserting another row', async () => {
    sessionMock.countDocuments.mockResolvedValue(500)
    await withServer(async base => {
      const response = await create(base)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ code: 'session_limit' })
      expect(sessionMock.create).not.toHaveBeenCalled()
      expect(sessionMock.countDocuments).toHaveBeenCalledWith({
        user: owner, $or: [{ slot: { $exists: false } }, { slot: null }],
      })
    })
  })

  it('retries a duplicate slot without exceeding the unique per-user allocation', async () => {
    sessionMock.countDocuments.mockResolvedValue(0)
    sessionMock.find
      .mockReturnValueOnce(slotQuery([{ slot: 0 }]))
      .mockReturnValueOnce(slotQuery([{ slot: 0 }, { slot: 1 }]))
    sessionMock.create
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValueOnce({ _id: sessionId, slot: 2 })
    await withServer(async base => {
      const response = await create(base)
      expect(response.status).toBe(201)
      expect(sessionMock.create.mock.calls.map(call => call[0].slot)).toEqual([1, 2])
    })
  })
})
