import { apiFetch } from './apiClient.js'
import { cancelResponse } from '../../shared/transport/httpCore.js'
import { isManaged } from './aiMode.js'
import { activeAccountScope } from './accountScope.js'

const BASE = '/api/partners/institutional'

function authorizedScope(scope, signal) {
  return !signal?.aborted && scope !== 'guest' && scope === activeAccountScope() && isManaged()
}

async function call(scope, path, { method = 'GET', body, signal } = {}) {
  if (!authorizedScope(scope, signal)) throw new Error('Institutional pilot is unavailable for this account.')
  let response
  try {
    response = await apiFetch(BASE + path, {
      method, signal, timeoutMs: 20_000,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw Object.assign(new Error('Institutional request failed.'), { status: response.status })
    const result = await response.json()
    if (!authorizedScope(scope, signal)) throw new Error('Institutional request cancelled.')
    return result
  } finally { await cancelResponse(response) }
}

export async function institutionalTenants(scope, signal) {
  if (!authorizedScope(scope, signal)) return { available: false, tenants: [] }
  let response
  try {
    response = await apiFetch(`${BASE}/tenants`, { signal, timeoutMs: 10_000 })
    if (!response.ok) return { available: false, tenants: [] }
    const result = await response.json()
    return authorizedScope(scope, signal)
      ? { available: result.available === true, tenants: Array.isArray(result.tenants) ? result.tenants : [] }
      : { available: false, tenants: [] }
  } catch { return { available: false, tenants: [] } }
  finally { await cancelResponse(response) }
}

const tenant = encodeURIComponent
export const listCohorts = (scope, tenantId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts`, { signal })
export const createCohort = (scope, tenantId, input, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts`, { method: 'POST', body: input, signal })
export const inviteLearner = (scope, tenantId, cohortId, learnerId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts/${tenant(cohortId)}/invite`, { method: 'POST', body: { learnerId }, signal })
export const acceptCohort = (scope, tenantId, cohortId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts/${tenant(cohortId)}/accept`, {
    method: 'POST', body: { shareAggregatePractice: true }, signal,
  })
export const submitPractice = (scope, record, signal) =>
  call(scope, '/practice', { method: 'POST', body: { record }, signal })
export const recordCompletion = (scope, tenantId, cohortId, rehearsalId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts/${tenant(cohortId)}/completion`, {
    method: 'POST', body: { rehearsalId }, signal,
  })
export const cohortReport = (scope, tenantId, cohortId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts/${tenant(cohortId)}/report`, { signal })
export const withdrawCohort = (scope, tenantId, cohortId, signal) =>
  call(scope, `/tenants/${tenant(tenantId)}/cohorts/${tenant(cohortId)}/withdraw`, { method: 'POST', body: {}, signal })
export const exportMyInstitutionalData = (scope, signal) =>
  call(scope, '/me/export', { signal })
export const eraseMyInstitutionalData = (scope, signal) =>
  call(scope, '/me', { method: 'DELETE', signal })
