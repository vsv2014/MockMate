// Client-side /api router:
//   • Managed mode → hosted/authed backend + JWT
//   • BYOK mode    → relative local /api on loopback
import { isManaged } from './aiMode'
import { getRequestCredential, verifyManagedAuthorization } from '../auth/api'
import { diagnostic, createDiagnosticRequestId } from './diagnostics'
import { activeAccountScope } from './accountScope.js'

function managedBase() {
  return (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE)
    || (typeof window !== 'undefined' && window.electronAPI?.getApiBase?.())
    || 'http://localhost:4000'
}

export async function apiFetch(path, opts = {}) {
  const { localOnly = false, timeoutMs, signal: outerSignal, diagnosticRequestId, ...rest } = opts
  const base = !localOnly && isManaged() ? managedBase() : ''
  const requestId = diagnosticRequestId || createDiagnosticRequestId('api')
  const traceScope = { accountScope: activeAccountScope() }
  const startedAt = performance.now()
  const headers = { ...(rest.headers || {}), 'X-MockMate-Request-Id': requestId }
  const credential = base ? await getRequestCredential() : null
  if (credential?.token) headers.Authorization = `Bearer ${credential.token}`

  let signal = outerSignal
  let timer
  if (timeoutMs > 0 && typeof AbortController !== 'undefined') {
    // This bounds connection/headers because apiFetch returns the Response.
    // Callers doing body work must pass a signal when that work is cancellable.
    const ac = new AbortController()
    timer = setTimeout(() => ac.abort(), timeoutMs)
    // Fetch resolves at headers, but callers still need to cancel body reads.
    // Native composition keeps cancellation connected for the response lifetime
    // without retaining a manual listener past this function's cleanup.
    signal = outerSignal ? AbortSignal.any([outerSignal, ac.signal]) : ac.signal
  }

  diagnostic('api', 'request_started', { requestId, path, method: rest.method || 'GET', mode: base ? 'managed' : 'byok', timeoutMs: timeoutMs || 0 }, 'info', traceScope)
  try {
    const response = await fetch(`${base}${path}`, { ...rest, headers, signal })
    diagnostic('api', 'request_completed', {
      requestId, path, method: rest.method || 'GET', status: response.status,
      ok: response.ok, durationMs: Math.round(performance.now() - startedAt),
    }, response.ok ? 'info' : 'warn', traceScope)
    if (credential && response.status === 401) void verifyManagedAuthorization(credential, outerSignal)
    return response
  } catch (err) {
    diagnostic('api', 'request_failed', {
      requestId, path, method: rest.method || 'GET', durationMs: Math.round(performance.now() - startedAt),
      errorName: err?.name, reason: err?.name === 'AbortError' ? 'aborted_or_timeout' : 'network_error',
    }, 'error', traceScope)
    throw err
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Managed STT uses the authenticated backend WebSocket, never a provider key. */
export function managedSttGatewayUrl(upstreamListenUrl) {
  if (!isManaged()) throw new Error('Managed STT gateway is only available in managed mode')
  const base = managedBase()
  const endpoint = new URL(base.replace(/\/$/, '') + '/api/stt-stream')
  if (endpoint.protocol === 'https:') endpoint.protocol = 'wss:'
  else if (endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname)) {
    endpoint.protocol = 'ws:'
  } else {
    throw new Error('Managed audio must connect over a secure WebSocket')
  }
  endpoint.search = new URL(upstreamListenUrl).search
  return endpoint.toString()
}
