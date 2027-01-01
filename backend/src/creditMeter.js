import { reserveMeteredUsage } from './usageLeaseExecutor.js'

export const CREDIT_PERIOD = 'lifetime'
const CREDIT_KINDS = new Set(['creditLlm', 'creditStt'])

export function isCreditReservation(reservation) {
  return CREDIT_KINDS.has(reservation?.kind)
}

export function creditKind(kind) {
  return kind === 'stt' || kind === 'creditStt' ? 'creditStt' : 'creditLlm'
}

function fields(kind) {
  const stt = kind === 'stt' || kind === 'creditStt'
  return stt
    ? { used: 'creditSttSeconds', purchased: 'creditSttPurchased' }
    : { used: 'creditLlmCalls', purchased: 'creditLlmPurchased' }
}

/**
 * Reserve purchased credits only after the ordinary plan reservation was
 * rejected. The lifetime Usage row stores purchased and currently reserved /
 * consumed units, so the existing durable lease settles refunds atomically.
 */
export async function reserveCreditFallback(backend, {
  userId, kind, units, ttlMs = 60_000, now = Date.now(), providerAttempted = false,
}) {
  if (typeof backend?.getUsage !== 'function' || typeof backend?.reserveCreditUsage !== 'function') return null
  const delta = Number(units)
  if (!Number.isSafeInteger(delta) || delta < 1) return null
  const usage = await backend.getUsage(userId, CREDIT_PERIOD)
  if (usage?.creditFrozen) return null
  const names = fields(kind)
  const purchased = Number(usage?.[names.purchased] || 0)
  const used = Number(usage?.[names.used] || 0)
  if (!Number.isSafeInteger(purchased) || !Number.isSafeInteger(used) || purchased - used < delta) return null
  const reservation = await reserveMeteredUsage(backend, {
    userId: String(userId), period: CREDIT_PERIOD, kind: creditKind(kind),
    limit: purchased, units: delta, ttlMs, now, providerAttempted,
  }, input => backend.reserveCreditUsage(input.userId, kind, input.units))
  if (!reservation || (reservation.durable && reservation.state !== 'reserved')) return null
  return reservation
}

export function legacyCreditRelease(backend, userId, kind) {
  return refund => backend.releaseCreditUsage(userId, kind, refund)
}

/** Choose the matching legacy refund adapter for either plan or credit leases. */
export function legacyReleaseForReservation(backend, reservation, fallback) {
  if (!isCreditReservation(reservation)) return fallback
  const kind = reservation.kind === 'creditStt' ? 'stt' : 'llm'
  return legacyCreditRelease(backend, reservation.userId, kind)
}
