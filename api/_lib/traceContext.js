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
//
// Stream-by-level routing: hosted collectors (Railway) derive the log level
// from the stream — stdout reads as info, stderr as error. Warning/info rows
// therefore go to stdout and only `error` rows to stderr, with the true
// severity kept in the structured `level` field. Reserve stderr for
// unrecovered failures; an informational line written there reads as a
// false incident (this is how the dotenv banner became a boot "error").
function emitRow(row, { hostedOnly }) {
  try {
    if (typeof process.send === 'function') process.send({ type: 'diagnostic', row })
    else if (process.parentPort) process.parentPort.postMessage({ type: 'diagnostic', row })
    else if (!hostedOnly || isEnabledEnvValue(process.env.MOCKMATE_HOSTED)) {
      if (row.level === 'error') console.error(JSON.stringify(row))
      else console.log(JSON.stringify(row))
    }
  } catch {}
}

export function emitRequestDiagnostic(component, event, fields = {}, level = 'info') {
  const requestId = currentRequestTrace()?.requestId
  emitRow({ ts: new Date().toISOString(), component, event, level, ...fields, ...(requestId ? { requestId } : {}) }, { hostedOnly: true })
}

// General-purpose structured log line for warnings and notices that must be
// visible in every runtime (hosted streams, desktop IPC diagnostics, or a
// local terminal). Unlike emitRequestDiagnostic it is never silently dropped
// outside hosted mode.
export function logEvent(level, component, event, fields = {}) {
  const requestId = currentRequestTrace()?.requestId
  emitRow({ ts: new Date().toISOString(), component, event, level, ...fields, ...(requestId ? { requestId } : {}) }, { hostedOnly: false })
}

let consoleWarnRerouted = false
const formatConsoleArg = arg => {
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`
  if (typeof arg === 'string') return arg
  try { return JSON.stringify(arg) } catch { return String(arg) }
}

// Node sends the warn-level console method to stderr, so hosted collectors
// file every warning as an error. Third-party libraries (rate limiting, SDKs)
// warn through it at import time and at runtime; reroute those calls to
// structured stdout warn events so only genuine errors land on stderr.
// Idempotent. Our own code must call logEvent instead of the warn method —
// that is enforced by scripts/verify-backend-packaging.mjs.
export function rerouteConsoleWarn() {
  if (consoleWarnRerouted) return
  consoleWarnRerouted = true
  console.warn = (...args) => {
    logEvent('warn', 'console', 'library_warning', { message: args.map(formatConsoleArg).join(' ').slice(0, 1000) })
  }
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
