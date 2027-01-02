import crypto from 'node:crypto'
import { store } from './store.js'
import { logEvent } from '../../api/_lib/traceContext.js'
import {
  commissionConfig, commissionFor, commissionRefundAdjustment, getCreditPack,
  hashGrowthSession, normalizeAttribution, normalizeCode, normalizeGrowthEvent,
  parseCreditPacks, parsePromoCodes,
} from './commercial.js'

const profileId = userId => `referral_profile:${userId}`
const claimId = userId => `referral_claim:${userId}`
const revenueId = (provider, eventId) => `revenue:${provider}:${eventId}`
const commissionId = (provider, eventId) => `commercial_commission:${provider}:${eventId}`
const refundId = (provider, eventId) => `refund:${provider}:${eventId}`
const creditPurchaseId = (provider, eventId) => `credit_purchase:${provider}:${eventId}`

function httpError(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function requiredId(value, name) {
  const id = String(value || '').trim()
  if (!id || id.length > 160 || !/^[a-zA-Z0-9:_-]+$/.test(id)) throw httpError(`${name} is invalid`, 'COMMERCIAL_ID_INVALID')
  return id
}

function minor(value, name, { nullable = false, min = 0 } = {}) {
  if (nullable && (value === null || value === undefined)) return null
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min) throw httpError(`${name} must be a non-negative integer`, 'COMMERCIAL_MONEY_INVALID')
  return number
}

export async function ensureReferralProfile(userId) {
  const id = requiredId(userId, 'userId')
  const existing = await store().getCommercialRecord(profileId(id))
  if (existing) return existing
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = `MM${crypto.randomBytes(7).toString('hex').toUpperCase()}`
    try {
      const result = await store().putCommercialRecord({
        id: profileId(id), kind: 'referral_profile', userId: id, referrerUserId: null, data: { code },
      })
      return result.record
    } catch (error) {
      if (error?.code !== 'REFERRAL_CODE_CONFLICT' && error?.code !== 11000) throw error
      // A rare random-code collision is retried; the profile idempotency key
      // also makes concurrent dashboard requests safe.
      const current = await store().getCommercialRecord(profileId(id))
      if (current) return current
    }
  }
  throw new Error('Could not allocate a referral code')
}

export async function findReferralProfileByCode(code) {
  const normalized = normalizeCode(code)
  if (!normalized) return null
  return store().findCommercialRecord({ kind: 'referral_profile', code: normalized })
}

export async function claimReferral(userIdOrInput, input = {}) {
  // Accept the route form and the object form used by internal callers.
  const userId = typeof userIdOrInput === 'object' && userIdOrInput !== null
    ? userIdOrInput.userId : userIdOrInput
  if (typeof userIdOrInput === 'object' && userIdOrInput !== null) input = userIdOrInput
  const id = requiredId(userId, 'userId')
  const code = normalizeCode(input.code || input.referralCode)
  const profile = await findReferralProfileByCode(code)
  if (!profile) throw httpError('That referral code is not recognized.', 'REFERRAL_NOT_FOUND', 404)
  if (String(profile.userId) === id) throw httpError('You cannot refer your own account.', 'SELF_REFERRAL', 409)
  const existing = await store().getCommercialRecord(claimId(id))
  if (existing) return { claim: existing, alreadyClaimed: true }
  const attribution = normalizeAttribution(input.attribution || input)
  const result = await store().putCommercialRecord({
    id: claimId(id), kind: 'referral_claim', userId: id, referrerUserId: String(profile.userId),
    data: { code: profile.data.code, attribution },
  })
  if (!result.created) return { claim: result.record, alreadyClaimed: true }
  // The claim itself is the referral funnel fact. A growth event is additive;
  // failure to write it must not undo a valid, durable claim.
  await recordGrowthEvent({
    userId: id, event: 'referral', internal: true, sessionId: `referral:${id}`,
    eventId: `referral:${id}`, attribution,
  }).catch(error => logEvent('warn', 'commercial', 'referral_growth_event_failed', { message: String(error?.message || error).slice(0, 300) }))
  return { claim: result.record, alreadyClaimed: false }
}

