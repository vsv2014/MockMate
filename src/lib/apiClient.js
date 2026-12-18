// Client-side /api router:
//   • Managed mode → hosted/authed backend + JWT
//   • BYOK mode    → relative local /api on loopback
import { isManaged } from './aiMode'
import { getRequestCredential, verifyManagedAuthorization } from '../auth/api'
import { diagnostic, createDiagnosticRequestId } from './diagnostics'
import { activeAccountScope } from './accountScope.js'
import { fetchWithDeadline } from '../../shared/transport/httpCore.js'

function managedBase() {
  return (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE)
    || (typeof window !== 'undefined' && window.electronAPI?.getApiBase?.())
    || 'http://localhost:4000'
}

export async function apiFetch(path, opts = {}) {
  const { localOnly = false, timeoutMs, headerTimeoutMs, signal: outerSignal, diagnosticRequestId, ...rest } = opts
  const base = !localOnly && isManaged() ? managedBase() : ''
  const requestId = diagnosticRequestId || createDiagnosticRequestId('api')
  const traceScope = { accountScope: activeAccountScope() }
  const startedAt = performance.now()
  const headers = { ...(rest.headers || {}), 'X-MockMate-Request-Id': requestId }
  const credential = base ? await getRequestCredential() : null
  if (credential?.token) headers.Authorization = `Bearer ${credential.token}`

  diagnostic('api', 'request_started', { requestId, path, method: rest.method || 'GET', mode: base ? 'managed' : 'byok', timeoutMs: timeoutMs || 0 }, 'info', traceScope)
  try {
    // The shared deadline stays armed until JSON/body consumption, direct stream
    // EOF/cancel, explicit terminal-response release, or caller cancellation.
    const response = await fetchWithDeadline(`${base}${path}`, {
      ...rest, headers, signal: outerSignal, timeoutMs: timeoutMs || 0, headerTimeoutMs: headerTimeoutMs || 0,
      fetchImpl: (...args) => fetch(...args),
    })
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
