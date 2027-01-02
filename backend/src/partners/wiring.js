// Operator wiring for partner pilots. Construction is fail-closed: paid
// provider pilots require an explicit enable flag AND a server-side key AND
// the durable partner store. Institutional tenants and Sprouts entitlements
// are operator-provisioned through environment here, then persisted in the
// durable store. User credentials (Reactive Resume) are never configured
// here — each account links its own key through the connector route.
import { createSproutsJobsService } from './sproutsJobsService.js'
import { logEvent } from '../../../api/_lib/traceContext.js'
import { createAgentCallPilot } from './agentCallPilot.js'
import {
  startAgentCallPractice, agentCallPracticeStatus, endAgentCallPractice,
} from './agentCallTransport.js'
import { createAgentCallVoiceSession } from './agentCallVoice.js'
import { createDurableAgentCallLedger, createDurableSproutsLedger } from './durableLedgers.js'
import { isPartnerOwnerCurrent } from './partnerOwners.js'
import { createDurableInstitutionalPilot } from '../institutionalDurable.js'
import { createStoredPracticeReader } from '../routes/institutional.js'

const flag = (env, name) => env[name] === '1'

/**
 * Restart sweep for AgentCall practices left 'active' by a crashed process.
 * The provider still has a live (billable) call for each such row, so the
 * sweep asks the provider to end it and only then frees the owner slot.
 * Rows without a known provider call ID cannot be ended remotely; they are
 * flagged for reconciliation instead of being silently dropped. Never
 * throws: a sweep failure must not block boot, and the next boot retries.
 */
export async function resumeOrphanedAgentCallPractices({ ledger, endCall } = {}) {
  if (!ledger || typeof ledger.listActive !== 'function') {
    return { scanned: 0, ended: 0, pending: 0, reconciliation: 0 }
  }
  const rows = await ledger.listActive()
  let ended = 0; let pending = 0; let reconciliation = 0
  for (const row of rows) {
    const key = { ownerId: row.ownerId, practiceId: row.practiceId }
    if (!row.callId) {
      try { await ledger.markReconciliation(key) } catch (error) { logEvent('warn', 'partner-wiring', 'reconciliation_mark_failed', { message: String(error?.message || error).slice(0, 200) }) }
      reconciliation += 1
      continue
    }
    try {
      const response = await endCall(row.callId)
      if (response?.callId === row.callId && response.status === 'ended'
          && await ledger.claimEnd({ ...key, callId: row.callId })) {
        await ledger.recordProviderEnd({ ...key, callId: row.callId })
        ended += 1
      } else pending += 1
    } catch { pending += 1 }
  }
  return { scanned: rows.length, ended, pending, reconciliation }
}

export function parseInstitutionalTenants(env = process.env) {
  const raw = String(env.INSTITUTIONAL_TENANTS_JSON || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(row => row && typeof row.id === 'string' && Array.isArray(row.adminIds))
      .map(row => ({ id: row.id, adminIds: row.adminIds.filter(id => typeof id === 'string') }))
      .filter(row => row.adminIds.length)
      .slice(0, 20)
  } catch (error) { logEvent('warn', 'partner-wiring', 'tenant_config_parse_failed', { message: String(error?.message || error).slice(0, 200) }); return [] }
}

export function parseSproutsEntitlements(env = process.env) {
  const raw = String(env.SPROUTS_PILOT_ENTITLEMENTS_JSON || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(row => row && typeof row.userId === 'string'
      && Number.isSafeInteger(row.maxUnits) && row.maxUnits > 0)
      .slice(0, 500)
  } catch (error) { logEvent('warn', 'partner-wiring', 'entitlement_config_parse_failed', { message: String(error?.message || error).slice(0, 200) }); return [] }
}

export function parseOriginAllowlist(env = process.env) {
  return String(env.REACTIVE_RESUME_ALLOWED_ORIGINS || '')
    .split(',').map(value => value.trim()).filter(Boolean)
}

/**
 * Build partner services from the environment + durable store.
 * Returns nulls for pieces that are not configured; routes translate those
 * to 503 (paid pilots) so activation is always an explicit operator act.
 */
export function createPartnerServices({ store, env = process.env } = {}) {
  if (!store) throw new Error('A durable partner store is required.')

  const sproutsLedger = createDurableSproutsLedger(store)
  const agentCallLedger = createDurableAgentCallLedger(store)

  const sproutsService = createSproutsJobsService({
    enabled: flag(env, 'SPROUTS_PILOT_ENABLED') && Boolean(String(env.SPROUTS_API_KEY || '').trim()),
    apiKey: env.SPROUTS_API_KEY,
    ledger: sproutsLedger,
  })

  const agentCallKey = String(env.AGENTCALL_API_KEY || '').trim()
  const agentCallEnabled = flag(env, 'AGENTCALL_PILOT_ENABLED') && Boolean(agentCallKey)
  let agentCallPilot = null
  let createVoiceSession = null
  if (agentCallEnabled) {
    const options = { authorized: true, apiKey: agentCallKey }
    agentCallPilot = createAgentCallPilot({
      enabled: true,
      ledger: agentCallLedger,
      transport: {
        start: input => startAgentCallPractice(input, options),
        status: callId => agentCallPracticeStatus(callId, options),
        end: callId => endAgentCallPractice(callId, options),
      },
      isCurrentOwner: userId => isPartnerOwnerCurrent(userId),
    })
    createVoiceSession = ({ binding, isCurrent, authorizeDispatch }) =>
      createAgentCallVoiceSession(binding, {
        enabled: true, authorized: true, apiKey: agentCallKey,
        isCurrent, authorizeDispatch,
      })
  }

  const tenants = parseInstitutionalTenants(env)
  const readOwnedPractice = createStoredPracticeReader(store)
  const institutional = tenants.length
    ? createDurableInstitutionalPilot({ tenants, store, readOwnedPractice })
    : null

  return {
    sproutsService,
    sproutsLedger,
    agentCallPilot,
    agentCallLedger,
    createVoiceSession,
    institutional,
    /** Best-effort restart sweep; only runs when the pilot is enabled. */
    resumeOrphanedPractices: () => agentCallPilot
      ? resumeOrphanedAgentCallPractices({
          ledger: agentCallLedger,
          endCall: callId => endAgentCallPractice(callId, { authorized: true, apiKey: agentCallKey }),
        })
      : Promise.resolve({ scanned: 0, ended: 0, pending: 0, reconciliation: 0 }),
    /** Persist operator-provisioned Sprouts entitlements (idempotent upserts). */
    async seedEntitlements() {
      for (const grant of parseSproutsEntitlements(env)) {
        await store.upsertPartnerEntitlement({
          provider: 'sproutsdata',
          userId: grant.userId,
          rightsApproved: true,
          authorized: true,
          maxUnits: grant.maxUnits,
          budgetUnits: Number.isSafeInteger(grant.budgetUnits) && grant.budgetUnits > 0
            ? grant.budgetUnits : null,
        })
      }
    },
  }
}
