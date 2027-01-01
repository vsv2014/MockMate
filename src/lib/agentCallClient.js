import { apiFetch } from './apiClient.js'
import { cancelResponse } from '../../shared/transport/httpCore.js'
import { isManaged } from './aiMode.js'
import { activeAccountScope } from './accountScope.js'

const BASE = '/api/partners/agentcall/practices'

function authorizedScope(scope, signal) {
  return !signal?.aborted && scope !== 'guest' && scope === activeAccountScope() && isManaged()
}

async function call(scope, path, { method = 'GET', body, signal } = {}) {
  if (!authorizedScope(scope, signal)) throw new Error('AgentCall practice is unavailable for this account.')
  let response
  try {
    response = await apiFetch(BASE + path, {
      method, signal, timeoutMs: 35_000,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    })
    if (!response.ok) throw new Error('AgentCall practice request failed. Check status before retrying a paid operation.')
    const result = await response.json()
    if (!authorizedScope(scope, signal)) throw new Error('AgentCall practice request cancelled.')
    return result
  } finally { await cancelResponse(response) }
}

export async function agentCallAvailability(scope, signal) {
  if (!authorizedScope(scope, signal)) return { available: false, practices: [] }
  let response
  try {
    response = await apiFetch(BASE, { signal, timeoutMs: 10_000 })
    if (!response.ok) return { available: false, practices: [] }
    const result = await response.json()
    return authorizedScope(scope, signal)
      ? { available: result.available === true, practices: Array.isArray(result.practices) ? result.practices : [] }
      : { available: false, practices: [] }
  } catch { return { available: false, practices: [] } }
  finally { await cancelResponse(response) }
}

export const startAgentCallPractice = (scope, input, signal) =>
  call(scope, '', { method: 'POST', body: input, signal })
export const agentCallStatus = (scope, practiceId, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}`, { signal })
export const endAgentCallPractice = (scope, practiceId, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}`, { method: 'DELETE', signal })
export const connectAgentCallVoice = (scope, practiceId, speakerRoles, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice/connect`, { method: 'POST', body: { speakerRoles }, signal })
export const speakAgentCall = (scope, practiceId, text, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice/speak`, { method: 'POST', body: { text }, signal })
export const agentCallVoiceStatus = (scope, practiceId, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice/status`, { signal })
export const agentCallReviewTranscript = (scope, practiceId, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice/transcript`, { signal })
export const agentCallFeedbackDraft = (scope, practiceId, reviewed, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice/feedback-draft`, { method: 'POST', body: { reviewed }, signal })
export const disconnectAgentCallVoice = (scope, practiceId, signal) =>
  call(scope, `/${encodeURIComponent(practiceId)}/voice`, { method: 'DELETE', signal })
