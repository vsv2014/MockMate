import { getRetryAfterMs } from '../llm-errors.js'

/** Shared client error identity; platform modules re-export this class. */
export class ApiError extends Error {
  constructor(message, status = 0, options = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    if (typeof options === 'string') this.code = options
    else if (options && typeof options === 'object') {
      if (options.code) this.code = options.code
      if (Number.isFinite(options.retryAfterMs) && options.retryAfterMs > 0) {
        this.retryAfterMs = options.retryAfterMs
      }
      if (options.field) this.field = options.field
      if (options.errors && typeof options.errors === 'object') this.errors = options.errors
      if (options.cause !== undefined) this.cause = options.cause
    }
  }
}

/**
 * Only an actual transport failure may use offline account/history recovery.
 * Status 0 also covers credential cleanup, secure storage, and cancellation;
 * treating all of those as offline could expose a cached account after a 401.
 */
export function isOfflineApiError(error) {
  const candidate = error
  return candidate?.name === 'ApiError' && candidate.status === 0
    && (candidate.code === 'network_unavailable' || candidate.code === 'network_timeout')
}

export function httpError(status, data, headers) {
  const retryAfterMs = getRetryAfterMs({ retryAfterMs: data?.retryAfterMs, headers })
  return new ApiError(data?.error || `MockMate request failed (${status}).`, status, {
    ...(data?.code ? { code: data.code } : {}),
    ...(retryAfterMs > 0 ? { retryAfterMs } : {}),
    ...(data?.field ? { field: data.field } : {}),
    ...(data?.errors && typeof data.errors === 'object' ? { errors: data.errors } : {}),
  })
}

/** Error responses are terminal for the caller; release their body deadline. */
export async function responseError(response, { releaseResponse = () => {} } = {}) {
  let data = null
  try {
    data = await (typeof response?.clone === 'function'
      ? response.clone().json()
      : response?.json())
  } catch {}
  try {
    return httpError(response?.status || 0, data, response?.headers)
  } finally {
    try { releaseResponse(response) } catch {}
  }
}

export function formatLiveError(error) {
  const message = typeof error === 'string'
    ? error
    : error?.message || error?.error || 'The Live request could not be completed.'
  const code = String(error?.code || '').toLowerCase()
  const retryAfterMs = Number(error?.retryAfterMs)
  if (!Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return message
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
  if (['rate_limit', 'provider_limits', 'provider_cooling', 'deepgram_rate_limit'].includes(code) || error?.status === 429) {
    return `${message} Earliest retry window: about ${seconds} seconds.`
  }
  return message
}
