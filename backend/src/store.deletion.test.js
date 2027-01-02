import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { commercialDeletionFilter, commercialSurvivesDeletion, initStore, store } from './store.js'

// Runs against the file backend in a temp directory, so this executes in every
// environment (no Mongo needed). The Mongo counterpart lives in
// store.mongo.integration.test.js and is skipped without a real instance.
vi.mock('mongoose', async importOriginal => importOriginal())

const FINANCIAL_KINDS = ['revenue', 'commission', 'refund', 'credit_purchase', 'subscription']

describe('account deletion data coverage', () => {
  let dir, oldDir, oldMongo

  beforeEach(async () => {
    oldDir = process.env.MOCKMATE_DATA_DIR; oldMongo = process.env.MONGO_URI
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-deletion-'))
    process.env.MOCKMATE_DATA_DIR = dir; delete process.env.MONGO_URI
    await initStore()
  })

  afterEach(() => {
    vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true })
    if (oldDir === undefined) delete process.env.MOCKMATE_DATA_DIR; else process.env.MOCKMATE_DATA_DIR = oldDir
    if (oldMongo === undefined) delete process.env.MONGO_URI; else process.env.MONGO_URI = oldMongo
  })

  async function seedRows(userId, otherUserId) {
    const put = (id, kind, data = {}, extra = {}) => store().putCommercialRecord({ id, kind, userId, data, ...extra })
    await put(`signup-${userId}`, 'signup', { source: 'landing' })
    await put(`referral-${userId}`, 'referral_profile', { code: `CODE${userId.slice(0, 6)}` })
    await put(`revenue-${userId}`, 'revenue', { paymentIntentId: `pi_${userId}` })
    await put(`signup-${otherUserId}`, 'signup', { source: 'landing' }, { userId: otherUserId })
  }

  const rowsFor = async userId => (await store().listCommercialRecords({ userId, limit: 100 }))

  it('removes growth and referral rows, keeps financial reconciliation rows', async () => {
    const user = await store().createUser({ email: 'owner@example.test', passwordHash: 'h' })
    const other = await store().createUser({ email: 'other@example.test', passwordHash: 'h' })
    await seedRows(user.id, other.id)

    expect(await store().deleteUser(user.id)).toBe(true)

    const remaining = await rowsFor(user.id)
    expect(remaining.map(row => row.kind).sort()).toEqual(['revenue'])
    expect(remaining.every(row => FINANCIAL_KINDS.includes(row.kind))).toBe(true)
    // The other account's growth row is untouched.
    expect((await rowsFor(other.id)).map(row => row.kind)).toEqual(['signup'])
  })

  it('frees the referral code so another account can claim it', async () => {
    const user = await store().createUser({ email: 'referrer@example.test', passwordHash: 'h' })
    const code = 'RELEASECODE'
    await store().putCommercialRecord({ id: `rp-${user.id}`, kind: 'referral_profile', userId: user.id, data: { code } })
    await store().deleteUser(user.id)
    const next = await store().createUser({ email: 'next@example.test', passwordHash: 'h' })
    await expect(store().putCommercialRecord({
      id: `rp-${next.id}`, kind: 'referral_profile', userId: next.id, data: { code },
    })).resolves.toMatchObject({ created: true })
  })

  it('deleteCommercialRecordsForUser keeps the same financial carve-out', async () => {
    const user = await store().createUser({ email: 'manual@example.test', passwordHash: 'h' })
    await store().putCommercialRecord({ id: `act-${user.id}`, kind: 'activation', userId: user.id, data: { step: 1 } })
    await store().putCommercialRecord({ id: `sub-${user.id}`, kind: 'subscription', userId: user.id, data: { plan: 'pro' } })
    await store().deleteCommercialRecordsForUser(user.id)
    expect((await rowsFor(user.id)).map(row => row.kind)).toEqual(['subscription'])
  })

  // The historical defect was backend drift: the file backend already deleted
  // growth and referral rows on account deletion, the Mongo backend did not.
  // Both backends must select the same rows from the same ledger, so compare
  // the Mongo query against the file predicate directly. This runs in every
  // environment; store.mongo.integration.test.js covers the same rule against
  // a real database.
  it('selects the same ledger rows in the file predicate and the Mongo query', () => {
    const userId = '64f000000000000000000001'
    const otherId = '64f000000000000000000002'
    const rows = [
      { kind: 'signup', userId },
      { kind: 'activation', userId },
      { kind: 'referral_profile', userId },
      { kind: 'referral', userId: otherId, referrerUserId: userId },
      { kind: 'revenue', userId },
      { kind: 'commission', userId },
      { kind: 'refund', userId },
      { kind: 'credit_purchase', userId },
      { kind: 'subscription', userId },
      { kind: 'signup', userId: otherId },
      { kind: 'referral', userId: otherId, referrerUserId: otherId },
    ]
    const query = commercialDeletionFilter(userId)
    const nin = new Set(query.kind.$nin)
    const matchesQuery = row => !nin.has(row.kind)
      && (String(row.userId ?? '') === userId || String(row.referrerUserId ?? '') === userId)
    const removedByQuery = rows.filter(matchesQuery)
    const keptByPredicate = rows.filter(row => commercialSurvivesDeletion(row, userId))

    expect(removedByQuery).toHaveLength(4)
    expect(removedByQuery.map(row => row.kind).sort())
      .toEqual(['activation', 'referral', 'referral_profile', 'signup'])
    // Nothing deleted by one backend survives in the other, and vice versa.
    expect(removedByQuery.length + keptByPredicate.length).toBe(rows.length)
    expect(keptByPredicate.every(row => FINANCIAL_KINDS.includes(row.kind)
      || (row.userId !== userId && row.referrerUserId !== userId))).toBe(true)
    expect(keptByPredicate.filter(row => row.userId === userId).map(row => row.kind).sort())
      .toEqual(['commission', 'credit_purchase', 'refund', 'revenue', 'subscription'])
  })
})
