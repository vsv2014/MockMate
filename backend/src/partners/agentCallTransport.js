// Server-only AgentCall direct-audio practice control plane. Public REST contract:
// https://github.com/pattern-ai-labs/agentcall/blob/main/references/api.md
// No product route enables the pilot; its server owner must supply authorization.
import { permit, requestJSON } from './vendorRequest.js'

const AGENTCALL = 'https://api.agentcall.dev'
export const validAgentCallId = value => typeof value === 'string' && /^call-[A-Za-z0-9-]{1,100}$/.test(value)

export function requireAgentCallConsent(input) {
  if (input?.purpose !== 'mock-interview' || input?.participantConsent !== true || input?.providerDisclosure !== true)
    throw new Error('Practice purpose, participant consent and provider disclosure are required.')
}

/** An allowlisted meeting URL only. A visible practice interviewer is never
 * allowed to join real hiring interviews/other calls without consent. */
export function practiceMeetingPlatform(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Invalid meeting URL.');
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid meeting URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) throw new Error('Invalid meeting URL.');
  const host = url.hostname;
  if (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(url.pathname)) return 'meet';
  if ((host === 'teams.microsoft.com' || host === 'teams.live.com') && /^\/(l\/meetup-join\/|meet\/)[^/]/.test(url.pathname)) return 'teams';
  if ((host === 'zoom.us' || /^[a-z0-9-]+\.zoom\.us$/.test(host)) && /^\/j\/\d{6,15}\/?$/.test(url.pathname)) return 'zoom';
  throw new Error('Only supported Meet, Teams and Zoom meeting links may be used.');
}
function agentHeaders(apiKey) { return { Authorization: 'Bearer ' + apiKey, 'Content-Type':'application/json' }; }

/** Narrow control-plane pilot: direct-mode named bot, explicit participant
 * consent, no screen share or remote context, and a 15-minute hard ceiling.
 * The caller must own the returned call ID and arrange cleanup. */
export async function startAgentCallPractice(input, options) {
  permit(options);
  requireAgentCallConsent(input);
  const platform = practiceMeetingPlatform(input.meetingUrl);
  const payload = {
    meet_url: input.meetingUrl, bot_name: 'MockMate Practice Interviewer', mode: 'audio',
    voice_strategy: 'direct', transcription: true,
    max_duration: 900_000, alone_timeout: 60_000, silence_timeout: 120_000,
    // The documented service retains transcripts; do not claim zero retention.
    transcript_retention_hours: 1,
    disclosure: { enabled: true, message:'This consented practice meeting uses the MockMate AI interviewer and transcription.', delay_seconds: 0 }
  };
  if (platform === 'zoom') payload.zoom = { join_method:'browser' }; // no implicit linked Zoom account
  const body = await requestJSON(AGENTCALL + '/v1/calls', {
    method:'POST', headers:agentHeaders(options.apiKey), body:JSON.stringify(payload)
  }, { ...options, accepted:[201] });
  if (!validAgentCallId(body?.call_id)) throw new Error('Vendor did not return a valid call ID. Manual provider reconciliation required.');
  return { callId:body.call_id, provider:'agentcall', platform, status:typeof body.status === 'string' ? body.status : 'unknown' };
}
export async function agentCallPracticeStatus(id, options) {
  permit(options);
  if (!validAgentCallId(id)) throw new Error('Invalid call ID.');
  const result = await requestJSON(AGENTCALL + '/v1/calls/' + id, { headers:agentHeaders(options.apiKey) }, options);
  if (result?.call_id !== id || typeof result.status !== 'string') throw new Error('Invalid vendor status.');
  return { callId:id, status:result.status };
}
export async function endAgentCallPractice(id, options) {
  permit(options);
  if (!validAgentCallId(id)) throw new Error('Invalid call ID.');
  const result = await requestJSON(AGENTCALL + '/v1/calls/' + id, { method:'DELETE', headers:agentHeaders(options.apiKey) }, { ...options, accepted:[200,409] });
  // A conflict is not necessarily proof of successful cleanup; confirm it.
  if (result?.status === 'ended') return { callId:id, status:'ended' };
  if (result?.status === 'conflict') {
    const state = await agentCallPracticeStatus(id, options);
    if (state.status === 'ended' || state.status === 'error') return state;
  }
  throw new Error('Provider call termination not confirmed; manual reconciliation required.');
}
