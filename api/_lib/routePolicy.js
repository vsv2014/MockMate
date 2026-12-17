import { reasoningPolicy as defaultReasoningPolicy } from '../../backend/src/arch.js'
import { isQuotaExhausted, isRateLimit, isTransient } from '../../shared/llm-errors.js'

export function isProviderFailureError(e, { closed = false, signal = null } = {}) {
  if (closed || signal?.aborted || e?.name === 'AbortError' || e?.message === 'client_disconnected') return false
  if (['output_truncated','code_missing','code_unfinished','evaluation_timeout'].includes(e?.code)) return false
  if (e?.code === 'SCREEN_EMPTY' || e?.status === 400 || e?.statusCode === 400) return false
  const status = Number(e?.status ?? e?.statusCode ?? 0)
  if (status === 401 || status === 402 || status === 403 || status === 408 || status === 429 || status >= 500) return true
  return isQuotaExhausted(e) || isRateLimit(e) || isTransient(e)
}

export const OPERATION_BY_PATH = {
  '/api/interview': 'interview',
  '/api/hint': 'hint',
  '/api/hint-stream': 'hint',
  '/api/evaluate': 'evaluate',
  '/api/report': 'evaluate',
  '/api/analyze-screen': 'screen',
  '/api/jobs': 'career',
  '/api/ats-score': 'career',
  '/api/tailor-resume': 'career',
  '/api/referral': 'career',
  '/api/resume-latex': 'career',
}
const STRATEGY_BY_LANE = { fast: 'fast', balanced: 'balanced', strong: 'quality', vision: 'quality' }

export function applyArchReasoningPolicy(path, raw = {}, resolveReasoningPolicy = defaultReasoningPolicy) {
  const body = { ...(raw || {}) }
  if (!resolveReasoningPolicy) return body
  const policy = resolveReasoningPolicy(OPERATION_BY_PATH[path] || 'default', { adaptive: true })
  if (!policy) return body
  body.archPolicy = {
    lane: policy.lane,
    noDoubleRetry: policy.noDoubleRetry === true,
    ...(policy.adaptivePromotion ? { adaptivePromotion: policy.adaptivePromotion } : {}),
  }
  const strategy = STRATEGY_BY_LANE[policy.lane]
  if (strategy && !body.profile?.modelStrategy) body.profile = { ...(body.profile || {}), modelStrategy: strategy }
  return body
}
