// Durable institutional pilot host. Every operation reloads tenant snapshots
// from the partner store, runs the canonical in-memory domain, and (for
// mutations) writes snapshots back before returning. Reload-per-operation
// means store-level account purges (deleteUser) can never be resurrected by
// stale memory, and a process restart resumes exactly from persisted state.
// Operations are serialized in-process; the hosted backend is a single
// writer process (same deployment assumption as the file store).
import { createLocalInstitutionalPilot } from './institutionalPilot.js'

const MUTATIONS = new Set([
  'createCohort', 'invite', 'accept', 'recordCompletion',
  'withdraw', 'removeEnrollment', 'eraseMyData',
])

export function createDurableInstitutionalPilot({ tenants, store, readOwnedPractice } = {}) {
  if (!store || typeof store.listInstitutionalOrgs !== 'function'
      || typeof store.putInstitutionalOrg !== 'function') {
    throw new Error('A durable institutional store is required.')
  }
  if (typeof readOwnedPractice !== 'function') throw new Error('Trusted rehearsal reader required.')

  let queue = Promise.resolve()
  const run = operation => {
    const task = queue.then(async () => {
      const initialState = await store.listInstitutionalOrgs()
      const pilot = createLocalInstitutionalPilot({ tenants, readOwnedPractice, initialState })
      const result = await operation(pilot)
      if (operation.mutates) {
        // Write back only tenants whose snapshot actually changed, so an
        // operation on one tenant cannot overwrite (or needlessly rewrite)
        // another tenant's persisted state. Tenants never persisted compare
        // against their fresh-bootstrap default snapshot.
        const before = new Map(initialState.map(org => [org.tenantId, JSON.stringify(org)]))
        for (const org of pilot.snapshot()) {
          const pristine = JSON.stringify({
            tenantId: org.tenantId, adminIds: org.adminIds,
            eventSequence: 0, events: [], cohorts: [],
          })
          const previous = before.has(org.tenantId) ? before.get(org.tenantId) : pristine
          if (previous !== JSON.stringify(org)) {
            await store.putInstitutionalOrg(org)
          }
        }
      }
      return result
    })
    queue = task.catch(() => {})
    return task
  }
  const wrap = (name, mutates) => (...args) => {
    const operation = pilot => pilot[name](...args)
    operation.mutates = mutates
    return run(operation)
  }

  return Object.freeze({
    createCohort: wrap('createCohort', true),
    listCohorts: wrap('listCohorts', false),
    invite: wrap('invite', true),
    accept: wrap('accept', true),
    recordCompletion: wrap('recordCompletion', true),
    report: wrap('report', false),
    exportMyData: wrap('exportMyData', false),
    withdraw: wrap('withdraw', true),
    removeEnrollment: wrap('removeEnrollment', true),
    eraseMyData: wrap('eraseMyData', true),
    audit: wrap('audit', false),
    tenantsFor: wrap('tenantsFor', false),
  })
}

export { MUTATIONS as INSTITUTIONAL_MUTATIONS }
