import { afterEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createPartnerStoreFile } from './partnerStore.js'

const dirs = []
function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-partner-store-'))
  dirs.push(dir)
  return { dir, store: createPartnerStoreFile(dir) }
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const grant = (store, overrides = {}) => store.upsertPartnerEntitlement({
  provider: 'sproutsdata', userId: 'user-a', rightsApproved: true,
  authorized: true, maxUnits: 1000, budgetUnits: 1500, ...overrides,
})
const lease = reservationId => ({
  userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', reservationId,
})

describe('durable partner store (file backend)', () => {
  it('enforces Sprouts entitlement, per-search cap and lifetime budget through the reservation lifecycle', async () => {
    const { store } = freshStore()
    expect(await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })).toBeNull()
    await grant(store)
    expect(await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 1001 })).toBeNull()
    const first = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })
    expect(typeof first).toBe('string')
    // Cross-account and wrong-operation leases are fenced.
    expect(await store.dispatchPartnerSpend({ ...lease(first), userId: 'user-b' })).toBe(false)
    expect(await store.dispatchPartnerSpend({ ...lease(first), operation: 'company' })).toBe(false)
    expect(await store.dispatchPartnerSpend(lease(first))).toBe(true)
    expect(await store.dispatchPartnerSpend(lease(first))).toBe(false)
    expect(await store.settlePartnerSpend({ ...lease(first), units: 500 })).toBe(true)
    // Idempotent settle for the same units; different units rejected.
    expect(await store.settlePartnerSpend({ ...lease(first), units: 500 })).toBe(true)
    expect(await store.settlePartnerSpend({ ...lease(first), units: 501 })).toBe(false)
    // Budget: 500 settled of 1500; two more 500s fit, a fourth does not.
    const second = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })
    const third = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })
    expect(second && third).toBeTruthy()
    expect(await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })).toBeNull()
    // Uncertain retains funds and cannot later settle.
    expect(await store.markPartnerSpendUncertain({ ...lease(second), observedUnits: 700 })).toBe(true)
    expect(await store.settlePartnerSpend({ ...lease(second), units: 500 })).toBe(false)
    const row = await store.getPartnerSpend(second)
    expect(row).toMatchObject({ state: 'uncertain', observedUnits: 700 })
    // Revoking the grant blocks new reservations but history remains readable.
    await grant(store, { authorized: false })
    expect(await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 1 })).toBeNull()
    expect(await store.getPartnerSpend(first)).toMatchObject({ state: 'settled', settledUnits: 500 })
  })

  it('serializes concurrent AgentCall starts to one active practice per owner', async () => {
    const { store } = freshStore()
    const results = await Promise.all([
      store.reserveAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-one-x', maxDurationMs: 900_000 }),
      store.reserveAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-two-x', maxDurationMs: 900_000 }),
      store.reserveAgentCallPractice({ ownerId: 'owner-b', practiceId: 'practice-one-x', maxDurationMs: 900_000 }),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await store.getAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-one-x' })?.ownerId ?? null)
      .not.toBe('owner-b')
  })

  it('walks the AgentCall lifecycle with owner fences and durable dispatch approvals', async () => {
    const { store } = freshStore()
    const key = { ownerId: 'owner-a', practiceId: 'practice-life-1' }
    expect(await store.reserveAgentCallPractice({ ...key, maxDurationMs: 900_000 })).toBe(true)
    expect(await store.markAgentCallDispatched({ ...key, ownerId: 'owner-b' })).toBe(false)
    expect(await store.markAgentCallDispatched(key)).toBe(true)
    expect(await store.releaseAgentCallUndispatched(key)).toBe(false)
    expect(await store.recordAgentCallProviderCall({ ...key, callId: 'call-fixture-1' })).toBe(true)
    expect(await store.authorizeAgentCallDispatch({ ownerId: 'owner-b', callId: 'call-fixture-1', operation: 'connect' })).toBe(false)
    expect(await store.authorizeAgentCallDispatch({ ownerId: 'owner-a', callId: 'call-fixture-1', operation: 'connect' })).toBe(true)
    expect(await store.authorizeAgentCallDispatch({ ownerId: 'owner-a', callId: 'call-fixture-1', operation: 'tts.speak', speechChars: 42 })).toBe(true)
    const row = await store.getAgentCallPractice(key)
    expect(row).toMatchObject({ state: 'active', callId: 'call-fixture-1' })
    expect(row.dispatchApprovals.map(entry => entry.operation)).toEqual(['connect', 'tts.speak'])
    expect(await store.claimAgentCallEnd({ ...key, callId: 'call-other' })).toBe(false)
    expect(await store.claimAgentCallEnd({ ...key, callId: 'call-fixture-1' })).toBe(true)
    expect(await store.claimAgentCallEnd({ ...key, callId: 'call-fixture-1' })).toBe(false)
    expect(await store.recordAgentCallProviderEnd({ ...key, callId: 'call-fixture-1' })).toBe(true)
    // Ended slot frees the owner for a new practice.
    expect(await store.reserveAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-life-2', maxDurationMs: 900_000 })).toBe(true)
  })

  it('lists only active practices for the restart sweep, across owners', async () => {
    const { store } = freshStore()
    await store.reserveAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-active-a' })
    await store.markAgentCallDispatched({ ownerId: 'owner-a', practiceId: 'practice-active-a' })
    await store.recordAgentCallProviderCall({ ownerId: 'owner-a', practiceId: 'practice-active-a', callId: 'call-active-a' })
    // Reserved-but-never-dispatched must not appear in the sweep listing.
    await store.reserveAgentCallPractice({ ownerId: 'owner-b', practiceId: 'practice-reserved-b' })
    const active = await store.listActiveAgentCallPractices()
    expect(active.map(row => row.practiceId)).toEqual(['practice-active-a'])
    expect(active[0]).toMatchObject({ ownerId: 'owner-a', callId: 'call-active-a', state: 'active' })
  })

  it('releases only untouched reservations and marks ambiguous dispatch for reconciliation', async () => {
    const { store } = freshStore()
    const key = { ownerId: 'owner-a', practiceId: 'practice-ambig-1' }
    await store.reserveAgentCallPractice(key)
    expect(await store.releaseAgentCallUndispatched({ ...key, ownerId: 'owner-b' })).toBe(false)
    expect(await store.markAgentCallReconciliation(key)).toBe(true)
    expect(await store.releaseAgentCallUndispatched(key)).toBe(false)
    expect(await store.getAgentCallPractice(key)).toMatchObject({ state: 'reconciliation' })
  })

  it('survives a restart (new instance, same directory) for every collection', async () => {
    const { dir, store } = freshStore()
    await grant(store)
    const reservationId = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 250 })
    await store.dispatchPartnerSpend(lease(reservationId))
    await store.reserveAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-restart', maxDurationMs: 900_000 })
    await store.putInstitutionalOrg({ tenantId: 'school-a', adminIds: ['admin-a'], cohorts: [], events: [], eventSequence: 0 })
    await store.putPracticeRecord('learner-a', { id: 'rehearsal_restart', phase: 'complete' })
    await store.putAccountConnector({
      userId: 'user-a', provider: 'reactive-resume', origin: 'https://rxresu.me', encryptedKey: 'v1.iv.tag.payload',
    })
    await store.close()

    const reopened = createPartnerStoreFile(dir)
    expect(await reopened.getPartnerEntitlement('sproutsdata', 'user-a')).toMatchObject({ authorized: true, maxUnits: 1000 })
    expect(await reopened.getPartnerSpend(reservationId)).toMatchObject({ state: 'dispatched', units: 250 })
    expect(await reopened.getAgentCallPractice({ ownerId: 'owner-a', practiceId: 'practice-restart' }))
      .toMatchObject({ state: 'reserved' })
    expect((await reopened.listInstitutionalOrgs()).map(org => org.tenantId)).toEqual(['school-a'])
    expect(await reopened.getPracticeRecord('learner-a', 'rehearsal_restart'))
      .toEqual({ ownerId: 'learner-a', record: { id: 'rehearsal_restart', phase: 'complete' } })
    expect(await reopened.getAccountConnector('user-a', 'reactive-resume'))
      .toMatchObject({ origin: 'https://rxresu.me', encryptedKey: 'v1.iv.tag.payload' })
    await reopened.close()
  })

  it('purges every per-user row on account deletion without touching other users', async () => {
    const { store } = freshStore()
    await grant(store)
    await grant(store, { userId: 'user-b' })
    const reservationId = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 100 })
    await store.reserveAgentCallPractice({ ownerId: 'user-a', practiceId: 'practice-purge-1', maxDurationMs: 1 })
    await store.putPracticeRecord('user-a', { id: 'rehearsal_purge', phase: 'complete' })
    await store.putAccountConnector({ userId: 'user-a', provider: 'reactive-resume', origin: 'https://rxresu.me', encryptedKey: 'v1.a.b.c' })
    await store.putInstitutionalOrg({
      tenantId: 'school-a', adminIds: ['user-a', 'user-b'], eventSequence: 0, events: [],
      cohorts: [{
        id: 'cohort-1', instructorId: 'user-b', scenarioId: 'study-room-access',
        rubricVersion: '1.0.0', scenarioVersion: 1,
        enrollments: [
          { accountId: 'user-a', status: 'accepted', completion: null },
          { accountId: 'user-b', status: 'accepted', completion: null },
        ],
      }],
    })
    await store.purgeUser('user-a')
    expect(await store.getPartnerEntitlement('sproutsdata', 'user-a')).toBeNull()
    expect(await store.getPartnerEntitlement('sproutsdata', 'user-b')).toMatchObject({ authorized: true })
    expect(await store.getPartnerSpend(reservationId)).toBeNull()
    expect(await store.getAgentCallPractice({ ownerId: 'user-a', practiceId: 'practice-purge-1' })).toBeNull()
    expect(await store.getPracticeRecord('user-a', 'rehearsal_purge')).toBeNull()
    expect(await store.getAccountConnector('user-a', 'reactive-resume')).toBeNull()
    const [org] = await store.listInstitutionalOrgs()
    expect(org.adminIds).toEqual(['user-b'])
    expect(org.cohorts[0].enrollments.map(row => row.accountId)).toEqual(['user-b'])
  })

  it('counts an above-quote uncertain charge against the lifetime budget', async () => {
    const { store } = freshStore()
    await grant(store, { budgetUnits: 1000, maxUnits: 1000 })
    const first = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 600 })
    await store.dispatchPartnerSpend(lease(first))
    await store.settlePartnerSpend({ ...lease(first), units: 600 })
    const second = await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 400 })
    await store.dispatchPartnerSpend(lease(second))
    // Provider actually charged 900 against a 400 quote: committed spend is
    // now 600 + 900 = 1500, over the 1000 budget, so nothing else reserves.
    await store.markPartnerSpendUncertain({ ...lease(second), observedUnits: 900 })
    expect(await store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: 1 })).toBeNull()
  })

  it('rejects malformed identifiers and units', async () => {
    const { store } = freshStore()
    await expect(store.reservePartnerSpend({ userId: 'x'.repeat(300), provider: 'sproutsdata', operation: 'job_opening', units: 1 })).rejects.toThrow()
    await expect(store.reservePartnerSpend({ userId: 'user-a', provider: 'sproutsdata', operation: 'job_opening', units: -5 })).rejects.toThrow()
    await expect(store.getAgentCallPractice({ ownerId: 'user-a', practiceId: 'short' })).rejects.toThrow()
  })
})