export async function checkoutAttribution({ userId, referralCode } = {}) {
  const id = requiredId(userId, 'userId')
  const existing = await store().getCommercialRecord(claimId(id))
  if (existing) return { referrerUserId: String(existing.referrerUserId), referralCode: existing.data?.code || null }
  if (!referralCode) return { referrerUserId: null, referralCode: null }
  const profile = await findReferralProfileByCode(referralCode)
  if (!profile) throw httpError('That referral code is not recognized.', 'REFERRAL_NOT_FOUND', 404)
  if (String(profile.userId) === id) throw httpError('You cannot refer your own account.', 'SELF_REFERRAL', 409)
  return { referrerUserId: String(profile.userId), referralCode: profile.data.code }
}

export async function resolveReferralForPurchase({ userId, referralCode } = {}) {
  return (await checkoutAttribution({ userId, referralCode })).referrerUserId
}

export async function validatePromotion(code) {
  const normalized = normalizeCode(code)
  const promotion = parsePromoCodes().find(entry => entry.code === normalized && entry.active)
  if (!promotion) return { valid: false, reason: 'not_found' }
  const redemptions = await store().countCommercialRecords({ kind: 'promo_redemption', code: promotion.code })
  if (redemptions >= promotion.maxRedemptions) return { valid: false, reason: 'limit_reached', promotion }
  return { valid: true, promotion: { code: promotion.code, percentOff: promotion.percentOff, amountOffMinor: promotion.amountOffMinor } }
}

export async function recordGrowthEvent(input = {}) {
  const normalized = normalizeGrowthEvent(input, { internal: input.internal === true })
  const userId = input.userId ? requiredId(input.userId, 'userId') : null
  const sessionHash = hashGrowthSession(normalized.sessionId)
  const id = `growth:${crypto.createHash('sha256').update(`${userId || 'anonymous'}:${sessionHash}:${normalized.eventId}`).digest('hex')}`
  const result = await store().putCommercialRecord({
    id, kind: 'growth', userId, referrerUserId: null,
    data: { event: normalized.event, sessionHash, attribution: normalized.attribution },
  })
  return { record: result.record, created: result.created }
}

export async function getGrowthSummary(userId) {
  const id = requiredId(userId, 'userId')
  const records = await store().listCommercialRecords({ kind: 'growth', userId: id, limit: 1000 })
  const events = {}
  let lastEventAt = null
  for (const record of records) {
    const event = record.data?.event
    if (!event) continue
    events[event] = (events[event] || 0) + 1
    if (!lastEventAt || String(record.createdAt) > lastEventAt) lastEventAt = record.createdAt
  }
  return { events, lastEventAt, actual: true, projections: null }
}

async function priorRevenueCount(userId) {
  if (!userId) return 0
  return store().countCommercialRecords({ kind: 'revenue', userId: String(userId) })
}

async function recordCommission({ provider, eventId, buyerId, referrerUserId, accounting, attributionSource }) {
  if (!referrerUserId) return null
  const affiliate = attributionSource === 'affiliate'
  const config = commissionConfig()
  const rateBps = affiliate ? config.affiliateRateBps : config.referralRateBps
  const result = commissionFor({
    grossMinor: accounting.grossMinor, feesMinor: accounting.feesMinor,
    aiCostMinor: accounting.aiCostMinor, refundMinor: 0,
    enabled: config.enabled && Boolean(referrerUserId), rateBps,
  })
  const record = {
    id: commissionId(provider, eventId), kind: 'commission', userId: String(referrerUserId), referrerUserId: String(referrerUserId),
    data: {
      provider, providerEventId: eventId, buyerId: String(buyerId || ''), amountMinor: result.commissionMinor,
      status: result.eligible ? 'eligible' : 'ineligible',
      reason: result.eligible ? 'settled_positive_margin' : (!config.enabled ? 'program_disabled' : !result.marginKnown ? 'cost_or_fee_reconciliation_required' : 'non_positive_margin'),
      rateBps,
    },
  }
  const saved = await store().putCommercialRecord(record)
  return saved.record
}

