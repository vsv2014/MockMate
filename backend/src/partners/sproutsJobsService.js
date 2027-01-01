import { normalizeSproutsJobPilotInput, normalizeSproutsPilotSummary } from '../../../shared/sproutsDataContract.js'
import { quoteSproutsJobSearch, searchSproutsJobs } from './sproutsData.js'

const error = (status, message) => Object.assign(new Error(message), { status })
const unavailable = () => error(503, 'Job intelligence pilot unavailable.')
const reconcile = () => error(503, 'Provider spend requires reconciliation. Do not retry this search.')
const forbidden = () => error(403, 'This account is not eligible for the job intelligence pilot.')
const cancelled = () => error(499, 'Job intelligence search cancelled.')

/**
 * No live default. An operator must supply an explicitly reviewed, durable
 * account/workspace ledger: entitlement (rights + spend grant), reserve
 * (atomically recheck those rights, account existence + available funds),
 * dispatch (one-time durable fence), settle (actual units), and uncertain
 * (retain funds pending reconciliation; never blindly refund on timeout).
 * All methods are account-bound and must reject unknown/cross-account leases.
 *
 * Credentials alone cannot activate this service. No in-memory budget fallback
 * or reuse of unrelated LLM/STT unit counters is allowed.
 */
export function createSproutsJobsService({ enabled = false, apiKey, ledger, fetchImpl } = {}) {
  const configured = enabled === true && typeof apiKey === 'string' && !!apiKey.trim()
    && ['entitlement', 'reserve', 'dispatch', 'settle', 'uncertain'].every(key => typeof ledger?.[key] === 'function')

  async function entitlement(userId) {
    if (!configured || typeof userId !== 'string' || !userId) return null
    let grant
    try { grant = await ledger.entitlement(userId) } catch { throw unavailable() }
    if (grant?.rightsApproved !== true || grant?.authorized !== true || !Number.isSafeInteger(grant.maxUnits) || grant.maxUnits <= 0) return null
    return grant
  }

  return {
    async availability(userId) {
      return { available: Boolean(await entitlement(userId)) }
    },
    async search(userId, input, { signal } = {}) {
      if (!configured) throw unavailable()
      if (!userId || typeof userId !== 'string') throw forbidden()
      let normalized
      try { normalized = normalizeSproutsJobPilotInput(input) }
      catch (e) { throw error(400, e.message) }
      const grant = await entitlement(userId)
      if (!grant) throw forbidden()
      if (signal?.aborted) throw cancelled()
      const options = { authorized: true, apiKey, signal, fetchImpl }
      let units
      try { units = await quoteSproutsJobSearch(options) } catch { throw unavailable() }
      if (signal?.aborted) throw cancelled()
      if (units > grant.maxUnits) throw error(402, 'This search exceeds the approved pilot spend limit.')
      const binding = { userId, provider: 'sproutsdata', operation: 'job_opening' }
      // Reserve even a zero-price quote: a price increase between quote and
      // dispatch must remain observable to the ledger and reconciliation gate.
      let reserved
      try { reserved = await ledger.reserve({ ...binding, units }) } catch { throw unavailable() }
      if (!reserved || typeof reserved !== 'string') throw error(402, 'Pilot spend reservation denied.')
      const lease = { ...binding, reservationId: reserved }
      if (signal?.aborted) {
        try { if (await ledger.settle({ ...lease, units: 0 }) !== true) throw reconcile() } catch { throw reconcile() }
        throw cancelled()
      }
      // Order: durable dispatch fence, then one paid search, then exact cost
      // settlement. Any ambiguity must retain the reservation for reconciliation.
      let dispatched
      try { dispatched = await ledger.dispatch(lease) } catch { throw reconcile() }
      if (dispatched !== true) throw reconcile()
      // Once dispatch has been marked, aborting/transport failure cannot be
      // assumed free. Avoid even the paid network call for a cancelled request.
      let response
      try {
        if (signal?.aborted) throw cancelled()
        response = await searchSproutsJobs(normalized.publicRole, options)
      } catch {
        try { await ledger.uncertain(lease) } catch { /* durable dispatched state remains */ }
        throw reconcile()
      }
      if (response.units > units) {
        // Provider prices can change between the free quote and paid request.
        // Record the observed charge even when it exceeded the estimate.
        try { await ledger.uncertain({ ...lease, observedUnits: response.units }) } catch {}
        throw reconcile()
      }
      try {
        if (await ledger.settle({ ...lease, units: response.units }) !== true) throw reconcile()
      } catch { throw reconcile() }
      if (signal?.aborted) throw cancelled()
      if (!response.summary) throw error(502, 'Job intelligence returned an invalid result.')
      return normalizeSproutsPilotSummary(response.summary)
    },
  }
}
