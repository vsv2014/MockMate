import { apiFetch } from './apiClient.js'
import { cancelResponse } from '../../shared/transport/httpCore.js'
import { isManaged } from './aiMode.js'
import { activeAccountScope } from './accountScope.js'

const BASE = '/api/partners/reactive-resume'

function authorizedScope(scope, signal) {
  return !signal?.aborted && scope !== 'guest' && scope === activeAccountScope() && isManaged()
}

async function call(scope, path, { method = 'GET', body, signal } = {}) {
  if (!authorizedScope(scope, signal)) throw new Error('Reactive Resume connector is unavailable for this account.')
  let response
  try {
    response = await apiFetch(BASE + path, {
      method, signal, timeoutMs: 20_000,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw Object.assign(new Error('Reactive Resume connector request failed.'), { status: response.status })
    const result = await response.json()
    if (!authorizedScope(scope, signal)) throw new Error('Reactive Resume connector request cancelled.')
    return result
  } finally { await cancelResponse(response) }
}

export async function reactiveResumeStatus(scope, signal) {
  if (!authorizedScope(scope, signal)) return { linked: false, available: false }
  let response
  try {
    response = await apiFetch(`${BASE}/status`, { signal, timeoutMs: 10_000 })
    if (!response.ok) return { linked: false, available: false }
    const result = await response.json()
    return authorizedScope(scope, signal) ? result : { linked: false, available: false }
  } catch { return { linked: false, available: false } }
  finally { await cancelResponse(response) }
}

export const linkReactiveResume = (scope, input, signal) =>
  call(scope, '/link', { method: 'POST', body: input, signal })
export const unlinkReactiveResume = (scope, signal) =>
  call(scope, '/link', { method: 'DELETE', signal })
export const listReactiveResumes = (scope, signal) =>
  call(scope, '/resumes', { signal })
export const previewReactiveResume = (scope, resumeId, signal) =>
  call(scope, `/resumes/${encodeURIComponent(resumeId)}/preview`, { signal })
export const importReactiveResume = (scope, resumeId, expectedUpdatedAt, signal) =>
  call(scope, `/resumes/${encodeURIComponent(resumeId)}/import`, {
    method: 'POST', body: { expectedUpdatedAt }, signal,
  })
export const exportReactiveResume = (scope, resumeId, signal) =>
  call(scope, `/resumes/${encodeURIComponent(resumeId)}/export`, { signal })
