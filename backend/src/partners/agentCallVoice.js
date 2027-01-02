// Server-only direct-audio pilot adapter; not mounted as a public HTTP/WS route.
// Uses documented AgentCall event/command contracts, NEVER local mic/Deepgram
// STT. The production caller must establish durable ownership + independent
// vendor accounting and reconcile REST termination before enabling this bridge.
// https://github.com/pattern-ai-labs/agentcall/blob/main/references/api.md
import { normalizeTranscript, SESSION_LIMITS } from '../../../shared/contracts/session.js'
import { requireAgentCallConsent, validAgentCallId } from './agentCallTransport.js'
import { permit } from './vendorRequest.js'

import { logEvent } from '../../../api/_lib/traceContext.js'

const MAX_FRAME_BYTES = 128_000
const MAX_SPEECH_CHARS = 1000
const ACTIVE_STATUSES = new Set(['created', 'bot_joining', 'bot_joining_meeting', 'bot_waiting_room', 'bot_ready'])
const TERMINAL_STATUSES = new Set(['ended', 'error'])
const encoder = new TextEncoder()

function roleBindings(input) {
  if (!Array.isArray(input) || input.length > 12) throw new Error('Reviewed participant roles are required.')
  const roles = new Map()
  for (const row of input) {
    if (typeof row?.speakerId !== 'string' || !row.speakerId.trim() || row.speakerId.length > 160 || roles.has(row.speakerId)
      || !['candidate', 'interviewer'].includes(row.role)) throw new Error('Invalid reviewed participant roles.')
    roles.set(row.speakerId, row.role)
  }
  if ([...roles.values()].filter(role => role === 'candidate').length !== 1 || ![...roles.values()].includes('interviewer'))
    throw new Error('Review the candidate and interviewer identities before starting transcription.')
  return roles
}

/** An ephemeral wire adapter for an already-owned direct-audio pilot call. It
 * never creates calls, reconnects, spends on its own, returns the provider URL,
 * or marks a local disconnect as a successful paid-call termination. `isCurrent`
 * must be a synchronous server-owned fence backed by durable call ownership;
 * `authorizeDispatch` must check/record budget before any external dispatch.
 * Neither callback is inferred from user input or supplied by the renderer. */
