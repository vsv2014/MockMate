import { describe, expect, it, vi } from 'vitest'
import { createAgentCallPilot } from './agentCallPilot.js'

const owner = 'fixture-owner'
const id = 'practice-fixture'
const meeting = { purpose: 'mock-interview', participantConsent: true, providerDisclosure: true, meetingUrl: 'https://meet.google.com/abc-defg-hij' }

function rig(initial = {}) {
  // Contract fixture only: production must use atomic durable ownership and
  // a separately approved worst-case cost reservation, never this in-memory map.
  const rows = new Map()
  const ledger = {
    reserveStart: vi.fn(async x => {
      if ([...rows.values()].some(row => row.ownerId === x.ownerId && row.state !== 'ended')) return false
      rows.set(x.practiceId, { ...x, state: 'reserved' }); return true
    }),
    markDispatched: vi.fn(async x => {
      if (rows.get(x.practiceId)?.state !== 'reserved') return false
      rows.get(x.practiceId).state = 'dispatching'; return true
    }),
    releaseUndispatched: vi.fn(async x => rows.delete(x.practiceId)),
    recordProviderCall: vi.fn(async x => { Object.assign(rows.get(x.practiceId), { state: 'active', callId: x.callId }); return true }),
    markReconciliation: vi.fn(async x => { Object.assign(rows.get(x.practiceId), { state: 'reconciliation', ...(x.callId ? { callId: x.callId } : {}) }); return true }),
    getOwned: vi.fn(async x => { const row = rows.get(x.practiceId); return row?.ownerId === x.ownerId ? row : null }),
    claimEnd: vi.fn(async x => {
      const row = rows.get(x.practiceId)
      if (row?.state !== 'active') return false
      row.state = 'ending'; return true
    }),
    recordProviderEnd: vi.fn(async x => { rows.get(x.practiceId).state = 'ended'; return true }),
  }
  const transport = {
    start: vi.fn(async () => ({ callId: 'call-fixture', status: 'bot_joining' })),
    status: vi.fn(async () => ({ callId: 'call-fixture', status: 'bot_ready' })),
    end: vi.fn(async () => ({ callId: 'call-fixture', status: 'ended' })),
  }
  let current = true
  const config = { enabled: true, ledger, transport, isCurrentOwner: actual => current && actual === owner, ...initial }
  const pilot = createAgentCallPilot(config)
  return { pilot, rows, ledger, transport, revoke: () => { current = false } }
}

describe('AgentCall paid-call lifecycle contract (no production ledger/provider calls)', () => {
  it('requires explicit enablement, consent, account ownership and atomic pre-spend reservation', async () => {
    expect(() => rig({ enabled: false })).toThrow(/disabled/i)
    expect(() => rig({ ledger: {} })).toThrow(/durable/i)
    const r = rig()
    await expect(r.pilot.start('foreign', id, meeting)).rejects.toThrow(/ownership/i)
    await expect(r.pilot.start(owner, id, { ...meeting, providerDisclosure: false })).rejects.toThrow(/disclosure/i)
    r.ledger.reserveStart.mockResolvedValueOnce(false)
    await expect(r.pilot.start(owner, id, meeting)).rejects.toThrow(/budget|active/i)
    expect(r.transport.start).not.toHaveBeenCalled()
  })

  it('reserves then marks dispatch before calling the provider and never stores a meeting link or credential in the ledger', async () => {
    const r = rig()
    expect(await r.pilot.start(owner, id, meeting)).toEqual({ practiceId: id, status: 'bot_joining' })
    expect(r.ledger.reserveStart.mock.calls[0][0]).toEqual({ ownerId: owner, practiceId: id, maxDurationMs: 900_000 })
    expect(r.ledger.markDispatched.mock.invocationCallOrder[0]).toBeLessThan(r.transport.start.mock.invocationCallOrder[0])
    expect(JSON.stringify(r.rows.get(id))).not.toMatch(/meet.google|meetingUrl|token/)
    await expect(r.pilot.start(owner, 'second-practice', meeting)).rejects.toThrow(/budget|active/i)
    expect(r.transport.start).toHaveBeenCalledTimes(1)
    expect(await r.pilot.status(owner, id)).toEqual({ practiceId: id, status: 'bot_ready' })
    await expect(r.pilot.status('foreign', id)).rejects.toThrow(/ownership/i)
    expect(r.transport.status).toHaveBeenCalledTimes(1)
  })

  it('never refunds or retries ambiguous paid start, even after an account is revoked during dispatch', async () => {
    const r = rig()
    r.transport.start.mockRejectedValueOnce(new Error('private URL'))
    await expect(r.pilot.start(owner, id, meeting)).rejects.toThrow(/reconciliation/i)
    expect(r.rows.get(id)?.state).toBe('reconciliation')
    expect(r.ledger.releaseUndispatched).not.toHaveBeenCalled()
    expect(r.transport.start).toHaveBeenCalledTimes(1)
    const late = rig()
    const pending = Promise.withResolvers()
    late.transport.start.mockReturnValueOnce(pending.promise)
    const result = late.pilot.start(owner, id, meeting)
    await vi.waitFor(() => expect(late.transport.start).toHaveBeenCalledTimes(1))
    late.revoke()
    pending.resolve({ callId: 'call-fixture', status: 'bot_joining' })
    await expect(result).rejects.toThrow(/ownership/i)
    expect(late.rows.get(id)).toMatchObject({ state: 'reconciliation', callId: 'call-fixture' })
  })

  it('claims one termination, exposes only confirmed end and keeps accounting pending; uncertain ends require reconciliation', async () => {
    const r = rig()
    await r.pilot.start(owner, id, meeting)
    const pending = Promise.withResolvers()
    r.transport.end.mockReturnValueOnce(pending.promise)
    const result = r.pilot.end(owner, id)
    await vi.waitFor(() => expect(r.transport.end).toHaveBeenCalledTimes(1))
    await expect(r.pilot.end(owner, id)).rejects.toThrow(/active|termination/i)
    pending.resolve({ callId: 'call-fixture', status: 'ended' })
    expect(await result).toEqual({ practiceId: id, status: 'ended', providerEndConfirmed: true, accounting: 'pending_reconciliation' })
    expect(r.ledger.recordProviderEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ownerId: owner, practiceId: id, callId: 'call-fixture' }))
    const unsure = rig()
    await unsure.pilot.start(owner, id, meeting)
    unsure.transport.end.mockResolvedValueOnce({ callId: 'call-fixture', status: 'error' })
    await expect(unsure.pilot.end(owner, id)).rejects.toThrow(/reconciliation/i)
    expect(unsure.ledger.recordProviderEnd).not.toHaveBeenCalled()
    expect(unsure.rows.get(id)?.state).toBe('reconciliation')
  })
})
