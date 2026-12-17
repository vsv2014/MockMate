import { describe, it, expect, vi } from 'vitest'
import express from 'express'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import path from 'path'
import { registerApiRoutes, API_ROUTE_CONTRACT, LOCAL_ONLY_API_ROUTE_CONTRACT, isProviderFailureError } from './apiRoutes.js'
import { withManagedTextRouting } from './traceContext.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function registeredRoutes(app) {
  const out = []
  for (const layer of app.router?.stack || app._router?.stack || []) {
    if (!layer.route) continue
    const methods = Object.keys(layer.route.methods).filter(m => layer.route.methods[m])
    for (const method of methods) out.push({ method: method.toUpperCase(), path: layer.route.path })
  }
  return out
}

describe('API route contract', () => {
  it('registerApiRoutes mounts every contracted route', () => {
    const app = express()
    registerApiRoutes(app)
    const routes = registeredRoutes(app)
    for (const expected of API_ROUTE_CONTRACT) {
      const found = routes.some(r => r.method === expected.method && r.path === expected.path)
      expect(found, `${expected.method} ${expected.path}`).toBe(true)
    }
  })

  it('includes GET /api/models (BYOK model picker)', () => {
    expect(API_ROUTE_CONTRACT.some(r => r.method === 'GET' && r.path === '/api/models')).toBe(true)
  })

  it('adds Managed routing status only through the existing authenticated provider metadata route', () => {
    const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
    const auth = vi.fn()
    const authLight = vi.fn()
    const describeManagedTextRouting = vi.fn(() => ({ live: 'unavailable', solo: 'configured' }))
    registerApiRoutes(app, { auth, authLight, describeManagedTextRouting })
    const [, guard, handler] = app.get.mock.calls.find(([route]) => route === '/api/providers')
    expect(guard).toBe(authLight)
    expect(describeManagedTextRouting).not.toHaveBeenCalled()

    const response = { json: vi.fn() }
    handler({}, response)
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      providers: expect.any(Array), routing: expect.any(Object),
      managedTextRouting: { live: 'unavailable', solo: 'configured' },
    }))

    app.get.mockClear()
    registerApiRoutes(app)
    const [, localHandler] = app.get.mock.calls.find(([route]) => route === '/api/providers')
    localHandler({}, response)
    expect(response.json.mock.lastCall[0]).not.toHaveProperty('managedTextRouting')
  })

  it('mounts the provider spend-test route only when a local server explicitly enables it', () => {
    const hostedApp = express()
    registerApiRoutes(hostedApp)
    expect(registeredRoutes(hostedApp)).not.toContainEqual(LOCAL_ONLY_API_ROUTE_CONTRACT[0])

    const localApp = express()
    registerApiRoutes(localApp, { enableLocalProviderTest: true })
    for (const expected of LOCAL_ONLY_API_ROUTE_CONTRACT) {
      expect(registeredRoutes(localApp)).toContainEqual(expected)
    }

    const backendSource = readFileSync(path.join(__dirname, '..', '..', 'backend', 'server.js'), 'utf8')
    expect(backendSource).not.toMatch(/enableLocalProviderTest\s*:\s*true/)
  })

  it('local server.js uses registerApiRoutes (no divergent inline copy)', () => {
    const serverPath = path.join(__dirname, '..', '..', 'server.js')
    const src = readFileSync(serverPath, 'utf8')
    expect(src).toMatch(/registerApiRoutes\s*\(/)
    expect(src).toMatch(/enableLocalProviderTest:\s*true/)
    expect(src).not.toMatch(/app\.get\(['"]\/api\/providers['"]/)
    expect(src).toMatch(/from ['"]\.\/api\/_lib\/apiRoutes\.js['"]/)
  })

  it.each(['output_truncated','code_missing','code_unfinished','evaluation_timeout'])('does not classify application/quality issue %s as provider availability failure', code => {
    expect(isProviderFailureError(Object.assign(new Error(code),{code,status:502}))).toBe(false)
  })

  it('isProviderFailureError ignores client disconnects/aborts and 400 validation errors while counting real provider errors', () => {
    const ac = new AbortController()
    ac.abort()
    expect(isProviderFailureError(new Error('any'), { signal: ac.signal })).toBe(false)
    expect(isProviderFailureError(new Error('closed'), { closed: true })).toBe(false)
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' })
    expect(isProviderFailureError(abortErr)).toBe(false)
    const validationErr = Object.assign(new Error('No screenshot'), { status: 400, code: 'SCREEN_EMPTY' })
    expect(isProviderFailureError(validationErr)).toBe(false)

    const rateErr = Object.assign(new Error('Rate limit'), { status: 429 })
    expect(isProviderFailureError(rateErr)).toBe(true)
    const upstreamErr = Object.assign(new Error('Provider 503'), { status: 503 })
    expect(isProviderFailureError(upstreamErr)).toBe(true)
  })
})

describe('guarded provider route and quota boundaries', () => {
  function guardedPost(options = {}, path = '/api/evaluate') {
    const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
    registerApiRoutes(app, options)
    const [, ...handlers] = app.post.mock.calls.find(([route]) => route === path)
    const response = Object.assign(new EventEmitter(), {
      setHeader: vi.fn(), json: vi.fn(), status: vi.fn().mockReturnThis(),
      flushHeaders: vi.fn(), write: vi.fn(), end: vi.fn(),
    })
    const body = { transcript: [{ role: 'candidate', text: 'Synthetic evaluation answer.' }] }
    return { handler: handlers.at(-1), handlers, response, body }
  }

  function visionFixture(fetch) {
    vi.stubEnv('GEMINI_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', '')
    vi.stubEnv('GROQ_VISION_MODEL', '')
    vi.stubEnv('VISION_API_KEY', 'synthetic-vision-fixture')
    vi.stubEnv('VISION_MODEL', 'synthetic-vision')
    vi.stubEnv('VISION_BASE_URL', 'https://vision.stub.invalid/v1')
    vi.stubGlobal('fetch', fetch)
  }

  const screenRoute = '/api/analyze-screen'
  const imageBase64 = 'c3ludGhldGljLWltYWdl'

  it.each([
    ['/api/evaluate', 'destroyed'],
    ['/api/evaluate', 'writableEnded'],
    ['/api/hint-stream', 'destroyed'],
    ['/api/hint-stream', 'writableEnded'],
    [screenRoute, 'destroyed'],
    [screenRoute, 'writableEnded'],
  ])('releases the reservation without dispatch or writes when %s starts with %s', async (path, closedProperty) => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-disconnect-fixture')
    const fetch = vi.fn(async (_url, options) => {
      if (!JSON.parse(options.body).stream) {
        return Response.json({ choices: [{ message: { content: '{"overallScore":60}' }, finish_reason: 'stop' }] })
      }
      return new Response('data: {"choices":[{"delta":{"content":"Use a queue to buffer work."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    })
    if (path === screenRoute) visionFixture(fetch)
    else vi.stubGlobal('fetch', fetch)
    const releaseGuard = Promise.withResolvers()
    const auth = async (req, _res, next) => {
      await releaseGuard.promise
      req._llmReserved = true
      return withManagedTextRouting(['groq'], next)
    }
    const consume = vi.fn(), release = vi.fn()
    const { handlers, response, body } = guardedPost({ auth, onLlm: consume, onLlmFailure: release }, path)
    const [guard, handler] = handlers
    const request = { body: { ...body, imageBase64, question: 'How does a queue work?', autoSkip: false } }
    try {
      const pending = guard(request, response, () => handler(request, response))
      response[closedProperty] = true
      response.emit('close')
      releaseGuard.resolve()
      await pending

      expect(fetch).not.toHaveBeenCalled()
      expect(consume).not.toHaveBeenCalled()
      expect(release).toHaveBeenCalledExactlyOnceWith(request, path)
      for (const write of [response.setHeader, response.flushHeaders, response.write, response.end, response.json, response.status]) {
        expect(write).not.toHaveBeenCalled()
      }
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('settles a Managed screen provider failure without changing the normalized error', async () => {
    const fetch = vi.fn(async () => Response.json({ error: { message: 'Synthetic provider credential error' } }, { status: 401 }))
    visionFixture(fetch)
    const consume = vi.fn(), release = vi.fn()
    const { handler, response } = guardedPost({ onLlm: consume, onLlmFailure: release }, screenRoute)
    const request = { body: { imageBase64 }, _llmReserved: true }
    try {
      await withManagedTextRouting(null, () => handler(request, response))
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(consume).toHaveBeenCalledExactlyOnceWith(request, screenRoute)
      expect(release).not.toHaveBeenCalled()
      expect(response.status).toHaveBeenCalledWith(401)
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VISION_AUTH' }))
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('settles Managed screen requests independently when one disconnects during inference', async () => {
    const dispatched = Promise.withResolvers()
    const fetch = vi.fn(async (_url, options) => {
      dispatched.resolve(options.signal)
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
    })
    visionFixture(fetch)
    const consume = vi.fn(), release = vi.fn()
    const opts = { onLlm: consume, onLlmFailure: release }
    const running = guardedPost(opts, screenRoute)
    const invalid = guardedPost(opts, screenRoute)
    const request = { body: { imageBase64 }, _llmReserved: true }
    const emptyRequest = { body: {}, _llmReserved: true }
    try {
      const pending = withManagedTextRouting(null, () => running.handler(request, running.response))
      const signal = await dispatched.promise
      await withManagedTextRouting(null, () => invalid.handler(emptyRequest, invalid.response))
      running.response.destroyed = true
      running.response.emit('close')
      await pending

      expect(signal.aborted).toBe(true)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(consume).toHaveBeenCalledExactlyOnceWith(request, screenRoute)
      expect(release).toHaveBeenCalledExactlyOnceWith(emptyRequest, screenRoute)
      expect(running.response.json).not.toHaveBeenCalled()
      expect(invalid.response.status).toHaveBeenCalledWith(400)
      expect(invalid.response.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'SCREEN_EMPTY' }))
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it.each([
    ['truncated response', 'length', 'output_truncated'],
    ['successful response', 'stop', null],
  ])('consumes the Managed reservation after a provider receives the evaluation (%s)', async (_, finishReason, code) => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-evaluation-fixture')
    const fetch = vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"overallScore":60}' }, finish_reason: finishReason }],
    }))
    vi.stubGlobal('fetch', fetch)
    const consume = vi.fn(), release = vi.fn()
    const { handler, response, body } = guardedPost({ onLlm: consume, onLlmFailure: release })
    const request = { body, _llmReserved: true }
    try {
      await withManagedTextRouting(['groq'], () => handler(request, response))
      expect(fetch).toHaveBeenCalledOnce()
      expect(consume).toHaveBeenCalledWith(request, '/api/evaluate')
      expect(release).not.toHaveBeenCalled()
      expect(response.json).toHaveBeenCalledWith(code ? expect.objectContaining({ code })
        : expect.objectContaining({ report: expect.objectContaining({ overallScore: 60 }) }))
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('releases the Managed reservation when no provider is dispatched', async () => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-evaluation-fixture')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const consume = vi.fn(), release = vi.fn()
    const { handler, response, body } = guardedPost({ onLlm: consume, onLlmFailure: release })
    const request = { body, _llmReserved: true }
    try {
      await withManagedTextRouting([], () => handler(request, response))
      expect(fetch).not.toHaveBeenCalled()
      expect(consume).not.toHaveBeenCalled()
      expect(release).toHaveBeenCalledWith(request, '/api/evaluate')
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'managed_route_unavailable' }))
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it.each([
    ['model skip', 'How does a queue work?', 1],
    ['local logistical skip', 'Can you hear me?', 0],
  ])('settles a Managed hint reservation by actual dispatch and keeps the skip event (%s)', async (_, question, dispatchCount) => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-skip-fixture')
    const fetch = vi.fn(async () => new Response(
      'data: {"choices":[{"delta":{"content":"[SKIP]"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    ))
    vi.stubGlobal('fetch', fetch)
    const consume = vi.fn(), release = vi.fn()
    const route = '/api/hint-stream'
    const { handler, response } = guardedPost({ onLlm: consume, onLlmFailure: release }, route)
    const request = { body: { question }, _llmReserved: true }
    try {
      await withManagedTextRouting(['groq'], () => handler(request, response))
      expect(fetch).toHaveBeenCalledTimes(dispatchCount)
      expect(dispatchCount ? consume : release).toHaveBeenCalledExactlyOnceWith(request, route)
      expect(dispatchCount ? release : consume).not.toHaveBeenCalled()
      expect(response.write).toHaveBeenCalledWith('event: skip\ndata: {}\n\n')
      expect(response.end).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('settles a Managed evaluation once if rendering the response fails after provider completion', async () => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-evaluation-fixture')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"overallScore":60}' }, finish_reason: 'stop' }],
    })))
    const consume = vi.fn(), release = vi.fn()
    const { handler, response, body } = guardedPost({ onLlm: consume, onLlmFailure: release })
    response.json.mockImplementationOnce(() => { throw new Error('Synthetic response failure') })
    try {
      await withManagedTextRouting(['groq'], () => handler({ body, _llmReserved: true }, response))
      expect(consume).toHaveBeenCalledOnce()
      expect(release).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('keeps an explicitly selected BYOK evaluation on its own credential after a provider failure', async () => {
    vi.stubEnv('GROQ_API_KEY', 'synthetic-selected-fixture')
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-fallback-fixture')
    const fetch = vi.fn(async url => new URL(url).hostname === 'api.groq.com'
      ? Response.json({ error: { message: 'Temporary rate limit' } }, { status: 429 })
      : Response.json({ choices: [{ message: { content: '{"overallScore":60}' }, finish_reason: 'stop' }] }))
    vi.stubGlobal('fetch', fetch)
    const { handler, response, body } = guardedPost()
    try {
      await handler({ body: { ...body, provider: 'groq', primaryOnly: true } }, response)
      expect(fetch.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(['api.groq.com'])
      expect(response.status).toHaveBeenCalledWith(429)
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })
})
