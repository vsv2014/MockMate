// Usage metering for the managed-AI proxy. Runs after requireAuth.
import { withManagedTextRouting, currentRequestTrace } from '../../../api/_lib/traceContext.js'
import { describeManagedTextAvailability } from '../../../api/_lib/core.js'
import { store, currentPeriod } from '../store.js'
import { REHEARSAL_JSON_ATTEMPTS_PER_STAGE } from '../../../shared/rehearsal/attemptBudget.js'
import { effectivePlan, limitFor, measureInputChars, estimateLlmUnits, rehearsalOperation, canonicalLlmPath } from '../plans.js'
import { dispatchMeteredUsage, reserveMeteredUsage, settleMeteredUsage } from '../usageLeaseExecutor.js'
import { CREDIT_PERIOD, legacyReleaseForReservation, reserveCreditFallback } from '../creditMeter.js'

// Re-exported for existing consumers/tests; the definitions live in plans.js
// (single source of truth — blast-radius review fix).
export { measureInputChars, estimateLlmUnits }

/** Lease size reserved per streaming grant — matches the Deepgram grant TTL. */
// NOTE: the old read-only checkSttQuota gate was removed in b6494a9: /transcribe
// now reserves the server-probed media duration atomically before provider spend
// (the read-only check allowed "1s remaining → upload a long clip" overruns).
export const STT_GRANT_LEASE_SECONDS = 300
export const REQUEST_LEASE_TTL_MS = 60_000
export const REQUEST_LEASE_HEARTBEAT_MS = 30_000

function legacyLlmReserve(backend, input) {
  const units = Math.max(1, Number(input.units) || 1)
  return units > 1
    ? backend.reserveLlmUsage(input.userId, input.period, input.limit, units)
    : backend.reserveLlmUsage(input.userId, input.period, input.limit)
}

function legacyLlmRelease(backend, reservation, refund) {
  const units = Math.max(1, Number(reservation.reservedUnits) || 1)
  if (units === 1 && refund === 1) return backend.releaseLlmUsage(reservation.userId, reservation.period)
  return backend.releaseLlmUsage(reservation.userId, reservation.period, refund)
}

async function dispatchRequestLease(req, reservation, legacyRelease) {
  if (!reservation?.durable) return
  try {
    await dispatchMeteredUsage(store(), reservation, {
      expiresAt: Date.now() + REQUEST_LEASE_TTL_MS,
      ttlMs: REQUEST_LEASE_TTL_MS,
      heartbeatIntervalMs: REQUEST_LEASE_HEARTBEAT_MS,
      onHeartbeatError: error => console.error('[meter] usage lease heartbeat failed:', error?.message || error),
    })
  } catch (error) {
    // No provider work has started yet. Make a best effort to release the
    // undispatched reservation; the watchdog remains the final recovery path.
    try {
      await settleMeteredUsage(store(), reservation, {
        refundUnits: reservation.reservedUnits, reason: 'dispatch_failed',
        legacyRelease,
      })
    } catch (settlementError) {
      console.error('[meter] dispatch cleanup failed:', settlementError?.message || settlementError)
    }
    throw error
  }
}

async function settleRequestLease(req, reservation, refundUnits, reason, legacyRelease) {
  if (!reservation) return null
  return settleMeteredUsage(store(), reservation, { refundUnits, reason, legacyRelease })
}

/**
 * STT lease reservation (round-6 review): replaces the read-only remaining-check
 * for the streaming-grant path. The lease is reserved ATOMICALLY (one conditional
 * update in Mongo; see store.reserveSttUsage) BEFORE the route mints the Deepgram
 * grant, so concurrent requests cannot all pass the same remaining-check and
 * overrun the allowance, and no grant can ever be returned unmetered. If minting
 * fails the route releases the lease via opts.onSttRelease. Skipped for local
 * device-local accounts (parity with checkCap); fail-closed like checkCap.
 */
