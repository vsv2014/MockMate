import { EventEmitter } from 'node:events'
import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import serverlessEvaluate from '../evaluate.js'
import serverlessInterview from '../interview.js'
import { completeJSON } from './core.js'
import { evaluateSolo, groundedSoloGaps, interviewerTurn } from './interview.js'
import { registerApiRoutes } from './apiRoutes.js'

vi.mock('./core.js', async importOriginal => ({ ...await importOriginal(), completeJSON: vi.fn() }))

afterEach(() => {
  vi.mocked(completeJSON).mockReset()
  vi.unstubAllEnvs()
})

const transcript = [
  { role: 'interviewer', text: 'How would you monitor retrieval quality?' },
  { role: 'candidate', text: 'I would measure precision.' },
]

describe('Solo feedback and retry', () => {
  it('keeps only exact candidate quotes tied to answered questions', async () => {
    const gap = { answerIndex: 1, evidence: 'measure precision', action: 'Define a threshold.' }
    expect(groundedSoloGaps([
      { ...gap, answerIndex: 0 },
      { ...gap, evidence: 'fabricated quote' },
      gap,
      { ...gap, action: 'Duplicate' },
    ], transcript)).toEqual([gap])

    vi.mocked(completeJSON).mockResolvedValueOnce({ overallScore: 60, practiceGaps: [gap] })
    await expect(evaluateSolo({ transcript })).resolves.toMatchObject({ overallScore: 60, practiceGaps: [gap] })
  })

  it('compares the same question and both answers in one call with a shared rubric', async () => {
    const dimensions = ['Correctness', 'Depth', 'Clarity'].map(name => ({ name, before: 2, after: 4, comment: 'Adds a target.' }))
    vi.mocked(completeJSON).mockResolvedValueOnce({ dimensions: [...dimensions].reverse() })
    const answer = 'Track precision@5 on labeled queries, targeting 80%.'
    await expect(evaluateSolo({ transcript, retry: { answerIndex: 1, answer } }))
      .resolves.toEqual({ retryComparison: dimensions })
    expect(JSON.parse(vi.mocked(completeJSON).mock.lastCall[0].messages[1].content)).toEqual({
      question: transcript[0].text, before: transcript[1].text, after: answer,
    })
  })

  it('rejects invalid selections and incomplete scoring', async () => {
    await expect(evaluateSolo({ transcript, retry: { answerIndex: 0, answer: 'retry' } }))
      .rejects.toMatchObject({ status: 400 })
    vi.mocked(completeJSON).mockResolvedValueOnce({ dimensions: [{ name: 'Depth', before: 2, after: 8 }] })
    await expect(evaluateSolo({ transcript, retry: { answerIndex: 1, answer: 'retry' } }))
      .rejects.toMatchObject({ status: 502 })
  })
})

describe('Solo interviewer cancellation', () => {
  it('does not contact a provider for an already cancelled turn', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(interviewerTurn({ transcript, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(completeJSON).not.toHaveBeenCalled()
  })

  it('stops before regenerating a rejected turn when the request was cancelled', async () => {
    const controller = new AbortController()
    vi.mocked(completeJSON).mockImplementationOnce(async () => {
      controller.abort()
      return { say: transcript[0].text }
    }).mockResolvedValueOnce({ say: 'The follow-up should not run.' })

    await expect(interviewerTurn({ transcript, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(completeJSON).toHaveBeenCalledTimes(1)
    expect(completeJSON).toHaveBeenCalledWith(expect.objectContaining({ signal: controller.signal }))
  })

  it('still makes one regeneration attempt for a duplicate active turn', async () => {
    const controller = new AbortController()
    const followUp = { say: 'What would trigger an alert?' }
    vi.mocked(completeJSON).mockResolvedValueOnce({ say: transcript[0].text }).mockResolvedValueOnce(followUp)

    await expect(interviewerTurn({ transcript, signal: controller.signal })).resolves.toEqual(followUp)
    expect(completeJSON).toHaveBeenCalledTimes(2)
    for (const [options] of vi.mocked(completeJSON).mock.calls) expect(options.signal).toBe(controller.signal)
  })

  it.each([
    ['Express', '/api/interview', serverlessInterview],
    ['serverless', '/api/interview', serverlessInterview],
    ['serverless', '/api/evaluate', serverlessEvaluate],
  ])('cancels provider work when the %s %s response closes', async (route, path, serverlessHandler) => {
    vi.stubEnv('VERCEL', route === 'serverless' ? '1' : '')
    vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
    const app = express()
    const consume = vi.fn()
    const release = vi.fn()
    registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
    const layer = app.router.stack.find(item => item.route?.path === path)
    const handle = route === 'Express' ? layer.route.stack.at(-1).handle : serverlessHandler
    const res = Object.assign(new EventEmitter(), { status: vi.fn().mockReturnThis(), json: vi.fn() })
    const provider = Promise.withResolvers()
    vi.mocked(completeJSON).mockReturnValueOnce(provider.promise)

    const pending = handle({ method: 'POST', url: path, body: { transcript } }, res)
    const { signal } = vi.mocked(completeJSON).mock.lastCall[0]
    res.emit('close')
    provider.resolve({ say: 'Late provider result.', overallScore: 71 })
    await pending

    expect(signal?.aborted).toBe(true)
    expect(res.json).not.toHaveBeenCalled()
    expect(consume).not.toHaveBeenCalled()
    if (route === 'Express') expect(release).toHaveBeenCalledOnce()
  })
})
