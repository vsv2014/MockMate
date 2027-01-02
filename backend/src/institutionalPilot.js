// Institutional pilot domain. Trusted-operator tenant bootstrap comes from
// configuration; accountId always comes from authenticated server identity,
// NEVER request JSON. Durable hosting lives in institutionalDurable.js, which
// hydrates this domain from partner-store snapshots per operation.
// readOwnedPractice is a trusted grading/ownership adapter, not client-provided
// scores (the existing hosted Session.score is client-writable). It must verify
// the account owns the exact authoritative completed rehearsal before returning
// { ownerId, record }. Only synthetic fixtures exercise that boundary today.
import { createRehearsal, validateSession } from '../../shared/rehearsal/engine.js'
import { getScenario } from '../../shared/rehearsal/scenarios.js'

const MINIMUM_COMPLETIONS = 5
const MAX_TENANTS = 20
import { logEvent } from '../../api/_lib/traceContext.js'

const MAX_COHORTS = 100
const MAX_ENROLLMENTS = 1000
const MAX_AUDIT_EVENTS = 5000
const error = (message, status) => Object.assign(new Error(message), { status })
const notFound = () => error('Institutional resource not found.', 404)
const identity = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(value)) {
    throw error('Invalid institutional identifier.', 400)
  }
  return value
}
const copyCompletion = value => value ? { ...value } : null