export async function recordSettlement(input = {}) {
  const provider = requiredId(input.provider, 'provider').toLowerCase()
  const eventId = requiredId(input.eventId, 'eventId')
  const userId = input.userId ? requiredId(input.userId, 'userId') : null
  const id = revenueId(provider, eventId)
  const existing = await store().getCommercialRecord(id)
  if (existing) {
    if (userId && String(existing.userId) !== String(userId)) {
      throw httpError('Revenue event belongs to another account', 'COMMERCIAL_OWNERSHIP_CONFLICT', 409)
    }
    return { record: existing, duplicate: true }
  }
  const grossMinor = minor(input.grossMinor, 'grossMinor')
  const feesMinor = minor(input.feesMinor, 'feesMinor', { nullable: true })
  const aiCostMinor = minor(input.aiCostMinor, 'aiCostMinor', { nullable: true })
  const currency = String(input.currency || '').trim().toLowerCase()
  if (!/^[a-z]{3}$/.test(currency)) throw httpError('Currency is invalid', 'COMMERCIAL_CURRENCY_INVALID')
  let referrerUserId = input.referrerUserId ? requiredId(input.referrerUserId, 'referrerUserId') : null
  let attributionWarning = null
  if (!referrerUserId && input.referralCode && userId) {
    try { referrerUserId = await resolveReferralForPurchase({ userId, referralCode: input.referralCode }) }
    catch (error) { attributionWarning = error?.code || 'referral_unresolved' }
  }
  if (referrerUserId && userId && referrerUserId === userId) {
    referrerUserId = null
    attributionWarning = 'SELF_REFERRAL'
  }
  const accounting = commissionFor({
    grossMinor, feesMinor, aiCostMinor, refundMinor: 0,
    enabled: false, rateBps: 0,
  })
  const priorPurchases = await priorRevenueCount(userId)
  const promoCode = normalizeCode(input.promoCode)
  const promoValidation = promoCode ? await validatePromotion(promoCode) : null
  const record = {
    id, kind: 'revenue', userId, referrerUserId,
    data: {
      provider, providerEventId: eventId, purchaseKind: String(input.purchaseKind || 'one_time'),
      currency, grossMinor, feesMinor, aiCostMinor, refundMinor: 0,
      marginKnown: accounting.marginKnown, netMinor: accounting.netMinor,
      status: accounting.marginKnown ? 'settled' : 'pending_reconciliation',
      paymentIntentId: input.paymentIntentId || null, checkoutSessionId: input.checkoutSessionId || null,
      promoCode, promoRejected: Boolean(promoCode && !promoValidation?.valid),
      attributionSource: input.attributionSource || (referrerUserId ? 'referral' : 'direct'),
      attributionWarning,
    },
  }
  const saved = await store().putCommercialRecord(record)
  if (!saved.created) return { record: saved.record, duplicate: true }
  await recordCommission({ provider, eventId, buyerId: userId, referrerUserId, accounting, attributionSource: record.data.attributionSource })

  let promoAccepted = false
  if (record.data.promoCode && promoValidation?.valid) {
    const redemption = await store().putCommercialRecord({
      id: `promo_redemption:${provider}:${eventId}`, kind: 'promo_redemption', userId, referrerUserId,
      data: { code: record.data.promoCode, providerEventId: eventId, provider },
    })
    promoAccepted = redemption.created
  }

  const sessionId = `revenue:${provider}:${eventId}`
  await recordGrowthEvent({ userId, event: 'payment_verified', internal: true, sessionId, eventId: `payment:${provider}:${eventId}`, attribution: { utm_source: record.data.attributionSource } }).catch(error => logEvent('warn', 'commercial', 'growth_event_failed', { event: 'payment_verified', message: String(error?.message || error).slice(0, 300) }))
  if (record.data.purchaseKind === 'subscription') {
    await recordGrowthEvent({ userId, event: 'upgrade', internal: true, sessionId, eventId: `upgrade:${provider}:${eventId}` }).catch(error => logEvent('warn', 'commercial', 'growth_event_failed', { event: 'upgrade', message: String(error?.message || error).slice(0, 300) }))
  }
  if (priorPurchases > 0) {
    await recordGrowthEvent({ userId, event: 'repeat_purchase', internal: true, sessionId, eventId: `repeat:${provider}:${eventId}` }).catch(error => logEvent('warn', 'commercial', 'growth_event_failed', { event: 'repeat_purchase', message: String(error?.message || error).slice(0, 300) }))
  }
  return { record: saved.record, duplicate: false, promoAccepted }
}

