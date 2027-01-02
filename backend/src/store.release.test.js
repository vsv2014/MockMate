import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initStore, store } from './store.js'

// Route mongoose through the same module registry as store.js, so the connect spy is the one store.js calls.
vi.mock('mongoose', async importOriginal => importOriginal())

describe('durable usage release', () => {
  let dir, oldDir, oldMongo
  beforeEach(async () => {
    oldDir = process.env.MOCKMATE_DATA_DIR; oldMongo = process.env.MONGO_URI
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-release-'))
    process.env.MOCKMATE_DATA_DIR = dir; delete process.env.MONGO_URI
    await initStore()
    await store().addUsage('u1', '2026-10', { llmCalls: 2, sttSeconds: 30 })
  })
  afterEach(() => {
    vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true })
    if (oldDir === undefined) delete process.env.MOCKMATE_DATA_DIR; else process.env.MOCKMATE_DATA_DIR = oldDir
    if (oldMongo === undefined) delete process.env.MONGO_URI; else process.env.MONGO_URI = oldMongo
  })
  for (const [method, units, field] of [['releaseLlmUsage', 1, 'llmCalls'], ['releaseSttUsage', 5, 'sttSeconds']]) {
    it(`${method} rejects when persisting the release fails`, async () => {
      vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('disk unavailable') })
      await expect(store()[method]('u1', '2026-10', units)).rejects.toThrow('disk unavailable')
      // Caller can distinguish a changed in-memory value from durable state.
      const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
      expect(disk.usage[0][field]).toBe(field === 'llmCalls' ? 2 : 30)
    })
  }
  it('returns success only after a successful durable release', async () => {
    await expect(store().releaseLlmUsage('u1', '2026-10', 1)).resolves.toBe(true)
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.usage[0].llmCalls).toBe(1)
  })

  it('does not roll back a later successful mutation when an earlier write fails', async () => {
    const user = await store().createUser({ email: 'rollback@example.test', passwordHash: 'old-hash' })
    await store().updateUser(user.id, { name: 'before' })
    const originalRename = fs.renameSync
    vi.spyOn(fs, 'renameSync')
      .mockImplementationOnce(() => { throw new Error('disk unavailable') })
      .mockImplementation(originalRename)

    const first = store().updateUser(user.id, { name: 'failed-name' })
    const second = store().updateUser(user.id, { preferences: { mobilePlaybook: 'later-success' } })
    const results = await Promise.allSettled([first, second])

    expect(results[0].status).toBe('rejected')
    expect(results[1].status).toBe('fulfilled')
    const saved = await store().findUserById(user.id)
    expect(saved.name).toBe('before')
    expect(saved.preferences.mobilePlaybook).toBe('later-success')
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    const row = disk.users.find(item => item.id === user.id)
    expect(row.name).toBe('before')
    expect(row.preferences.mobilePlaybook).toBe('later-success')
  })

  it('removes a newly created usage row when its first persist fails', async () => {
    const originalRename = fs.renameSync
    vi.spyOn(fs, 'renameSync')
      .mockImplementationOnce(() => { throw new Error('disk unavailable') })
      .mockImplementation(originalRename)

    await expect(store().addUsage('new-user', '2026-11', { llmCalls: 2 })).rejects.toThrow('disk unavailable')
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.usage.some(row => row.userId === 'new-user' && row.period === '2026-11')).toBe(false)
  })

  it('persists only a ticket hash and consumes it exactly once across store restarts', async () => {
    const expiresAt = Date.now() + 30_000
    await store().issueSttTicket('sha256-ticket', 'u1', expiresAt)
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.sttTickets).toEqual([{ tokenHash: 'sha256-ticket', userId: 'u1', expiresAt }])

    await initStore()
    await expect(store().consumeSttTicket('sha256-ticket', expiresAt - 1)).resolves.toMatchObject({ userId: 'u1' })
    await expect(store().consumeSttTicket('sha256-ticket', expiresAt - 1)).resolves.toBeNull()
  })

  it('deletes an expired ticket without authorizing it', async () => {
    await store().issueSttTicket('expired-ticket', 'u1', 100)
    await expect(store().consumeSttTicket('expired-ticket', 101)).resolves.toBeNull()
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.sttTickets).toEqual([])
  })

  it('consumes a password reset token once across concurrent callers', async () => {
    const user = await store().createUser({ email: 'reset@example.test', passwordHash: 'old-hash' })
    await store().updateUser(user.id, { resetTokenHash: 'reset-hash', resetTokenExp: Date.now() + 60_000 })

    const results = await Promise.all([
      store().resetPassword('reset-hash', { passwordHash: 'first-hash' }),
      store().resetPassword('reset-hash', { passwordHash: 'second-hash' }),
    ])

    expect(results.filter(Boolean)).toHaveLength(1)
    const saved = await store().findUserById(user.id)
    expect(saved.tokenVersion).toBe(1)
    expect(saved.resetTokenHash).toBeNull()
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.users.find(row => row.id === user.id).resetTokenHash).toBeNull()
  })

  it('consumes an email verification token once across concurrent callers', async () => {
    const user = await store().createUser({ email: 'verify@example.test', passwordHash: 'old-hash' })
    await store().updateUser(user.id, { verifyTokenHash: 'verify-hash', verifyTokenExp: Date.now() + 60_000 })

    const results = await Promise.all([
      store().consumeVerifyToken('verify-hash'),
      store().consumeVerifyToken('verify-hash'),
    ])

    expect(results.filter(Boolean)).toHaveLength(1)
    const saved = await store().findUserById(user.id)
    expect(saved.emailVerified).toBe(true)
    expect(saved.verifyTokenHash).toBeNull()
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.users.find(row => row.id === user.id).verifyTokenHash).toBeNull()
  })
})

