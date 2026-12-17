import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'

vi.mock('./rehearsal.js', () => ({
  evaluateRehearsal: vi.fn(),
  clarifyRehearsal: vi.fn(),
}))
import { evaluateRehearsal, clarifyRehearsal } from './rehearsal.js'
import { evaluateSolo } from './interview.js'
import { registerApiRoutes } from './apiRoutes.js'
import { postHandler } from '../_handler.js'
import { withManagedTextRouting } from './traceContext.js'
import { createEvaluationDeadline } from '../../shared/rehearsal/deadline.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('rehearsal evaluation deadline', () => {
  it('provides a bounded stage even if provider work ignores cancellation', async () => {
    vi.useFakeTimers()
    vi.stubEnv('VERCEL', '')
    const late = Promise.withResolvers()
    evaluateRehearsal.mockReturnValue(late.promise)
    const result = vi.fn(), error = vi.fn()
    const pending = evaluateSolo({ config: { rehearsal: {}, rehearsalStep: true } }).then(result, error)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'evaluation_timeout', status: 504 }))
    expect(evaluateRehearsal.mock.calls[0][0].signal.aborted).toBe(true)
    late.resolve({ rehearsal: 'late' })
    await pending
    expect(result).not.toHaveBeenCalled()
  })

  it('keeps cancellation distinct from a deadline and cancels the actual grade signal', async () => {
    vi.useFakeTimers()
    const ac = new AbortController()
    const late = Promise.withResolvers()
    clarifyRehearsal.mockReturnValue(late.promise)
    const result = vi.fn(), error = vi.fn()
    const pending = evaluateSolo({ config: { rehearsalClarification: {} }, signal: ac.signal }).then(result,error)
    await Promise.resolve()
    ac.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
    expect(clarifyRehearsal.mock.calls[0][0].signal.aborted).toBe(true)
    late.resolve({ clarification: [] })
    await pending
    expect(result).not.toHaveBeenCalled()
  })

  it('returns a recoverable 504 to a connected client and settles the meter once', async () => {
    vi.useFakeTimers()
    vi.stubEnv('VERCEL', '')
    const late = Promise.withResolvers()
    evaluateRehearsal.mockReturnValue(late.promise)
    const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
    const consume = vi.fn(), release = vi.fn()
    registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
    const handler = app.post.mock.calls.find(([path]) => path === '/api/evaluate').at(-1)
    const response = Object.assign(new EventEmitter(), {
      json: vi.fn(), status: vi.fn().mockReturnThis(), setHeader: vi.fn(),
    })
    const request = { body: { config: { rehearsal: {}, rehearsalStep: true } } }
    const pending = handler(request, response)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(response.status).toHaveBeenCalledWith(504)
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'evaluation_timeout' }))
    expect(release).toHaveBeenCalledExactlyOnceWith(request, '/api/evaluate')
    expect(consume).not.toHaveBeenCalled()
    late.resolve({})
    await pending
    expect(response.json).toHaveBeenCalledTimes(1)
  })
})

it('applies the same deadline across consecutive requests and blocked body reads', async () => {
  vi.useFakeTimers()
  const deadline = createEvaluationDeadline({ timeoutMs: 1000 })
  try {
    expect(await deadline.run(async () => 'headers')).toBe('headers')
    await vi.advanceTimersByTimeAsync(800)
    const body = deadline.run(() => new Promise(() => {}))
    const assertion = expect(body).rejects.toMatchObject({ code: 'evaluation_timeout' })
    await vi.advanceTimersByTimeAsync(200)
    await assertion
    const next = vi.fn()
    await expect(deadline.run(next)).rejects.toMatchObject({ code: 'evaluation_timeout' })
    expect(next).not.toHaveBeenCalled()
  } finally { deadline.dispose() }
})

it('aborts an already-cancelled request without invoking the grader', async () => {
  const ac = new AbortController()
  ac.abort()
  await expect(evaluateSolo({ config: { rehearsal: {} }, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
  expect(evaluateRehearsal).not.toHaveBeenCalled()
})

it('returns 504 before the serverless function duration expires', async () => {
  vi.useFakeTimers()
  vi.stubEnv('VERCEL', '1')
  vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
  const response = Object.assign(new EventEmitter(), { json: vi.fn(), status: vi.fn().mockReturnThis() })
  evaluateRehearsal.mockReturnValue(new Promise(() => {}))
  const pending = postHandler(evaluateSolo, 'report', { cancelOnDisconnect: true })({
    method: 'POST', url: '/api/evaluate', body: { config: { rehearsal: {} } }
  }, response)
  await vi.advanceTimersByTimeAsync(24_999)
  expect(response.json).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await pending
  expect(response.status).toHaveBeenCalledWith(504)
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'evaluation_timeout' }))
  expect(response.listenerCount('close')).toBe(0)
})

it('settles dispatched managed work once and prevents late provider fallback', async () => {
  vi.useFakeTimers()
  vi.stubEnv('VERCEL', '')
  vi.stubEnv('GROQ_API_KEY', 'synthetic-test-key')
  const dispatched = Promise.withResolvers()
  const upstream = Promise.withResolvers()
  vi.stubGlobal('fetch', vi.fn(async (_, opts) => { dispatched.resolve(opts.signal); return upstream.promise }))
  evaluateRehearsal.mockImplementation(({ completeJSON, signal }) => completeJSON({
    provider: 'groq', signal, messages: [{ role: 'user', content: 'Synthetic design' }]
  }))
  const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
  const consume = vi.fn(), release = vi.fn()
  registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
  const handler = app.post.mock.calls.find(([path]) => path === '/api/evaluate').at(-1)
  const response = Object.assign(new EventEmitter(), { json: vi.fn(), status: vi.fn().mockReturnThis() })
  const request = { body: { config: { rehearsal: {}, rehearsalStep: true } } }
  const pending = withManagedTextRouting(['groq'], () => handler(request, response), 3, 3)
  const signal = await dispatched.promise
  await vi.advanceTimersByTimeAsync(55_000)
  await pending
  expect(signal.aborted).toBe(true)
  expect(response.status).toHaveBeenCalledWith(504)
  expect(consume).toHaveBeenCalledExactlyOnceWith(request, '/api/evaluate')
  expect(release).not.toHaveBeenCalled()
  upstream.resolve(Response.json({ choices: [{ message: { content: 'malformed JSON' } }] }))
  await vi.advanceTimersByTimeAsync(0)
  expect(fetch).toHaveBeenCalledOnce()
  expect(response.json).toHaveBeenCalledTimes(1)
})