export async function recordRefund(input = {}) {
  const provider = requiredId(input.provider, 'provider').toLowerCase()
  const eventId = requiredId(input.eventId, 'eventId')
  const refundMinor = minor(input.refundMinor, 'refundMinor', { min: 1 })
  const id = refundId(provider, eventId)
  const existing = await store().getCommercialRecord(id)
  if (existing) {
    if (input.userId && existing.userId && String(existing.userId) !== String(input.userId)) {
      throw httpError('Refund event belongs to another account', 'COMMERCIAL_OWNERSHIP_CONFLICT', 409)
    }
    if (existing.data?.purchaseKind === 'credit' && existing.userId && typeof store().freezeCredits === 'function') {
      await store().freezeCredits(existing.userId)
    }
    return { record: existing, duplicate: true }
  }
  let original = input.originalEventId
    ? await store().getCommercialRecord(revenueId(provider, input.originalEventId))
    : await store().findCommercialRecord({ kind: 'revenue', paymentIntentId: input.paymentIntentId || '' })
  if (!original && input.checkoutSessionId) original = await store().findCommercialRecord({ kind: 'revenue', checkoutSessionId: input.checkoutSessionId })
  const originalData = original?.data || {}
  const originalCommission = originalData.providerEventId
    ? await store().getCommercialRecord(commissionId(provider, originalData.providerEventId)) : null
  const adjustment = original
    ? commissionRefundAdjustment({
      originalCommissionMinor: originalCommission?.data?.amountMinor || 0,
      grossMinor: originalData.grossMinor, refundMinor,
    })
    : 0
  const record = {
    id, kind: 'refund', userId: original?.userId || (input.userId ? requiredId(input.userId, 'userId') : null),
    referrerUserId: original?.referrerUserId || null,
    data: {
      provider, providerEventId: eventId, originalEventId: originalData.providerEventId || input.originalEventId || null,
      purchaseKind: originalData.purchaseKind || null,
      refundMinor, grossMinor: originalData.grossMinor || null,
      commissionAdjustmentMinor: adjustment, netMinor: original ? -refundMinor : null,
      status: original ? 'settled' : 'needs_reconciliation', paymentIntentId: input.paymentIntentId || originalData.paymentIntentId || null,
      checkoutSessionId: input.checkoutSessionId || originalData.checkoutSessionId || null,
    },
  }
  const creditsFrozen = Boolean(originalData.purchaseKind === 'credit' && record.userId
    && typeof store().freezeCredits === 'function' && await store().freezeCredits(record.userId))
  const saved = await store().putCommercialRecord(record)
  if (!saved.created) return { record: saved.record, duplicate: true, creditsFrozen }
  await recordGrowthEvent({
    userId: record.userId, event: 'refund', internal: true, sessionId: `refund:${provider}:${eventId}`,
    eventId: `refund:${provider}:${eventId}`,
  }).catch(error => logEvent('warn', 'commercial', 'growth_event_failed', { event: 'refund', message: String(error?.message || error).slice(0, 300) }))
  return { record: saved.record, duplicate: false, commissionAdjustmentMinor: adjustment, creditsFrozen }
}

