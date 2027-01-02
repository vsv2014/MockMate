import { publicProxyDisabled } from './_lib/publicProxyGuard.js'
// Shared Vercel serverless POST handler — the api/*.js routes were 9× identical
// boilerplate (method check, body parse, call lib, shape JSON, error status).
// Leading underscore keeps Vercel from treating this as its own route.
//
// Security: unauthenticated Vercel deploys with real provider keys = public LLM proxy.
// Refuse by default on Vercel unless MOCKMATE_ALLOW_PUBLIC_API=1 (escape hatch only).
import { applyArchReasoningPolicy, isProviderFailureError, OPERATION_BY_PATH } from './_lib/routePolicy.js'
import { errorPayload, setRetryAfterHeader } from './_lib/http.js'
import { recordArchMetric } from '../backend/src/arch.js'
import { withRequestTrace, logEvent } from './_lib/traceContext.js'
import { hasStagedGradingRequest } from '../shared/rehearsal/request.js'

export function postHandler(fn, key, { cancelOnDisconnect = false, requireManagedStageMetering = false } = {}) {
  return async function handler(req, res) {
    return withRequestTrace(req, async () => {
      if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
      if (publicProxyDisabled(res)) return
      const startedAt = Date.now()
      const routePath = String(req.url || '').split('?')[0] || '/api/default'
      const controller = cancelOnDisconnect ? new AbortController() : null
      const abort = () => controller.abort()
      if (controller) {
        if (res.destroyed) return
        res.once('close', abort)
      }
      try {
        const rawBody = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
        if (requireManagedStageMetering && hasStagedGradingRequest(rawBody)) {
          return res.status(403).json({
            error: 'Staged grading requires authenticated server-owned quota metering.',
            code: 'staged_grading_requires_managed_metering',
          })
        }
        const body = applyArchReasoningPolicy(routePath, rawBody)
        const out = await fn(controller ? { ...body, signal: controller.signal } : body)
        if (controller?.signal.aborted) return
        recordArchMetric(`turn_latency_ms:${OPERATION_BY_PATH[routePath] || 'default'}`, Date.now() - startedAt)
        res.status(200).json(key ? { [key]: out } : out)
      } catch (e) {
        if (controller?.signal.aborted) return
        if (isProviderFailureError(e)) recordArchMetric('provider_failure_count', 1)
        // Mirror of logApiFailure in _lib/apiRoutes.js (serverless surface):
        // 5xx to stderr, 4xx as structured warn — never silent, never both.
        const failureStatus = Number(e?.status || e?.statusCode) || 500
        const failureMessage = String(e?.message || e).slice(0, 300)
        if (failureStatus >= 500) console.error(`[api] ${routePath} → ${failureStatus}: ${failureMessage}`)
        else logEvent('warn', 'api', 'request_failed', { path: routePath, status: failureStatus, message: failureMessage })
        setRetryAfterHeader(res, e)
        res.status(e.status || 500).json(errorPayload(e))
      } finally {
        if (controller) res.removeListener('close', abort)
      }
    })
  }
}
