import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { postHandler } from '../_handler.js'
import evaluateHandler from '../evaluate.js'
import { publicProxyDisabled } from './publicProxyGuard.js'
afterEach(() => vi.unstubAllEnvs())
function response() { return { status: vi.fn().mockReturnThis(), json: vi.fn() } }
describe('standalone public proxy opt-in', () => {
  it('does not block local execution', () => {
    vi.stubEnv('VERCEL', ''); vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '')
    const res = response(); expect(publicProxyDisabled(res)).toBe(false); expect(res.status).not.toHaveBeenCalled()
  })
  it('blocks deployed proxies unless exact opt-in is supplied', () => {
    vi.stubEnv('VERCEL', '1'); vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', 'true')
    const res = response(); expect(publicProxyDisabled(res)).toBe(true); expect(res.status).toHaveBeenCalledWith(403)
  })
  it('permits explicit private-testing opt-in', () => {
    vi.stubEnv('VERCEL', '1'); vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
    expect(publicProxyDisabled(response())).toBe(false)
  })
})

it.each([
  ['comparison', { config: { rehearsal: {} } }],
  ['clarification', { config: { rehearsalClarification: {} } }],
])('refuses unmetered staged-grading %s on the opt-in serverless route', async (_stage, body) => {
  vi.stubEnv('VERCEL', '1')
  vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
  const res = Object.assign(new EventEmitter(), response())
  await evaluateHandler({ method: 'POST', url: '/api/evaluate', body }, res)
  expect(res.status).toHaveBeenCalledWith(403)
  expect(res.json).toHaveBeenCalledWith({
    error: 'Staged grading requires authenticated server-owned quota metering.',
    code: 'staged_grading_requires_managed_metering',
  })
})

it('cancels serverless screen analysis when the response closes', async () => {
  vi.stubEnv('VERCEL', '1')
  vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
  const res = Object.assign(new EventEmitter(), response())
  let finishAnalysis
  const analyze = vi.fn(() => new Promise(resolve => { finishAnalysis = resolve }))
  const handle = postHandler(analyze, 'analysis', { cancelOnDisconnect: true })
  const pending = handle({ method: 'POST', url: '/api/analyze-screen', body: {} }, res)
  const { signal } = analyze.mock.calls[0][0]
  res.emit('close')
  finishAnalysis({ contentType: 'diagram' })
  await pending
  expect(signal?.aborted).toBe(true)
  expect(res.json).not.toHaveBeenCalled()
  expect(res.listenerCount('close')).toBe(0)
})

it('preserves the screenshot error code and retry delay on the opted-in serverless route', async () => {
  vi.stubEnv('VERCEL', '1')
  vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
  const res = Object.assign(new EventEmitter(), response(), { setHeader: vi.fn() })
  const analyze = async () => {
    throw Object.assign(new Error('Vision provider rate-limited'), {
      status: 429, code: 'VISION_RATE_LIMITED', retryAfterMs: 1250,
    })
  }
  const handle = postHandler(analyze, 'analysis', { cancelOnDisconnect: true })
  await handle({ method: 'POST', url: '/api/analyze-screen', body: {} }, res)
  expect(res.status).toHaveBeenCalledWith(429)
  expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '2')
  expect(res.json).toHaveBeenCalledWith({
    error: 'Vision provider rate-limited', code: 'VISION_RATE_LIMITED', retryAfterMs: 1250,
  })
})