describe('Mongo identity lookup failure semantics', () => {
  let mongoose, oldMongo, oldSecret
  beforeEach(async () => {
    mongoose = (await import('mongoose')).default
    oldMongo = process.env.MONGO_URI
    oldSecret = process.env.JWT_SECRET
    process.env.MONGO_URI = 'mongodb://unit-test'
    process.env.JWT_SECRET = 'identity-regression-test-secret'
    vi.spyOn(mongoose, 'connect').mockResolvedValue(mongoose)
    await initStore()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (oldMongo === undefined) delete process.env.MONGO_URI; else process.env.MONGO_URI = oldMongo
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret
  })

  it('propagates a Mongo outage as 503 through authentication instead of invalidating the session', async () => {
    vi.spyOn(mongoose.models.User, 'findById').mockRejectedValue(new Error('database unavailable'))
    const { requireAuth, signToken } = await import('./middleware/auth.js')
    const req = { headers: { authorization: `Bearer ${signToken('0123456789abcdef01234567')}` } }
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
    const next = vi.fn()
    await requireAuth(req, res, next)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(next).not.toHaveBeenCalled()
  })

  it('still treats an invalid user id as a missing identity', async () => {
    vi.spyOn(mongoose.models.User, 'findById').mockRejectedValue(new mongoose.Error.CastError('ObjectId', 'invalid', '_id'))
    await expect(store().findUserById('invalid')).resolves.toBeNull()
  })

  it('persists a hashed STT ticket and consumes it with one atomic delete', async () => {
    const userId = new mongoose.Types.ObjectId()
    const expiresAt = Date.now() + 30_000
    const create = vi.spyOn(mongoose.models.SttTicket, 'create').mockResolvedValue({})
    await expect(store().issueSttTicket('ticket-hash', userId, expiresAt)).resolves.toBe(true)
    expect(create).toHaveBeenCalledWith({ tokenHash: 'ticket-hash', userId, expiresAt: new Date(expiresAt) })

    const findOneAndDelete = vi.spyOn(mongoose.models.SttTicket, 'findOneAndDelete').mockResolvedValue({
      tokenHash: 'ticket-hash', userId, expiresAt: new Date(expiresAt),
    })
    await expect(store().consumeSttTicket('ticket-hash', expiresAt - 1)).resolves.toEqual({
      tokenHash: 'ticket-hash', userId: String(userId), expiresAt,
    })
    expect(findOneAndDelete).toHaveBeenCalledWith({ tokenHash: 'ticket-hash' })
  })

  it('uses one conditional Mongo update to consume a reset token', async () => {
    const update = vi.spyOn(mongoose.models.User, 'findOneAndUpdate').mockResolvedValue(null)
    await expect(store().resetPassword('reset-hash', { passwordHash: 'new-hash' })).resolves.toBeNull()
    expect(update).toHaveBeenCalledWith(
      { resetTokenHash: 'reset-hash', resetTokenExp: { $gt: expect.any(Number) } },
      {
        $set: expect.objectContaining({ passwordHash: 'new-hash', resetTokenHash: null, resetTokenExp: null }),
        $inc: { tokenVersion: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    )
  })

  it('uses one conditional Mongo update to consume a verification token', async () => {
    const update = vi.spyOn(mongoose.models.User, 'findOneAndUpdate').mockResolvedValue(null)
    await expect(store().consumeVerifyToken('verify-hash')).resolves.toBeNull()
    expect(update).toHaveBeenCalledWith(
      { verifyTokenHash: 'verify-hash', verifyTokenExp: { $gt: expect.any(Number) } },
      {
        $set: expect.objectContaining({ emailVerified: true, verifyTokenHash: null, verifyTokenExp: null }),
      },
      { returnDocument: 'after', runValidators: true },
    )
  })
})
