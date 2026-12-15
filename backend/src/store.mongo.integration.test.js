import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { closeStore, initStore, store } from './store.js'

const mongoUri = String(process.env.MOCKMATE_MONGO_INTEGRATION_URI || '').trim()
const describeMongo = mongoUri ? describe : describe.skip

describeMongo('real Mongo managed STT ticket contract', () => {
  let oldMongoUri
  let SttTicket

  beforeAll(async () => {
    oldMongoUri = process.env.MONGO_URI
    process.env.MONGO_URI = mongoUri
    await initStore()
    SttTicket = mongoose.models.SttTicket
    await Promise.all([SttTicket.syncIndexes(), mongoose.models.User.syncIndexes(), mongoose.models.Usage.syncIndexes()])
  })

  afterEach(async () => {
    await Promise.all([
      SttTicket.deleteMany({}),
      mongoose.models.User.deleteMany({ email: /@mongo-integration\.invalid$/ }),
    ])
  })

  afterAll(async () => {
    await closeStore()
    if (oldMongoUri === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongoUri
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
})
