// Provider-neutral commercial rules. This module deliberately has no HTTP,
// provider, or storage imports: the same invariants are used by Stripe,
// Razorpay readiness, and the durable commercial ledger.

import crypto from 'node:crypto'

export const PUBLIC_GROWTH_EVENTS = Object.freeze([
  'discovery_source', 'signup', 'activation', 'trial_completed', 'checkout_started',
])
export const INTERNAL_GROWTH_EVENTS = Object.freeze([
  ...PUBLIC_GROWTH_EVENTS, 'upgrade', 'payment_verified', 'refund', 'repeat_purchase',
  'retention', 'referral',
])
const GROWTH_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex')
const EVENT_RE = /^[a-z][a-z0-9_]{2,40}$/
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/
const SOURCE_MAX = 120
const SESSION_MAX = 200

export function normalizeCode(value) {
  const code = String(value || '').trim().toUpperCase()
  return CODE_RE.test(code) ? code : null
}

export function normalizeAttribution(input = {}) {
  const attribution = {}
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const value = String(input?.[key] || '').trim().slice(0, SOURCE_MAX)
    // Attribution is a bounded campaign label, never a URL, email, or free-form
    // personal-data field. Keep ordinary UTM labels while dropping unsafe values.
    if (value && !value.includes('://') && !value.includes('@') && !/[\r\n]/.test(value)) attribution[key] = value
  }
  const referralCode = normalizeCode(input?.referralCode || input?.ref)
  if (referralCode) attribution.referralCode = referralCode
  return attribution
}

export function normalizeGrowthEvent(input = {}, { internal = false } = {}) {
  const event = String(input.event || '')
  const allowed = internal ? INTERNAL_GROWTH_EVENTS : PUBLIC_GROWTH_EVENTS
  if (!EVENT_RE.test(event) || !allowed.includes(event)) {
    const error = new Error('Growth event is not allowed')
    error.code = 'GROWTH_EVENT_INVALID'
    throw error
  }
  const sessionId = String(input.sessionId || '').trim()
  if (!sessionId || sessionId.length > SESSION_MAX) {
    const error = new Error('A bounded growth session identifier is required')
    error.code = 'GROWTH_SESSION_INVALID'
    throw error
  }
  const eventId = String(input.eventId || '').trim()
  if (eventId && (eventId.length < 8 || eventId.length > 120 || !/^[a-zA-Z0-9:_-]+$/.test(eventId))) {
    const error = new Error('Growth event ID is invalid')
    error.code = 'GROWTH_EVENT_INVALID'
    throw error
  }
  return {
    event,
    eventId: eventId || crypto.randomUUID(),
    sessionId,
    attribution: normalizeAttribution(input.attribution || input),
  }
}

export function hashGrowthSession(sessionId, secret = process.env.GROWTH_PRIVACY_SALT || process.env.JWT_SECRET || GROWTH_FALLBACK_SECRET) {
  return crypto.createHmac('sha256', String(secret)).update(String(sessionId)).digest('hex')
}

function integer(value, name, { nullable = false, min = 0 } = {}) {
  if (nullable && (value === null || value === undefined)) return null
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min) {
    const error = new Error(`${name} must be a safe non-negative integer`)
    error.code = 'COMMERCIAL_MONEY_INVALID'
    throw error
  }
  return number
}

export function money(input = {}) {
  const grossMinor = integer(input.grossMinor, 'grossMinor')
  const refundMinor = integer(input.refundMinor || 0, 'refundMinor')
  if (refundMinor > grossMinor) {
    const error = new Error('refundMinor cannot exceed grossMinor')
    error.code = 'COMMERCIAL_MONEY_INVALID'
    throw error
  }
  const feesMinor = integer(input.feesMinor, 'feesMinor', { nullable: true })
  const aiCostMinor = integer(input.aiCostMinor, 'aiCostMinor', { nullable: true })
  const marginKnown = feesMinor !== null && aiCostMinor !== null
  const netMinor = marginKnown ? grossMinor - feesMinor - aiCostMinor - refundMinor : null
  return { grossMinor, refundMinor, feesMinor, aiCostMinor, marginKnown, netMinor }
}

/**
 * Commission is never an upfront marketing cost. It is calculated only from
 * settled, known-margin revenue; unknown fees or AI cost means no commission.
 */
export function commissionFor(input = {}) {
  const accounting = money(input)
  const enabled = input.enabled === true
  const rateBps = integer(input.rateBps || 0, 'rateBps')
  if (rateBps > 10_000) {
    const error = new Error('Commission rate cannot exceed 10000 basis points')
    error.code = 'COMMERCIAL_COMMISSION_INVALID'
    throw error
  }
  const eligible = enabled && accounting.marginKnown && accounting.netMinor > 0 && rateBps > 0
  const commissionMinor = eligible
    ? Math.floor((accounting.netMinor * rateBps) / 10_000)
    : 0
  return { ...accounting, enabled, rateBps, eligible, commissionMinor }
}

