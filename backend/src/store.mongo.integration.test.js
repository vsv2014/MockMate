import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { closeStore, initStore, store } from './store.js'
import authRoutes from './routes/auth.js'
import { createTestServer } from './test-utils/createTestServer.js'

const mongoUri = String(process.env.MOCKMATE_MONGO_INTEGRATION_URI || '').trim()
const describeMongo = mongoUri ? describe : describe.skip
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const withAuthServer = createTestServer('/auth', authRoutes)
const postAuth = (base, route, body) => fetch(`${base}/auth${route}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

async function createAuthFixture(prefix) {
  const resetRaw = crypto.randomBytes(32).toString('hex')
  const verifyRaw = crypto.randomBytes(32).toString('hex')
  const user = await store().createUser({
    email: `${prefix}-${crypto.randomUUID()}@mongo-integration.invalid`,
    passwordHash: 'old-password-hash',
  })
  await store().updateUser(user.id, {
    resetTokenHash: digest(resetRaw), resetTokenExp: Date.now() + 60_000,
    verifyTokenHash: digest(verifyRaw), verifyTokenExp: Date.now() + 60_000,
    emailVerified: false, tokenVersion: 0,
  })
  return { user, resetRaw, verifyRaw, resetHash: digest(resetRaw), verifyHash: digest(verifyRaw) }
}

describeMongo('real Mongo managed STT ticket contract', () => {
  let oldMongoUri
  let oldJwtSecret
  let SttTicket
  let SttStreamRegistry

  beforeAll(async () => {
    oldMongoUri = process.env.MONGO_URI
    oldJwtSecret = process.env.JWT_SECRET
    process.env.MONGO_URI = mongoUri
    process.env.JWT_SECRET = 'mongo-integration-jwt-secret'.repeat(4)
    await initStore()
    SttTicket = mongoose.models.SttTicket
    SttStreamRegistry = mongoose.models.SttStreamRegistry
    await Promise.all([SttTicket.syncIndexes(), mongoose.models.User.syncIndexes(), mongoose.models.Usage.syncIndexes()])
  })

  afterEach(async () => {
    await Promise.all([
      SttTicket.deleteMany({}),
      SttStreamRegistry.deleteMany({}),
      mongoose.models.User.deleteMany({ email: /@mongo-integration\.invalid$/ }),
    ])
  })

  afterAll(async () => {
    await closeStore()
    if (oldMongoUri === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongoUri
    if (oldJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldJwtSecret
  })

  it('retains account identity, updated document semantics, uniqueness and deletion', async () => {
    const email = `compat-${crypto.randomUUID()}@mongo-integration.invalid`
    const user = await store().createUser({ email, name: 'Before' })
    try {
      expect(await store().findUserById(user.id)).toMatchObject({ id: user.id, email, name: 'Before' })
      expect(await store().findUserById('not-an-object-id')).toBeNull()
      expect(await store().updateUser(user.id, { name: 'After', tokenVersion: 1 })).toMatchObject({ id: user.id, name: 'After', tokenVersion: 1 })
      await expect(store().createUser({ email: email.toUpperCase() })).rejects.toThrow()
      expect(await store().deleteUser(user.id)).toBe(true)
      expect(await store().findUserById(user.id)).toBeNull()
      expect(await store().updateUser(user.id, { name: 'Missing' })).toBeNull()
    } finally { await store().deleteUser(user.id) }
  })

  it('reserves and settles concurrent three-call rehearsal quota in real Mongo', async () => {
    const user = await store().createUser({ email: `meter-${crypto.randomUUID()}@mongo-integration.invalid` })
    const other = await store().createUser({ email: `other-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2026-12'
    try {
      const grants = await Promise.all(Array.from({ length: 12 }, () => store().reserveLlmUsage(user.id, period, 7, 3)))
      expect(grants.filter(Boolean)).toHaveLength(2)
      expect((await store().getUsage(user.id, period)).llmCalls).toBe(6)
      expect(await store().reserveLlmUsage(user.id, period, 7, 3)).toBe(false)
      await store().releaseLlmUsage(user.id, period, 1)
      expect((await store().getUsage(user.id, period)).llmCalls).toBe(5)
      await store().releaseLlmUsage(user.id, period, 3)
      expect((await store().getUsage(user.id, period)).llmCalls).toBe(2)
      await store().releaseLlmUsage(user.id, period, 3)
      expect((await store().getUsage(user.id, period)).llmCalls).toBe(0)
      const usage = await store().addUsage(user.id, period, { llmCalls: 2 })
      expect(usage.llmCalls).toBe(2)
      expect(await store().reserveSttUsage(user.id, period, 60, 30)).toBe(true)
      expect(await store().reserveSttUsage(user.id, period, 60, 31)).toBe(false)
      expect((await store().getUsage(user.id, period)).sttSeconds).toBe(30)
      await store().releaseSttUsage(user.id, period, 30)
      expect((await store().getUsage(user.id, period)).sttSeconds).toBe(0)
      expect((await store().getUsage(other.id, period)).llmCalls).toBe(0)
      expect((await store().getUsage(user.id, '2027-01')).llmCalls).toBe(0)
      await store().deleteUser(user.id)
      expect(await mongoose.models.Usage.countDocuments({ userId: user.id })).toBe(0)
    } finally { await Promise.all([store().deleteUser(user.id), store().deleteUser(other.id)]) }
  })

  it('reconciles an expired undispatched lease once across concurrent Mongo callers', async () => {
    const user = await store().createUser({ email: `lease-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2027-01'
    try {
      const lease = await store().reserveUsageLease({
        userId: user.id, period, kind: 'stt', limit: 100, units: 30,
        leaseId: `lease-${crypto.randomUUID()}`, ownerId: `owner-${crypto.randomUUID()}`,
        ttlMs: 1, now: Date.now() - 1_000,
      })
      const results = await Promise.all([
        store().reconcileUsageLeases({ now: Date.now() }),
        store().reconcileUsageLeases({ now: Date.now() }),
      ])
      expect(results.reduce((sum, result) => sum + result.settled, 0)).toBe(1)
      const row = await mongoose.models.Usage.findOne({ userId: user.id, period }).lean()
      expect(row.sttSeconds).toBe(0)
      expect(row.leases.find(item => item.leaseId === lease.leaseId)).toMatchObject({
        state: 'settled', refundedUnits: 30, consumedUnits: 0,
      })
    } finally { await store().deleteUser(user.id) }
  })

  it('does not auto-refund dispatched Mongo work and settles a requested refund once', async () => {
    const user = await store().createUser({ email: `lease-active-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2027-01'
    const leaseId = `lease-${crypto.randomUUID()}`
    const ownerId = `owner-${crypto.randomUUID()}`
    try {
      await store().reserveUsageLease({
        userId: user.id, period, kind: 'stt', limit: 100, units: 30,
        leaseId, ownerId, ttlMs: 60_000, now: Date.now(),
      })
      await store().markUsageLeaseDispatched({
        userId: user.id, period, leaseId, ownerId, now: Date.now(), expiresAt: Date.now() + 300_000,
      })
      const reconciled = await store().reconcileUsageLeases({ now: Date.now() + 120_000 })
      expect(reconciled.settled).toBe(0)
      expect((await store().getUsage(user.id, period)).sttSeconds).toBe(30)
      await store().requestUsageLeaseSettlement({
        userId: user.id, period, leaseId, ownerId, refundUnits: 10, now: Date.now(),
      })
      const results = await Promise.all([
        store().settleUsageLease({ userId: user.id, period, leaseId, ownerId, now: Date.now() }),
        store().settleUsageLease({ userId: user.id, period, leaseId, ownerId, now: Date.now() }),
      ])
      expect(results.filter(result => result?.status === 'settled')).toHaveLength(1)
      const row = await mongoose.models.Usage.findOne({ userId: user.id, period }).lean()
      expect(row.sttSeconds).toBe(20)
      expect(row.leases.find(item => item.leaseId === leaseId)).toMatchObject({
        state: 'settled', refundedUnits: 10, consumedUnits: 20,
      })
    } finally { await store().deleteUser(user.id) }
  })

  it('recovers stale dispatched Mongo leases without refunding possible spend', async () => {
    const user = await store().createUser({ email: `lease-stale-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2027-01'
    const leaseId = `lease-${crypto.randomUUID()}`
    const ownerId = `owner-${crypto.randomUUID()}`
    const now = Date.now()
    try {
      await store().reserveUsageLease({
        userId: user.id, period, kind: 'stt', limit: 100, units: 30,
        leaseId, ownerId, ttlMs: 100, now: now - 20,
      })
      await store().markUsageLeaseDispatched({
        userId: user.id, period, leaseId, ownerId, now: now - 10, expiresAt: now - 5,
      })
      const reconciled = await store().reconcileUsageLeases({ now })
      expect(reconciled).toMatchObject({ requested: 1, settled: 1, errors: 0 })
      const row = await mongoose.models.Usage.findOne({ userId: user.id, period }).lean()
      expect(row.sttSeconds).toBe(30)
      expect(row.leases.find(item => item.leaseId === leaseId)).toMatchObject({
        state: 'settled', refundedUnits: 0, consumedUnits: 30, reason: 'expired_dispatched',
      })
      await expect(store().requestUsageLeaseSettlement({
        userId: user.id, period, leaseId, ownerId, refundUnits: 30, now: now + 1,
      })).rejects.toMatchObject({ code: 'USAGE_LEASE_CONFLICT' })
    } finally { await store().deleteUser(user.id) }
  })

  it('bounds Mongo reconciliation by lease candidates within one usage row', async () => {
    const user = await store().createUser({ email: `lease-cap-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2027-01'
    const now = Date.now()
    const reserve = suffix => store().reserveUsageLease({
      userId: user.id, period, kind: 'stt', limit: 100, units: 30,
      leaseId: `lease-${suffix}-${crypto.randomUUID()}`, ownerId: `owner-${suffix}-${crypto.randomUUID()}`,
      ttlMs: 1, now: now - 10,
    })
    try {
      const firstLease = await reserve('first')
      const secondLease = await reserve('second')
      const first = await store().reconcileUsageLeases({ userId: user.id, period, now, maxCandidates: 1 })
      expect(first).toMatchObject({ candidates: 1, settled: 1, errors: 0 })
      expect((await store().getUsage(user.id, period)).sttSeconds).toBe(30)
      const second = await store().reconcileUsageLeases({ userId: user.id, period, now: now + 1, maxCandidates: 1 })
      expect(second).toMatchObject({ candidates: 1, settled: 1, errors: 0 })
      const row = await mongoose.models.Usage.findOne({ userId: user.id, period }).lean()
      expect(row.sttSeconds).toBe(0)
      expect(row.leases.find(item => item.leaseId === firstLease.leaseId).state).toBe('settled')
      expect(row.leases.find(item => item.leaseId === secondLease.leaseId).state).toBe('settled')
    } finally { await store().deleteUser(user.id) }
  })

  it('extends only an owned live dispatched Mongo lease', async () => {
    const user = await store().createUser({ email: `lease-heartbeat-${crypto.randomUUID()}@mongo-integration.invalid` })
    const period = '2027-01'
    const leaseId = `lease-${crypto.randomUUID()}`
    const ownerId = `owner-${crypto.randomUUID()}`
    const identity = { userId: user.id, period, leaseId, ownerId }
    const now = Date.now()
    try {
      await store().reserveUsageLease({
        ...identity, kind: 'stt', limit: 100, units: 30, ttlMs: 100, now,
      })
      await expect(store().heartbeatUsageLease({
        ...identity, now: now + 10, ttlMs: 500,
      })).resolves.toBeNull()
      await store().markUsageLeaseDispatched({
        ...identity, now: now + 10, expiresAt: now + 100,
      })
      await expect(store().heartbeatUsageLease({
        ...identity, ownerId: 'wrong-owner', now: now + 20, ttlMs: 500,
      })).resolves.toBeNull()
      await expect(store().heartbeatUsageLease({
        ...identity, now: now + 20, ttlMs: 500,
      })).resolves.toMatchObject({ state: 'dispatched', expiresAt: now + 520 })
      await expect(store().heartbeatUsageLease({
        ...identity, now: now + 21, ttlMs: 1,
      })).resolves.toMatchObject({ state: 'dispatched', expiresAt: now + 520 })
      await expect(store().heartbeatUsageLease({
        ...identity, now: now + 520, ttlMs: 500,
      })).resolves.toBeNull()
      await store().reconcileUsageLeases({ userId: user.id, period, now: now + 521 })
      expect((await store().getUsage(user.id, period)).leases[0]).toMatchObject({
        state: 'settled', refundedUnits: 0, consumedUnits: 30,
      })
    } finally { await store().deleteUser(user.id) }
  })

  it('persists only the ticket digest and creates unique and TTL indexes', async () => {
    const rawTicket = crypto.randomBytes(32).toString('base64url')
    const tokenHash = crypto.createHash('sha256').update(rawTicket).digest('hex')
    const userId = new mongoose.Types.ObjectId()
    const expiresAt = Date.now() + 30_000

    await store().issueSttTicket(tokenHash, userId, expiresAt)
    const document = await SttTicket.findOne({ tokenHash }).lean()
    expect(document).toMatchObject({ tokenHash })
    expect(String(document.userId)).toBe(String(userId))
    expect(document.expiresAt.getTime()).toBe(expiresAt)
    expect(JSON.stringify(document)).not.toContain(rawTicket)

    const indexes = await SttTicket.collection.indexes()
    expect(indexes.find(index => index.key?.tokenHash === 1)?.unique).toBe(true)
    expect(indexes.find(index => index.key?.expiresAt === 1)?.expireAfterSeconds).toBe(0)
  })

  it('atomically authorizes exactly one of concurrent ticket consumers', async () => {
    const tokenHash = crypto.randomBytes(32).toString('hex')
    const expiresAt = Date.now() + 30_000
    await store().issueSttTicket(tokenHash, new mongoose.Types.ObjectId(), expiresAt)

    const results = await Promise.all(
      Array.from({ length: 20 }, () => store().consumeSttTicket(tokenHash, Date.now())),
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(results.filter(result => result === null)).toHaveLength(19)
    await expect(store().consumeSttTicket(tokenHash, Date.now())).resolves.toBeNull()
  })

  it('deletes an expired ticket without authorizing it', async () => {
    const tokenHash = crypto.randomBytes(32).toString('hex')
    await store().issueSttTicket(tokenHash, new mongoose.Types.ObjectId(), Date.now() - 1)
    await expect(store().consumeSttTicket(tokenHash, Date.now())).resolves.toBeNull()
    await expect(SttTicket.countDocuments({ tokenHash })).resolves.toBe(0)
  })

  it('removes outstanding tickets when their account is deleted', async () => {
    const user = await store().createUser({
      email: `stt-${crypto.randomUUID()}@mongo-integration.invalid`,
      name: 'Mongo integration',
    })
    const tokenHash = crypto.randomBytes(32).toString('hex')
    await store().issueSttTicket(tokenHash, user.id, Date.now() + 30_000)

    await expect(store().deleteUser(user.id)).resolves.toBe(true)
    await expect(SttTicket.countDocuments({ tokenHash })).resolves.toBe(0)
  })

  it('revokes only the deleted account claims in the deletion session', async () => {
    const user = await store().createUser({ email: `revoke-${crypto.randomUUID()}@mongo-integration.invalid` })
    const other = await store().createUser({ email: `other-revoke-${crypto.randomUUID()}@mongo-integration.invalid` })
    const session = await mongoose.startSession()
    const updateOne = vi.spyOn(SttStreamRegistry, 'updateOne')
    try {
      await store().acquireSttStream({
        userId: user.id, streamId: `revoke-${crypto.randomUUID()}`, ownerId: 'owner-a', ttlMs: 60_000,
      })
      await store().acquireSttStream({
        userId: other.id, streamId: `other-${crypto.randomUUID()}`, ownerId: 'owner-b', ttlMs: 60_000,
      })
      updateOne.mockClear()
      // The desktop CI fixture is standalone, while deployment CI exercises
      // actual replica-set account deletion. Run inside a transaction when
      // the supplied integration database can support it.
      const topology = await mongoose.connection.db.command({ hello: 1 })
      const deleteWithSession = async () => {
        await expect(store().deleteUser(user.id, { session })).resolves.toBe(true)
      }
      if (topology.setName || topology.msg === 'isdbgrid') {
        await session.withTransaction(deleteWithSession)
      } else {
        await deleteWithSession()
      }
      expect(updateOne).toHaveBeenCalledWith(
        { _id: 'global' },
        { $pull: { claims: { userId: String(user.id) } } },
        { session },
      )
      const registry = await SttStreamRegistry.findOne({ _id: 'global' }).lean()
      expect(registry.claims.map(claim => String(claim.userId))).toEqual([String(other.id)])
    } finally {
      updateOne.mockRestore()
      await session.endSession()
      await Promise.all([store().deleteUser(user.id), store().deleteUser(other.id)])
    }
  })

  it('enforces per-user and global stream caps with concurrent real Mongo writers', async () => {
    const prefix = crypto.randomUUID()
    const claim = (userId, index, globalMaxStreams = 256) => store().acquireSttStream({
      userId, streamId: `${prefix}-${index}`, ownerId: `owner-${index}`,
      ttlMs: 60_000, maxStreams: 2, globalMaxStreams,
    })
    const perUser = await Promise.all(Array.from({ length: 16 }, (_, index) =>
      claim(`${prefix}-user`, index)))
    expect(perUser.filter(Boolean)).toHaveLength(2)
    await SttStreamRegistry.deleteMany({})

    const global = await Promise.all(Array.from({ length: 16 }, (_, index) =>
      claim(`${prefix}-global-${index % 4}`, index, 3)))
    expect(global.filter(Boolean)).toHaveLength(3)
  })

  it('fences stale stream owners and reclaims expired claims in real Mongo', async () => {
    const prefix = crypto.randomUUID()
    const base = { userId: `${prefix}-user`, streamId: `${prefix}-stream`, ttlMs: 30, maxStreams: 2 }
    await store().acquireSttStream({ ...base, ownerId: 'old-owner' })
    await sleep(60)
    const replacement = await store().acquireSttStream({ ...base, ownerId: 'new-owner', ttlMs: 60_000 })
    expect(replacement).toMatchObject({ ownerId: 'new-owner' })
    expect(await store().releaseSttStream({
      userId: base.userId, streamId: base.streamId, ownerId: 'old-owner',
    })).toBe(false)
    await expect(store().heartbeatSttStream({
      userId: base.userId, streamId: base.streamId, ownerId: 'old-owner', ttlMs: 60_000,
    })).resolves.toBeNull()
    const current = await store().heartbeatSttStream({
      userId: base.userId, streamId: base.streamId, ownerId: 'new-owner', ttlMs: 60_000,
    })
    expect(current).toMatchObject({ ownerId: 'new-owner' })
    expect(current.expiresAt).toBeGreaterThan(Date.now())
    expect(await store().releaseSttStream({
      userId: base.userId, streamId: base.streamId, ownerId: 'new-owner',
    })).toBe(true)

    await store().acquireSttStream({ ...base, streamId: `${prefix}-expired`, ownerId: 'expired-owner', ttlMs: 10 })
    await sleep(30)
    await expect(store().reconcileSttStreams({ maxCandidates: 10 }))
      .resolves.toMatchObject({ candidates: 1, released: 1 })
  })

  it('uses the Mongo clock and fences a paused owner after expiry', async () => {
    const prefix = crypto.randomUUID()
    const base = { userId: `${prefix}-user`, streamId: `${prefix}-stream`, ttlMs: 100, maxStreams: 2 }
    const before = Date.now()
    const old = await store().acquireSttStream({
      ...base, ownerId: 'old-owner', now: before - 60_000,
    })
    expect(old.expiresAt).toBeGreaterThan(before - 1_000)
    await sleep(150)
    await expect(store().heartbeatSttStream({
      ...base, ownerId: 'old-owner', now: before - 60_000, ttlMs: 60_000,
    })).resolves.toBeNull()
    const replacement = await store().acquireSttStream({
      ...base, ownerId: 'new-owner', now: before + 60_000, ttlMs: 60_000,
    })
    expect(replacement).toMatchObject({ ownerId: 'new-owner' })
    expect(await store().releaseSttStream({ ...base, ownerId: 'old-owner' })).toBe(false)
    await expect(store().heartbeatSttStream({
      ...base, ownerId: 'old-owner', ttlMs: 60_000,
    })).resolves.toBeNull()
  })

  it('bounds cleanup and preserves additive registry data during acquisition', async () => {
    const prefix = crypto.randomUUID()
    const now = Date.now()
    await SttStreamRegistry.collection.insertOne({
      _id: 'global', legacyMarker: 'preserve',
      claims: Array.from({ length: 5 }, (_, index) => ({
        userId: `${prefix}-expired-${index}`, streamId: `${prefix}-expired-${index}`,
        ownerId: `owner-${index}`, expiresAt: now - 1_000 - index,
        acquiredAt: now - 2_000, updatedAt: now - 2_000,
      })),
    })
    const acquired = await store().acquireSttStream({
      userId: `${prefix}-new`, streamId: `${prefix}-new`, ownerId: 'new-owner',
      now: now + 86_400_000, ttlMs: 60_000, maxStreams: 2, globalMaxStreams: 256,
    })
    expect(acquired).toBeTruthy()
    let document = await SttStreamRegistry.collection.findOne({ _id: 'global' })
    expect(document.legacyMarker).toBe('preserve')
    expect(document.claims).toHaveLength(6)
    expect(document.claims.filter(row => Number(row.expiresAt) <= Date.now())).toHaveLength(5)

    await expect(store().reconcileSttStreams({ maxCandidates: 2, now: now + 86_400_000 }))
      .resolves.toEqual({ candidates: 2, released: 2 })
    document = await SttStreamRegistry.collection.findOne({ _id: 'global' })
    expect(document.claims).toHaveLength(4)
    await expect(store().reconcileSttStreams({ maxCandidates: 10 }))
      .resolves.toEqual({ candidates: 3, released: 3 })
    document = await SttStreamRegistry.collection.findOne({ _id: 'global' })
    expect(document.legacyMarker).toBe('preserve')
    expect(document.claims).toHaveLength(1)
    expect(document.claims[0]).toMatchObject({ streamId: `${prefix}-new`, ownerId: 'new-owner' })
  })

  it('serializes singleton registry contention without duplicate stream owners', async () => {
    const prefix = crypto.randomUUID()
    const results = await Promise.all(Array.from({ length: 24 }, (_, index) =>
      store().acquireSttStream({
        userId: `${prefix}-user-${index % 3}`, streamId: `${prefix}-shared`,
        ownerId: `owner-${index}`, ttlMs: 60_000, maxStreams: 2, globalMaxStreams: 256,
      }).then(value => ({ value }), error => ({ error: error.code }))))
    expect(results.filter(result => result.value)).toHaveLength(1)
    expect(results.filter(result => result.error === 'STT_STREAM_CONFLICT')).toHaveLength(23)
    const document = await SttStreamRegistry.collection.findOne({ _id: 'global' })
    expect(document.claims).toHaveLength(1)
  })

  it('consumes a reset token once through real routes and persists one password version', async () => {
    const fixture = await createAuthFixture('reset-race')
    try {
      await withAuthServer(async base => {
        const passwords = ['first-password-123', 'second-password-123']
        const responses = await Promise.all(passwords.map(password => postAuth(base, '/reset-password', {
          token: fixture.resetRaw, password,
        })))
        expect(responses.map(response => response.status).sort()).toEqual([200, 400])
        const bodies = await Promise.all(responses.map(response => response.json()))
        const winner = responses.findIndex(response => response.status === 200)
        expect(bodies[winner].token).toEqual(expect.any(String))
        expect(bodies[winner].user).toMatchObject({ id: fixture.user.id })

        const saved = await store().findUserById(fixture.user.id)
        expect(saved.tokenVersion).toBe(1)
        expect(saved.resetTokenHash).toBeNull()
        expect(await bcrypt.compare(passwords[winner], saved.passwordHash)).toBe(true)
        expect(await bcrypt.compare(passwords[1 - winner], saved.passwordHash)).toBe(false)

        const replay = await postAuth(base, '/reset-password', {
          token: fixture.resetRaw, password: 'replay-password-123',
        })
        expect(replay.status).toBe(400)
        expect((await store().findUserById(fixture.user.id)).tokenVersion).toBe(1)
      })
    } finally { await store().deleteUser(fixture.user.id) }
  })

  it('consumes an email verification token once through real routes', async () => {
    const fixture = await createAuthFixture('verify-race')
    try {
      await withAuthServer(async base => {
        const responses = await Promise.all([
          postAuth(base, '/verify-email', { token: fixture.verifyRaw }),
          postAuth(base, '/verify-email', { token: fixture.verifyRaw }),
        ])
        expect(responses.map(response => response.status).sort()).toEqual([200, 400])
        const bodies = await Promise.all(responses.map(response => response.json()))
        const winner = responses.findIndex(response => response.status === 200)
        expect(bodies[winner].token).toEqual(expect.any(String))
        expect(bodies[winner].user).toMatchObject({ id: fixture.user.id, emailVerified: true })

        const saved = await store().findUserById(fixture.user.id)
        expect(saved.emailVerified).toBe(true)
        expect(saved.verifyTokenHash).toBeNull()
        const replay = await postAuth(base, '/verify-email', { token: fixture.verifyRaw })
        expect(replay.status).toBe(400)
      })
    } finally { await store().deleteUser(fixture.user.id) }
  })

  it('rejects replaced and expired reset and verification tokens without changing account state', async () => {
    const fixture = await createAuthFixture('token-rules')
    const expired = await createAuthFixture('expired-rules')
    try {
      const replacementReset = crypto.randomBytes(32).toString('hex')
      await store().updateUser(fixture.user.id, {
        resetTokenHash: digest(replacementReset), resetTokenExp: Date.now() + 60_000,
      })
      await expect(store().resetPassword(fixture.resetHash, { passwordHash: 'old-token-attempt' })).resolves.toBeNull()
      const reset = await store().resetPassword(digest(replacementReset), { passwordHash: 'new-password-hash' })
      expect(reset).toMatchObject({ tokenVersion: 1, passwordHash: 'new-password-hash' })

      const replacementVerify = crypto.randomBytes(32).toString('hex')
      await store().updateUser(fixture.user.id, {
        verifyTokenHash: digest(replacementVerify), verifyTokenExp: Date.now() + 60_000,
      })
      await expect(store().consumeVerifyToken(fixture.verifyHash)).resolves.toBeNull()
      await expect(store().consumeVerifyToken(digest(replacementVerify))).resolves.toMatchObject({ emailVerified: true })

      await store().updateUser(expired.user.id, {
        resetTokenExp: Date.now() - 1, verifyTokenExp: Date.now() - 1,
      })
      const before = await store().findUserById(expired.user.id)
      await expect(store().resetPassword(expired.resetHash, { passwordHash: 'expired-password' })).resolves.toBeNull()
      await expect(store().consumeVerifyToken(expired.verifyHash)).resolves.toBeNull()
      const after = await store().findUserById(expired.user.id)
      expect(after.passwordHash).toBe(before.passwordHash)
      expect(after.tokenVersion).toBe(before.tokenVersion)
      expect(after.emailVerified).toBe(false)
    } finally {
      await Promise.all([store().deleteUser(fixture.user.id), store().deleteUser(expired.user.id)])
    }
  })

  it('leaves tokens and password version unchanged when Mongo rejects persistence', async () => {
    const fixture = await createAuthFixture('persistence-failure')
    const User = mongoose.models.User
    const collection = User.collection.name
    const targetId = new mongoose.Types.ObjectId(fixture.user.id)
    let validatorInstalled = false
    try {
      await mongoose.connection.db.command({
        collMod: collection,
        validator: { _id: { $ne: targetId } },
        validationLevel: 'strict',
      })
      validatorInstalled = true
      await expect(store().resetPassword(fixture.resetHash, { passwordHash: 'new-password-hash' })).rejects.toThrow()
      await expect(store().consumeVerifyToken(fixture.verifyHash)).rejects.toThrow()
      const saved = await store().findUserById(fixture.user.id)
      expect(saved).toMatchObject({
        passwordHash: 'old-password-hash', tokenVersion: 0, emailVerified: false,
        resetTokenHash: fixture.resetHash, verifyTokenHash: fixture.verifyHash,
      })
    } finally {
      if (validatorInstalled) await mongoose.connection.db.command({ collMod: collection, validator: {} })
      await store().deleteUser(fixture.user.id)
    }
  })
})

describeMongo('real Mongo account deletion data coverage', () => {
  let oldMongoUri
  let oldJwtSecret

  beforeAll(async () => {
    oldMongoUri = process.env.MONGO_URI
    oldJwtSecret = process.env.JWT_SECRET
    process.env.MONGO_URI = mongoUri
    process.env.JWT_SECRET = 'mongo-integration-jwt-secret'.repeat(4)
    await initStore()
    await Promise.all([mongoose.models.User.syncIndexes(), mongoose.models.CommercialRecord.syncIndexes()])
  })

  afterEach(async () => {
    await Promise.all([
      mongoose.models.CommercialRecord.deleteMany({}),
      mongoose.models.User.deleteMany({ email: /@mongo-integration\.invalid$/ }),
    ])
  })

  afterAll(async () => {
    await closeStore()
    if (oldMongoUri === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongoUri
    if (oldJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldJwtSecret
  })

  it('removes growth and referral rows and keeps financial kinds', async () => {
    const user = await store().createUser({ email: `del-${crypto.randomUUID()}@mongo-integration.invalid` })
    const other = await store().createUser({ email: `other-${crypto.randomUUID()}@mongo-integration.invalid` })
    const put = (id, kind, userId, data) => store().putCommercialRecord({ id, kind, userId, data })
    await put(`signup-${user.id}`, 'signup', user.id, { source: 'landing' })
    await put(`referral-${user.id}`, 'referral_profile', user.id, { code: `CODE${user.id.slice(0, 6)}` })
    await put(`revenue-${user.id}`, 'revenue', user.id, { paymentIntentId: `pi_${user.id}` })
    await put(`signup-${other.id}`, 'signup', other.id, { source: 'landing' })

    expect(await store().deleteUser(user.id)).toBe(true)

    const remaining = await store().listCommercialRecords({ userId: user.id, limit: 100 })
    expect(remaining.map(row => row.kind).sort()).toEqual(['revenue'])
    expect((await store().listCommercialRecords({ userId: other.id, limit: 100 })).map(row => row.kind)).toEqual(['signup'])
  })

  it('frees the referral code for reuse after deletion', async () => {
    const user = await store().createUser({ email: `ref-${crypto.randomUUID()}@mongo-integration.invalid` })
    const code = `R${crypto.randomUUID().slice(0, 7).toUpperCase()}`
    await store().putCommercialRecord({ id: `rp-${user.id}`, kind: 'referral_profile', userId: user.id, data: { code } })
    await store().deleteUser(user.id)
    const next = await store().createUser({ email: `next-${crypto.randomUUID()}@mongo-integration.invalid` })
    await expect(store().putCommercialRecord({
      id: `rp-${next.id}`, kind: 'referral_profile', userId: next.id, data: { code },
    })).resolves.toMatchObject({ created: true })
  })
})
