import { expect, vi } from 'vitest'
import { fetchWithDeadline } from '../../shared/transport/httpCore.js'

/**
 * A real Fetch response with a partial JSON body that never closes. The source
 * cancel callback deliberately returns a pending promise to exercise the
 * non-blocking cleanup contract.
 */
export function createStalledResponse(status = 503, { jsonImpl } = {}) {
  const cancel = vi.fn(() => new Promise(() => {}))
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"partial":'))
    },
    cancel,
  }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
  if (jsonImpl) Object.defineProperty(response, 'json', { value: jsonImpl })
  return { response, cancel }
}

/** Wrap a stalled response in the production deadline/body proxy. */
export async function createStalledDeadlineResponse(status = 503, options = {}) {
  const raw = createStalledResponse(status, options)
  let requestSignal
  const clearTimeoutFn = vi.fn(id => clearTimeout(id))
  const response = await fetchWithDeadline('https://mockmate.test/stalled-provider', {
    fetchImpl: async (_url, init) => {
      requestSignal = init.signal
      return raw.response
    },
    timeoutMs: 1000,
    clearTimeoutFn,
  })
  return { ...raw, response, clearTimeoutFn, requestSignal }
}

export async function expectStalledBodyCleanedUp(fixture) {
  await vi.waitFor(() => expect(fixture.cancel).toHaveBeenCalledOnce())
  expect(fixture.clearTimeoutFn).toHaveBeenCalled()
  expect(fixture.requestSignal.aborted).toBe(false)
}