/** A refund conservatively reverses the original commission eligibility. */
export function commissionRefundAdjustment({ originalCommissionMinor = 0, grossMinor, refundMinor }) {
  const original = integer(originalCommissionMinor, 'originalCommissionMinor')
  const gross = integer(grossMinor, 'grossMinor')
  const refund = integer(refundMinor, 'refundMinor')
  if (gross < 1 || refund > gross) {
    const error = new Error('Invalid refund adjustment base')
    error.code = 'COMMERCIAL_MONEY_INVALID'
    throw error
  }
  if (!original || refund === 0) return 0
  const reversed = refund >= gross ? original : Math.ceil((original * refund) / gross)
  return -Math.min(original, reversed)
}

function jsonConfig(value, name, fallback) {
  if (!String(value || '').trim()) return fallback
  try { return JSON.parse(value) } catch {
    const error = new Error(`${name} must be valid JSON`)
    error.code = 'COMMERCIAL_CONFIG_INVALID'
    throw error
  }
}

export function parsePromoCodes(env = process.env) {
  const value = jsonConfig(env.COMMERCIAL_PROMO_CODES, 'COMMERCIAL_PROMO_CODES', [])
  if (!Array.isArray(value)) throw Object.assign(new Error('COMMERCIAL_PROMO_CODES must be an array'), { code: 'COMMERCIAL_CONFIG_INVALID' })
  const codes = new Set()
  return value.map((entry, index) => {
    const code = normalizeCode(entry?.code)
    if (!code || codes.has(code)) throw Object.assign(new Error(`Invalid or duplicate promo code at index ${index}`), { code: 'COMMERCIAL_CONFIG_INVALID' })
    codes.add(code)
    const percentOff = entry.percentOff === undefined ? null : integer(entry.percentOff, 'percentOff', { min: 1 })
    if (percentOff !== null && percentOff > 100) throw Object.assign(new Error('percentOff cannot exceed 100'), { code: 'COMMERCIAL_CONFIG_INVALID' })
    const amountOffMinor = entry.amountOffMinor === undefined ? null : integer(entry.amountOffMinor, 'amountOffMinor', { min: 1 })
    if ((percentOff === null) === (amountOffMinor === null)) throw Object.assign(new Error('Choose exactly one of percentOff or amountOffMinor'), { code: 'COMMERCIAL_CONFIG_INVALID' })
    return {
      code,
      percentOff,
      amountOffMinor,
      maxRedemptions: integer(entry.maxRedemptions ?? 1, 'maxRedemptions', { min: 1 }),
      active: entry.active !== false,
    }
  })
}

export function parseCreditPacks(env = process.env, provider = 'stripe') {
  const variable = provider === 'razorpay' ? 'RAZORPAY_CREDIT_PACKS' : 'STRIPE_CREDIT_PACKS'
  const value = jsonConfig(env[variable], variable, [])
  if (!Array.isArray(value)) throw Object.assign(new Error(`${variable} must be an array`), { code: 'COMMERCIAL_CONFIG_INVALID' })
  const ids = new Set()
  return value.map((entry, index) => {
    const id = String(entry?.id || '').trim()
    if (!/^[a-z0-9][a-z0-9_-]{1,40}$/.test(id) || ids.has(id)) throw Object.assign(new Error(`Invalid or duplicate credit pack at index ${index}`), { code: 'COMMERCIAL_CONFIG_INVALID' })
    ids.add(id)
    const pack = {
      id,
      llmCalls: integer(entry.llmCalls || 0, 'llmCalls'),
      sttSeconds: integer(entry.sttSeconds || 0, 'sttSeconds'),
      amountMinor: integer(entry.amountMinor, 'amountMinor', { min: 1 }),
      currency: String(entry.currency || '').trim().toLowerCase(),
    }
    if (!pack.llmCalls && !pack.sttSeconds) throw Object.assign(new Error(`Credit pack ${id} has no entitlement`), { code: 'COMMERCIAL_CONFIG_INVALID' })
    if (!/^[a-z]{3}$/.test(pack.currency)) throw Object.assign(new Error(`Credit pack ${id} has an invalid currency`), { code: 'COMMERCIAL_CONFIG_INVALID' })
    if (provider === 'stripe') {
      pack.priceId = String(entry.priceId || '').trim()
      if (!pack.priceId) throw Object.assign(new Error(`Stripe credit pack ${id} needs a priceId`), { code: 'COMMERCIAL_CONFIG_INVALID' })
    }
    return pack
  })
}

export function getCreditPack(packs, id) {
  return (packs || []).find(pack => pack.id === String(id || '')) || null
}

export function commissionConfig(env = process.env) {
  const enabled = String(env.COMMERCIAL_COMMISSION_ENABLED || '').trim() === '1'
  return {
    enabled,
    referralRateBps: integer(env.COMMERCIAL_REFERRAL_RATE_BPS || 0, 'COMMERCIAL_REFERRAL_RATE_BPS'),
    affiliateRateBps: integer(env.COMMERCIAL_AFFILIATE_RATE_BPS || 0, 'COMMERCIAL_AFFILIATE_RATE_BPS'),
  }
}
