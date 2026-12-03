import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { registerApiRoutes } from '../api/_lib/apiRoutes.js'
import { _resetVisionStateForTests } from '../api/_lib/visionPolicy.js'
import diagnostics from '../electron/diagnostics.cjs'
import { apiFetch } from '../src/lib/apiClient.js'
import { flushDiagnostics } from '../src/lib/diagnostics.js'
import { createRendererExecutionTrace, executionErrorFields } from '../src/lib/rendererExecutionTrace.js'
import { makeReplayInput, SCREEN_RATE_REPLAY } from '../shared/operationsReplay.js'

const { id: caseId, route, model } = SCREEN_RATE_REPLAY
const providerUrl = 'https://operations-replay.invalid/v1'
const accountScope = 'operations-replay-account'
const imageBase64 = readFileSync(new URL('./models/screenshot.png', import.meta.url)).toString('base64')

function screenReplay() {
  const app = { use: vi.fn(), get: vi.fn(), post: vi.fn() }
  registerApiRoutes(app, { enableLifecycleDiagnostics: true })
  const [, trace] = app.use.mock.calls.find(([path]) => path === '/api')
  const [, handle] = app.post.mock.calls.find(([path]) => path === route)

  return async options => {
    const headers = new Headers()
    const req = { body: JSON.parse(options.body), headers: Object.fromEntries(new Headers(options.headers)) }
    let body = null
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      status(code) { this.statusCode = code; return this },
      setHeader(name, value) { headers.set(name, value) },
      json(value) { body = value; this.writableFinished = true; this.emit('finish') },
    })
    await trace(req, res, () => handle(req, res))
    return Response.json(body, { status: res.statusCode, headers })
  }
}

afterEach(() => {
  _resetVisionStateForTests()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// Fixture version 1. The OpenAI SDK receives synthetic responses through its fetch boundary.
it(caseId, async ({ onTestFinished }) => {
  const directory = mkdtempSync(join(tmpdir(), 'mockmate-operations-screen-'))
  const store = new diagnostics.DiagnosticStore({ userData: directory, appVersion: 'fixture', platform: process.platform, arch: process.arch })
  const sendDescriptor = Object.getOwnPropertyDescriptor(process, 'send')
  const originalSend = process.send
  Object.defineProperty(process, 'send', { configurable: true, writable: true, value(message, ...args) {
    if (message?.type !== 'diagnostic') return originalSend?.call(this, message, ...args)
    store.ingest(message.row)
    return true
  } })
  onTestFinished(async () => {
    if (sendDescriptor) Object.defineProperty(process, 'send', sendDescriptor)
    else delete process.send
    try { await store.close() }
    finally { rmSync(directory, { recursive: true, force: true }) }
  })
  vi.stubGlobal('sessionStorage', { getItem: () => accountScope })
  vi.stubGlobal('window', { electronAPI: { appendDiagnostics: rows => store.ingest(rows) } })

  for (const name of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'GROQ_VISION_MODEL', 'MOCKMATE_MANAGED', 'MOCKMATE_HOSTED', 'MOCKMATE_DEBUG_VISION']) {
    vi.stubEnv(name, '')
  }
  vi.stubEnv('VISION_API_KEY', 'synthetic-operations-replay-key')
  vi.stubEnv('VISION_BASE_URL', providerUrl)
  vi.stubEnv('VISION_MODEL', model)
  const provider = vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ contentType: 'other', detectedText: 'Synthetic response after cooldown' }) } }],
  })).mockResolvedValueOnce(Response.json({ error: { message: 'Synthetic capacity limit' } }, {
    status: 429, headers: { 'Retry-After': '137' },
  }))
  const dispatch = screenReplay()
  vi.stubGlobal('fetch', async (url, options) => {
    if (url !== route) return provider(url, options)
    flushDiagnostics()
    return dispatch(options)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.UTC(2026, 0, 1)
  vi.setSystemTime(start)
  const screen = async requestId => {
    const trace = createRendererExecutionTrace('screen', { requestId }, { accountScope })
    trace.emit('analysis_started')
    const response = await apiFetch(route, { method: 'POST', localOnly: true, diagnosticRequestId: requestId,
      body: JSON.stringify({ imageBase64, mime: 'image/png' }) })
    const body = await response.json()
    trace.finish(response.ok ? 'analysis_completed' : 'analysis_failed', executionErrorFields({
      code: body?.code, status: response.status, retryAfterMs: body?.retryAfterMs,
    }, response.headers), response.ok ? 'info' : 'error')
    return { status: response.status, headers: response.headers, body }
  }

  const requestId = 'scr_replay1_first'
  const limited = await screen(requestId)
  expect(limited.status).toBe(429)
  expect(limited.headers.get('Retry-After')).toBe('137')
  expect(limited.body).toMatchObject({ code: 'VISION_RATE_LIMITED', retryAfterMs: 137_000 })
  expect(provider).toHaveBeenCalledTimes(1)
  const [url, options] = provider.mock.calls[0]
  expect(String(url)).toBe(`${providerUrl}/chat/completions`)
  expect(JSON.parse(options.body)).toMatchObject({ model })

  vi.setSystemTime(start + 2_000)
  const beforeReset = await screen('operations-screen-cooldown')
  expect(beforeReset.status).toBe(429)
  expect(beforeReset.headers.get('Retry-After')).toBe('135')
  expect(beforeReset.body).toMatchObject({ code: 'VISION_RATE_LIMITED', retryAfterMs: 135_000 })
  expect(provider).toHaveBeenCalledTimes(1)

  vi.setSystemTime(start + 137_000)
  const recovered = await screen('operations-screen-recovered')
  expect(recovered.status).toBe(200)
  expect(recovered.headers.has('Retry-After')).toBe(false)
  expect(recovered.body).toMatchObject({ analysis: { detectedText: 'Synthetic response after cooldown' } })
  expect(provider).toHaveBeenCalledTimes(2)

  flushDiagnostics()
  const operations = await store.readOperations(accountScope)
  const failure = operations.requests.find(request => request.requestId === requestId)
  expect(failure).toMatchObject({ route, mode: 'byok', status: 'failed',
    httpStatus: 429, code: 'VISION_RATE_LIMITED', retryAfterMs: 137_000, providerAttempts: 1 })
  expect(makeReplayInput(failure)?.trace).toEqual({ requestId, mode: 'byok', httpStatus: 429,
    code: 'VISION_RATE_LIMITED', retryAfterMs: 137_000 })
  expect(failure.stages).toEqual(expect.arrayContaining([
    expect.objectContaining({ component: 'api', event: 'request_started' }),
    expect.objectContaining({ component: 'service', event: 'request_received' }),
    expect.objectContaining({ component: 'service', event: 'response_finished', status: 429 }),
    expect.objectContaining({ component: 'api', event: 'request_completed', status: 429 }),
    expect.objectContaining({ component: 'screen', event: 'analysis_failed', status: 429, retryAfterMs: 137_000 }),
  ]))
  expect(failure.stages.find(stage => stage.event === 'response_finished')?.ts).toBe(new Date(start).toISOString())
  const attempts = failure.stages.filter(stage => stage.component === 'llm')
  expect(attempts).toMatchObject([
    { event: 'attempt_started', provider: 'custom_vision', attemptId: expect.any(String) },
    { event: 'attempt_failed', provider: 'custom_vision', status: 429, attemptId: attempts[0]?.attemptId },
  ])
  const otherAccount = await store.readOperations('operations-replay-other-account')
  expect(otherAccount).toMatchObject({ requests: [], modules: [], usage: [] })
})
