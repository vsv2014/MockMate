// Runtime-neutral validation and state helpers for durable usage leases.
// Timestamps are numeric milliseconds at the storage boundary so file and Mongo
// backends expose the same contract without Date/number conversion drift.

export const USAGE_LEASE_FIELDS = Object.freeze({
  stt: 'sttSeconds', llm: 'llmCalls',
  creditStt: 'creditSttSeconds', creditLlm: 'creditLlmCalls',
})

export function usageLeaseField(kind) {
  const field = USAGE_LEASE_FIELDS[kind]
  if (!field) throw new Error(`Unsupported usage lease kind: ${kind}`)
  return field
}

function requiredString(value, name) {
  const text = String(value || '').trim()
  if (!text || text.length > 200) throw new Error(`Invalid usage lease ${name}`)
  return text
}

function timestamp(value, name) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(`Invalid usage lease ${name}`)
  return number
}

export function normalizeUsageLeaseReservation(input = {}) {
  const kind = requiredString(input.kind, 'kind')
  const units = Number(input.units)
  if (!Number.isSafeInteger(units) || units < 1) throw new Error('Invalid usage lease units')
  const limit = input.limit == null ? Infinity : Number(input.limit)
  if (Number.isNaN(limit) || limit < 0) throw new Error('Invalid usage lease limit')
  const now = timestamp(input.now ?? Date.now(), 'now')
  const ttlMs = timestamp(input.ttlMs ?? 300_000, 'ttlMs')
  return {
    userId: requiredString(input.userId, 'userId'),
    period: requiredString(input.period, 'period'),
    kind,
    field: usageLeaseField(kind),
    limit,
    units,
    leaseId: requiredString(input.leaseId, 'leaseId'),
    ownerId: requiredString(input.ownerId, 'ownerId'),
    now,
    expiresAt: now + ttlMs,
    // Post-provider top-ups are marked here so crash reconciliation never
    // mistakes possible paid work for an untouched reservation.
    providerAttempted: input.providerAttempted === true,
  }
}

export function makeUsageLease(spec) {
  return {
    leaseId: spec.leaseId,
    ownerId: spec.ownerId,
    kind: spec.kind,
    state: 'reserved',
    reservedUnits: spec.units,
    refundedUnits: 0,
    consumedUnits: 0,
    expiresAt: spec.expiresAt,
    createdAt: spec.now,
    updatedAt: spec.now,
    dispatchedAt: null,
    settlementRequestedAt: null,
    refundUnits: 0,
    settledAt: null,
    reason: null,
    providerAttempted: Boolean(spec.providerAttempted),
  }
}

export function normalizeUsageLeaseIdentity(input = {}) {
  return {
    userId: requiredString(input.userId, 'userId'),
    period: requiredString(input.period, 'period'),
    leaseId: requiredString(input.leaseId, 'leaseId'),
    ownerId: requiredString(input.ownerId, 'ownerId'),
    now: timestamp(input.now ?? Date.now(), 'now'),
  }
}

export function normalizeRefundUnits(value, reservedUnits) {
  const refund = Number(value)
  if (!Number.isSafeInteger(refund) || refund < 0 || refund > reservedUnits) {
    throw new Error('Invalid usage lease refund')
  }
  return refund
}

export function sameLeaseReservation(lease, spec) {
  return lease.ownerId === spec.ownerId
    && lease.kind === spec.kind
    && Number(lease.reservedUnits) === spec.units
    && Boolean(lease.providerAttempted) === Boolean(spec.providerAttempted)
}

export function findUsageLease(usage, leaseId) {
  return (usage?.leases || []).find(lease => lease.leaseId === leaseId) || null
}

export function usageLeaseResult(status, lease) {
  return { status, lease }
}
