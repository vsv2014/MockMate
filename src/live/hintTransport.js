/**
 * Live hint HTTP/SSE transport — shared by LiveCompanion.
 * Does not own GenerationManager / InterviewState / classification.
 */
import { apiFetch } from '../lib/apiClient.js'
import { responseError as sharedResponseError, formatLiveError as sharedFormatLiveError } from '../../shared/transport/errors.js'
import { consumeSseStream, splitSseBuffer, STREAM_HEADER_TIMEOUT_MS } from '../../shared/transport/stream.js'
import { releaseResponse } from '../../shared/transport/httpCore.js'

export { splitSseBuffer }
export const formatLiveError = sharedFormatLiveError

async function responseError(res) {
  return sharedResponseError(res, { releaseResponse })
}

const STREAM_UNAVAILABLE = new Set([404, 405, 501])

// `response` is an optional already-started /api/hint-stream request for this exact
// body (see speculativeHint.js). It is consumed exactly like a fresh request.
export async function streamLiveHint({ body, signal, isCurrent = () => true, onEvent, onFallback, response = null, requestId }) {
  const res = response
    ? await response
    : await apiFetch('/api/hint-stream', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body),
      diagnosticRequestId: requestId,
      // Bound connection/headers only. SSE uses its own per-read idle deadline;
      // do not put a total-stream timeout on this long-lived response.
      timeoutMs: 0,
      headerTimeoutMs: STREAM_HEADER_TIMEOUT_MS,
    })
  if (!isCurrent() || signal?.aborted) {
    releaseResponse(res)
    return { mode: 'aborted' }
  }

  // Only fall back when the streaming transport genuinely is unavailable. Auth,
  // quota, validation, rate-limit and server errors must not cause a second LLM call.
  if (!res.ok) {
    if (!STREAM_UNAVAILABLE.has(res.status)) throw await responseError(res)
    releaseResponse(res)
    if (onFallback) await onFallback(res.status)
    else {
      const fb = await apiFetch('/api/hint', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body),
      })
      if (!fb.ok) throw await responseError(fb)
      const d = await fb.json()
      if (!isCurrent()) return { mode: 'aborted' }
      await onEvent?.({ event: 'fallback', data: d })
    }
    return { mode: 'fallback' }
  }

  if (!res.body) {
    // HTTP 200 with no readable body is a failed stream, not proof the
    // streaming route was missing. Starting /api/hint now can issue a second
    // paid LLM request after the first endpoint has already charged.
    releaseResponse(res)
    if (!isCurrent() || signal?.aborted) return { mode: 'aborted' }
    await onEvent?.({ event: 'error', data: {
      error: 'The answer stream returned no content. Please retry.',
    } })
    return { mode: 'incomplete' }
  }

  // Each read gets a fresh idle deadline; an active answer can run longer than
  // 45 seconds total. No fallback request is issued for idle/truncated streams.
  return consumeSseStream({ response: res, signal, isCurrent, onEvent })
}

export async function fetchLiveHintFallback({ body, signal, isCurrent = () => true }) {
  const res = await apiFetch('/api/hint', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify(body),
  })
  if (!res.ok) throw await responseError(res)
  const d = await res.json()
  if (!isCurrent()) return null
  return d
}
