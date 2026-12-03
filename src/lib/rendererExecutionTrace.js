import { getRetryAfterMs } from '../../shared/llm-errors.js'
import { diagnostic } from './diagnostics.js'

const KNOWN_CODES = new Set([
  'SCREEN_EMPTY', 'SCREEN_OUTPUT_INVALID', 'SCREEN_LANGUAGE_MISMATCH', 'SCREEN_CODE_INCOMPLETE',
  'VISION_RATE_LIMITED', 'VISION_AUTH', 'VISION_UNAVAILABLE', 'vision_unavailable',
  'no_provider', 'provider_auth', 'model_access', 'model_unavailable', 'request_invalid',
  'insufficient_quota', 'rate_limit', 'transient', 'provider_cooling', 'provider_limits', 'provider_error',
  'managed_route_unavailable', 'managed_attempt_limit', 'empty_output', 'output_truncated',
  'output_filtered', 'code_missing', 'code_unfinished',
])

export function executionErrorFields(error, headers) {
  const code = error?.code
  const status = error?.status
  const retryAfterMs = getRetryAfterMs({ retryAfterMs: error?.retryAfterMs, headers })
  return {
    code: KNOWN_CODES.has(code) ? code : undefined,
    status: Number.isInteger(status) && status >= 100 && status < 600 ? status : undefined,
    retryAfterMs: retryAfterMs || undefined,
  }
}

export function createRendererExecutionTrace(component, fields, { signal, cancellationEvent, accountScope }) {
  let settled = false
  const emit = (event, data = {}, level = 'info') => {
    diagnostic(component, event, { ...fields, ...data }, level, { accountScope })
  }
  const onAbort = () => finish(cancellationEvent, { reason: 'aborted' })

  function finish(event, data, level) {
    if (settled) return false
    settled = true
    signal?.removeEventListener('abort', onAbort)
    emit(event, data, level)
    return true
  }

  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  return { emit, finish }
}
