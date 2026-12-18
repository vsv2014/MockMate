import { expect, vi } from 'vitest'

/** Shared desktop/mobile conformance scenario for a body stalled after headers. */
export async function verifyStalledJsonBodyTimeout({
  fetchMock,
  startRequest,
  message,
  timeoutMs = 15_000,
}) {
  vi.useFakeTimers()
  const bodyStarted = Promise.withResolvers()
  let requestSignal
  let rejectBody
  fetchMock.mockImplementation(async (_url, options) => {
    requestSignal = options.signal
    return {
      ok: true,
      status: 200,
      json: () => {
        bodyStarted.resolve()
        return new Promise((_resolve, reject) => {
          rejectBody = reject
          requestSignal?.addEventListener('abort', () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            reject(error)
          }, { once: true })
        })
      },
    }
  })

  const pending = startRequest()
  // Observe immediately so a correct timeout rejection is never unhandled.
  const observed = pending.then(() => null, error => error)
  await bodyStarted.promise
  try {
    await vi.advanceTimersByTimeAsync(timeoutMs)
    expect(requestSignal?.aborted).toBe(true)
    expect(await observed).toMatchObject({ name: 'ApiError', status: 0, message })
  } finally {
    rejectBody?.(Object.assign(new Error('cleanup'), { name: 'AbortError' }))
    await observed
  }
}
