// Developer-only vendor contract probes. No renderer/HTTP route imports this file.
// Callers must explicitly authorize spend and consent; tests inject synthetic fetch.
import { fetchWithDeadline, cancelResponse } from '../shared/transport/httpCore.js';

const AGENTCALL = 'https://api.agentcall.dev';
const SPROUTS = 'https://api.sproutsdata.ai';
const callId = v => typeof v === 'string' && /^call-[A-Za-z0-9-]{1,100}$/.test(v);
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
function permit(options) {
  if (options?.authorized !== true || typeof options.apiKey !== 'string' || !options.apiKey.trim())
    throw new Error('An authorized vendor pilot and server-side API key are required.');
}
async function requestJSON(url, opts, { fetchImpl, signal, accepted = [200] } = {}) {
  let response;
  try {
    response = await fetchWithDeadline(url, { ...opts, redirect:'error', timeoutMs: 10_000, fetchImpl, signal });
    if (!accepted.includes(response.status)) throw new Error('Vendor HTTP ' + response.status);
    if (response.status === 409) return { status: 'conflict' };
    if (Number(response.headers.get('content-length')) > 1_048_576) throw new Error('Vendor response too large.');
    const raw = await response.text();
    if (new TextEncoder().encode(raw).length > 1_048_576) throw new Error('Vendor response too large.');
    try { return JSON.parse(raw); } catch { throw new Error('Invalid vendor JSON response.'); }
  } catch (err) {
    if (/^Vendor (HTTP \d+|response too large\.)$|^Invalid vendor JSON response\.$/.test(err?.message)) throw err;
    // Do not propagate fetch diagnostics that might contain URLs or credentials.
    throw new Error('Vendor request failed or was cancelled. Do not automatically retry a paid operation.');
  } finally { await cancelResponse(response); }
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
  if (input?.purpose !== 'mock-interview' || input?.participantConsent !== true || input?.providerDisclosure !== true)
    throw new Error('Practice purpose, participant consent and provider disclosure are required.');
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
  if (!callId(body?.call_id)) throw new Error('Vendor did not return a valid call ID. Manual provider reconciliation required.');
  return { callId:body.call_id, provider:'agentcall', platform, status:typeof body.status === 'string' ? body.status : 'unknown' };
}
export async function agentCallPracticeStatus(id, options) {
  permit(options);
  if (!callId(id)) throw new Error('Invalid call ID.');
  const result = await requestJSON(AGENTCALL + '/v1/calls/' + id, { headers:agentHeaders(options.apiKey) }, options);
  if (result?.call_id !== id || typeof result.status !== 'string') throw new Error('Invalid vendor status.');
  return { callId:id, status:result.status };
}
export async function endAgentCallPractice(id, options) {
  permit(options);
  if (!callId(id)) throw new Error('Invalid call ID.');
  const result = await requestJSON(AGENTCALL + '/v1/calls/' + id, { method:'DELETE', headers:agentHeaders(options.apiKey) }, { ...options, accepted:[200,409] });
  // A conflict is not necessarily proof of successful cleanup; confirm it.
  if (result?.status === 'ended') return { callId:id, status:'ended' };
  if (result?.status === 'conflict') {
    const state = await agentCallPracticeStatus(id, options);
    if (state.status === 'ended' || state.status === 'error') return state;
  }
  throw new Error('Provider call termination not confirmed; manual reconciliation required.');
}

function vendorCost(data) {
  const meta = data?.meta;
  const cost = meta?.credits_charged;
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) throw new Error('Vendor did not report a valid cost; stop further requests.');
  return { creditsCharged:cost, chargedUsd:typeof meta.charged_usd === 'string' && /^\d+(\.\d+)?$/.test(meta.charged_usd) ? meta.charged_usd : null };
}
async function sproutsPost(path, payload, options) {
  permit(options);
  // No user-facing redistribution, saving, or enrichment of people from this probe.
  const data = await requestJSON(SPROUTS + path, { method:'POST', headers:{'X-API-Key':options.apiKey,'Content-Type':'application/json'}, body:JSON.stringify(payload) }, options);
  if (!Array.isArray(data?.results)) throw new Error('Invalid SproutsData response.');
  return data;
}
export async function probeSproutsSearch({ category, publicQuery }, options) {
  if (!['company','job_opening'].includes(category) || typeof publicQuery !== 'string' || !publicQuery.trim() || publicQuery.length > 200)
    throw new Error('A bounded public company or job query is required.');
  const data = await sproutsPost('/v1/search', { category, query:publicQuery, mode:'fast', limit:5 }, options);
  const valid = data.results.filter(r => object(r) && r.category === category && typeof r.id === 'string');
  if (data.results.length > 5 || valid.length !== data.results.length) throw new Error('Unexpected provider result shape.');
  return { category, resultCount:valid.length, hasMore:data.has_more === true, ...vendorCost(data) };
}
export async function probeSproutsCompanyLookup({ publicDomain }, options) {
  if (typeof publicDomain !== 'string' || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(publicDomain))
    throw new Error('A public company domain is required.');
  const data = await sproutsPost('/v1/entities/companies', { by:'domain', ids:[publicDomain] }, options);
  const found = data.results[0];
  if (data.results.length !== 1 || found?.id !== publicDomain || typeof found.found !== 'boolean')
    throw new Error('Unexpected provider lookup shape.');
  // Report only presence and cost. Never return records or guessed fields.
  return { found:found.found, ...vendorCost(data) };
}
