import { apiFetch, managedSttGatewayUrl } from './apiClient'
import { diagnostic } from './diagnostics'
import { getRetryAfterMs } from '../../shared/llm-errors.js'
import { SPEECH_MODELS } from '../../shared/modelRegistry.js'

// Re-exported so every transport consumer reads the ids from one place.
export { SPEECH_MODELS }
import { toPCM16 } from '../audio-pcm'

export const MAX_RECONNECTS = 150
export const KEEPALIVE_MS = 4000
export const FATAL_CLOSE = new Set([1008, 4001, 4003, 4008])
// 4009 signals server-side 300-second segment completion; request a new
// metered gateway ticket and continue the same Live interview.
// 429 is a temporary provider rate limit; the reconnect policy backs off and retries it.
// Authentication and exhausted-usage statuses still need user intervention.
export const PERMANENT_TOKEN_STATUSES = new Set([401, 402, 403])
export const BYTES_PER_SEC = 16000 * 2
// Cover the maximum 8s reconnect backoff plus token and handshake latency.
export const MAX_QUEUE_BYTES = 15 * BYTES_PER_SEC

// Fast reconnect after an OS suspend/wake: skip the exponential backoff (the
// socket died because the machine slept, not because Deepgram is unhealthy),
// but wait one beat for the network stack to come back. Shared by useDeepgram
// (microphone) and useSystemAudio — keep them identical.
export const WAKE_RECONNECT_DELAY_MS = 400

export function computeReconnectDelayMs(attempt = 1, retryAfterMs = 0) {
  const n = Math.max(1, Number(attempt) || 1)
  const backoffMs = Math.min(8000, 500 * 2 ** Math.min(n - 1, 4))
  const providerWaitMs = Number(retryAfterMs)
  return Number.isFinite(providerWaitMs) && providerWaitMs > 0
    ? Math.max(backoffMs, providerWaitMs)
    : backoffMs
}

// Explicit, bounded Deepgram pause profiles. These use its provider VAD +
// endpointing; they are NOT the separate Pipecat Smart Turn ML model.
export const DEEPGRAM_TURN_PROFILES = Object.freeze({
  responsive: Object.freeze({ endpointingMs: 200, utteranceEndMs: 1000 }),
  balanced: Object.freeze({ endpointingMs: 300, utteranceEndMs: 1200 }),
  thoughtful: Object.freeze({ endpointingMs: 500, utteranceEndMs: 1600 }),
})

export function buildDeepgramListenUrl({
  degraded = false,
  language = 'en-US',
  diarize = false,
  keyterms = [],
  turnDetection = 'balanced',
} = {}) {
  const model = degraded ? SPEECH_MODELS.degraded : SPEECH_MODELS.primary
  const pause = Object.hasOwn(DEEPGRAM_TURN_PROFILES, turnDetection)
    ? DEEPGRAM_TURN_PROFILES[turnDetection] : DEEPGRAM_TURN_PROFILES.balanced
  // Nova-2's multilingual mode does not cover Hindi, so the fallback uses `hi`.
  const listenLanguage = degraded && language === 'multi' ? 'hi' : language || 'en-US'
  const base = `wss://api.deepgram.com/v1/listen?model=${model}&encoding=linear16&sample_rate=16000&channels=1`
    + `&interim_results=true&smart_format=true&punctuate=true&utterance_end_ms=${pause.utteranceEndMs}&vad_events=true&endpointing=${pause.endpointingMs}`
    + `&language=${encodeURIComponent(listenLanguage)}`
  if (!diarize) return base
  if (degraded) return `${base}&diarize_model=v1`
  const terms = Array.isArray(keyterms)
    ? keyterms.slice(0, 40).map(t => `&keyterm=${encodeURIComponent(t)}`).join('')
    : ''
  return `${base}&diarize_model=v1${terms}`
}

