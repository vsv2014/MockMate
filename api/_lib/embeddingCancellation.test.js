import { EventEmitter } from 'node:events'
import express from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import serverlessEmbed from '../embed.js'
import { registerApiRoutes } from './apiRoutes.js'
import { embed } from './core.js'

const { createEmbedding } = vi.hoisted(() => ({ createEmbedding: vi.fn() }))
vi.mock('openai', () => ({
  default: class MockOpenAI {
    constructor({ baseURL }) {
      this.embeddings = { create: (payload, options) => createEmbedding(baseURL, payload, options) }
    }
  },
}))

const providerResult = { data: [{ embedding: [0.25, 0.75] }] }
const payload = { input: ['synthetic document question'] }

beforeEach(() => {
  createEmbedding.mockReset()
  vi.stubEnv('OPENAI_API_KEY', 'fixture-openai')
  vi.stubEnv('GEMINI_API_KEY', 'fixture-gemini')
  vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
})
afterEach(() => vi.unstubAllEnvs())

function runRequest(transport, body = payload) {
  const app = express()
  const consume = vi.fn()
  const release = vi.fn()
  registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
  const layer = app.router.stack.find(item => item.route?.path === '/api/embed')
  const handler = transport === 'Express' ? layer.route.stack.at(-1).handle : serverlessEmbed
  const res = Object.assign(new EventEmitter(), { status: vi.fn().mockReturnThis(), json: vi.fn() })
  const done = handler({ method: 'POST', url: '/api/embed', body }, res)
  return { done, res, consume, release }
}

describe('embedding cancellation', () => {
  it('skips a provider request that is already cancelled', async () => {
    createEmbedding.mockResolvedValueOnce(providerResult)
    const signal = AbortSignal.abort()
    await expect(embed(payload.input, { signal })).rejects.toBe(signal.reason)
    expect(createEmbedding).not.toHaveBeenCalled()
  })

  it.each(['Express', 'serverless'])('propagates %s disconnect to the SDK without failover', async transport => {
    const pending = Promise.withResolvers()
    createEmbedding.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(providerResult)
    const { done, res, consume, release } = runRequest(transport)
    const signal = createEmbedding.mock.lastCall?.[2]?.signal
    res.emit('close')
    pending.reject(new Error('Provider request cancelled'))
    await done

    expect(signal?.aborted).toBe(true)
    expect(createEmbedding).toHaveBeenCalledOnce()
    expect(res.json).not.toHaveBeenCalled()
    expect(res.listenerCount('close')).toBe(0)
    expect(consume).not.toHaveBeenCalled()
    if (transport === 'Express') expect(release).toHaveBeenCalledOnce()
  })

  it('continues metering known successful work if the response has already closed', async () => {
    const pending = Promise.withResolvers()
    createEmbedding.mockReturnValueOnce(pending.promise)
    const { done, res, consume, release } = runRequest('Express')
    res.emit('close')
    pending.resolve(providerResult)
    await done
    expect(res.json).not.toHaveBeenCalled()
    expect(consume).toHaveBeenCalledOnce()
    expect(release).not.toHaveBeenCalled()
  })

  it('keeps ordinary fallback and embedding identity on an active request', async () => {
    createEmbedding.mockRejectedValueOnce(new Error('First provider failed')).mockResolvedValueOnce(providerResult)
    const { done, res, consume, release } = runRequest('Express')
    await done
    expect(createEmbedding).toHaveBeenCalledTimes(2)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      vectors: [[0.25, 0.75]], provider: 'gemini', embeddingModel: expect.stringMatching(/^gemini:/),
    }))
    expect(consume).toHaveBeenCalledOnce()
    expect(release).not.toHaveBeenCalled()
  })

  it.each([
    { input: Array(65).fill('input'), expectedStatus: 413 },
    { input: ['', ' '] },
  ])('releases the Managed reservation if no provider is called', async ({ input, expectedStatus }) => {
    const { done, res, consume, release } = runRequest('Express', { input })
    await done
    expect(createEmbedding).not.toHaveBeenCalled()
    expect(consume).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledOnce()
    if (expectedStatus) expect(res.status).toHaveBeenCalledWith(expectedStatus)
    else expect(res.json).toHaveBeenCalledWith({ vectors: [], provider: null, model: null, embeddingModel: null })
  })
})
