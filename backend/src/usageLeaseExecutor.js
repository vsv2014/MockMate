// Runtime-neutral execution helpers for durable usage leases.
//
// Stores that predate leases can still use the legacy counter callbacks. A store
// that advertises any part of the durable contract must implement all of it;
// silently falling back would split one request's accounting across two systems.
import crypto from 'node:crypto'
import { normalizeRefundUnits } from './usageLeaseUtils.js'

const DURABLE_METHODS = [
  'reserveUsageLease', 'markUsageLeaseDispatched', 'heartbeatUsageLease',
  'requestUsageLeaseSettlement', 'settleUsageLease',
]

const heartbeats = new WeakMap()
const settlements = new WeakMap()

function identity(reservation) {
  return {
    userId: reservation.userId,
    period: reservation.period,
    leaseId: reservation.leaseId,
    ownerId: reservation.ownerId,
  }
}

function durableMethodState(backend) {
  const present = DURABLE_METHODS.filter(method => typeof backend?.[method] === 'function')
  return { present, complete: present.length === DURABLE_METHODS.length }
}

export function hasDurableUsageLeaseContract(backend) {
  return durableMethodState(backend).complete
}

function assertDurableContract(backend) {
  const { present, complete } = durableMethodState(backend)
  if (complete) return true
  if (present.length) {
    const missing = DURABLE_METHODS.filter(method => typeof backend?.[method] !== 'function')
    throw new Error(`Incomplete durable usage lease store contract (missing: ${missing.join(', ')})`)
  }
  return false
}

/**
 * Reserve either a durable lease or a legacy counter reservation.
 * `legacyReserve` receives the same normalized input and returns a boolean.
 */
export async function reserveMeteredUsage(backend, input, legacyReserve) {
  if (assertDurableContract(backend)) {
    const lease = await backend.reserveUsageLease({
      ...input,
      leaseId: input.leaseId || crypto.randomUUID(),
      ownerId: input.ownerId || crypto.randomUUID(),
    })
    if (!lease) return null
    return {
      ...lease, userId: String(input.userId), period: input.period, durable: true,
    }
  }
  if (typeof legacyReserve !== 'function') {
    throw new Error('A usage reservation requires a durable store or legacy counter adapter')
  }
  const accepted = await legacyReserve(input)
  if (!accepted) return null
  return {
    legacy: true, userId: String(input.userId), period: input.period,
    kind: input.kind, reservedUnits: Number(input.units),
    providerAttempted: input.providerAttempted === true,
  }
}

function stopHeartbeat(reservation) {
  const stop = heartbeats.get(reservation)
  if (!stop) return
  heartbeats.delete(reservation)
  stop()
}

/**
 * Mark a reserved lease as dispatched and keep it alive while its owner works.
 * The returned stop function is also called automatically by settlement.
 */
export function dispatchMeteredUsage(backend, reservation, {
  expiresAt, now = Date.now, ttlMs = 60_000, heartbeatIntervalMs = 30_000,
  heartbeat = true, onHeartbeatError = () => {},
} = {}) {
  if (!reservation?.durable) return () => {}
  if (typeof backend?.markUsageLeaseDispatched !== 'function') {
    throw new Error('Durable usage lease dispatch is unavailable')
  }
  const at = Number(now())
  const dispatched = backend.markUsageLeaseDispatched({
    ...identity(reservation), now: at, ...(expiresAt === undefined ? {} : { expiresAt }),
  })
  // This function intentionally returns a promise when dispatch is asynchronous;
  // callers must await it before starting provider work.
  return Promise.resolve(dispatched).then(current => {
    if (!current) throw new Error('Usage lease dispatch was not accepted')
    Object.assign(reservation, current, { durable: true })
    if (!heartbeat) return () => {}
    if (!Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1) {
      throw new Error('Invalid usage lease heartbeat interval')
    }
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new Error('Invalid usage lease heartbeat TTL')
    const timer = setInterval(() => {
      Promise.resolve().then(() => backend.heartbeatUsageLease({
        ...identity(reservation), now: now(), ttlMs,
      })).then(current => {
        if (!current) stopHeartbeat(reservation)
      }).catch(error => onHeartbeatError(error))
    }, heartbeatIntervalMs)
    timer.unref?.()
    const stop = () => clearInterval(timer)
    heartbeats.set(reservation, stop)
    return stop
  })
}

/**
 * Persist refund intent and then settle the owned lease. Concurrent callers share
 * one operation; a failed operation can be retried with the same refund amount.
 */
export function settleMeteredUsage(backend, reservation, {
  refundUnits = 0, reason = 'executor_closed', now = Date.now, legacyRelease,
} = {}) {
  if (!reservation) return Promise.resolve(null)
  stopHeartbeat(reservation)
  const refund = normalizeRefundUnits(refundUnits, reservation.reservedUnits)
  const previous = settlements.get(reservation)
  if (previous) {
    if (previous.refund !== refund) {
      return Promise.reject(Object.assign(new Error('Usage lease settlement was already requested with a different refund'), {
        code: 'USAGE_LEASE_CONFLICT',
      }))
    }
    return previous.promise
  }

  let promise
  if (reservation.durable) {
    promise = (async () => {
      const requested = await backend.requestUsageLeaseSettlement({
        ...identity(reservation), refundUnits: refund, now: now(), reason,
      })
      if (!requested) throw new Error('Usage lease settlement was not accepted')
      const result = await backend.settleUsageLease({
        ...identity(reservation), now: now(),
      })
      if (!result) throw new Error('Usage lease settlement was not accepted')
      return result
    })()
  } else {
    promise = (async () => {
      if (!refund) return null
      if (typeof legacyRelease !== 'function') throw new Error('Legacy usage release adapter is unavailable')
      return legacyRelease(refund)
    })()
  }
  settlements.set(reservation, { refund, promise })
  void promise.catch(() => {
    const current = settlements.get(reservation)
    if (current?.promise === promise) settlements.delete(reservation)
  })
  return promise
}

export function stopUsageLeaseHeartbeat(reservation) {
  stopHeartbeat(reservation)
}
