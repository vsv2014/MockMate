// Fetch with a hard timeout while preserving caller cancellation.
export async function fetchWithTimeout(url, opts = {}, ms = 10000) {
  const { signal: outerSignal, ...rest } = opts
  const ac = new AbortController()
  const relay = () => ac.abort(outerSignal?.reason)
  if (outerSignal?.aborted) relay()
  else outerSignal?.addEventListener?.('abort', relay, { once: true })
  const t = setTimeout(() => ac.abort(new Error('Request timed out')), ms)
  t.unref?.()
  try {
    return await fetch(url, { ...rest, signal: ac.signal })
  } finally {
    clearTimeout(t)
    outerSignal?.removeEventListener?.('abort', relay)
  }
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