export async function reserveSttLease(req, res, next) {
  if (!process.env.MONGO_URI) { req._sttLeaseSeconds = 0; return next() }
  const backend = store()
  try {
    const user = await backend.findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Your session expired. Please sign in again.', code: 'unauthorized' })
    const plan = effectivePlan(user)
    const period = currentPeriod()
    const limit = limitFor(plan).sttSeconds
    let reservation = await reserveMeteredUsage(backend, {
      userId: req.userId, period, kind: 'stt', limit,
      units: STT_GRANT_LEASE_SECONDS, ttlMs: REQUEST_LEASE_TTL_MS, now: Date.now(),
    }, input => backend.reserveSttUsage(input.userId, input.period, input.limit, input.units))
    let creditReservation = null
    if (!reservation) {
      creditReservation = await reserveCreditFallback(backend, {
        userId: req.userId, kind: 'stt', units: STT_GRANT_LEASE_SECONDS,
        ttlMs: REQUEST_LEASE_TTL_MS, now: Date.now(),
      })
      reservation = creditReservation
    }
    if (!reservation || (reservation.durable && reservation.state !== 'reserved')) {
      return res.status(402).json({
        error: 'You’ve used this month’s voice-transcription allowance and available credits. It resets next billing period, or upgrade for more.',
        code: 'stt_quota_exhausted',
        period,
      })
    }
    req._sttLeaseSeconds = STT_GRANT_LEASE_SECONDS
    req._sttLeaseReservation = reservation
    req._sttCredit = Boolean(creditReservation)
    // Pin the usage period: a grant minted before midnight on month-end must
    // release its own reservation, not next month's allowance.
    req._sttLeasePeriod = creditReservation ? CREDIT_PERIOD : period
    await dispatchRequestLease(req, reservation, legacyReleaseForReservation(backend, reservation,
      refund => backend.releaseSttUsage(req.userId, req._sttLeasePeriod, refund)))
    next()
  } catch (e) {
    console.error('[meter] reserveSttLease failed (blocking):', e.message)
    return res.status(503).json({ error: 'Usage metering is temporarily unavailable. Try again in a moment.', code: 'metering_unavailable' })
  }
}

/** Settle a legacy/durable grant reservation after minting or a mint failure. */
export async function settleSttLease(req, refundUnits, reason = 'stt_grant_closed') {
  const reservation = req._sttLeaseReservation
  if (!reservation) return null
  const backend = store()
  return settleMeteredUsage(backend, reservation, {
    refundUnits, reason,
    legacyRelease: legacyReleaseForReservation(backend, reservation, refund => backend.releaseSttUsage(req.userId, req._sttLeasePeriod || currentPeriod(), refund)),
  })
}

export async function checkCap(req, res, next) {
  if (!process.env.MONGO_URI) { req._plan = 'local'; return next() }
  const backend = store()
  try {
    const user = await backend.findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Account not found' })
    const plan = effectivePlan(user)
    const limit = limitFor(plan)
    const maxInputChars = limit?.maxInputChars || (plan === 'free' ? 80_000 : 320_000)
    const inputChars = measureInputChars(req.body)
    if (inputChars > maxInputChars) {
      return res.status(413).json({
        error: 'This request is too large for your current plan limit. Trim the attached text or upgrade your plan.',
        code: 'input_too_large',
      })
    }
    const units = estimateLlmUnits(req.body, req.path)
    const period = currentPeriod()
    let reservation = await reserveMeteredUsage(backend, {
      userId: req.userId, period, kind: 'llm', limit: limit.llmCalls,
      units, ttlMs: REQUEST_LEASE_TTL_MS, now: Date.now(),
    }, input => legacyLlmReserve(backend, input))
    let creditReservation = null
    if (!reservation) {
      creditReservation = await reserveCreditFallback(backend, {
        userId: req.userId, kind: 'llm', units, ttlMs: REQUEST_LEASE_TTL_MS, now: Date.now(),
      })
      reservation = creditReservation
    }
    if (!reservation || (reservation.durable && reservation.state !== 'reserved')) {
      return res.status(402).json({
        error: "You've reached your monthly MockMate AI limit and available credits. Upgrade, add credits, or use your own API key in Settings.",
        code: 'limit_reached',
      })
    }
    req._plan = creditReservation ? 'credit' : plan
    req._credit = Boolean(creditReservation)
    req._llmReserved = true
    req._llmUnits = units
    req._llmPeriod = creditReservation ? CREDIT_PERIOD : period
    req._llmLeaseReservation = reservation
    await dispatchRequestLease(req, reservation, legacyReleaseForReservation(backend, reservation,
      refund => legacyLlmRelease(backend, reservation, refund)))
    // Some route adapters can return before their normal metering hook. The
    // response hooks are a final refund safety net; normal hooks settle first.
    const releaseOnResponse = () => {
      if (req._llmReserved) void releaseLlm(req)
    }
    res?.once?.('finish', releaseOnResponse)
    res?.once?.('close', releaseOnResponse)
    next()
  } catch (e) {
    console.error('[meter] checkCap failed (blocking):', e.message)
    return res.status(503).json({
      error: 'Usage metering is temporarily unavailable. Try again in a moment, or switch to your own API key in Settings.',
      code: 'metering_unavailable',
    })
  }
}