export async function activateCreditPurchase({ provider, eventId, userId, pack }) {
  const id = requiredId(eventId, 'eventId')
  const buyerId = requiredId(userId, 'userId')
  const purchaseId = `${provider}:${id}`
  const recordId = creditPurchaseId(provider, id)
  const existing = await store().getCommercialRecord(recordId)
  if (existing) {
    if (String(existing.userId) !== buyerId) throw new Error('Credit purchase belongs to another account')
    return { record: existing, duplicate: true, applied: false }
  }
  const result = await store().applyCreditPurchase(buyerId, {
    purchaseId, llmCalls: pack.llmCalls, sttSeconds: pack.sttSeconds,
  })
  const saved = await store().putCommercialRecord({
    id: recordId, kind: 'credit_purchase', userId: buyerId, referrerUserId: null,
    data: { provider, providerEventId: id, purchaseId, llmCalls: pack.llmCalls, sttSeconds: pack.sttSeconds },
  })
  return { record: saved.record, duplicate: !result.applied || !saved.created, applied: result.applied }
}

export async function getCreditStatus(userId) {
  const id = requiredId(userId, 'userId')
  const llmCalls = await store().getCreditBalance(id, 'llm')
  const sttSeconds = await store().getCreditBalance(id, 'stt')
  const [purchases, lifetime] = await Promise.all([
    store().listCommercialRecords({ kind: 'credit_purchase', userId: id, limit: 1000 }),
    store().getUsage(id, 'lifetime'),
  ])
  return { llmCalls, sttSeconds, purchases: purchases.length, frozen: Boolean(lifetime?.creditFrozen), actual: true }
}

export async function getReferralDashboard(userId) {
  const id = requiredId(userId, 'userId')
  const profile = await ensureReferralProfile(id)
  const [claims, revenues, commissions, refunds] = await Promise.all([
    store().listCommercialRecords({ kind: 'referral_claim', referrerUserId: id, limit: 1000 }),
    store().listCommercialRecords({ kind: 'revenue', referrerUserId: id, limit: 1000 }),
    store().listCommercialRecords({ kind: 'commission', userId: id, limit: 1000 }),
    store().listCommercialRecords({ kind: 'refund', referrerUserId: id, limit: 1000 }),
  ])
  const grossMinor = revenues.reduce((sum, row) => sum + Number(row.data?.grossMinor || 0), 0)
  const refundsMinor = refunds.reduce((sum, row) => sum + Number(row.data?.refundMinor || 0), 0)
  const knownNet = revenues.every(row => row.data?.marginKnown)
  const netRevenueMinor = knownNet
    ? revenues.reduce((sum, row) => sum + Number(row.data?.netMinor || 0), 0) - refundsMinor : null
  const commissionMinor = commissions.reduce((sum, row) => sum + Number(row.data?.amountMinor || 0), 0)
    + refunds.reduce((sum, row) => sum + Number(row.data?.commissionAdjustmentMinor || 0), 0)
  const paidBuyers = new Set(revenues.map(row => String(row.userId)).filter(Boolean))
  return {
    code: profile.data.code,
    path: `/?ref=${encodeURIComponent(profile.data.code)}`,
    actual: {
      referrals: claims.length,
      paidReferrals: paidBuyers.size,
      grossMinor, refundsMinor, netRevenueMinor,
      commissionMinor: Math.max(0, commissionMinor),
      commissionStatus: revenues.some(row => !row.data?.marginKnown) ? 'pending_cost_or_fee_reconciliation' : 'reconciled',
    },
    projections: null,
  }
}

export function creditPackForRequest(provider, id) {
  return getCreditPack(parseCreditPacks(process.env, provider), id)
}
