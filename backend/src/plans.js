import { rehearsalOperation, canonicalLlmPath } from '../../shared/rehearsal/request.js'
import { REHEARSAL_JSON_ATTEMPTS_PER_STAGE, REHEARSAL_COMPARISON_ATTEMPTS } from '../../shared/rehearsal/attemptBudget.js'
import { PLANS, LEGACY_PLAN_ALIASES, entitlementsFor, planAllows, priceFor } from '../../shared/commercial/catalog.js'

// Managed-AI plan caps. Allowances are NOT defined here any more: they live in
// shared/commercial/catalog.js so pricing, UI, metering and offline scripts
// cannot drift apart. BYOK plans carry zero managed units because the user pays
// the provider directly (docs/PUBLIC_CORE_COMMERCIAL_BOUNDARY.md).
export const PLAN_LIMITS = Object.freeze(Object.fromEntries(
  Object.entries(PLANS).map(([id, plan]) => [id, Object.freeze({
    llmCalls: plan.allowances.llmCalls,
    sttSeconds: plan.allowances.sttSeconds,
    maxInputChars: plan.allowances.maxInputChars,
  })]),
))

// Legacy stored plans keep resolving after the catalog split: `max` was merged
// into the bounded `pro` tier, and unknown values fail closed to free.
export const PLAN_ALIASES = LEGACY_PLAN_ALIASES

export { rehearsalOperation, canonicalLlmPath, entitlementsFor, planAllows, priceFor }

// Single source of truth for multi-call (multi-stage LLM) route metering
// (blast-radius review: previously duplicated in meter.js, which let the two copies
// drift — one of them referenced a route that did not exist).
export const MULTI_CALL_PATHS = new Set(['/api/report', '/api/evaluate', '/api/tailor-resume', '/api/jobs'])
const CHARS_PER_UNIT = 12_000

export function normalizePlan(plan) {
  const raw = String(plan || '').trim().toLowerCase()
  if (!raw) return 'free'
  const mapped = PLAN_ALIASES[raw] || raw
  return PLAN_LIMITS[mapped] ? mapped : 'free'
}

export function effectivePlan(user, now = Date.now()) {
  if (!user) return 'free'
  const expiry = user.planExpiry ? new Date(user.planExpiry).getTime() : null
  if (Number.isFinite(expiry) && expiry <= now) return 'free'
  return normalizePlan(user.plan)
}

export function limitFor(plan) {
  return PLAN_LIMITS[normalizePlan(plan)] || PLAN_LIMITS.free
}

/** Server-side entitlement check for a resolved (not raw) plan. */
export function userAllows(user, feature, now = Date.now()) {
  return planAllows(effectivePlan(user, now), feature)
}

export function measureInputChars(body) {
  if (!body || typeof body !== 'object') return 0
  try { return JSON.stringify(body).length } catch { return 0 }
}


export function estimateLlmUnits(body = {}, path = '') {
  const chars = measureInputChars(body)
  const sizeUnits = Math.max(1, Math.ceil(chars / CHARS_PER_UNIT))
  const rehearsal = rehearsalOperation(body, path)
  // Reserve the maximum real provider dispatches before spending, then refund
  // unused attempts. Input size is independently enforced by the plan. Match
  // the server's strict single-stage dispatch; never trust a client attempt cap.
  if (rehearsal === 'comparison') return body?.config?.rehearsalStep === true
    ? REHEARSAL_JSON_ATTEMPTS_PER_STAGE : REHEARSAL_COMPARISON_ATTEMPTS
  if (rehearsal === 'clarification') return REHEARSAL_JSON_ATTEMPTS_PER_STAGE
  const multiStageBonus = MULTI_CALL_PATHS.has(canonicalLlmPath(path)) ? 1 : 0
  return Math.min(5, sizeUnits + multiStageBonus)
}
