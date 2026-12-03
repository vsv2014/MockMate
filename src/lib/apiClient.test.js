import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./aiMode', () => ({ isManaged: vi.fn(() => false) }))

import { clearToken, getToken, setToken, setUnauthorizedHandler } from '../auth/api'
import { isManaged } from './aiMode'
import { apiFetch } from './apiClient.js'
import { flushDiagnostics } from './diagnostics.js'

describe('apiFetch timeoutMs', () => {
  beforeEach(() => {
    isManaged.mockReturnValue(false)
    vi.stubGlobal('fetch', vi.fn())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('aborts when timeoutMs elapses', async () => {
    vi.useFakeTimers()
    fetch.mockImplementation((_url, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('Aborted')
        err.name = 'AbortError'
        reject(err)
      })
    }))

    const p = apiFetch('/api/interview', { method: 'POST', timeoutMs: 1000 })
    const assertion = expect(p).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
  })

  it('keeps key checks local even when Managed AI is selected', async () => {
    isManaged.mockReturnValue(true)
    fetch.mockResolvedValue({ ok: true })
    await apiFetch('/api/providers', { localOnly: true })
    expect(fetch.mock.calls[0][0]).toBe('/api/providers')
    expect(fetch.mock.calls[0][1].localOnly).toBeUndefined()
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined()
  })

  it('passes through without timeout when timeoutMs unset', async () => {
    fetch.mockResolvedValue({ ok: true })
    await apiFetch('/api/x', { method: 'GET' })
    expect(fetch).toHaveBeenCalledOnce()
    const opts = fetch.mock.calls[0][1]
    expect(opts.signal).toBeUndefined()
  })

  it('still cancels response-body work when the caller aborts after headers arrive', async () => {
    const controller = new AbortController()
    fetch.mockImplementation(async (_url, { signal }) => new Response(new ReadableStream({
      start(body) {
        body.enqueue(new TextEncoder().encode('{"report":'))
        signal.addEventListener('abort', () => body.error(signal.reason), { once: true })
      },
    })))
    const response = await apiFetch('/api/evaluate', { timeoutMs: 45000, signal: controller.signal })
    const requestSignal = fetch.mock.calls[0][1].signal
    expect(requestSignal.aborted).toBe(false)
    controller.abort()
    expect(requestSignal.aborted).toBe(true)
    await expect(response.json()).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('preserves an already aborted caller signal when a timeout is requested', async () => {
    const controller = new AbortController()
    controller.abort()
    fetch.mockImplementation(async (_url, { signal }) => signal.throwIfAborted())
    await expect(apiFetch('/api/evaluate', { timeoutMs: 45000, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
  })

  it('keeps an in-flight response attributed to the initiating account after a switch', async () => {
    let scope = 'account-a'
    const appendDiagnostics = vi.fn(async () => {})
    vi.stubGlobal('sessionStorage', { getItem: () => scope })
    vi.stubGlobal('window', { electronAPI: { appendDiagnostics } })
    const reply = Promise.withResolvers()
    fetch.mockReturnValueOnce(reply.promise)
    const request = apiFetch('/api/providers', { diagnosticRequestId: 'api_scope_switch' })
    scope = 'account-b'
    reply.resolve(Response.json({ providers: [] }))
    await request
    await flushDiagnostics()
    const stages = appendDiagnostics.mock.calls.flatMap(([rows]) => rows).filter(row => row.requestId === 'api_scope_switch')
    expect(stages.map(row => [row.event, row.accountScope])).toEqual([
      ['request_started', 'account-a'], ['request_completed', 'account-a'],
    ])
  })
})

describe('Managed API account authorization', () => {
  const unauthorized = vi.fn()

  beforeEach(async () => {
    isManaged.mockReturnValue(true)
    vi.stubGlobal('fetch', vi.fn())
    await setToken('session-a')
    unauthorized.mockClear()
    setUnauthorizedHandler(unauthorized)
  })

  afterEach(async () => {
    await clearToken()
    setUnauthorizedHandler(null)
    vi.unstubAllGlobals()
  })

  it('preserves a healthy account when the vision provider returns 401', async () => {
    const providerError = { error: 'Vision provider rejected its credential', code: 'VISION_AUTH' }
    fetch.mockResolvedValueOnce(Response.json(providerError, { status: 401 }))
    fetch.mockResolvedValueOnce(Response.json({ user: { id: 'account-a' } }))

    const result = await apiFetch('/api/analyze-screen', { method: 'POST' })

    expect(await result.json()).toEqual(providerError)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(await getToken()).toBe('session-a')
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('ignores an old 401 after the account switches and never verifies with the new bearer', async () => {
    const started = Promise.withResolvers()
    const reply = Promise.withResolvers()
    fetch.mockImplementationOnce((_url, opts) => {
      started.resolve(opts.headers.Authorization)
      return reply.promise
    })

    const request = apiFetch('/api/providers')
    expect(await started.promise).toBe('Bearer session-a')
    await setToken('session-b')
    reply.resolve(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))

    expect((await request).status).toBe(401)
    expect(await getToken()).toBe('session-b')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('clears the current bearer when the account endpoint confirms it is expired', async () => {
    fetch.mockResolvedValueOnce(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    fetch.mockResolvedValueOnce(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))

    expect((await apiFetch('/api/providers')).status).toBe(401)

    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledOnce())
    expect(await getToken()).toBeNull()
    expect(fetch).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/auth\/me$/), expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer session-a' }),
    }))
  })

  it('ignores a pending account verification that becomes stale before it responds', async () => {
    const checking = Promise.withResolvers()
    const reply = Promise.withResolvers()
    fetch.mockResolvedValueOnce(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    fetch.mockImplementationOnce((_url, opts) => {
      checking.resolve(opts.headers.Authorization)
      return reply.promise
    })

    expect((await apiFetch('/api/providers')).status).toBe(401)
    expect(await checking.promise).toBe('Bearer session-a')
    await setToken('session-b')
    reply.resolve(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    await new Promise(resolve => setImmediate(resolve))

    expect(await getToken()).toBe('session-b')
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('shares one verification between concurrent 401s and still honors an uncancelled requester', async () => {
    const first = new AbortController()
    const second = new AbortController()
    const reply = Promise.withResolvers()
    const verificationPaths = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('/auth/me'))
    fetch.mockImplementation(url => String(url).endsWith('/auth/me')
      ? reply.promise
      : Promise.resolve(Response.json({ error: 'AI request unauthorized' }, { status: 401 })))

    const responses = await Promise.all([
      apiFetch('/api/hint', { signal: first.signal }),
      apiFetch('/api/evaluate', { signal: second.signal }),
    ])
    expect(responses.map(response => response.status)).toEqual([401, 401])
    first.abort()
    reply.resolve(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    await vi.waitFor(() => expect(unauthorized).toHaveBeenCalledOnce())

    expect(verificationPaths()).toHaveLength(1)
    expect(await getToken()).toBeNull()
  })

  it('does not act on a shared verification after all its requesters cancel', async () => {
    const cancelled = new AbortController()
    const reply = Promise.withResolvers()
    fetch.mockResolvedValueOnce(Response.json({ error: 'AI request unauthorized' }, { status: 401 }))
      .mockResolvedValueOnce(reply.promise)

    await apiFetch('/api/evaluate', { signal: cancelled.signal })
    cancelled.abort()
    reply.resolve(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    await new Promise(resolve => setImmediate(resolve))

    expect(await getToken()).toBe('session-a')
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('verifies a new bearer separately while an older credential check is pending', async () => {
    const oldProbe = Promise.withResolvers()
    const newProbe = Promise.withResolvers()
    const probeBearers = []
    fetch.mockImplementation((url, opts) => {
      if (!String(url).endsWith('/auth/me')) return Promise.resolve(Response.json({}, { status: 401 }))
      probeBearers.push(opts.headers.Authorization)
      return opts.headers.Authorization === 'Bearer session-a' ? oldProbe.promise : newProbe.promise
    })

    await apiFetch('/api/providers')
    await setToken('session-b')
    await apiFetch('/api/providers')
    newProbe.resolve(Response.json({ user: { id: 'account-b' } }))
    oldProbe.resolve(Response.json({ error: 'Invalid or expired token' }, { status: 401 }))
    await new Promise(resolve => setImmediate(resolve))

    expect(probeBearers).toEqual(['Bearer session-a', 'Bearer session-b'])
    expect(await getToken()).toBe('session-b')
    expect(unauthorized).not.toHaveBeenCalled()
  })
})
