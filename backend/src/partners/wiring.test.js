import { describe, expect, it, vi } from 'vitest'
import { resumeOrphanedAgentCallPractices } from './wiring.js'

function fakeLedger(rows, { claimResult = true } = {}) {
  return {
    listActive: vi.fn(async () => rows),
    claimEnd: vi.fn(async () => claimResult),
    recordProviderEnd: vi.fn(async () => true),
    markReconciliation: vi.fn(async () => true),
  }
}

describe('AgentCall restart sweep', () => {
  it('ends provider-confirmed orphans and frees their slots via the ledger', async () => {
    const ledger = fakeLedger([
      { ownerId: 'owner-a', practiceId: 'practice-orphan-a', callId: 'call-orphan-a' },
    ])
    const endCall = vi.fn(async callId => ({ callId, status: 'ended' }))
    const result = await resumeOrphanedAgentCallPractices({ ledger, endCall })
    expect(result).toEqual({ scanned: 1, ended: 1, pending: 0, reconciliation: 0 })
    expect(endCall).toHaveBeenCalledWith('call-orphan-a')
    expect(ledger.claimEnd).toHaveBeenCalledWith({
      ownerId: 'owner-a', practiceId: 'practice-orphan-a', callId: 'call-orphan-a',
    })
    expect(ledger.recordProviderEnd).toHaveBeenCalledWith({
      ownerId: 'owner-a', practiceId: 'practice-orphan-a', callId: 'call-orphan-a',
    })
  })

  it('leaves rows the provider has not ended for the next boot', async () => {
    const ledger = fakeLedger([
      { ownerId: 'owner-a', practiceId: 'practice-still-live', callId: 'call-live' },
    ])
    const endCall = vi.fn(async callId => ({ callId, status: 'bot_ready' }))
    const result = await resumeOrphanedAgentCallPractices({ ledger, endCall })
    expect(result).toEqual({ scanned: 1, ended: 0, pending: 1, reconciliation: 0 })
    expect(ledger.claimEnd).not.toHaveBeenCalled()
  })

  it('routes rows without a provider call ID to reconciliation instead of guessing', async () => {
    const ledger = fakeLedger([
      { ownerId: 'owner-a', practiceId: 'practice-dispatched', callId: null },
    ])
    const endCall = vi.fn(async () => { throw new Error('must not be called') })
    const result = await resumeOrphanedAgentCallPractices({ ledger, endCall })
    expect(result).toEqual({ scanned: 1, ended: 0, pending: 0, reconciliation: 1 })
    expect(endCall).not.toHaveBeenCalled()
    expect(ledger.markReconciliation).toHaveBeenCalledWith({
      ownerId: 'owner-a', practiceId: 'practice-dispatched',
    })
  })

  it('never throws when the provider is unreachable', async () => {
    const ledger = fakeLedger([
      { ownerId: 'owner-a', practiceId: 'practice-unreachable', callId: 'call-x' },
    ])
    const endCall = vi.fn(async () => { throw new Error('provider down') })
    const result = await resumeOrphanedAgentCallPractices({ ledger, endCall })
    expect(result).toEqual({ scanned: 1, ended: 0, pending: 1, reconciliation: 0 })
  })

  it('is a no-op without a ledger', async () => {
    expect(await resumeOrphanedAgentCallPractices({ ledger: null, endCall: vi.fn() }))
      .toEqual({ scanned: 0, ended: 0, pending: 0, reconciliation: 0 })
  })
})
