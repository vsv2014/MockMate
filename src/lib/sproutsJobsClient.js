import { SPROUTS_JOB_PILOT_PATH, normalizeSproutsJobPilotInput, normalizeSproutsPilotSummary } from '../../shared/sproutsDataContract.js'
import { apiFetch } from './apiClient.js'
import { cancelResponse } from '../../shared/transport/httpCore.js'
import { isManaged } from './aiMode.js'
import { activeAccountScope } from './accountScope.js'

function authorizedScope(scope, signal) {
  return !signal?.aborted && scope !== 'guest' && scope === activeAccountScope() && isManaged()
}

export async function sproutsPilotAvailability(scope, signal) {
  if (!authorizedScope(scope, signal)) return false
  let response
  try {
    response = await apiFetch(SPROUTS_JOB_PILOT_PATH, { signal, timeoutMs: 10_000 })
    const result = response.ok && (await response.json())?.available === true
    return result && authorizedScope(scope, signal)
  } catch { return false } finally { await cancelResponse(response) }
}

export async function requestSproutsPilot(input, scope, signal) {
  if (!authorizedScope(scope, signal)) throw new Error('The pilot is unavailable for this account.')
  const body = normalizeSproutsJobPilotInput(input)
  const response = await apiFetch(SPROUTS_JOB_PILOT_PATH, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal, timeoutMs: 35_000,
  })
  try {
    if (!authorizedScope(scope, signal)) throw new Error('Job intelligence request cancelled.')
    if (!response.ok) throw new Error('Job intelligence is unavailable. Do not retry automatically.')
    const result = normalizeSproutsPilotSummary(await response.json())
    if (!authorizedScope(scope, signal)) throw new Error('Job intelligence request cancelled.')
    return result
  } finally { await cancelResponse(response) }
}
