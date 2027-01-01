import { describe, expect, it, vi } from 'vitest'
import { runHostedActor, validateActorResultItem } from './apify-hosted-run.mjs'

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
})
const item = {
  contractVersion: '1', purpose: 'practice', source: 'bank', role: 'Backend Engineer',
  scenarioId: 's1', scenarioVersion: 1, rubricVersion: '1.0.0', title: 'T',
  difficulty: 'medium', prompt: 'P', nextStep: 'N', requirements: [],
}
const noSleep = vi.fn(async () => {})

describe('hosted Apify run (operator-side)', () => {
  it('fails closed without actor id or token and spends nothing', async () => {
    const fetchImpl = vi.fn()
    await expect(runHostedActor({ input: {}, fetchImpl, sleep: noSleep })).rejects.toThrow(/ACTOR_ID/)
    await expect(runHostedActor({ actorId: 'actor-1', input: {}, fetchImpl, sleep: noSleep })).rejects.toThrow(/TOKEN/)
    await expect(runHostedActor({ actorId: 'actor-1', token: 'tok', input: null, fetchImpl, sleep: noSleep })).rejects.toThrow(/input/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('starts once (Bearer header, token never in URL), polls to success and validates dataset items', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ data: { id: 'run-1', status: 'RUNNING', defaultDatasetId: 'ds-1' } }, 201))
      .mockResolvedValueOnce(json({ data: { id: 'run-1', status: 'SUCCEEDED', defaultDatasetId: 'ds-1' } }))
      .mockResolvedValueOnce(json([item]))
    const result = await runHostedActor({
      actorId: 'mockmate-role-rehearsal', token: 'secret-token',
      input: { role: 'Backend Engineer' }, fetchImpl, sleep: noSleep,
    })
    expect(result).toMatchObject({ runId: 'run-1', status: 'SUCCEEDED', datasetId: 'ds-1' })
    expect(result.items).toEqual([item])
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    for (const [url, options] of fetchImpl.mock.calls) {
      expect(url).not.toContain('secret-token')
      expect(options.headers.Authorization).toBe('Bearer secret-token')
    }
    expect(fetchImpl.mock.calls[0][1].method).toBe('POST')
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ role: 'Backend Engineer' })
  })

  it('does not retry the run POST and rejects failed runs / malformed items', async () => {
    const postFails = vi.fn(async () => json({ error: 'boom' }, 500))
    await expect(runHostedActor({
      actorId: 'actor-1', token: 'tok', input: {}, fetchImpl: postFails, sleep: noSleep,
    })).rejects.toThrow(/HTTP 500/)
    expect(postFails).toHaveBeenCalledTimes(1)

    const failedRun = vi.fn()
      .mockResolvedValueOnce(json({ data: { id: 'run-2', status: 'RUNNING' } }, 201))
      .mockResolvedValueOnce(json({ data: { id: 'run-2', status: 'FAILED' } }))
    await expect(runHostedActor({
      actorId: 'actor-1', token: 'tok', input: {}, fetchImpl: failedRun, sleep: noSleep,
    })).rejects.toThrow(/FAILED/)
    expect(validateActorResultItem({ contractVersion: '1' })).toBe(false)
    expect(validateActorResultItem(item)).toBe(true)
  })

  it('bounds polling instead of waiting forever', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(json({ data: { id: 'run-3', status: 'RUNNING' } }, 201))
      .mockImplementation(async () => json({ data: { id: 'run-3', status: 'RUNNING' } }))
    const sleep = vi.fn(async () => {})
    await expect(runHostedActor({
      actorId: 'actor-1', token: 'tok', input: {}, fetchImpl, sleep, maxPollAttempts: 3,
    })).rejects.toThrow(/polling bound/)
    expect(sleep).toHaveBeenCalledTimes(3)
  })
})