export function abandonDeepgramSocket(sock, activeSocketRef, wsRef) {
  if (!sock) return
  try {
    sock.onclose = null
    sock.onerror = null
    sock.onmessage = null
    sock.onopen = null
    if (sock.readyState === 1) sock.send(JSON.stringify({ type: 'CloseStream' }))
  } catch {}
  try { sock.close() } catch {}
  if (activeSocketRef && activeSocketRef.current === sock) activeSocketRef.current = null
  if (wsRef && wsRef.current === sock) wsRef.current = null
}

export function enqueueOrSendPcm(
  buf,
  { wsRef, pcmQueueRef, pcmQueueBytesRef, pcmDroppedBytesRef, shouldDropFrame } = {},
) {
  if (!buf || (typeof shouldDropFrame === 'function' && shouldDropFrame())) return
  const sock = wsRef?.current
  if (sock && sock.readyState === 1) {
    try {
      sock.send(buf)
      return
    } catch {
      // The socket can close between readyState and send; retain the frame.
    }
  }
  pcmQueueRef.current.push(buf)
  pcmQueueBytesRef.current += buf.byteLength
  while (pcmQueueBytesRef.current > MAX_QUEUE_BYTES && pcmQueueRef.current.length) {
    const old = pcmQueueRef.current.shift()
    pcmQueueBytesRef.current -= old.byteLength
    pcmDroppedBytesRef.current += old.byteLength
  }
}

export function flushQueuedPcm({
  sock,
  pcmQueueRef,
  pcmQueueBytesRef,
  pcmDroppedBytesRef,
  mode = 'microphone',
  model = SPEECH_MODELS.primary,
  warnOnDrop = false,
} = {}) {
  if (!pcmQueueRef?.current?.length) return
  const bufferedBytes = pcmQueueBytesRef.current
  const droppedBytes = pcmDroppedBytesRef.current
  diagnostic(
    'stt',
    'audio_buffer_flushed',
    { mode, bufferedBytes, droppedBytes, model },
    droppedBytes > 0 ? 'warn' : 'info',
  )
  if (warnOnDrop && droppedBytes > 0) {
    console.warn(
      `[audio] outage exceeded ${MAX_QUEUE_BYTES / BYTES_PER_SEC}s buffer — dropped ~${(droppedBytes / BYTES_PER_SEC).toFixed(1)}s of oldest audio`,
    )
  }
  const queued = pcmQueueRef.current
  pcmQueueRef.current = []
  pcmQueueBytesRef.current = 0
  pcmDroppedBytesRef.current = 0
  for (let i = 0; i < queued.length; i += 1) {
    try {
      if (sock.readyState !== 1) throw new Error('STT socket closed during PCM flush')
      sock.send(queued[i])
    } catch {
      // A reconnect may race with a buffered flush. Preserve the unsent tail
      // instead of dropping several seconds of interview audio silently.
      for (let j = i; j < queued.length; j += 1) {
        pcmQueueRef.current.push(queued[j])
        pcmQueueBytesRef.current += queued[j].byteLength
      }
      while (pcmQueueBytesRef.current > MAX_QUEUE_BYTES && pcmQueueRef.current.length) {
        const old = pcmQueueRef.current.shift()
        pcmQueueBytesRef.current -= old.byteLength
        pcmDroppedBytesRef.current += old.byteLength
      }
      break
    }
  }
}

