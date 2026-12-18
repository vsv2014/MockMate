import { fetchWithDeadline } from '../../shared/transport/httpCore.js'

// Fetch with a hard timeout while preserving caller cancellation. The shared
// wrapper keeps that deadline armed through body consumption, not just headers.
export async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const { signal: outerSignal, ...rest } = opts
  return fetchWithDeadline(url, { ...rest, signal: outerSignal, timeoutMs: ms })
}

export function errorPayload(error) {
  const payload = { error: error?.message || 'The request failed.' }
  if (error?.code || error?.kind) payload.code = error.code || error.kind
  const retryAfterMs = Number(error?.retryAfterMs)
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) payload.retryAfterMs = Math.ceil(retryAfterMs)
  return payload
}

export function setRetryAfterHeader(res, error) {
  const retryAfterMs = Number(error?.retryAfterMs)
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))))
  }
}