export function createLocalInstitutionalPilot({ tenants, readOwnedPractice, initialState = [] } = {}) {
  if (typeof readOwnedPractice !== 'function' || !Array.isArray(tenants)
      || !tenants.length || tenants.length > MAX_TENANTS) {
    throw error('Trusted tenant bootstrap and rehearsal reader required.', 400)
  }
  const organizations = new Map()
  for (const definition of tenants) {
    const id = identity(definition?.id)
    const admins = definition?.adminIds
    if (organizations.has(id) || !Array.isArray(admins) || !admins.length || admins.length > MAX_ENROLLMENTS) {
      throw error('Invalid tenant bootstrap.', 400)
    }
    const adminIds = new Set(admins.map(identity))
    if (adminIds.size !== admins.length) throw error('Duplicate institutional administrator.', 400)
    organizations.set(id, { adminIds, cohorts: new Map(), events: [], eventSequence: 0 })
  }
  // Hydrate persisted snapshots (written by snapshot() below). Tenant
  // bootstrap above stays authoritative for which tenants/admins exist;
  // snapshots only restore cohorts, enrollments, completions and audit.
  if (Array.isArray(initialState)) {
    for (const saved of initialState) {
      const org = organizations.get(saved?.tenantId)
      if (!org || !Array.isArray(saved.cohorts) || saved.cohorts.length > MAX_COHORTS) continue
      let skippedCohorts = 0
      for (const row of saved.cohorts) {
        try {
          const assignment = {
            id: identity(row.id), instructorId: identity(row.instructorId),
            scenarioId: row.scenarioId, rubricVersion: row.rubricVersion,
            scenarioVersion: row.scenarioVersion, enrollments: new Map(),
          }
          const scenario = getScenario(assignment.scenarioId, assignment.rubricVersion)
          if (!scenario || scenario.version !== assignment.scenarioVersion
              || org.cohorts.has(assignment.id) || !Array.isArray(row.enrollments)
              || row.enrollments.length > MAX_ENROLLMENTS) continue
          for (const member of row.enrollments) {
            const accountId = identity(member?.accountId)
            if (!assignment.enrollments.has(accountId) && ['invited', 'accepted'].includes(member.status)) {
              assignment.enrollments.set(accountId, {
                status: member.status,
                completion: member.completion ? { ...member.completion } : null,
              })
            }
          }
          org.cohorts.set(assignment.id, assignment)
        } catch { skippedCohorts += 1 /* skip malformed persisted cohort rows */ }
      }
      if (skippedCohorts) logEvent('warn', 'institutional', 'malformed_cohort_rows_skipped', { skippedRows: skippedCohorts })
      if (Array.isArray(saved.events)) {
        org.events = saved.events.filter(row => row && typeof row.action === 'string'
          && typeof row.cohortId === 'string').slice(-MAX_AUDIT_EVENTS)
          .map(row => ({ sequence: Number(row.sequence) || 0, action: row.action, cohortId: row.cohortId }))
      }
      if (Number.isSafeInteger(saved.eventSequence) && saved.eventSequence >= 0) {
        org.eventSequence = saved.eventSequence
      }
    }
  }

  function org(tenantId) {
    const value = organizations.get(identity(tenantId))
    if (!value) throw notFound()
    return value
  }
  function admin(accountId, tenantId) {
    const value = org(tenantId)
    if (!value.adminIds.has(identity(accountId))) throw notFound()
    return value
  }
  function cohort(value, cohortId) {
    const result = value.cohorts.get(identity(cohortId))
    if (!result) throw notFound()
    return result
  }
  function enrollment(value, accountId) {
    const result = value.enrollments.get(identity(accountId))
    if (!result) throw notFound()
    return result
  }
  function event(value, action, cohortId) {
    // Store only event kind, tenant-local sequence and cohort identifier.
    // No timestamps, learner IDs, résumé text, transcript, score or session IDs.
    value.events.push({ sequence: ++value.eventSequence, action, cohortId })
    if (value.events.length > MAX_AUDIT_EVENTS) value.events.shift()
  }

  function createCohort(accountId, tenantId, input = {}) {
    const value = admin(accountId, tenantId)
    const id = identity(input.id)
    const instructorId = identity(input.instructorId)
    const scenario = getScenario(input.scenarioId, input.rubricVersion)
    if (!scenario) throw error('Unknown scenario or rubric version.', 400)
    if (value.cohorts.has(id)) throw error('Cohort already exists.', 409)
    if (value.cohorts.size >= MAX_COHORTS) throw error('Cohort limit reached.', 409)
    const assignment = {
      id, instructorId, scenarioId: scenario.id, rubricVersion: scenario.rubricVersion,
      scenarioVersion: scenario.version, enrollments: new Map(),
    }
    value.cohorts.set(id, assignment)
    event(value, 'create_cohort', id)
    return cohortSummary(assignment, accountId, value)
  }
  function cohortSummary(value, accountId, organization) {
    const row = { id: value.id, scenarioId: value.scenarioId, rubricVersion: value.rubricVersion }
    if (organization.adminIds.has(accountId)) return { ...row, role: 'admin' }
    if (value.instructorId === accountId) return { ...row, role: 'instructor' }
    const member = value.enrollments.get(accountId)
    if (member) return { ...row, role: 'learner', enrollmentStatus: member.status }
    return null
  }
  function listCohorts(accountId, tenantId) {
    identity(accountId)
    const value = organizations.get(identity(tenantId))
    if (!value) return []
    return Array.from(value.cohorts.values(), item => cohortSummary(item, accountId, value)).filter(Boolean)
  }
  function invite(accountId, tenantId, cohortId, learnerId) {
    const value = admin(accountId, tenantId)
    const assignment = cohort(value, cohortId)
    identity(learnerId)
    if (value.adminIds.has(learnerId) || assignment.instructorId === learnerId) {
      throw error('Learner role conflict.', 409)
    }
    const existing = assignment.enrollments.get(learnerId)
    if (existing) return { status: existing.status }
    if (assignment.enrollments.size >= MAX_ENROLLMENTS) throw error('Enrollment limit reached.', 409)
    assignment.enrollments.set(learnerId, { status: 'invited', completion: null })
    event(value, 'invite', cohortId)
    return { status: 'invited' }
  }
  function accept(accountId, tenantId, cohortId, consent) {
    const value = org(tenantId)
    const assignment = cohort(value, cohortId)
    const member = enrollment(assignment, accountId)
    if (consent?.shareAggregatePractice !== true) throw error('Explicit aggregate-sharing consent required.', 400)
    if (member.status !== 'accepted') {
      member.status = 'accepted'
      event(value, 'accept', cohortId)
    }
    return { status: 'accepted' }
  }

  async function recordCompletion(accountId, tenantId, cohortId, rehearsalId) {
    const value = org(tenantId)
    const assignment = cohort(value, cohortId)
    const member = enrollment(assignment, accountId)
    if (member.status !== 'accepted') throw notFound()
    // Use the canonical session identity/scenario/rubric validation rather than
    // introducing a second interpretation of the rehearsal contract.
    createRehearsal(rehearsalId, assignment.scenarioId, assignment.rubricVersion)
    const existingCompletion = () => {
      if (!member.completion) return null
      if (member.completion.rehearsalId !== rehearsalId) throw error('Enrollment already has a completed rehearsal.', 409)
      return copyCompletion(member.completion)
    }
    const existing = existingCompletion()
    if (existing) return existing
    let owned
    try {
      owned = await readOwnedPractice({ accountId, rehearsalId })
    } catch {
      throw error('Rehearsal reader unavailable.', 503)
    }
    // A withdrawal/reinvite or account-erasure while the reader was pending
    // must not attach results to a stale enrollment or revive deleted data.
    if (assignment.enrollments.get(accountId) !== member || member.status !== 'accepted') throw notFound()
    if (owned?.ownerId !== accountId || owned.record?.id !== rehearsalId) throw notFound()
    const record = validateSession(owned.record)
    if (record.phase !== 'complete') throw error('Complete rehearsal required.', 409)
    if (record.scenarioId !== assignment.scenarioId || record.scenarioVersion !== assignment.scenarioVersion
        || record.rubricVersion !== assignment.rubricVersion) {
      throw error('Cohort scenario or rubric mismatch.', 409)
    }
    // No awaits after membership check; duplicate submissions in this process
    // cannot replace the first completion. Durable storage will need CAS/txn.
    const raced = existingCompletion()
    if (raced) return raced
    const { beforeScore, afterScore, changedScore } = record.comparison
    member.completion = { rehearsalId, beforeScore, afterScore, changedScore }
    event(value, 'record_completion', cohortId)
    return copyCompletion(member.completion)
  }

  function report(accountId, tenantId, cohortId) {
    const value = org(tenantId)
    const assignment = cohort(value, cohortId)
    identity(accountId)
    if (!value.adminIds.has(accountId) && assignment.instructorId !== accountId) throw notFound()
    const optedIn = [...assignment.enrollments.values()].filter(member => member.status === 'accepted')
    const completed = optedIn.map(member => member.completion).filter(Boolean)
    // This coarse threshold and rounding reduce small-cohort disclosure, but
    // do not guarantee anonymization or protect repeated-report differencing.
    // A real institutional reporting policy requires further review.
    const base = { cohortId, suppressed: completed.length < MINIMUM_COMPLETIONS, minimumCompletions: MINIMUM_COMPLETIONS }
    if (base.suppressed) return base
    const mean = field => Math.round(completed.reduce((sum, result) => sum + result[field], 0) / completed.length)
    return {
      ...base, optedInLearners: optedIn.length, completedLearners: completed.length,
      meanBeforeScore: mean('beforeScore'), meanAfterScore: mean('afterScore'), meanChangedScore: mean('changedScore'),
    }
  }
  function exportMyData(accountId) {
    identity(accountId)
    const enrollments = []
    for (const [tenantId, value] of organizations) {
      for (const [cohortId, assignment] of value.cohorts) {
        const member = assignment.enrollments.get(accountId)
        if (member) enrollments.push({
          tenantId, cohortId, status: member.status, completion: copyCompletion(member.completion),
        })
      }
    }
    return { enrollments }
  }
  function withdraw(accountId, tenantId, cohortId) {
    const value = org(tenantId)
    const assignment = cohort(value, cohortId)
    enrollment(assignment, accountId) // Do not expose cohort existence to nonmembers.
    assignment.enrollments.delete(accountId)
    event(value, 'withdraw', cohortId)
    return { removed: true }
  }
  function removeEnrollment(accountId, tenantId, cohortId, learnerId) {
    const value = admin(accountId, tenantId)
    const assignment = cohort(value, cohortId)
    const removed = assignment.enrollments.delete(identity(learnerId))
    if (removed) event(value, 'remove_enrollment', cohortId)
    return { removed }
  }
  function eraseMyData(accountId) {
    // Learner institutional data only; future account deletion integration must
    // also revoke staff roles and handle durable storage, backups and retention.
    identity(accountId)
    let removedEnrollments = 0
    for (const value of organizations.values()) {
      for (const [cohortId, assignment] of value.cohorts) {
        if (assignment.enrollments.delete(accountId)) {
          removedEnrollments++
          event(value, 'erase', cohortId)
        }
      }
    }
    return { removedEnrollments }
  }
  function audit(accountId, tenantId) {
    const value = admin(accountId, tenantId)
    return { droppedEvents: value.eventSequence - value.events.length, events: value.events.map(item => ({ ...item })) }
  }

  function tenantsFor(accountId) {
    identity(accountId)
    const result = []
    for (const [tenantId, value] of organizations) {
      const member = value.adminIds.has(accountId)
        || [...value.cohorts.values()].some(row => row.instructorId === accountId
          || row.enrollments.has(accountId))
      if (member) result.push(tenantId)
    }
    return result
  }
  // Serializable deep copy for the durable store. Admins are persisted for
  // auditability of the snapshot, but bootstrap remains authoritative on load.
  function snapshot() {
    return [...organizations.entries()].map(([tenantId, value]) => ({
      tenantId,
      adminIds: [...value.adminIds],
      eventSequence: value.eventSequence,
      events: value.events.map(row => ({ ...row })),
      cohorts: [...value.cohorts.values()].map(row => ({
        id: row.id, instructorId: row.instructorId, scenarioId: row.scenarioId,
        rubricVersion: row.rubricVersion, scenarioVersion: row.scenarioVersion,
        enrollments: [...row.enrollments.entries()].map(([accountId, member]) => ({
          accountId, status: member.status, completion: copyCompletion(member.completion),
        })),
      })),
    }))
  }

  return Object.freeze({
    createCohort, listCohorts, invite, accept, recordCompletion, report,
    exportMyData, withdraw, removeEnrollment, eraseMyData, audit, tenantsFor, snapshot,
  })
}