export function createAgentCallVoiceSession(binding, options = {}) {
  if (options.enabled !== true) throw new Error('AgentCall practice voice is disabled.')
  requireAgentCallConsent(binding)
  permit(options)
  if (typeof binding.ownerId !== 'string' || !binding.ownerId.trim() || !validAgentCallId(binding.callId)
    || typeof options.isCurrent !== 'function') throw new Error('Server-owned call ownership is required.')
  if (typeof options.authorizeDispatch !== 'function') throw new Error('Approved vendor accounting is required.')
  const { ownerId, callId } = binding
  const roles = roleBindings(binding.speakerRoles)
  const createSocket = options.createSocket || (url => new WebSocket(url))
  const authorizeDispatch = options.authorizeDispatch
  let socket = null
  let connecting = false
  let connectedOnce = false
  let status = 'not_connected'
  let speech = 'idle'
  let verifiedDirectMode = false
  let reviewRequired = false
  let finished = false
  let ownerTimer
  let readinessTimer
  const rows = []
  const seen = new Set()

  function ownerCurrent() {
    try { return options.isCurrent(ownerId, callId) === true } catch { return false }
  }
  function disconnectLocal({ revoke = false } = {}) {
    const current = socket
    clearInterval(ownerTimer)
    clearTimeout(readinessTimer)
    socket = null
    if (!finished) {
      status = 'disconnected_unconfirmed'
      reviewRequired = true
    }
    if (revoke) {
      rows.length = 0
      seen.clear()
    }
    try { current?.close() } catch {}
  }
  function guard(requestOwner) {
    if (requestOwner !== ownerId) throw new Error('Call ownership not confirmed.')
    if (!ownerCurrent()) {
      disconnectLocal({ revoke: true })
      throw new Error('Call ownership not confirmed.')
    }
  }
  async function approvedDispatch(operation, requestOwner, speechChars) {
    guard(requestOwner)
    let approved = false
    try { approved = await authorizeDispatch({ ownerId, callId, operation, ...(speechChars ? { speechChars } : {}) }) === true } catch {}
    guard(requestOwner)
    if (!approved) throw new Error('Vendor accounting approval is required before dispatch.')
  }

  function applyFrame(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.event !== 'string') return
    // Transcription and TTS event examples don't guarantee call_id, so the
    // authenticated socket itself supplies scope. Never accept a conflicting ID.
    if (raw.call_id !== undefined && raw.call_id !== callId) return
    if (finished) return
    if (raw.event === 'call.state') {
      if (raw.call_id !== callId) return
      if (raw.mode !== 'audio' || raw.voice_strategy !== 'direct') {
        reviewRequired = true
        disconnectLocal()
        return
      }
      verifiedDirectMode = true
      clearTimeout(readinessTimer)
      if (TERMINAL_STATUSES.has(raw.status)) {
        status = raw.status
        finished = true
        // An already-ended call snapshot cannot prove transcript completeness.
        reviewRequired = true
      } else if (ACTIVE_STATUSES.has(raw.status)) status = raw.status
      return
    }
    if (!verifiedDirectMode) return
    if (raw.event === 'call.ended' && raw.call_id === callId) {
      finished = true
      status = 'ended'
      if (!['ended', 'left', 'max_duration', 'timeout_alone', 'timeout_silence'].includes(raw.reason)) reviewRequired = true
      return
    }
    if (raw.event.startsWith('call.') && raw.call_id === callId && ACTIVE_STATUSES.has(raw.event.slice(5))) {
      status = raw.event.slice(5)
      return
    }
    if (['call.degraded', 'call.zoom_rejoining', 'call.credits_low', 'events.replay'].includes(raw.event)) {
      // No claim of replay completeness, continuity or renewed spend approval.
      reviewRequired = true
      status = 'review_required'
      return
    }
    if (raw.event === 'transcript.final') {
      const role = roles.get(raw.speaker?.id)
      const ts = typeof raw.timestamp === 'string' ? Date.parse(raw.timestamp) : NaN
      const text = typeof raw.text === 'string' ? raw.text.trim() : ''
      if (!role || !Number.isFinite(ts) || !text || text.length > SESSION_LIMITS.transcriptText) {
        reviewRequired = true
        return
      }
      // Deduplicate only the same documented speaker, text and timestamp.
      // Do not infer a speaker from a display name or payload role.
      const key = JSON.stringify([raw.speaker.id, ts, text])
      if (seen.has(key)) return
      if (rows.length >= SESSION_LIMITS.transcriptTurns) { reviewRequired = true; return }
      seen.add(key)
      rows.push({ role, text, ts })
      return
    }
    if (speech === 'queued' || speech === 'started') {
      if (raw.event === 'tts.started' && raw.destination === 'meeting') speech = 'started'
      if (raw.event === 'tts.done' && raw.destination === 'meeting') speech = 'done'
      if (raw.event === 'tts.error') { speech = 'failed'; reviewRequired = true }
    }
  }

  async function connect(requestOwner) {
    guard(requestOwner)
    if (connecting || connectedOnce) throw new Error('A call voice connection was already attempted; reconcile before reconnecting.')
    connecting = true
    try {
      await approvedDispatch('connect', requestOwner)
      // The documented API uses a query-string key. Never propagate the URL,
      // vendor diagnostics, raw message objects or key to a client/log.
      const url = new URL(`wss://api.agentcall.dev/v1/calls/${callId}/ws`)
      url.searchParams.set('api_key', options.apiKey)
      connectedOnce = true
      let opened
      try { opened = createSocket(url.href) } catch { throw new Error('AgentCall voice connection failed; reconcile before retrying.') }
      socket = opened
      status = 'connecting'
      ownerTimer = setInterval(() => { try { if (!ownerCurrent()) disconnectLocal({ revoke: true }) } catch (error) { logEvent('warn', 'agent-call-voice', 'disconnect_failed', { message: String(error?.message || error).slice(0, 200) }) } }, 1000)
      ownerTimer.unref?.()
      readinessTimer = setTimeout(() => disconnectLocal(), 10_000)
      readinessTimer.unref?.()
      opened.addEventListener('message', event => {
        if (socket !== opened) return
        if (!ownerCurrent()) { disconnectLocal({ revoke: true }); return }
        if (typeof event.data !== 'string' || event.data.length > MAX_FRAME_BYTES || encoder.encode(event.data).length > MAX_FRAME_BYTES) {
          reviewRequired = true
          return
        }
        let raw
        try { raw = JSON.parse(event.data) } catch { reviewRequired = true; return }
        applyFrame(raw)
      })
      const disconnected = () => { if (socket === opened) disconnectLocal() }
      opened.addEventListener('close', disconnected)
      opened.addEventListener('error', disconnected)
      guard(requestOwner)
    } finally { connecting = false }
  }

  async function speak(requestOwner, text) {
    guard(requestOwner)
    const active = socket
    if (finished || reviewRequired || !verifiedDirectMode || status !== 'bot_ready' || active?.readyState !== 1)
      throw new Error('AgentCall is not ready to speak.')
    if (['authorizing', 'queued', 'started'].includes(speech)) throw new Error('A speech request is still in progress.')
    const cleaned = typeof text === 'string' ? text.trim() : ''
    if (!cleaned || cleaned.length > MAX_SPEECH_CHARS) throw new Error('Provide bounded practice speech text.')
    const previousSpeech = speech
    speech = 'authorizing'
    try {
      await approvedDispatch('tts.speak', requestOwner, cleaned.length)
      if (finished || reviewRequired || status !== 'bot_ready' || socket !== active || active.readyState !== 1)
        throw new Error('AgentCall is not ready to speak.')
      speech = 'queued'
      try { active.send(JSON.stringify({ type: 'tts.speak', text: cleaned })) } catch {
        speech = 'failed'
        reviewRequired = true
        throw new Error('AgentCall speech dispatch unconfirmed; reconcile before retrying.')
      }
    } catch (error) {
      if (speech === 'authorizing') speech = previousSpeech
      throw error
    }
  }

  return {
    connect, speak,
    disconnect(requestOwner) { guard(requestOwner); disconnectLocal() },
    status(requestOwner) {
      guard(requestOwner)
      return { status, speech, turnCount: rows.length, reviewRequired, providerEndConfirmed: finished && status === 'ended' }
    },
    // Captured final-event text is not provider completeness proof. It remains
    // owner-scoped and ephemeral for manual review before any scoring request.
    reviewTranscript(requestOwner) {
      guard(requestOwner)
      return { transcript: normalizeTranscript([...rows].sort((a, b) => a.ts - b.ts)), providerCompletenessVerified: false, reviewRequired }
    },
    // Explicitly review and send this ordinary Solo evaluation DTO via the
    // existing authenticated/metered evaluator; this method never calls it.
    feedbackDraft(requestOwner, { reviewed = false } = {}) {
      guard(requestOwner)
      if (!finished || status !== 'ended') throw new Error('A confirmed provider end is required before feedback.')
      if (!reviewed || reviewRequired || !rows.some(row => row.role === 'candidate') || !rows.some(row => row.role === 'interviewer'))
        throw new Error('Review the external transcript and resolve coverage before feedback.')
      return {
        config: { domainLabel: 'Consented practice interview', roundLabel: 'Duo external practice' },
        transcript: normalizeTranscript([...rows].sort((a, b) => a.ts - b.ts)),
        profile: {},
      }
    },
  }
}
