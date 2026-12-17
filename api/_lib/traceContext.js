// Node-only request context. Correlation IDs are metadata, not identity tokens.
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { isEnabledEnvValue } from '../../shared/envFlags.js'
import { REHEARSAL_JSON_ATTEMPTS_PER_STAGE, REHEARSAL_COMPARISON_ATTEMPTS } from '../../shared/rehearsal/attemptBudget.js'

const context = new AsyncLocalStorage()
const SAFE_ID = /^[a-zA-Z0-9_-]{1,96}$/
const MANAGED_TEXT_ATTEMPT_LIMIT = 2
export function requestTraceId(req) {
  const header = String(req?.headers?.['x-mockmate-request-id'] || req?.get?.('X-MockMate-Request-Id') || '')
  return SAFE_ID.test(header) ? header : 'req_' + randomUUID().replace(/-/g, '')
}
export function withRequestTrace(req, callback) {
  const requestId = requestTraceId(req)
  return context.run({ requestId }, callback)
}
export function currentRequestTrace() { return context.getStore() || null }

// Local service events reach the Electron diagnostic store. Hosted services
// retain their structured logs separately from desktop Operations.
export function emitRequestDiagnostic(component, event, fields = {}, level = 'info') {
  const requestId = currentRequestTrace()?.requestId
  const row = { ts: new Date().toISOString(), component, event, level, ...fields, ...(requestId ? { requestId } : {}) }
  try {
    if (typeof process.send === 'function') process.send({ type: 'diagnostic', row })
    else if (process.parentPort) process.parentPort.postMessage({ type: 'diagnostic', row })
    else if (isEnabledEnvValue(process.env.MOCKMATE_HOSTED)) {
      console.log(JSON.stringify(row))
    }
  } catch {}
}

// Only authenticated server middleware can install this policy.
export function withManagedTextRouting(aliases, callback, attemptLimit = MANAGED_TEXT_ATTEMPT_LIMIT, jsonStageLimit) {
  const rehearsal = jsonStageLimit === REHEARSAL_JSON_ATTEMPTS_PER_STAGE
  const maxLimit = rehearsal ? REHEARSAL_COMPARISON_ATTEMPTS : 5
  const limit = Number.isSafeInteger(attemptLimit) && attemptLimit >= 1 && attemptLimit <= maxLimit ? attemptLimit : MANAGED_TEXT_ATTEMPT_LIMIT
  const managedText = { aliases, limit, remaining: limit, ...(rehearsal ? { jsonStageLimit } : {}) }
  return context.run({ ...currentRequestTrace(), managedText }, callback)
}

export function attemptedManagedTextCompletion() {
  const policy = currentRequestTrace()?.managedText
  return Boolean(policy && policy.remaining < policy.limit)
}

export function markManagedVisionAttempt() {
  const trace = currentRequestTrace()
  if (trace?.managedText) trace.managedVisionAttempted = true
}

export function attemptedManagedCompletion() {
  return attemptedManagedTextCompletion() || currentRequestTrace()?.managedVisionAttempted === true
}
