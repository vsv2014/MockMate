import { apiFetch } from './apiClient'
import { activeAccountScope } from './accountScope.js'
import { previewSelectedSource } from './connectedSources.js'

async function requestPublicJobDescription(value) {
  const response = await apiFetch('/api/public-job-description', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: value }),
  })
  let payload = null
  try { payload = await response.json() } catch {}
  if (!response.ok || payload?.error) {
    const error = new Error(payload?.error || `The posting could not be fetched (${response.status}).`)
    error.status = response.status
    if (payload?.code) error.code = payload.code
    throw error
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error('The job service returned an invalid posting preview.')
  }
  return payload
}

/**
 * User-initiated public JD preview through the local/hosted API. The API performs
 * only the selected ATS request; hashing and preview creation remain local and
 * perform no AI call or document persistence.
 */
export async function previewJobDescription(value, { kitId, request = requestPublicJobDescription } = {}) {
  if (!kitId) throw new Error('Choose a preparation Kit before importing a public job description')
  const scope = activeAccountScope()
  const fetched = await request(value)
  if (scope !== activeAccountScope()) throw new Error('Account changed during public job import; review the posting again')
  const input = { ...fetched, kitId }
  const preview = await previewSelectedSource(input)
  if (scope !== activeAccountScope()) throw new Error('Account changed during public job preview; nothing was saved')
  return { input, preview }
}
