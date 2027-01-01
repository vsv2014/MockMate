import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, httpError } from './errors.js'
import { cancelResponse, fetchWithDeadline, readLimitedResponseBytes, releaseResponse, readBoundedJSON } from './httpCore.js'
import { createStalledResponse } from '../../scripts/test-utils/stalledResponse.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('bounded HTTP body consumption', () => {
  it('preserves exact bytes at the cap and releases the response deadline', async () => {
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/jobs', {
      fetchImpl: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0xf0, 0x9f]))
          controller.enqueue(new Uint8Array([0x91, 0x8b]))
          controller.close()
        },
      })),
      timeoutMs: 1000, clearTimeoutFn,
    })
    const data = await readLimitedResponseBytes(response, 4)
    expect([...data]).toEqual([0xf0, 0x9f, 0x91, 0x8b])
    expect(new TextDecoder().decode(data)).toBe('👋')
    expect(clearTimeoutFn).toHaveBeenCalledOnce()
    expect(response.body.locked).toBe(false)
  })

  it('rejects a stalled read promptly on abort even when cancellation does not settle', async () => {
    const abort = new AbortController()
    const cancel = vi.fn(() => new Promise(() => {}))
    const response = new Response(new ReadableStream({ start() {}, cancel }))
    const read = readLimitedResponseBytes(response, 32, { signal: abort.signal })
    const outcome = expect(read).rejects.toMatchObject({ name: 'AbortError' })
    abort.abort()
    await outcome
    expect(cancel).toHaveBeenCalledOnce()
    expect(response.body.locked).toBe(false)
  })
})

describe('shared HTTP errors', () => {
  it('preserves status, code, field/errors and retry metadata', () => {
    const error = httpError(429, {
      error: 'Slow down', code: 'rate_limit', field: 'account',
      errors: { account: 'Slow down' }, retryAfterMs: 1500,
    }, new Headers())
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 429, code: 'rate_limit', field: 'account',
      errors: { account: 'Slow down' }, retryAfterMs: 1500,
    })
  })
})

describe('response-lifetime fetch deadlines', () => {
  it('bounds connection/headers independently when the body timeout is disabled', async () => {
    vi.useFakeTimers()
    let requestSignal
    let rejectFetch
    const fetchImpl = vi.fn((_url, options) => {
      requestSignal = options.signal
      return new Promise((_resolve, reject) => {
        rejectFetch = reject
        options.signal.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        }, { once: true })
      })
    })
    const pending = fetchWithDeadline('https://mockmate.test/api/hint-stream', {
      fetchImpl, timeoutMs: 0, headerTimeoutMs: 1000,
      signal: new AbortController().signal,
    })
    const observed = pending.then(() => null, error => error)
    try {
      await vi.advanceTimersByTimeAsync(1000)
      expect(requestSignal.aborted).toBe(true)
      expect(await observed).toMatchObject({ name: 'AbortError' })
      expect(fetchImpl.mock.calls[0][1]).not.toHaveProperty('headerTimeoutMs')
    } finally {
      rejectFetch?.(Object.assign(new Error('cleanup'), { name: 'AbortError' }))
      await observed
    }
  })

  it('releases only the header deadline after headers when timeoutMs is zero', async () => {
    vi.useFakeTimers()
    let requestSignal
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/api/hint-stream', {
      fetchImpl: async (_url, options) => {
        requestSignal = options.signal
        return new Response(new ReadableStream({ start() {} }))
      },
      timeoutMs: 0,
      headerTimeoutMs: 1000,
      signal: new AbortController().signal,
      clearTimeoutFn,
    })
    expect(clearTimeoutFn).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(requestSignal.aborted).toBe(false)
    releaseResponse(response)
  })

  it('aborts a stalled body after response headers arrive', async () => {
    vi.useFakeTimers()
    let requestSignal
    const fetchImpl = vi.fn(async (_url, options) => {
      requestSignal = options.signal
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'))
          requestSignal.addEventListener('abort', () => controller.error(requestSignal.reason), { once: true })
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    const response = await fetchWithDeadline('https://mockmate.test/auth/me', {
      fetchImpl, timeoutMs: 1000,
    })
    expect(requestSignal.aborted).toBe(false)
    const body = response.json()
    const assertion = expect(body).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
    expect(requestSignal.aborted).toBe(true)
  })

  it('releases the deadline after ordinary JSON consumption', async () => {
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/auth/me', {
      fetchImpl: async () => Response.json({ ok: true }),
      timeoutMs: 1000,
      clearTimeoutFn,
    })
    await expect(response.json()).resolves.toEqual({ ok: true })
    expect(clearTimeoutFn).toHaveBeenCalled()
  })

  it('keeps direct body readers covered and releases on EOF', async () => {
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/stream', {
      fetchImpl: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: done\n\n'))
          controller.close()
        },
      })),
      timeoutMs: 1000,
      clearTimeoutFn,
    })
    const reader = response.body.getReader()
    expect((await reader.read()).done).toBe(false)
    expect((await reader.read()).done).toBe(true)
    expect(clearTimeoutFn).toHaveBeenCalled()
  })

  it('preserves caller cancellation and does not forward transport-only options', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = vi.fn(async (_url, options) => options.signal.throwIfAborted())
    await expect(fetchWithDeadline('https://mockmate.test/auth/me', {
      fetchImpl, timeoutMs: 1000, signal: controller.signal, method: 'POST',
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchImpl.mock.calls[0][1]).not.toHaveProperty('timeoutMs')
    expect(fetchImpl.mock.calls[0][1]).not.toHaveProperty('fetchImpl')
  })

  it('allows explicit release for terminal non-OK responses', async () => {
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/auth/me', {
      fetchImpl: async () => Response.json({ error: 'expired' }, { status: 401 }),
      timeoutMs: 1000,
      clearTimeoutFn,
    })
    releaseResponse(response)
    expect(clearTimeoutFn).toHaveBeenCalled()
  })

  it('cancels a stalled abandoned body and cleans up its deadline', async () => {
    vi.useFakeTimers()
    const { response: raw, cancel } = createStalledResponse(503)
    let requestSignal
    const clearTimeoutFn = vi.fn(id => clearTimeout(id))
    const response = await fetchWithDeadline('https://mockmate.test/jobs', {
      fetchImpl: async (_url, options) => {
        requestSignal = options.signal
        return raw
      },
      timeoutMs: 1000,
      clearTimeoutFn,
    })

    await cancelResponse(response, 'provider abandoned')
    await Promise.resolve()
    expect(cancel).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledWith('provider abandoned')
    expect(clearTimeoutFn).toHaveBeenCalled()

    // A released deadline must not later abort an already-cancelled request.
    await vi.advanceTimersByTimeAsync(5000)
    expect(requestSignal.aborted).toBe(false)
  })
})


describe('bounded JSON response reader', () => {
  it('decodes multibyte text split across chunks, rejects malformed UTF-8/JSON without returning raw data', async () => {
    const bytes=new TextEncoder().encode(JSON.stringify({word:'résumé'}))
    const stream=new ReadableStream({start(controller){
      for(const value of bytes) controller.enqueue(Uint8Array.of(value))
      controller.close()
    }})
    await expect(readBoundedJSON(new Response(stream),128)).resolves.toEqual({word:'résumé'})
    await expect(readBoundedJSON(new Response('SYNTHETIC_UNAPPROVED_CONTENT'),128))
      .rejects.toMatchObject({message:'Invalid JSON response.',code:'invalid_json'})
    await expect(readBoundedJSON(new Response(Uint8Array.of(0xff)),128))
      .rejects.toMatchObject({code:'invalid_json'})
  })
})