function llmSettlementRelease(req, reservation) {
  const backend = store()
  return legacyReleaseForReservation(backend, reservation, refund => legacyLlmRelease(backend, reservation, refund))
}

export async function recordLlm(req) {
  if (req._rehearsalLlmSettled || req._llmSettled) return
  if (req._llmReserved) {
    req._llmReserved = false
    req._llmSettled = true
    const reservation = req._llmLeaseReservation
    const rehearsal = !req._credit && rehearsalOperation(req.body, req.path)
    if (rehearsal) {
      // Mark before awaiting the refund; concurrent or repeated settlement must
      // never fall through to the unreserved/local addUsage path.
      req._rehearsalLlmSettled = true
      const policy = currentRequestTrace()?.managedText
      const unused = policy && Number.isSafeInteger(policy.limit) && Number.isSafeInteger(policy.remaining)
        ? Math.max(0, Math.min(req._llmUnits, policy.remaining)) : 0
      try {
        await settleRequestLease(req, reservation, unused, 'llm_consumed',
          llmSettlementRelease(req, reservation))
      } catch (e) { console.error('[meter] rehearsal settlement failed:', e.message) }
    } else {
      // The counter was already incremented at reservation. A durable lease
      // still needs a zero-refund settlement; legacy accounting is complete.
      try {
        await settleRequestLease(req, reservation, 0, 'llm_consumed',
          llmSettlementRelease(req, reservation))
      } catch (e) { console.error('[meter] LLM settlement failed:', e.message) }
    }
    return
  }
  // A request with a reservation must never fall through to addUsage after a
  // release/settlement race. Truly unreserved local callers retain old behavior.
  if (req._llmLeaseReservation) return
  const units = Math.max(1, Number(req._llmUnits) || 1)
  try { await store().addUsage(req.userId, req._llmPeriod || currentPeriod(), { llmCalls: units }) }
  catch (e) { console.error('[meter] recordLlm failed:', e.message) }
}

export async function releaseLlm(req) {
  if (req._rehearsalLlmSettled || req._llmSettled || !req._llmReserved) return
  req._llmReserved = false
  req._llmSettled = true
  if (!req._credit && rehearsalOperation(req.body, req.path)) req._rehearsalLlmSettled = true
  const reservation = req._llmLeaseReservation
  const units = Math.max(1, Number(req._llmUnits) || 1)
  try {
    await settleRequestLease(req, reservation, units, 'llm_released',
      llmSettlementRelease(req, reservation))
  } catch (e) { console.error('[meter] releaseLlm failed:', e.message) }
}

function managedTextAliasesForPath(path) {
  const route = canonicalLlmPath(path)
  const envName = ['/api/hint-stream', '/api/hint'].includes(route) ? 'MOCKMATE_MANAGED_LIVE_PROVIDERS'
    : ['/api/interview', '/api/evaluate'].includes(route) ? 'MOCKMATE_MANAGED_SOLO_PROVIDERS' : null
  const configured = envName && process.env[envName]?.trim()
  return configured ? [...new Set(configured.split(',').map(alias => alias.trim()).filter(Boolean))] : null
}

export function describeManagedTextRouting() {
  const live = managedTextAliasesForPath('/api/hint-stream')
  const solo = managedTextAliasesForPath('/api/interview')
  if (!live && !solo) return null
  return {
    ...(live ? { live: describeManagedTextAvailability(live) } : {}),
    ...(solo ? { solo: describeManagedTextAvailability(solo) } : {}),
  }
}

export function enforceManagedModelPolicy(req, _res, next) {
  if (!process.env.MONGO_URI) return next()
  const allowedStrategy = req._credit ? 'balanced' : req._plan === 'max' ? 'quality' : req._plan === 'pro' ? 'balanced' : 'fast'
  req.body = {
    ...(req.body || {}),
    provider: '',
    profile: { ...(req.body?.profile || {}), modelStrategy: allowedStrategy },
  }
  const rehearsal = rehearsalOperation(req.body, req.path)
  const attemptLimit = rehearsal && req._llmReserved ? req._llmUnits : undefined
  return withManagedTextRouting(managedTextAliasesForPath(req.path), next, attemptLimit,
    rehearsal ? REHEARSAL_JSON_ATTEMPTS_PER_STAGE : undefined)
}
