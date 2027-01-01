import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closeStore, initStore, store } from './store.js'

const baseLease = {
  userId: 'u1',
  period: '2027-01',
  kind: 'stt',
  limit: 100,
  units: 30,
  leaseId: 'lease-1',
  ownerId: 'owner-1',
  ttlMs: 100,
  now: 1_000,
}

describe('durable usage lease accounting', () => {
  let dir
  let oldDir
  let oldMongo

  beforeEach(async () => {
    oldDir = process.env.MOCKMATE_DATA_DIR
    oldMongo = process.env.MONGO_URI
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-usage-leases-'))
    process.env.MOCKMATE_DATA_DIR = dir
    delete process.env.MONGO_URI
    await initStore()
  })

  afterEach(async () => {
    await closeStore()
    fs.rmSync(dir, { recursive: true, force: true })
    if (oldDir === undefined) delete process.env.MOCKMATE_DATA_DIR
    else process.env.MOCKMATE_DATA_DIR = oldDir
    if (oldMongo === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongo
  })

  it('persists an atomic reservation and makes reservation retry idempotent', async () => {
    const lease = await store().reserveUsageLease(baseLease)
    expect(lease).toMatchObject({
      leaseId: 'lease-1', ownerId: 'owner-1', state: 'reserved',
      reservedUnits: 30, refundedUnits: 0, consumedUnits: 0,
    })
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(30)

    const retry = await store().reserveUsageLease({ ...baseLease, now: 1_010 })
    expect(retry.leaseId).toBe('lease-1')
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(30)

    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.usage[0].leases).toHaveLength(1)
    expect(disk.usage[0].leases[0].ownerId).toBe('owner-1')
  })

  it('allows only the owning executor to dispatch before the reservation expires', async () => {
    await store().reserveUsageLease(baseLease)
    await expect(store().markUsageLeaseDispatched({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-2', now: 1_050,
    })).resolves.toBeNull()
    await expect(store().markUsageLeaseDispatched({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 1_050,
    })).resolves.toMatchObject({ state: 'dispatched' })
    await expect(store().markUsageLeaseDispatched({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 1_050,
    })).resolves.toBeNull()
  })

  it('refunds an expired undispatched reservation exactly once after restart and concurrent reconciliation', async () => {
    await store().reserveUsageLease(baseLease)
    await closeStore()
    await initStore()

    const results = await Promise.all([
      store().reconcileUsageLeases({ now: 1_101 }),
      store().reconcileUsageLeases({ now: 1_101 }),
    ])
    expect(results.reduce((sum, result) => sum + result.settled, 0)).toBe(1)
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(0)
    const usage = await store().getUsage('u1', '2027-01')
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: 30, consumedUnits: 0,
    })

    await store().reconcileUsageLeases({ now: 1_102 })
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(0)
  })

  it('fails closed instead of clamping an inconsistent lease refund into free quota', async () => {
    await store().reserveUsageLease(baseLease)
    await store().releaseSttUsage('u1', '2027-01', 30)
    await store().requestUsageLeaseSettlement({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1',
      refundUnits: 10, now: 1_050,
    })
    await expect(store().settleUsageLease({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 1_051,
    })).rejects.toMatchObject({ code: 'USAGE_LEASE_ACCOUNTING_CONFLICT' })
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(0)
    expect((await store().getUsage('u1', '2027-01')).leases[0].state).toBe('closing')
  })

  it('keeps dispatched work charged during reconciliation and settles a requested refund once', async () => {
    await store().reserveUsageLease(baseLease)
    await store().markUsageLeaseDispatched({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 1_050,
    })
    const reconciled = await store().reconcileUsageLeases({ now: 5_000 })
    expect(reconciled.settled).toBe(0)
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(30)

    await store().requestUsageLeaseSettlement({
      userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1',
      refundUnits: 10, now: 5_001,
    })
    const settlements = await Promise.all([
      store().settleUsageLease({
        userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 5_002,
      }),
      store().settleUsageLease({
        userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1', now: 5_002,
      }),
    ])
    expect(settlements.filter(result => result?.status === 'settled')).toHaveLength(1)
    expect((await store().getUsage('u1', '2027-01')).sttSeconds).toBe(20)
    expect((await store().getUsage('u1', '2027-01')).leases[0]).toMatchObject({
      state: 'settled', refundedUnits: 10, consumedUnits: 20,
    })
  })
})