export async function createDeepgramAudioGraph(
  audioStream,
  { ctxRef, srcNodeRef, procRef, sendPCM, logPrefix = 'audio', resumeImmediately = false } = {},
) {
  const AC = window.AudioContext || window.webkitAudioContext
  let ac
  try { ac = new AC({ sampleRate: 16000 }) } catch { ac = new AC() }
  ctxRef.current = ac
  if (resumeImmediately) {
    try { await ac.resume() } catch {}
  }
  const source = ac.createMediaStreamSource(audioStream)
  srcNodeRef.current = source
  const mute = ac.createGain()
  mute.gain.value = 0
  try {
    await ac.audioWorklet.addModule('/dg-worklet.js')
    // Loading the worklet is async; Stop/Restart may have closed this context.
    if (ctxRef.current !== ac || ac.state === 'closed') return
    const node = new AudioWorkletNode(ac, 'pcm-worklet')
    node.port.onmessage = e => sendPCM(e.data)
    source.connect(node)
    node.connect(mute)
    mute.connect(ac.destination)
    procRef.current = node
  } catch (err) {
    if (ctxRef.current !== ac || ac.state === 'closed') return
    console.warn(`[${logPrefix}] AudioWorklet unavailable, ScriptProcessor fallback:`, err?.message)
    const p = ac.createScriptProcessor(4096, 1, 1)
    p.onaudioprocess = e => sendPCM(toPCM16(e.inputBuffer.getChannelData(0), ac.sampleRate))
    source.connect(p)
    p.connect(mute)
    mute.connect(ac.destination)
    procRef.current = p
  }
}

/**
 * Deepgram grants are valid for more than one WebSocket handshake until expiry.
 * Reuse the same grant within an active capture so a flaky connection does not
 * consume another 300-second hosted usage reservation on every reconnect.
 * This cache is owned by the calling hook, not shared across accounts/sessions.
 */
export function clearDeepgramTokenCache(cacheRef) {
  if (cacheRef) cacheRef.current = null
}

const TOKEN_REFRESH_SAFETY_MS = 30_000

export async function requestDeepgramToken({
  mode, generation, reconnectAttempt, cacheRef, isCurrent = () => true,
} = {}) {
  const cached = cacheRef?.current
  if (
    isCurrent()
    && cached?.tokenRes?.access_token
    && Number.isFinite(cached.expiresAt)
    && cached.expiresAt > Date.now() + TOKEN_REFRESH_SAFETY_MS
  ) {
    diagnostic('stt', 'token_reused', { mode, generation, reconnectAttempt })
    return { ok: true, tokenStatus: 200, tokenRes: cached.tokenRes, retryAfterMs: 0, networkError: false, reused: true }
  }

  clearDeepgramTokenCache(cacheRef)
  diagnostic('stt', 'token_requested', {
    ...(mode ? { mode } : {}),
    generation,
    reconnectAttempt,
  })
  try {
    const r = await apiFetch('/api/deepgram-token', { method: 'POST' })
    const tokenStatus = r.status
    const tokenRes = await r.json().catch(() => null)
    const retryAfterMs = getRetryAfterMs({ retryAfterMs: tokenRes?.retryAfterMs, headers: r.headers })
    const ok = Boolean(r.ok && (tokenRes?.access_token || (tokenRes?.gateway && tokenRes?.gateway_ticket)))
    const ttlSeconds = Number(tokenRes?.expires_in)
    // Raw local BYOK API keys are intentionally never retained in the grant cache.
    if (
      ok && cacheRef && isCurrent() && !tokenRes?.gateway && !tokenRes?.fallback
      && Number.isFinite(ttlSeconds) && ttlSeconds > 0
    ) {
      cacheRef.current = {
        tokenRes,
        expiresAt: Date.now() + Math.min(ttlSeconds, 3600) * 1000,
      }
    }
    return { ok, tokenStatus, tokenRes, retryAfterMs, networkError: false, reused: false }
  } catch {
    return { ok: false, tokenStatus: 0, tokenRes: null, retryAfterMs: 0, networkError: true, reused: false }
  }
}

/** Return an upstream WebSocket only for local BYOK; managed tokens stay server-side. */
export function deepgramSocketConfig(tokenRes, listenUrl) {
  if (tokenRes?.gateway === true) {
    if (!tokenRes.gateway_ticket) throw new Error('Managed STT gateway ticket missing')
    return {
      url: managedSttGatewayUrl(listenUrl),
      protocols: ['mockmate-stt', tokenRes.gateway_ticket],
    }
  }
  if (!tokenRes?.access_token) throw new Error('Deepgram access token missing')
  return { url: listenUrl, protocols: ['token', tokenRes.access_token] }
}
