// Durable ownership for managed STT stream slots. These records are separate
// from monthly usage leases: a slot limits simultaneous provider connections,
// while a usage lease meters the audio consumed by that connection.

export const STT_STREAM_SLOT_METHODS = Object.freeze([
  'acquireSttStream', 'heartbeatSttStream', 'releaseSttStream', 'reconcileSttStreams',
])

function requiredString(value, name) {
  const text = String(value || '').trim()
  if (!text || text.length > 200) throw new Error(`Invalid STT stream ${name}`)
  return text
}

function timestamp(value, name, { positive = false } = {}) {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 0 || (positive && number < 1)) {
    throw new Error(`Invalid STT stream ${name}`)
  }
  return number
}

export function assertDurableSttStreamSlotContract(backend) {
  const present = STT_STREAM_SLOT_METHODS.filter(method => typeof backend?.[method] === 'function')
  if (present.length && present.length !== STT_STREAM_SLOT_METHODS.length) {
    const missing = STT_STREAM_SLOT_METHODS.filter(method => typeof backend?.[method] !== 'function')
    throw new Error(`Incomplete durable STT stream slot contract (missing: ${missing.join(', ')})`)
  }
  return present.length === STT_STREAM_SLOT_METHODS.length
}

export function normalizeSttStreamAcquisition(input = {}) {
  const now = timestamp(input.now ?? Date.now(), 'time')
  const ttlMs = timestamp(input.ttlMs ?? 30_000, 'TTL', { positive: true })
  const maxStreams = timestamp(input.maxStreams ?? 2, 'stream limit', { positive: true })
  const globalMaxStreams = timestamp(input.globalMaxStreams ?? 256, 'global stream limit', { positive: true })
  if (maxStreams > 64 || globalMaxStreams > 10_000) throw new Error('Invalid STT stream limit')
  const expiresAt = now + ttlMs
  if (!Number.isSafeInteger(expiresAt)) throw new Error('Invalid STT stream expiry')
  return {
    userId: requiredString(input.userId, 'userId'),
    streamId: requiredString(input.streamId, 'streamId'),
    ownerId: requiredString(input.ownerId, 'ownerId'),
    now,
    ttlMs,
    expiresAt,
    maxStreams,
    globalMaxStreams,
  }
}

export function normalizeSttStreamIdentity(input = {}) {
  return {
    userId: requiredString(input.userId, 'userId'),
    streamId: requiredString(input.streamId, 'streamId'),
    ownerId: requiredString(input.ownerId, 'ownerId'),
    now: timestamp(input.now ?? Date.now(), 'time'),
  }
}

export function normalizeSttStreamHeartbeat(input = {}) {
  const identity = normalizeSttStreamIdentity(input)
  const ttlMs = timestamp(input.ttlMs ?? 30_000, 'TTL', { positive: true })
  const expiresAt = identity.now + ttlMs
  if (!Number.isSafeInteger(expiresAt)) throw new Error('Invalid STT stream expiry')
  return { ...identity, ttlMs, expiresAt }
}

export function normalizeSttStreamReconcileOptions(options = {}) {
  const now = timestamp(options.now ?? Date.now(), 'time')
  const maxCandidates = timestamp(options.maxCandidates ?? 100, 'candidate limit', { positive: true })
  if (maxCandidates > 1000) throw new Error('Invalid STT stream candidate limit')
  return { now, maxCandidates }
}

export function sttStreamSlotFromDocument(document) {
  if (!document) return null
  const value = typeof document.toObject === 'function' ? document.toObject() : document
  const expiresAt = value.expiresAt == null ? null
    : value.expiresAt instanceof Date ? value.expiresAt.getTime() : Number(value.expiresAt)
  return { ...value, userId: String(value.userId), expiresAt }
}
