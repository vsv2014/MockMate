import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithTimeout } from './http.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('server fetch timeout', () => {
  it('keeps the deadline armed while a response body is stalled', async () => {
    vi.useFakeTimers()
    const onAbort = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (_url, { signal }) => ({
      ok: true,
      status: 200,
      json: () => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          onAbort()
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        }, { once: true })
      }),
    })))

    const response = await fetchWithTimeout('https://example.test/jobs', {}, 50)
    const body = response.json().catch(error => error)
    await vi.advanceTimersByTimeAsync(100)

    expect(onAbort).toHaveBeenCalledOnce()
    await expect(body).resolves.toMatchObject({ name: 'AbortError' })
  })
})
