import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyApprovedRemoteUpdate } from './connectedSources'
import { applyConnectorSyncUpdates } from './connectorSync'

vi.mock('./connectedSources', () => ({ applyApprovedRemoteUpdate: vi.fn() }))

const first = { importId: 'first', sha256: 'version-1', text: 'fixture document' }
const second = { importId: 'second', sha256: 'version-2', text: 'fixture document' }
const ack = update => ({ op: 'sync-ack', importId: update.importId, sha256: update.sha256 })
const failure = update => ({ op: 'sync-apply-failed', importId: update.importId, sha256: update.sha256 })

beforeEach(() => {
  applyApprovedRemoteUpdate.mockReset().mockResolvedValue({ applied: true })
})

describe('approved connector sync delivery', () => {
  it('acknowledges each revision after its local apply and before applying the next one', async () => {
    const canCommit = () => true
    const request = vi.fn(async () => {})
    expect(await applyConnectorSyncUpdates([first, second], { canCommit, request })).toBe(2)
    expect(applyApprovedRemoteUpdate.mock.calls).toEqual([[first, { canCommit }], [second, { canCommit }]])
    expect(request.mock.calls).toEqual([[ack(first)], [ack(second)]])
    expect(applyApprovedRemoteUpdate.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0])
    expect(request.mock.invocationCallOrder[0]).toBeLessThan(applyApprovedRemoteUpdate.mock.invocationCallOrder[1])
  })

  it.each(['deferred', 'guard changed', 'guard closed'])('stops a pass without IPC when %s', async reason => {
    let current = reason !== 'guard closed'
    applyApprovedRemoteUpdate.mockImplementationOnce(async () => {
      if (reason === 'guard changed') current = false
      return { deferred: reason === 'deferred' }
    })
    const request = vi.fn(async () => {})
    expect(await applyConnectorSyncUpdates([first, second], { canCommit: () => current, request })).toBeNull()
    expect(request).not.toHaveBeenCalled()
    expect(applyApprovedRemoteUpdate).toHaveBeenCalledTimes(reason === 'guard closed' ? 0 : 1)
  })

  it('skips superseded deliveries without reporting failures', async () => {
    const error = Object.assign(new Error('superseded fixture'), { code: 'source_sync_superseded' })
    applyApprovedRemoteUpdate.mockRejectedValueOnce(error)
    const request = vi.fn(async () => {})
    const onFailure = vi.fn()
    expect(await applyConnectorSyncUpdates([first, second], { canCommit: () => true, request, onFailure })).toBe(1)
    expect(request).toHaveBeenCalledExactlyOnceWith(ack(second))
    expect(onFailure).not.toHaveBeenCalled()
  })

  it.each(['apply', 'acknowledgement'])('reports %s failures with the original error and continues if reporting fails', async stage => {
    const cause = new Error(`${stage} failed`)
    if (stage === 'apply') applyApprovedRemoteUpdate.mockRejectedValueOnce(cause)
    const request = vi.fn(async payload => {
      if (stage === 'acknowledgement' && payload.importId === first.importId && payload.op === 'sync-ack') throw cause
      if (payload.op === 'sync-apply-failed') throw new Error('failure report unavailable')
    })
    const onFailure = vi.fn()
    const onFailureReported = vi.fn()
    const count = await applyConnectorSyncUpdates([first, second], { canCommit: () => true, request, onFailure, onFailureReported })
    expect(count).toBe(1)
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(cause, first.importId)
    expect(onFailureReported).toHaveBeenCalledTimes(1)
    const calls = stage === 'apply' ? [failure(first), ack(second)] : [ack(first), failure(first), ack(second)]
    expect(request.mock.calls.flat()).toEqual(calls)
    const failureOrder = request.mock.invocationCallOrder[stage === 'apply' ? 0 : 1]
    expect(onFailure.mock.invocationCallOrder[0]).toBeLessThan(failureOrder)
    expect(onFailureReported.mock.invocationCallOrder[0]).toBeGreaterThan(failureOrder)
  })
})
