// Server-only lifecycle orchestration for an approved AgentCall pilot. No route
// mounts this controller. The real ledger is still a launch gate: it must be an
// atomic durable owner/operation store with approved vendor budget reservations,
// independent cost reconciliation and account-deletion fencing.
import { practiceMeetingPlatform, requireAgentCallConsent, validAgentCallId } from './agentCallTransport.js'
import { logEvent } from '../../../api/_lib/traceContext.js'

const LEDGER_METHODS = ['reserveStart', 'markDispatched', 'releaseUndispatched', 'recordProviderCall', 'markReconciliation', 'getOwned', 'claimEnd', 'recordProviderEnd']
const STATUSES = new Set(['created', 'bot_joining', 'bot_joining_meeting', 'bot_waiting_room', 'bot_ready', 'ended', 'error'])
const safeStatus = value => STATUSES.has(value) ? value : 'unknown'
const validPracticeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(value)

/** All ledger methods must compare and update owner + practice + state in one
 * operation. reserveStart must exclude concurrent/ambiguous starts for this
 * owner and reserve approved worst-case vendor spend, NOT reuse LLM/STT units.
 * markDispatched must fence retries before REST creation. releaseUndispatched
 * must only release an untouched reservation. markReconciliation preserves an
 * uncertain dispatch and provider ID (when known); it never refunds or retries.
 * recordProviderEnd only confirms remote end; unknown monetary settlement stays
 * pending. No meeting link, transcript, candidate content or API key is stored.
 * transport is the trusted, separately configured REST adapter; owner must come
 * from authenticated server identity, never a request body. */
export function createAgentCallPilot({ enabled = false, ledger, transport, isCurrentOwner } = {}) {
  if (!enabled) throw new Error('AgentCall practice pilot is disabled.')
  if (LEDGER_METHODS.some(method => typeof ledger?.[method] !== 'function')) throw new Error('A complete durable AgentCall ownership and budget ledger is required.')
  if (typeof isCurrentOwner !== 'function' || ['start', 'status', 'end'].some(method => typeof transport?.[method] !== 'function'))
    throw new Error('Trusted account ownership and AgentCall transport are required.')

  function requireOwner(ownerId) {
    let current = false
    try { current = typeof ownerId === 'string' && ownerId.length <= 200 && !!ownerId.trim() && isCurrentOwner(ownerId) === true } catch {}
    if (!current) throw new Error('Call ownership not confirmed.')
  }
  function ids(ownerId, practiceId) {
    requireOwner(ownerId)
    if (!validPracticeId(practiceId)) throw new Error('Invalid practice identifier.')
    return { ownerId, practiceId }
  }
  async function owned(ownerId, practiceId) {
    const key = ids(ownerId, practiceId)
    const row = await ledger.getOwned(key)
    requireOwner(ownerId)
    if (!row || row.ownerId !== ownerId || row.practiceId !== practiceId) throw new Error('Practice call ownership not confirmed.')
    return { key, row }
  }
  async function reconcile(key, callId) {
    // A failed reconciliation write must leave the earlier durable dispatch or
    // termination claim intact for operator recovery; never release it here.
    try { await ledger.markReconciliation({ ...key, ...(validAgentCallId(callId) ? { callId } : {}) }) } catch (error) { logEvent('warn', 'agent-call-pilot', 'reconciliation_mark_failed', { message: String(error?.message || error).slice(0, 200) }) }
  }

  async function start(ownerId, practiceId, input) {
    const key = ids(ownerId, practiceId)
    requireAgentCallConsent(input)
    practiceMeetingPlatform(input.meetingUrl)
    if (!await ledger.reserveStart({ ...key, maxDurationMs: 900_000 })) throw new Error('An approved vendor budget or active call slot is unavailable.')
    try { requireOwner(ownerId) }
    catch (error) { await ledger.releaseUndispatched(key); throw error }
    let callId
    try {
      if (!await ledger.markDispatched(key)) throw new Error('Dispatch claim lost.')
      requireOwner(ownerId)
      // Do not forward other request fields (candidate data, context, keys).
      const result = await transport.start({ purpose: 'mock-interview', participantConsent: true, providerDisclosure: true, meetingUrl: input.meetingUrl })
      if (!validAgentCallId(result?.callId)) throw new Error('Invalid provider call identity.')
      callId = result.callId
      requireOwner(ownerId)
      if (!await ledger.recordProviderCall({ ...key, callId })) throw new Error('Could not persist call identity.')
      requireOwner(ownerId)
      return { practiceId, status: safeStatus(result.status) }
    } catch (error) {
      await reconcile(key, callId)
      requireOwner(ownerId)
      throw new Error('Provider start unconfirmed; manual reconciliation required. Do not automatically retry.')
    }
  }

  async function status(ownerId, practiceId) {
    const { row } = await owned(ownerId, practiceId)
    if (row.state !== 'active' || !validAgentCallId(row.callId))
      return { practiceId, status: 'reconciliation_required' }
    let response
    try { response = await transport.status(row.callId) } catch { throw new Error('Provider state unavailable; reconcile before acting.') }
    requireOwner(ownerId)
    if (response?.callId !== row.callId) throw new Error('Provider state unavailable; reconcile before acting.')
    return { practiceId, status: safeStatus(response.status) }
  }

  async function end(ownerId, practiceId) {
    const { key, row } = await owned(ownerId, practiceId)
    if (row.state !== 'active' || !validAgentCallId(row.callId)) throw new Error('No active owned call is available for termination.')
    const callId = row.callId
    if (!await ledger.claimEnd({ ...key, callId })) throw new Error('A termination claim already exists.')
    try {
      requireOwner(ownerId)
      const response = await transport.end(callId)
      if (response?.callId !== callId || response.status !== 'ended') throw new Error('Provider end unconfirmed.')
      if (!await ledger.recordProviderEnd({ ...key, callId })) throw new Error('Could not persist provider end.')
    } catch {
      await reconcile(key, callId)
      throw new Error('Provider termination unconfirmed; manual reconciliation required.')
    }
    requireOwner(ownerId)
    return { practiceId, status: 'ended', providerEndConfirmed: true, accounting: 'pending_reconciliation' }
  }

  return { start, status, end }
}
