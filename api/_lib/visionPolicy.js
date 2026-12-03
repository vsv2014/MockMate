/**
 * Vision call policy — cooldown, error classification and retry budget.
 * Used by screen analysis only. Does not affect Solo or Live text routing.
 */
import { getRetryAfterMs, isRateLimit, isQuotaExhausted, isTransient } from '../../shared/llm-errors.js'

export const MANAGED_VISION_RATE_MESSAGE = 'Screen analysis is temporarily rate-limited upstream. Please try again after the provider reset.'
export const MANAGED_VISION_UNAVAILABLE_MESSAGE = 'Screen analysis is temporarily unavailable. Please try again, or add your own OpenAI/Gemini key in Settings (⚙).'

export const VISION_COOLDOWN_MS = 90_000
export const VISION_TRANSIENT_ATTEMPTS = 2 // per provider for 5xx/timeout only — never for 429

/** @type {Map<string, { last429At: number, cooldownUntil: number, failureCount: number }>} */
const cooldownByProvider = new Map()

export function _resetVisionStateForTests() {
  cooldownByProvider.clear()
}

export function getVisionCooldown(providerId) {
  return cooldownByProvider.get(providerId) || null
}

export function markVision429(providerId, now = Date.now(), ms = VISION_COOLDOWN_MS) {
  if (!providerId) return
  const prev = cooldownByProvider.get(providerId) || { last429At: 0, cooldownUntil: 0, failureCount: 0 }
  const next = {
    last429At: now,
    cooldownUntil: Math.max(prev.cooldownUntil, now + ms),
    failureCount: (prev.failureCount || 0) + 1,
  }
  cooldownByProvider.set(providerId, next)
  return next
}

export function markVisionSuccess(providerId) {
  if (!providerId) return
  const prev = cooldownByProvider.get(providerId)
  // A request dispatched before a 429 can complete during the cooldown.
  if (prev && prev.cooldownUntil <= Date.now()) {
    cooldownByProvider.set(providerId, { ...prev, failureCount: 0, cooldownUntil: 0 })
  }
}

export function isVisionCooling(providerId, now = Date.now()) {
  const c = cooldownByProvider.get(providerId)
  return !!(c && c.cooldownUntil > now)
}

/** Ban sibling slots that share the same API key (not cross-vendor). */
export function markVision429Family(providerId, error, now = Date.now()) {
  const ids = new Set([providerId])
  if (String(providerId).startsWith('gemini')) {
    for (const id of ['gemini', 'gemini_flash_lite', 'gemini_3_flash']) ids.add(id)
  }
  if (String(providerId).startsWith('openai')) {
    for (const id of ['openai', 'openai_mini']) ids.add(id)
  }
  const ms = Math.max(VISION_COOLDOWN_MS, getRetryAfterMs(error, now))
  for (const id of ids) markVision429(id, now, ms)
}

export function getVisionRetryAfterMs(providers, now = Date.now()) {
  const remaining = providers.map(({ id }) => (getVisionCooldown(id)?.cooldownUntil || 0) - now)
    .filter(ms => ms > 0)
  return remaining.length ? Math.min(...remaining) : 0
}

/**
 * @returns {'rate'|'auth'|'bad_request'|'timeout'|'transient'|'empty'|'cancelled'|'quota'|'other'}
 */
export function classifyVisionError(e) {
  if (!e) return 'other'
  if (e.name === 'AbortError' || e.code === 'ABORT_ERR' || /aborted|cancelled/i.test(e.message || '')) return 'cancelled'
  const s = e.status ?? e.statusCode
  if (s === 401 || s === 403) return 'auth'
  if (s === 400 || s === 404 || s === 422) return 'bad_request'
  if (isQuotaExhausted(e)) return 'quota'
  if (isRateLimit(e) || s === 429) return 'rate'
  if (s === 408 || /timed? ?out|ETIMEDOUT/i.test(e.message || '')) return 'timeout'
  if (isTransient(e)) return 'transient'
  if (/no response|empty/i.test(e.message || '')) return 'empty'
  return 'other'
}

export function shouldRetryVisionAttempt(kind, attemptIndex) {
  // Never retry 429 on the same provider — failover instead.
  if (kind === 'rate' || kind === 'auth' || kind === 'bad_request' || kind === 'cancelled' || kind === 'quota') return false
  if (kind === 'timeout' || kind === 'transient' || kind === 'empty') return attemptIndex + 1 < VISION_TRANSIENT_ATTEMPTS
  return false
}

export function shouldFailoverVision(kind) {
  return kind === 'rate' || kind === 'timeout' || kind === 'transient' || kind === 'empty' || kind === 'other'
}

export function visionError(code, message, status) {
  const e = new Error(message)
  e.status = status
  e.code = code
  return e
}

export function makeVisionRateLimitedError(managed = false, retryAfterMs = 0) {
  const error = visionError(
    'VISION_RATE_LIMITED',
    managed
      ? MANAGED_VISION_RATE_MESSAGE
      : 'Your vision provider is temporarily rate-limiting requests. Wait for its reset or configure a separately provisioned vision provider in Settings (⚙). Keys in the same provider account may share limits.',
    429,
  )
  if (retryAfterMs > 0) error.retryAfterMs = retryAfterMs
  return error
}

export function makeVisionUnavailableError(managed = false) {
  return visionError(
    'VISION_UNAVAILABLE',
    managed
      ? MANAGED_VISION_UNAVAILABLE_MESSAGE
      : 'Screen analysis needs a vision-capable model — add OpenAI/Gemini in ⚙ Settings, or configure GROQ_VISION_MODEL / VISION_API_KEY for a compatible vision model.',
    400,
  )
}

/**
 * Filter provider list by per-provider cooldown (independent vendors stay available).
 */
export function filterVisionProviders(providers, now = Date.now()) {
  const list = Array.isArray(providers) ? providers : []
  const ready = list.filter(p => p?.id && !isVisionCooling(p.id, now))
  // If every provider is cooling, return empty — caller emits VISION_RATE_LIMITED.
  return ready
}

export function estimateImageBytes(base64) {
  const s = String(base64 || '')
  if (!s) return 0
  // base64 length ≈ 4/3 of bytes; ignore data-URL prefix if present
  const raw = s.includes(',') ? s.slice(s.indexOf(',') + 1) : s
  return Math.floor((raw.length * 3) / 4)
}

/** Dev telemetry — never includes keys or raw image. */
export function visionTelemetry(partial = {}) {
  return {
    screenRequestId: partial.screenRequestId || null,
    provider: partial.provider || null,
    attempt: partial.attempt ?? null,
    imageBytes: partial.imageBytes ?? null,
    imageDimensions: partial.imageDimensions || null,
    status: partial.status || null,
    latencyMs: partial.latencyMs ?? null,
    is429: !!partial.is429,
    cooldown: partial.cooldown || null,
    failover: !!partial.failover,
    repairAttempt: !!partial.repairAttempt,
    repairType: partial.repairType || null, // 'text' | null — never 'image'
    cancelled: !!partial.cancelled,
  }
}
