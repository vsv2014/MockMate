import { describe, expect, it, vi } from 'vitest'
import { reserveMeteredUsage, settleMeteredUsage } from './usageLeaseExecutor.js'

const input = {
  userId: 'u1', period: '2027-01', kind: 'llm', limit: 100, units: 10,
  leaseId: 'lease-1', ownerId: 'owner-1', ttlMs: 1_000, now: 1_000,
}

describe('usage lease executor contract', () => {
  it('fails closed for a partial durable store instead of mixing legacy counters', async () => {
    const legacy = vi.fn(async () => true)
    const backend = {
      reserveUsageLease: vi.fn(async () => ({ ...input, reservedUnits: input.units, state: 'reserved' })),
      reserveLlmUsage: legacy,
    }
    await expect(reserveMeteredUsage(backend, input, legacy)).rejects.toThrow('Incomplete durable usage lease store contract')
    expect(legacy).not.toHaveBeenCalled()
    expect(backend.reserveUsageLease).not.toHaveBeenCalled()
  })

  it('shares concurrent settlement and rejects a conflicting refund', async () => {
    const reservation = {
      durable: true, userId: 'u1', period: '2027-01', leaseId: 'lease-1', ownerId: 'owner-1',
      reservedUnits: 10, state: 'dispatched',
    }
    const backend = {
      requestUsageLeaseSettlement: vi.fn(async () => reservation),
      settleUsageLease: vi.fn(async () => ({ status: 'settled', lease: reservation })),
    }
    const [first, second] = await Promise.all([
      settleMeteredUsage(backend, reservation, { refundUnits: 4, now: () => 2_000 }),
      settleMeteredUsage(backend, reservation, { refundUnits: 4, now: () => 2_001 }),
    ])
    expect(first.status).toBe('settled')
    expect(second).toBe(first)
    expect(backend.requestUsageLeaseSettlement).toHaveBeenCalledTimes(1)
    expect(backend.settleUsageLease).toHaveBeenCalledTimes(1)
    await expect(settleMeteredUsage(backend, reservation, { refundUnits: 5 })).rejects.toMatchObject({
      code: 'USAGE_LEASE_CONFLICT',
    })
  })
})
