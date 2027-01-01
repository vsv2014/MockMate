import { REPORT_JSON_FIELDS } from '../../shared/reportSchema.js'
import { currentRequestTrace, markManagedVisionAttempt, emitRequestDiagnostic } from './traceContext.js'
import { MODEL_CATALOG, MODEL_PRIORITIES, EMBEDDING_MODELS, configuredModel, usesCompletionTokenBudget, claudeLowLatencyThinking, isThinkingModel, modelDisplayName, modelPreferenceScore, preferredEfficientModel, OPENROUTER_FREE_ROUTE } from '../../shared/modelRegistry.js'
// Shared logic for the serverless functions (api/*.js) and the local dev server
// (server.js). Files prefixed with _ are not treated as routes by Vercel.
import OpenAI from 'openai'
import { createAnthropicCompatClient } from './anthropicAdapter.js'
import { isCurrentChatModel, isDiscoveredChatModel, isCurrentProviderChoice, isActiveModelRecord, isModelUnavailableError } from '../../shared/currentModels.js'
import { analyze } from '../../shared/delivery.js'
import { isEnabledEnvValue } from '../../shared/envFlags.js'
import { fetchWithTimeout } from './http.js'
import { cancelResponse } from '../../shared/transport/httpCore.js'
import { observeStreamTermination } from './streamTermination.js'
import { getRetryAfterMs, parseRateLimitRemaining, isRateLimit, isQuotaExhausted, isTransient } from '../../shared/llm-errors.js'
import { LIVE_PROVIDER_ATTEMPT_TIMEOUT_MS, LIVE_STREAM_STALL_TIMEOUT_MS, LIVE_SDK_CONNECT_TIMEOUT_MS } from '../../shared/liveTiming.js'
import {
  MANAGED_VISION_RATE_MESSAGE,
  MANAGED_VISION_UNAVAILABLE_MESSAGE,
  filterVisionProviders,
  markVision429Family,
  markVisionSuccess,
  classifyVisionError,
  shouldRetryVisionAttempt,
  shouldFailoverVision,
  makeVisionRateLimitedError,
  makeVisionUnavailableError,
  estimateImageBytes,
  visionTelemetry,
  isVisionCooling,
  getVisionCooldown,
  getVisionRetryAfterMs,
} from './visionPolicy.js'

// Forward metadata-only provider events to Electron's local diagnostic store when running in
// its local API service (Node fork in development, utility process in packaged builds).
// Hosted/serverless runtimes have no IPC channel and simply skip it.

export function isHostedDeploy(env = process.env) {
  return isEnabledEnvValue(env.MOCKMATE_HOSTED)
}

function providerDiagnostic(event, fields = {}, level = 'info') {
  emitRequestDiagnostic('llm', event, fields, level)
}

let providerAttemptSequence = 0
const newProviderAttemptId = () => `llm_${Date.now().toString(36)}_${(++providerAttemptSequence).toString(36)}`

// ── Provider registry ───────────────────────────────────────────────────────
// Keys live in env (server-side, never shipped to the browser). The client
// chooses which provider by id; the server resolves it here.
// Every model default is env-overridable (X_MODEL) so a renamed/unavailable id is a one-line .env
// fix — no code change. Exact ids drift fast; listModels() also live-discovers what each key can
// actually use, and completeJSON/streamText bench-and-failover on a bad id, so a stale default
// degrades gracefully rather than breaking a session.
const CATALOG = Object.fromEntries(Object.entries(MODEL_CATALOG).map(([id, record]) => [id, {
  ...record, model: () => configuredModel(id, process.env),
}]))

// Runtime model lifecycle registry. Key-specific provider discovery is the source of
// truth once it succeeds; catalog defaults are only cold-start candidates.
// A confirmed model-specific retirement 400/404 quarantines JUST that model,
// not the entire API-key family. Never abort an already-streaming answer.
const modelCatalogs = new Map()
const discoveryStatuses = new WeakMap()
let discoveryGeneration = 0
let lastDiscoveryStatusGeneration = 0
let lastSuccessfulDiscoveries = new Set()
const quarantinedModels = new Map()
// Per-process proof of a successful blocking AND end-to-end streaming probe.
// Saving a key or listing /models alone never creates a verified route.
const verifiedRoutes = new Map()
// Measured route latency from REAL traffic (per-process): TTFT/blocking
// EMAs keyed by endpoint family feed picker tie-breaks, so Automatic
// prefers a proven-fast route over static catalog order. This is the
// latency-feedback half of verified routing — probes alone go stale.
const routeLatency = new Map()
const LATENCY_EMA_ALPHA = 0.35
function familyLatencyKey(id) { return baseUrlFor(baseOf(id)) || baseOf(id) || String(id || '') }
function noteRouteLatency(id, { ttftMs = null, blockingMs = null } = {}) {
  const key = familyLatencyKey(id)
  if (!key) return
  const entry = routeLatency.get(key) || { ttftEmaMs: null, ttftSamples: 0, blockingEmaMs: null, blockingSamples: 0 }
  const ema = (prev, v) => (prev === null ? v : prev + LATENCY_EMA_ALPHA * (v - prev))
  if (Number.isFinite(ttftMs) && ttftMs >= 0) { entry.ttftEmaMs = ema(entry.ttftEmaMs, ttftMs); entry.ttftSamples += 1 }
  if (Number.isFinite(blockingMs) && blockingMs >= 0) { entry.blockingEmaMs = ema(entry.blockingEmaMs, blockingMs); entry.blockingSamples += 1 }
  routeLatency.set(key, entry)
}
function routeTtftEma(id) {
  return routeLatency.get(familyLatencyKey(id))?.ttftEmaMs ?? null
}
// Proactive quota headroom from successful-response rate-limit headers, per
// endpoint family. A family whose last response reported 0 remaining
// requests/tokens in the current window stays out of AUTOMATIC picks until
// the window resets — routing around exhaustion BEFORE the 429 lands,
// instead of only reacting to it. Pinned/frugal paths never consult this.
const routeQuota = new Map()
const QUOTA_SNAPSHOT_FALLBACK_TTL_MS = 60_000
function noteRouteQuota(id, headers) {
  const parsed = parseRateLimitRemaining(headers)
  if (!parsed) return
  const key = familyLatencyKey(id)
  if (!key) return
  const prev = routeQuota.get(key) || {}
  routeQuota.set(key, {
    remainingRequests: parsed.remainingRequests ?? prev.remainingRequests ?? null,
    remainingTokens: parsed.remainingTokens ?? prev.remainingTokens ?? null,
    resetAt: parsed.resetAt ?? prev.resetAt ?? null,
    at: Date.now(),
  })
}
function routeQuotaFor(id) {
  return routeQuota.get(familyLatencyKey(id)) || null
}
// Headroom fields piggybacked onto usage events so the Live client gauge can
// show REAL provider headroom (when reported) next to its heuristic budgets.
function quotaUsageFields(id) {
  const q = routeQuotaFor(id)
  return q ? { quotaRemainingRequests: q.remainingRequests, quotaRemainingTokens: q.remainingTokens } : {}
}
function routeQuotaExhausted(id, now = Date.now()) {
  const entry = routeQuota.get(familyLatencyKey(id))
  if (!entry) return false
  if (now >= (entry.resetAt ?? entry.at + QUOTA_SNAPSHOT_FALLBACK_TTL_MS)) return false
  return entry.remainingRequests === 0 || entry.remainingTokens === 0
}
// Fetch seam for blocking calls: capture quota headers off every response
// without touching the SDK's parsed result.
function quotaCapturingFetch(id) {
  return async (...args) => {
    const response = await globalThis.fetch(...args)
    try { noteRouteQuota(id, response.headers) } catch {}
    return response
  }
}
// Among usable candidates prefer the best MEASURED ttft; with no samples
// anywhere, static catalog order wins (Infinity never displaces Infinity).
// Header-reported exhausted families are skipped while any candidate with
// headroom (or no quota signal) remains.
function fastestUsableCandidate(candidates) {
  const usable = candidates.filter(Boolean).filter(automaticRouteUsable)
  if (!usable.length) return null
  const withQuota = usable.filter(candidate => !routeQuotaExhausted(candidate))
  const pool = withQuota.length ? withQuota : usable
  let best = pool[0]
  let bestMs = routeTtftEma(best) ?? Infinity
  for (const candidate of pool.slice(1)) {
    const ms = routeTtftEma(candidate) ?? Infinity
    if (ms < bestMs) { best = candidate; bestMs = ms }
  }
  return best
}
const VERIFIED_ROUTE_TTL_MS = 30 * 60 * 1000
const MODEL_QUARANTINE_MS = 6 * 60 * 60 * 1000
const MODEL_REFRESH_INTERVAL_MS = 15 * 60 * 1000
const MODEL_DISCOVERY_TIMEOUT_MS = 6500
const MODEL_DISCOVERY_MAX_PAGES = 5
let nextModelDiscoveryAt = 0

function modelFamily(id) {
  const base = String(id || '').split('::', 1)[0]
  if (base.startsWith('openai') || base === 'gpt_6_astra') return 'openai'
  if (base.startsWith('claude')) return 'claude_sonnet'
  if (base.startsWith('gemini')) return 'gemini'
  if (base === 'openrouter') return 'openrouter'
  return base
}

function catalogCredential(family) {
  const envKey = CATALOG[family]?.envKey
  return envKey && process.env[envKey]
}

function knownModelCatalog(family) {
  const catalog = modelCatalogs.get(family)
  if (catalog && catalog.credential !== catalogCredential(family)) {
    modelCatalogs.delete(family)
    return undefined
  }
  return catalog
}

function isQuarantinedModel(family, model, now = Date.now()) {
  const key = `${family}::${model}`
  const expiresAt = quarantinedModels.get(key) || 0
  if (expiresAt && expiresAt <= now) quarantinedModels.delete(key)
  return expiresAt > now
}

function quarantineModel(providerId, model, error) {
  if (!isModelUnavailableError(error) || !model) return false
  const family = modelFamily(providerId)
  if (isQuarantinedModel(family, model)) return true
  quarantinedModels.set(`${family}::${model}`, Date.now() + MODEL_QUARANTINE_MS)
  // A key can access other active models. Re-discover in the background rather
  // than benching every sibling because one model was retired or unavailable.
  const known = knownModelCatalog(family)?.models
  known?.delete(model)
  nextModelDiscoveryAt = 0
  providerDiagnostic('model_quarantined', { provider: family, model, reason: 'model_unavailable' }, 'warn')
  return true
}

function selectActiveModel(alias, { vision = false } = {}) {
  const catalog = CATALOG[alias]
  if (!catalog || !process.env[catalog.envKey]) return null
  const family = modelFamily(alias)
  const known = knownModelCatalog(family)?.models
  const suggested = [
    catalog.model(),
    ...Object.entries(CATALOG)
      .filter(([other]) => modelFamily(other) === family && other !== alias)
      .map(([, p]) => p.model()),
    ...(known ? [...known.keys()].sort().reverse() : []),
  ]
  return suggested.find(model =>
    (known ? known.has(model) : isCurrentChatModel(family, model))
    && (!vision || isCurrentChatModel(family, model))
    && !isQuarantinedModel(family, model)
    && (!known || known.has(model))
  ) || null
}

// Refresh opportunistically in the background, never blocking an interview
// on a slow or unavailable provider's /models endpoint. A failed discovery
// preserves the last successfully confirmed models; it does not mark them retired.
function scheduleModelDiscovery() {
  if (process.env.NODE_ENV === 'test') return
  if (Date.now() < nextModelDiscoveryAt) return
  void listModels().catch(() => {})
}

function newestDiscovered(provider, orderedIds) {
  const known = knownModelCatalog(provider)?.models
  const found = orderedIds.find(id => known?.has(id) && !isQuarantinedModel(provider, id))
  return found ? `${provider}::${found}` : null
}

export function searchConfigured() {
  return !!(process.env.TAVILY_API_KEY || process.env.SERPER_API_KEY)
}

// Which providers are actually configured (have a key) — used for default selection + fallback.
export function availableProviders() {
  const list = []
  for (const [id, provider] of Object.entries(CATALOG)) {
    if (!process.env[provider.envKey]) continue
    const model = selectActiveModel(id)
    if (model) list.push({ id, label: model === provider.defaultModel ? provider.label : modelDisplayName(model), model })
  }
  if (process.env.LLM_API_KEY) {
    const model = process.env.LLM_MODEL
    list.push({ id: 'custom', label: model || 'Custom model', ...(model ? { model } : {}) })
  }
  return list
}

const PROVIDER_TEST_IDS = new Set(['groq', 'gemini', 'openai_mini', 'claude_haiku', 'cerebras', 'openrouter'])

// Keep the readiness probe and Live requests aligned on providers that support stream usage.
function supportsStreamUsage(provider) {
  return /openai\.com|groq\.com/.test(provider.baseURL || '')
}

// A transport returning text is not sufficient readiness evidence when the
// provider explicitly reports a truncated or filtered completion.
function assertProbeCompletion(finishReason) {
  if (finishReason === 'length') {
    throw Object.assign(new Error('Provider test reached its output limit before completing.'), {
      status: 502, code: 'output_truncated',
    })
  }
  if (finishReason === 'content_filter') {
    throw Object.assign(new Error('Provider test was stopped by the provider content filter.'), {
      status: 422, code: 'output_filtered',
    })
  }
}

/** Make one small, explicit probe against a selected saved key; this is never part of normal routing. */
export async function testProviderConnection(providerId, { optimize = false } = {}) {
  const id = String(providerId || '')

  // Deepgram is STT, not an LLM — verify the key via the auth/grant endpoint.
  if (id === 'deepgram') {
    if (!process.env.DEEPGRAM_API_KEY) {
      const error = new Error('No Deepgram key configured.')
      error.status = 404
      throw error
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    try {
      const response = await fetch('https://api.deepgram.com/v1/auth/token', {
        method: 'GET',
        headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}` },
        signal: controller.signal,
      })
      if (!response.ok) {
        const error = new Error(
          response.status === 401 || response.status === 403
            ? 'Deepgram key is invalid or expired. Check Settings → Voice.'
            : `Deepgram connection test failed (HTTP ${response.status}).`
        )
        error.status = response.status
        throw error
      }
      return { ok: true, provider: 'deepgram', model: 'stt' }
    } finally {
      clearTimeout(timer)
    }
  }

  if (!PROVIDER_TEST_IDS.has(id) || !availableProviders().some(provider => provider.id === id)) {
    const error = aiError('no_provider', 404)
    error.message = 'That provider is not configured on this device.'
    throw error
  }

  // A successful blocking request does not prove the streaming Live path works.
  // Probe BOTH request shapes with the selected key and model (never fallback to another
  // provider and mislabel its success). Keep one shared bounded deadline.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 18_000)
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const family = modelFamily(id)
      const discovered = [...(knownModelCatalog(family)?.models.keys() || [])].filter(model => !isQuarantinedModel(family, model))
      const selectedModel = optimize ? preferredEfficientModel(family, discovered) : null
      const provider = resolveProvider(selectedModel ? `${id}::${selectedModel}` : id)
      const attemptStartedAt = Date.now()
      const llm = clientFor(provider)
      try {
        const params = {
          model: provider.model,
          ...completionBudget(provider, 160),
          messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        }
        const thinking = claudeThinkingFor(provider)
        if (thinking) params.thinking = thinking
        Object.assign(params, openRouterDataPolicy(provider))
        const options = { signal: controller.signal }
        const response = await createWithThinkingFallback(llm, params, options)
        assertProbeCompletion(response.choices?.[0]?.finish_reason)
        if (!String(response.choices?.[0]?.message?.content || '').trim()) {
          const error = new Error('Blocking provider request returned no answer text.')
          error.status = 502
          throw error
        }

        const streamParams = { ...params, stream: true }
        if (supportsStreamUsage(provider)) {
          streamParams.stream_options = { include_usage: true }
        }
        // Probe the same compatible request shape Live will use.
        const termination = observeStreamTermination({
          onResponse: response => noteRouteQuota(id, response.headers),
        })
        // TTFT is measured from the STREAMING phase start only — including the
        // blocking probe before it would inflate ttftMs by a round-trip and
        // compress latency penalties across providers (review finding).
        const streamStartedAt = Date.now()
        const stream = await createWithThinkingFallback(clientFor(provider, termination.fetch), streamParams, options)
        // Read to a provider completion signal before marking the route ready.
        let sawText = false
        let firstTextAt = null
        let sawStop = false
        for await (const chunk of stream) {
          const reason = chunk?.choices?.[0]?.finish_reason
          assertProbeCompletion(reason)
          sawStop ||= reason === 'stop'
          if (String(chunk?.choices?.[0]?.delta?.content || '').trim()) {
            sawText = true
            if (!firstTextAt) firstTextAt = Date.now()
          }
        }
        controller.signal.throwIfAborted()
        if (!sawText) {
          const error = new Error('Streaming provider request completed without answer text.')
          error.status = 502
          throw error
        }
        if (!sawStop && !termination.done) {
          throw Object.assign(new Error('Streaming provider request closed before it completed.'), { status: 502 })
        }
        clearTextProviderBan(id)
        lastWorkingTextProvider = baseOf(id)
        const probeMs = Date.now() - attemptStartedAt
        const probeTtftMs = firstTextAt ? firstTextAt - streamStartedAt : null
        verifiedRoutes.set(family, { family, model: provider.model, checkedAt: Date.now(), probeMs, ttftMs: probeTtftMs })
        if (probeTtftMs !== null) noteRouteLatency(family, { ttftMs: probeTtftMs })
        return {
          ok: true, provider: id, model: provider.model, checked: ['blocking', 'streaming'],
          ...(optimize ? { optimized: Boolean(selectedModel), probeMs } : {}),
        }
      } catch (error) {
        if (controller.signal.aborted) {
          const timedOut = new Error('Provider test timed out before both blocking and streaming answers completed.')
          timedOut.status = 504
          markProviderTestFailure(id, timedOut, provider.model)
          throw timedOut
        }
        // Only one same-key model replacement if the provider definitively retired
        // a model. An inaccessible key, quota or malformed streaming request fails.
        if (quarantineModel(id, provider.model, error) && attempt === 0 && selectActiveModel(id)) continue
        markProviderTestFailure(id, error, provider.model)
        throw error
      }
    }
    throw aiError('no_provider', 502)
  } finally {
    clearTimeout(timer)
  }
}

// Tier-aware selection uses model IDs returned for each key when possible.
// Cold starts use current stable catalog defaults; a provider 404/403 fails over.
// Status shown by Settings must follow real test/stream health, not merely a saved key.
function automaticRouteUsable(id) {
  if (!id) return false
  const base = baseOf(id)
  return availableProviders().some(provider => provider.id === base)
    && !(textBannedUntil[base] > Date.now())
}

// Prefer recently verified, key-accessible models to guessed catalog defaults.
// Latency is one small probe, so scores remain heuristics, NOT a quality benchmark.
function preferredVerifiedRoute(lane) {
  const now = Date.now()
  let eligible = [...verifiedRoutes.values()].filter(record => {
    if (now - record.checkedAt > VERIFIED_ROUTE_TTL_MS) return false
    if (!automaticRouteUsable(record.family) || isQuarantinedModel(record.family, record.model)) return false
    const known = knownModelCatalog(record.family)?.models
    return !known || known.has(record.model)
  })
  // Same proactive-quota skip as the catalog pickers: don't lead with a
  // verified route whose family just reported an empty window.
  const withQuota = eligible.filter(record => !routeQuotaExhausted(record.family, now))
  if (withQuota.length) eligible = withQuota
  const preference = record => {
    const quality = modelPreferenceScore({ provider: record.family, model: record.model })
    // Freshest signal wins: live-traffic TTFT EMA, then probe TTFT, then the
    // legacy whole-probe duration (kept for records predating ttftMs).
    const liveTtft = routeTtftEma(record.family)
    const latencyPenalty = liveTtft !== null
      ? Math.min(65, liveTtft / (lane === 'fast' ? 60 : 120))
      : Number.isFinite(record.ttftMs)
        ? Math.min(65, record.ttftMs / (lane === 'fast' ? 60 : 120))
        : Math.min(65, record.probeMs / (lane === 'fast' ? 180 : 340))
    return lane === 'fast'
      ? quality * 0.55 + (isThinkingModel(record.family, record.model) ? 0 : 24) - latencyPenalty
      : quality + (isThinkingModel(record.family, record.model) ? 0 : 8) - latencyPenalty
  }
  eligible.sort((a, b) => preference(b) - preference(a) || a.family.localeCompare(b.family))
  const preferred = eligible[0]
  return preferred ? `${preferred.family}::${preferred.model}` : null
}

export function pickFastProvider({ ignoreCooldown = false } = {}) {
  const candidates = [
    process.env.GEMINI_API_KEY && (newestDiscovered('gemini', MODEL_PRIORITIES.fast.gemini) || 'gemini_flash_lite'),
    process.env.OPENAI_API_KEY && (newestDiscovered('openai', MODEL_PRIORITIES.fast.openai) || 'openai_mini'),
    process.env.CEREBRAS_API_KEY && 'cerebras',
    process.env.GROQ_API_KEY && 'groq',
    process.env.ANTHROPIC_API_KEY && (newestDiscovered('claude_sonnet', MODEL_PRIORITIES.fast.claude_sonnet) || 'claude_haiku'),
    process.env.OPENROUTER_API_KEY && (newestDiscovered('openrouter', MODEL_PRIORITIES.strong.openrouter) || 'openrouter'),
  ]
  // ignoreCooldown (frugal session-budget retry): return the fast alias even
  // when its family is currently banned — the caller makes ONE small direct
  // attempt past the ban via frugalOnce, so filtering here would null it out.
  return preferredVerifiedRoute('fast')
    || (ignoreCooldown ? candidates.find(Boolean) : fastestUsableCandidate(candidates))
    || null
}

// Which model automatic routing would use right now for quick answers and for
// coding/system-design answers. Settings shows this; it never includes key material.
export function describeAutomaticRouting() {
  const describe = id => {
    if (!id) return null
    try {
      const provider = resolveProvider(id)
      if (!provider?.model) return null
      const family = modelFamily(id)
      const record = verifiedRoutes.get(family)
      const verified = Boolean(record && id === `${family}::${record.model}` && provider.model === record.model
        && Date.now() - record.checkedAt <= VERIFIED_ROUTE_TTL_MS
        && (knownModelCatalog(family)?.models.has(record.model) ?? true)
        && !isQuarantinedModel(family, record.model) && automaticRouteUsable(family))
      const quota = routeQuotaFor(family)
      const quotaFields = quota && (quota.remainingRequests !== null || quota.remainingTokens !== null)
        ? {
            ...(quota.remainingRequests !== null ? { quotaRemainingRequests: quota.remainingRequests } : {}),
            ...(quota.remainingTokens !== null ? { quotaRemainingTokens: quota.remainingTokens } : {}),
          }
        : {}
      return { id, model: provider.model, label: modelDisplayName(provider.model), ...(verified ? { verified: true } : {}), ...quotaFields }
    } catch { return null }
  }
  return { fast: describe(pickFastProvider()), strong: describe(pickStrongProvider()) }
}

export function pickStrongProvider() {
  const candidates = [
    process.env.OPENAI_API_KEY && (newestDiscovered('openai', MODEL_PRIORITIES.strong.openai) || 'openai'),
    process.env.ANTHROPIC_API_KEY && (newestDiscovered('claude_sonnet', MODEL_PRIORITIES.strong.claude_sonnet) || 'claude_sonnet'),
    process.env.GEMINI_API_KEY && (newestDiscovered('gemini', MODEL_PRIORITIES.strong.gemini) || 'gemini_3_flash'),
    process.env.OPENROUTER_API_KEY && (newestDiscovered('openrouter', MODEL_PRIORITIES.strong.openrouter) || 'openrouter'),
  ]
  return preferredVerifiedRoute('strong') || fastestUsableCandidate(candidates) || pickFastProvider()
}

export function pickBestProvider() {
  const candidates = [
    process.env.ANTHROPIC_API_KEY && newestDiscovered('claude_sonnet', MODEL_PRIORITIES.best.claude_sonnet),
    process.env.OPENAI_API_KEY && newestDiscovered('openai', MODEL_PRIORITIES.best.openai),
    process.env.GEMINI_API_KEY && newestDiscovered('gemini', MODEL_PRIORITIES.best.gemini),
  ].filter(automaticRouteUsable)
  return candidates[0] || pickStrongProvider()
}

export function _setDiscoveredModelsForTests(provider, models = []) {
  modelCatalogs.set(provider, {
    credential: catalogCredential(provider), generation: 0,
    models: new Map(models.map(model => [model, { id: `${provider}::${model}`, provider, model, label: model }])),
  })
}

// EVERY model in the catalog, each flagged whether it has a key — for the UI dropdown.
// Configured ones are selectable; the rest are shown disabled with a "needs key" hint.
export function allProviders() {
  return Object.entries(CATALOG).map(([id, p]) => ({
    id,
    // Reflect a custom OPENAI_MODEL in the label so the dropdown confirms it's active.
    label: id === 'openai' && process.env.OPENAI_MODEL ? `OpenAI · ${process.env.OPENAI_MODEL}` : p.label,
    envKey: p.envKey, configured: !!process.env[p.envKey]
  }))
}

async function readModelCatalog(endpoint, { headers, signal, field = 'data', cursorParam, nextCursor } = {}) {
  const url = new URL(endpoint)
  const idField = field === 'models' ? 'name' : 'id'
  const models = new Map()
  const seenCursors = new Set()
  for (let page = 0; page < MODEL_DISCOVERY_MAX_PAGES; page++) {
    signal?.throwIfAborted()
    const response = await fetch(url.href, { headers, signal })
    if (!response.ok) throw new Error('Model discovery unavailable')
    const data = await response.json()
    signal?.throwIfAborted()
    const rows = data?.[field]
    if (!Array.isArray(rows) || rows.some(row => typeof row?.[idField] !== 'string' || !row[idField].trim())) {
      throw new Error('Invalid model discovery response')
    }
    for (const row of rows) {
      const id = row[idField]
      // If duplicate records disagree on lifecycle, keep the explicit exclusion.
      if (!models.has(id) || !isActiveModelRecord(row)) models.set(id, row)
    }
    const cursor = nextCursor?.(data)
    if (cursor == null || cursor === '') return [...models.values()]
    if (typeof cursor !== 'string' || !cursor.trim() || seenCursors.has(cursor)) throw new Error('Invalid model discovery cursor')
    seenCursors.add(cursor)
    url.searchParams.set(cursorParam, cursor)
  }
  throw new Error('Model discovery exceeded its page budget')
}

// Ask each CONFIGURED provider what models its key can ACTUALLY use — so the picker is always
// current and never 400s on a stale/unavailable model id (the Gemini-2.5 trap). Returns
// [{ id:'provider::model', provider, model, label }]. Per-provider failures are swallowed
// (best-effort discovery) so one bad key can't break the whole list.
export async function listModels() {
  const generation = ++discoveryGeneration
  nextModelDiscoveryAt = Date.now() + MODEL_REFRESH_INTERVAL_MS
  const signal = AbortSignal.timeout(MODEL_DISCOVERY_TIMEOUT_MS)
  const staged = new Map()
  const successful = new Set()
  const push = (provider, model, label, record = {}) => {
    if (!isDiscoveredChatModel(provider, model, record) || isQuarantinedModel(provider, model)) return
    if (!staged.has(provider)) staged.set(provider, new Map())
    staged.get(provider).set(model, { id: `${provider}::${model}`, provider, model, label })
  }
  // Replace a provider's known-good set only after that provider was queried successfully.
  // A transient discovery outage must not erase models already proven usable mid-interview.
  const settle = async (provider, fn) => {
    const credential = catalogCredential(provider)
    if (!credential) return
    try {
      await fn(credential)
      if (credential !== catalogCredential(provider) || (knownModelCatalog(provider)?.generation || 0) > generation) return
      successful.add(provider)
      modelCatalogs.set(provider, { credential, generation, models: staged.get(provider) || new Map() })
    } catch {}
  }

  await Promise.all([
    // OpenAI — chat models only (skip audio/image/embedding/etc.)
    settle('openai', async credential => {
      const models = await readModelCatalog('https://api.openai.com/v1/models', { signal, headers: { Authorization: `Bearer ${credential}` } })
      models.filter(isActiveModelRecord)
        .forEach(m => push('openai', m.id, `OpenAI · ${m.id}`, m))
    }),
    // Anthropic (Claude) — the base id 'claude_sonnet' just carries the shared key/endpoint.
    settle('claude_sonnet', async credential => {
      const models = await readModelCatalog('https://api.anthropic.com/v1/models?limit=100', {
        signal, headers: { 'x-api-key': credential, 'anthropic-version': '2023-06-01' },
        cursorParam: 'after_id',
        nextCursor: data => {
          if (data.has_more == null || data.has_more === false) return null
          if (data.has_more !== true || !data.last_id) throw new Error('Invalid Anthropic model discovery cursor')
          return data.last_id
        },
      })
      models.filter(isActiveModelRecord).forEach(m => push('claude_sonnet', m.id, `Claude · ${m.display_name || m.id}`, m))
    }),
    // Google Gemini — models that support generateContent.
    settle('gemini', async credential => {
      const models = await readModelCatalog('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
        signal, headers: { 'x-goog-api-key': credential },
        field: 'models', cursorParam: 'pageToken', nextCursor: data => data.nextPageToken,
      })
      models.filter(m => isActiveModelRecord(m) && (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name || ''))
        .forEach(m => { const id = (m.name || '').replace(/^models\//, ''); push('gemini', id, `Gemini · ${m.displayName || id}`, m) })
    }),
    // Groq (OpenAI-compatible).
    settle('groq', async credential => {
      const models = await readModelCatalog('https://api.groq.com/openai/v1/models', { signal, headers: { Authorization: `Bearer ${credential}` } })
      models.filter(isActiveModelRecord)
        .forEach(m => push('groq', m.id, `Groq · ${m.id}`, m))
    }),
    // Cerebras (OpenAI-compatible).
    settle('cerebras', async credential => {
      const models = await readModelCatalog('https://api.cerebras.ai/v1/models', { signal, headers: { Authorization: `Bearer ${credential}` } })
      models.filter(isActiveModelRecord)
        .forEach(m => push('cerebras', m.id, `Cerebras · ${m.id}`, m))
    }),
    // OpenRouter — multi-model gateway. Models endpoint returns { data: [{ id, ... }] }.
    // Uses provider/model naming (e.g. anthropic/claude-sonnet-5.5).
    settle('openrouter', async credential => {
      const models = await readModelCatalog('https://openrouter.ai/api/v1/models', {
        signal, headers: { Authorization: `Bearer ${credential}` },
      })
      models.filter(isActiveModelRecord)
        .forEach(m => push('openrouter', m.id, `OpenRouter · ${m.name || m.id}`, m))
    }),
  ])
  // A slower family can keep this response pending after another refresh has
  // replaced one of its earlier results. Do not publish that stale family.
  const confirmed = new Set([...successful].filter(provider => knownModelCatalog(provider)?.generation === generation))
  const models = [...confirmed].flatMap(provider => [...(staged.get(provider)?.values() || [])])
  const cachedModels = [...modelCatalogs.keys()].filter(provider => !confirmed.has(provider))
    .flatMap(provider => [...(knownModelCatalog(provider)?.models.values() || [])])
  discoveryStatuses.set(models, { discoveredProviders: [...confirmed], ...(cachedModels.length ? { cachedModels } : {}) })
  if (generation > lastDiscoveryStatusGeneration) {
    lastDiscoveryStatusGeneration = generation
    lastSuccessfulDiscoveries = confirmed
  }
  providerDiagnostic('model_discovery_completed', {
    modelCount: models.length,
    providerCount: new Set(models.map(m => m.provider)).size,
  })
  return models
}

// Metadata lets the UI distinguish a successfully checked provider with no
// active models from an offline endpoint; no API key or credential is exposed.
export function getModelDiscoveryStatus(models) {
  if (models === undefined) return { discoveredProviders: [...lastSuccessfulDiscoveries] }
  return discoveryStatuses.get(models) || { discoveredProviders: [] }
}

// A provider id may be a plain CATALOG key ('openai') OR an encoded dynamic-model pick
// ('openai::gpt-6-luna' = that provider's key/endpoint + an exact model chosen from /api/models).
// baseOf() returns the CATALOG key so failover/ban logic keeps working on the provider level.
const baseOf = id => (id && id.includes('::')) ? id.slice(0, id.indexOf('::')) : id

// Resolve a chosen provider id to { key, baseURL, model }, with sensible fallback.
function resolveProvider(id, { strict = false } = {}) {
  if (id === OPENROUTER_FREE_ROUTE) {
    const { envKey, baseURL } = CATALOG.openrouter
    if (!process.env[envKey]) throw aiError('no_provider', 402)
    return { key: process.env[envKey], baseURL, model: 'openrouter/free' }
  }
  // Encoded "providerId::modelId" — use that provider's key/endpoint with the exact chosen model.
  if (id && id.includes('::')) {
    const base = id.slice(0, id.indexOf('::')), model = id.slice(id.indexOf('::') + 2)
    const cc = CATALOG[base]
    const family = modelFamily(base)
    const known = knownModelCatalog(family)?.models
    if (cc && process.env[cc.envKey] && (known ? known.has(model) : isCurrentChatModel(family, model))
      && !isQuarantinedModel(family, model) && (!known || known.has(model))) {
      return { key: process.env[cc.envKey], baseURL: cc.baseURL, model, native: cc.native }
    }
    if (strict) throw aiError('model_unavailable', 503)
    id = base   // base unusable → fall through to normal resolution
  }
  const c = CATALOG[id]
  if (c && process.env[c.envKey]) {
    const model = selectActiveModel(id)
    if (model) return { key: process.env[c.envKey], baseURL: c.baseURL, model, native: c.native }
  }
  if (strict && id !== 'custom') throw aiError('no_provider', 402)
  if (process.env.LLM_API_KEY) return { key: process.env.LLM_API_KEY, baseURL: process.env.LLM_BASE_URL, model: process.env.LLM_MODEL || MODEL_CATALOG.openai_mini.defaultModel }
  if (strict) throw aiError('no_provider', 402)
  const first = availableProviders()[0]
  if (first && CATALOG[first.id]) {
    const p = CATALOG[first.id], model = selectActiveModel(first.id)
    if (model) return { key: process.env[p.envKey], baseURL: p.baseURL, model, native: p.native }
  }
  throw aiError('no_provider', 402)
}

function clientFor(prov, fetch) {
  // Catalog entries flagged native:'anthropic' use the official Anthropic
  // SDK via an adapter presenting this same OpenAI-client shape (prompt
  // caching included). Everything else keeps the OpenAI client, whose
  // baseURL doubles as the OpenAI-compatible transport for Gemini, Groq,
  // Cerebras, and OpenRouter routes.
  if (prov.native === 'anthropic')
    return createAnthropicCompatClient({ apiKey: prov.key, ...(fetch ? { fetch } : {}) })
  return new OpenAI({ apiKey: prov.key, ...(prov.baseURL ? { baseURL: prov.baseURL } : {}), ...(fetch ? { fetch } : {}) })
}

// GPT-6 Chat Completions rejects the old max_tokens field; other providers
// have different OpenAI-compatible contracts. Scope this change to OpenAI GPT-6.
export function completionBudget(prov, maxTokens, thinkingTokenFloor = 0) {
  if (isThinkingModel('', prov.model)) maxTokens = Math.max(maxTokens, thinkingTokenFloor)
  return usesCompletionTokenBudget(prov.baseURL, prov.model)
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens }
}

// The API endpoint a provider id talks to — used to make failover jump to a DIFFERENT
// service. Same-endpoint siblings (e.g. GPT-6 Sol and Luna both hit api.openai.com)
// share an outage, so there's no point trying one right after the other fails.
function baseUrlFor(id) {
  id = baseOf(id)
  const c = CATALOG[id]
  if (c) return c.baseURL
  if (id === 'custom') return process.env.LLM_BASE_URL || 'custom'
  return ''
}

export function extractJSON(text) {
  if (!text) throw new Error('Empty response from model')
  let t = text.trim()
  // A valid JSON envelope may contain fenced implementation strings. Never unwrap
  // those inner backticks as if they were the response envelope.
  try { const parsed = JSON.parse(t); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed } catch {}
  const fence = t.match(/^```(?:json)?\s*\n?([\s\S]*?)```\s*$/i)
  if (fence) t = fence[1].trim()
  const a = t.indexOf('{'), b = t.lastIndexOf('}')
  if (a === -1 || b === -1) throw new Error('No JSON object in model response')
  const body = t.slice(a, b + 1)
  try { return JSON.parse(body) }
  catch {
    // Repair JSON trailing commas outside quoted strings; code inside values is sacred.
    let fixed = '', quoted = false, escaped = false
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]
      if (quoted) {
        fixed += ch
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') quoted = false
      } else {
        if (ch === '"') quoted = true
        if (ch === ',' && /^\s*[}\]]/.test(body.slice(i + 1))) continue
        fixed += ch
      }
    }
    return JSON.parse(fixed)
  }
}

// Robust JSON completion: ask the model, parse, and if the JSON is malformed
// (missing commas, truncation, etc.), make ONE repair pass asking the model to
// fix its own output. Handles the messy ways Gemini emits JSON.
const sleep = ms => new Promise(r => setTimeout(r, ms))
const abortableSleep = (ms, signal) => {
  if (!signal) return sleep(ms)
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', abort)
    const timer = setTimeout(() => { cleanup(); resolve() }, ms)
    const abort = () => { clearTimeout(timer); cleanup(); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
  })
}
// Error classifiers live in shared/ (single source shared with the client retry path).

// Text-lane health (Live hints, Solo, Career, Jobs ranking). Vision has its own lane in
// visionPolicy.js — a screen 429 must not reorder or ban text providers, and a text success
// must not prefer a vision-only slot on the next hint.
let lastWorkingTextProvider = null
const textBannedUntil = {}   // provider id → timestamp when its family cooldown expires
const textBannedReason = {}  // provider id → quota | rate_limit | transient | hard_failure
let lastWorkingVisionProvider = null
// Cooldowns are scoped by provider family: a 429 is brief, transient outages are shorter,
// and credential/model failures are benched longer. Provider Retry-After metadata can extend
// a rate/quota cooldown; it never causes an automatic second request for the current stream.
const RATE_LIMIT_BAN_MS = 90 * 1000
const TRANSIENT_BAN_MS = 30 * 1000
const HARD_FAILURE_BAN_MS = 15 * 60 * 1000
const QUOTA_BAN_MS = 5 * 60 * 1000

/** Permanent-looking provider failures — fail over (and briefly bench) before first token. */
export function isProviderHardFail(e) {
  const s = e?.status ?? e?.statusCode
  // 401/403/404 describe credential/model availability and can cool the provider family.
  // A generic 400 is commonly request/model-parameter specific: fail over THIS request without
  // poisoning the provider for every other user/turn.
  return s === 401 || s === 403 || s === 404
}

/** Shared pre-emit failover rule for completeJSON + streamText. */
export function shouldFailoverTextError(e, { emitted = false } = {}) {
  if (emitted) return false
  if (!e) return false
  const status = e?.status ?? e?.statusCode
  if (status === 400 || isQuotaExhausted(e) || isRateLimit(e) || isTransient(e) || isProviderHardFail(e)) return true
  return false
}

function banTextProvider(provId, ms = RATE_LIMIT_BAN_MS, reason = 'rate_limit') {
  if (!provId) return
  // Aliases sharing one key/endpoint are one provider family. If a Gemini model is rejected,
  // immediately trying other hard-coded Gemini aliases repeats the same account/key failure.
  const base = baseOf(provId)
  const familyURL = baseUrlFor(base)
  const expiresAt = Date.now() + Math.max(0, ms)
  for (const id of availableProviders().map(p => p.id)) {
    if (baseUrlFor(id) === familyURL) {
      textBannedUntil[id] = expiresAt
      textBannedReason[id] = reason
    }
  }
  textBannedUntil[base] = expiresAt
  textBannedReason[base] = reason
}

// Explicit user-initiated tests inform this process's routing health. A failed
// credits/format probe should not keep winning the automatic primary slot during
// an interview. Manual re-test can immediately reinstate the provider.
function clearTextProviderBan(provId) {
  const endpoint = baseUrlFor(provId)
  for (const id of Object.keys(textBannedUntil)) {
    if (baseUrlFor(id) !== endpoint) continue
    delete textBannedUntil[id]
    delete textBannedReason[id]
  }
}

function markProviderTestFailure(provId, error, model) {
  if (isModelUnavailableError(error)) { quarantineModel(provId, model, error); return }
  if (isQuotaExhausted(error) || Number(error?.status) === 400) {
    banTextProvider(provId, 90 * 60 * 1000, isQuotaExhausted(error) ? 'quota' : 'request_invalid')
  } else if (Number(error?.status) === 504 || error?.name === 'AbortError') {
    banTextProvider(provId, 10 * 60 * 1000, 'timeout')
  } else {
    noteTextProviderFailure(provId, error, model)
  }
}

function noteTextProviderFailure(provId, e, model = null) {
  if (quarantineModel(provId, model, e)) return
  const retryAfterMs = getRetryAfterMs(e)
  if (isQuotaExhausted(e)) banTextProvider(provId, Math.max(QUOTA_BAN_MS, retryAfterMs), 'quota')
  else if (isProviderHardFail(e)) banTextProvider(provId, HARD_FAILURE_BAN_MS, 'hard_failure')
  else if (isRateLimit(e)) banTextProvider(provId, Math.max(RATE_LIMIT_BAN_MS, retryAfterMs), 'rate_limit')
  else if (isTransient(e)) banTextProvider(provId, TRANSIENT_BAN_MS, 'transient')
}

function managedTextCandidates(aliases, configured, now) {
  const eligible = aliases.filter(id => configured.includes(id))
  const available = eligible.filter(id => !textBannedUntil[id] || textBannedUntil[id] < now)
  return { eligible, available }
}

export function describeManagedTextAvailability(aliases) {
  const { eligible, available } = managedTextCandidates(aliases, availableProviders().map(provider => provider.id), Date.now())
  if (!eligible.length) return 'unavailable'
  return available.length ? 'configured' : 'cooling'
}

function managedTextUnavailableError() {
  return Object.assign(new Error('Managed AI has no eligible model configured for this operation. Check the hosted configuration or choose BYOK in Settings.'), {
    status: 503, code: 'managed_route_unavailable',
  })
}

function activeTextCooldowns(ids, now) {
  return ids.map(id => ({ id, until: textBannedUntil[id], reason: textBannedReason[id] || 'unknown' }))
    .filter(row => Number.isFinite(row.until) && row.until > now)
}

function textProviderCoolingError(primary) {
  const now = Date.now()
  const configured = availableProviders().map(provider => provider.id)
  const aliases = currentRequestTrace()?.managedText?.aliases
  const eligible = aliases ? managedTextCandidates(aliases, configured, now).eligible : primary ? [primary] : configured
  if (aliases && !eligible.length) return managedTextUnavailableError()
  const active = activeTextCooldowns(eligible, now)
  const reasons = new Set(active.map(row => row.reason))
  const retryAfterMs = active.length ? Math.max(0, Math.min(...active.map(row => row.until)) - now) : 0
  let kind = 'provider_cooling'
  let status = 503
  if (reasons.size === 1 && reasons.has('rate_limit')) { kind = 'rate'; status = 429 }
  else if (reasons.size === 1 && reasons.has('quota')) { kind = 'quota'; status = 402 }
  else if (reasons.size === 1 && reasons.has('transient')) { kind = 'transient'; status = 503 }
  else if (reasons.size > 1 && [...reasons].some(reason => reason !== 'unknown')) kind = 'provider_mixed'

  const error = aiError(kind, status)
  if (kind === 'quota') error.code = 'insufficient_quota'
  else if (kind === 'rate') error.code = 'rate_limit'
  else if (kind === 'transient') error.code = 'transient'
  else if (kind === 'provider_mixed') error.code = 'provider_limits'
  else error.code = 'provider_cooling'
  if (retryAfterMs > 0) error.retryAfterMs = retryAfterMs
  providerDiagnostic('all_providers_cooling', {
    activeProviderCount: active.length,
    reasons: [...reasons].filter(reason => reason !== 'unknown'),
    retryAfterMs: error.retryAfterMs || null,
  }, 'warn')
  return error
}

/**
 * OpenRouter routes MockMate traffic whenever a request goes to its compatible endpoint, whether
 * the route came from the catalog (`openrouter`, `openrouter::openrouter/free`) or from a user
 * override such as LLM_BASE_URL / VISION_BASE_URL. Detection is transport-based so an override
 * cannot bypass the policy below.
 */
function isOpenRouterTransport(prov) {
  return baseOf(prov?.id) === 'openrouter' || /openrouter\.ai/i.test(String(prov?.baseURL || ''))
}

/**
 * Every OpenRouter request body pins `provider.data_collection = "deny"`: use only endpoints that
 * do not collect user data. OpenRouter's per-request default is "allow", which keeps endpoints that
 * "store user data non-transiently and may train on it" — and the payloads on this route are résumé
 * text, interview transcripts, job descriptions and captured screen contents
 * (https://openrouter.ai/docs/guides/routing/provider-selection, verified 2027-01-01). The same
 * filter exists as an account-wide privacy setting, but that is per-account and unverifiable from
 * the client, so the request parameter is the enforceable form.
 *
 * Deliberately NOT sent: `zdr: true` (a stricter, endpoint-slug-level filter whose free-tier
 * coverage is unverified — it can empty the candidate list) and `require_parameters: true` (would
 * drop endpoints that ignore a parameter we set for another provider). When no compliant endpoint
 * exists OpenRouter rejects the request; the existing router then treats it as a provider failure,
 * falls back to another configured provider and finally surfaces a typed error. The policy is
 * never relaxed to keep a session alive, and never switched from a free to a paid model.
 *
 * Returns a spreadable fragment so every request-shaping site keeps building params inline.
 */
export function openRouterDataPolicy(prov) {
  return isOpenRouterTransport(prov) ? { provider: { data_collection: 'deny' } } : {}
}

/** Same policy, merged into an already-built params object (keeps any explicit routing block). */
export function withOpenRouterDataPolicy(params, prov) {
  if (!isOpenRouterTransport(prov)) return params
  return { ...params, provider: { ...(params?.provider || {}), data_collection: 'deny' } }
}

/** Test helper — reset text/vision preference + text bans (vision cooldowns: visionPolicy). */
export function _resetProviderHealthForTests() {
  lastWorkingTextProvider = null
  lastWorkingVisionProvider = null
  modelCatalogs.clear()
  lastDiscoveryStatusGeneration = discoveryGeneration
  lastSuccessfulDiscoveries = new Set()
  quarantinedModels.clear()
  verifiedRoutes.clear()
  routeLatency.clear()
  routeQuota.clear()
  nextModelDiscoveryAt = 0
  for (const k of Object.keys(textBannedUntil)) delete textBannedUntil[k]
  for (const k of Object.keys(textBannedReason)) delete textBannedReason[k]
}

export function _getProviderHealthForTests() {
  return {
    lastWorkingTextProvider,
    lastWorkingVisionProvider,
    textBannedUntil: { ...textBannedUntil },
    textBannedReason: { ...textBannedReason },
    quarantinedModels: Object.fromEntries(quarantinedModels),
    verifiedRoutes: Object.fromEntries(verifiedRoutes),
    routeLatency: Object.fromEntries([...routeLatency].map(([k, v]) => [k, { ...v }])),
    routeQuota: Object.fromEntries([...routeQuota].map(([k, v]) => [k, { ...v }])),
  }
}

/** Test-only: seed text/vision preference without calling providers. */
export function _setProviderHealthForTests({ text, vision, banText, banTextReason, quota } = {}) {
  if (text !== undefined) lastWorkingTextProvider = text
  if (vision !== undefined) lastWorkingVisionProvider = vision
  if (banText) {
    for (const [id, until] of Object.entries(banText)) textBannedUntil[id] = until
  }
  if (banTextReason) {
    for (const [id, reason] of Object.entries(banTextReason)) textBannedReason[id] = reason
  }
  if (quota) {
    for (const { id, headers } of quota) noteRouteQuota(id, headers)
  }
}

// Mode-aware user-facing errors. The SAME engine serves TWO deployments: the local BYOK server
// (server.js :3002), where the user owns the key, and the managed proxy (backend/server.js :4000),
// where they don't. "Check your API key in Settings" is correct advice for BYOK but confusing for a
// managed user who has no key to check — so the managed backend sets MOCKMATE_MANAGED=1 and we swap
// the wording to the action a managed user actually has: retry, or switch to their own key.
const managedMode = () => process.env.MOCKMATE_MANAGED === '1'
// Each entry: [ byokMessage, managedMessage ]. Same status code either way.
const AI_ERRORS = {
  no_provider: [
    'No AI provider key found. Open Settings (⚙) and add a supported provider key. Provider billing and usage limits still apply.',
    'MockMate AI is temporarily unavailable. Please try again in a moment, or switch to your own API key in Settings (⚙).',
  ],
  quota: [
    'Your AI provider reported exhausted usage or credits, not a temporary request-rate limit. Add billing/credits or switch to a separately provisioned provider with available usage. Changing models or adding another key under the same provider account may not help.',
    'MockMate AI has hit an upstream usage or credit limit. Please try again later, or switch to your own funded API key in Settings (⚙).',
  ],
  rate: [
    'Your AI provider is temporarily rate-limiting requests or tokens. Wait for its reset or configure a separately provisioned provider in Settings → API Keys; keys in the same provider account may share limits.',
    'MockMate AI is temporarily rate-limited upstream. Please retry after the provider reset, or switch to your own separately provisioned API key in Settings (⚙).',
  ],
  transient: [
    'The AI provider had a temporary outage or network error (this is not a quota diagnosis). Please retry shortly, or configure an independently provisioned fallback in Settings → API Keys.',
    'MockMate AI is temporarily unavailable because of an upstream service or network error. Please try again shortly.',
  ],
  provider_cooling: [
    'All configured AI providers are cooling after recent failures, so MockMate did not send another request. Check provider keys, model access, billing, and limits in Settings → API Keys, then retry shortly.',
    'MockMate AI is temporarily unavailable after upstream provider failures. Please retry shortly, or switch to your own API key in Settings (⚙).',
  ],
  provider_mixed: [
    'All configured AI providers failed for different reasons: one or more may have exhausted usage, be rate-limited, be temporarily unavailable, or have a key/model-access problem. Check billing, limits, credentials, and model access; use a separately provisioned backup if available.',
    'Some upstream AI providers are rate-limited, out of usage, temporarily unavailable, or could not authenticate or access the selected model. Please retry later, or switch to your own separately provisioned API key in Settings (⚙).',
  ],
  auth: [
    'The AI provider rejected the API key. Replace it in Settings → API Keys and test the connection again.',
    'The managed AI provider could not authenticate. Retry later or use your own API key in Settings.',
  ],
  access: [
    'The AI provider denied model access. Check this account’s model permissions or configure another provider in Settings → API Keys.',
    'The managed AI provider denied model access. Retry later or use your own provider in Settings.',
  ],
  model_unavailable: [
    'No usable model remained after automatic recovery. Test the provider connection in Settings or add another provider; you do not need to choose a model.',
    'The managed AI model is unavailable after recovery. Retry later or use your own provider in Settings.',
  ],
  request_invalid: [
    'The AI provider rejected the request format. Export diagnostics from Settings so the integration can be checked; replacing the key may not help.',
    'The managed AI provider rejected the request format. Export diagnostics from Settings and report the failure.',
  ],
  generic: [
    'Could not reach the configured AI provider. Check the provider key, model access, and current provider status in Settings (⚙), then try again or use another supported provider.',
    'Could not reach MockMate AI right now. Please try again shortly, or switch to your own API key in Settings (⚙).',
  ],
  vision_none: [
    'Screen analysis needs a vision-capable model — add an OpenAI GPT-6 or Gemini key in Settings (⚙).',
    MANAGED_VISION_UNAVAILABLE_MESSAGE,
  ],
  vision_quota: [
    'Your vision provider reports exhausted usage or credits. Check billing or switch to a separately provisioned vision provider; another key in the same account may share the limit.',
    'Screen analysis has hit an upstream usage or credit limit. Please try again later, or use your own provider key in Settings (⚙).',
  ],
  vision_rate: [
    'Your vision provider is temporarily rate-limiting requests. Wait for its reset or configure a separately provisioned vision provider in Settings (⚙).',
    MANAGED_VISION_RATE_MESSAGE,
  ],
}
// Build a user-facing Error with the wording that matches the current deployment mode.
function aiError(kind, status) {
  const pair = AI_ERRORS[kind] || AI_ERRORS.generic
  const e = new Error(managedMode() ? pair[1] : pair[0])
  e.status = status
  e.kind = kind
  e.code = ({
    no_provider: 'no_provider',
    auth: 'provider_auth', access: 'model_access', model_unavailable: 'model_unavailable', request_invalid: 'request_invalid',
    quota: 'insufficient_quota',
    rate: 'rate_limit',
    transient: 'transient',
    provider_cooling: 'provider_cooling',
    provider_mixed: 'provider_limits',
    vision_quota: 'insufficient_quota',
    vision_none: 'vision_unavailable',
  })[kind] || 'provider_error'
  return e
}

// Throw a clear, distinct error when the user simply hasn't added any key yet — so callers don't
// get a misleading "all providers rate-limited" (429) when nothing is configured at all.
export function assertProviderConfigured() {
  scheduleModelDiscovery()
  if (availableProviders().length) return
  if (currentRequestTrace()?.managedText?.aliases) throw managedTextUnavailableError()
  throw aiError('no_provider', 402)
}

export function getFallbackProviders(requestedId, { primaryOnly = false, ignoreCooldown = false } = {}) {
  if (requestedId === OPENROUTER_FREE_ROUTE) {
    if (!process.env.OPENROUTER_API_KEY) throw aiError('no_provider', 402)
    return [OPENROUTER_FREE_ROUTE]
  }
  scheduleModelDiscovery()
  // Preferred try-order (fast/cheap first), then EVERY other configured provider appended —
  // so ANY second key you add (Anthropic/Claude, Groq, Gemini, a custom endpoint, …) is part
  // of the failover, not just this hardcoded subset. That's what makes auto-switch actually work.
  // Known-good current models first so failover never leads with a speculative id that 400s; the
  // current entries remain available by exact key-specific model discovery.
  // One automatic candidate per API-key family. Additional models remain available through
  // /api/models when the user explicitly selects them, but fallback must never spray every
  // hard-coded alias belonging to the same key (the v1.4.9 log tried four Claude aliases).
  const order = ['gemini_flash_lite', 'openai_mini', 'groq', 'cerebras', 'claude_haiku', 'custom']
  const configured = availableProviders().map(p => p.id)
  const now = Date.now()
  const managedAliases = currentRequestTrace()?.managedText?.aliases
  if (managedAliases) {
    return managedTextCandidates(managedAliases, configured, now).available
  }
  const requestedParts = String(requestedId || '').split('::')
  const discoveredChoice = requestedParts.length === 2 && knownModelCatalog(modelFamily(requestedParts[0]))?.models.has(requestedParts[1])
  const candidateChoice = isCurrentProviderChoice(requestedId) || discoveredChoice ? requestedId : ''
  const requestedFamily = modelFamily(candidateChoice)
  const requestedModel = String(candidateChoice).includes('::') ? String(candidateChoice).split('::').slice(1).join('::') : null
  const requestedCatalog = knownModelCatalog(requestedFamily)
  const safeRequestedId = requestedModel && (isQuarantinedModel(requestedFamily, requestedModel)
    || (requestedCatalog && !requestedCatalog.models.has(requestedModel)))
    ? '' : candidateChoice
  const reqBase = baseOf(safeRequestedId)
  if (primaryOnly) {
    if (!configured.includes(reqBase)) throw aiError('model_unavailable', 503)
    // frugalOnce (interview.js session-budget retry): one deliberate small
    // attempt past our own cooldown — bans are routing conservatism, while
    // provider per-minute windows may already admit a tiny request.
    if (!ignoreCooldown && textBannedUntil[reqBase] > now) throw textProviderCoolingError(reqBase)
    return [safeRequestedId]
  }
  const encoded = !!safeRequestedId && safeRequestedId !== reqBase   // 'provider::model' dynamic pick
  // Filter out recently banned text providers (bans are keyed by the base provider id).
  const candidates = [...new Set([reqBase, lastWorkingTextProvider, ...order, ...configured])]
    .filter(id => configured.includes(id))
    .filter(id => !textBannedUntil[id] || textBannedUntil[id] < now)
  const seenFamilies = new Set()
  const available = candidates.filter(id => {
    // Always retain the explicitly requested model first. For automatic fallbacks retain only
    // the first candidate using a given endpoint/key family.
    if (id === reqBase) { seenFamilies.add(baseUrlFor(id)); return true }
    const family = baseUrlFor(id)
    if (seenFamilies.has(family)) return false
    seenFamilies.add(family)
    return true
  })
  // Dynamic-model pick → lead with the EXACT encoded choice so its chosen model is used,
  // then the remaining configured providers as automatic failover.
  if (encoded && available.includes(reqBase)) {
    return [safeRequestedId, ...available.filter(id => id !== reqBase)]
  }
  // Respect the caller's REQUESTED provider as primary — keep it first whenever it's
  // available. Only use last-known-working TEXT provider to order the REMAINING fallbacks.
  if (reqBase && available.includes(reqBase)) {
    const reqUrl = baseUrlFor(reqBase)
    // Order fallbacks so a DIFFERENT endpoint than the primary comes first (stable sort keeps
    // the preference order within each group). On a primary outage the switch is instant —
    // same-endpoint siblings are tried only as a last resort.
    const rest = available.filter(id => id !== reqBase)
      .sort((a, b) => (baseUrlFor(a) === reqUrl ? 1 : 0) - (baseUrlFor(b) === reqUrl ? 1 : 0))
    const last = lastWorkingTextProvider
    if (last && last !== reqBase && rest.includes(last) && baseUrlFor(last) !== reqUrl) {
      return [reqBase, last, ...rest.filter(id => id !== last)]
    }
    return [reqBase, ...rest]
  }
  // Requested provider unavailable (banned/unconfigured) — fall back, last-working text first.
  if (lastWorkingTextProvider && available.includes(lastWorkingTextProvider)) {
    return [lastWorkingTextProvider, ...available.filter(id => id !== lastWorkingTextProvider)]
  }
  // Do not resurrect the requested provider when every configured family is cooling.
  // The caller will return a typed cooldown error without spending another request.
  return available
}

function exhaustedProviderError({ sawQuota, sawRate, sawTransient, retryAfterMs = 0 } = {}) {
  const kinds = [sawQuota && 'quota', sawRate && 'rate', sawTransient && 'transient'].filter(Boolean)
  const kind = kinds.length > 1 ? 'provider_mixed' : kinds[0] || 'provider_cooling'
  const status = kind === 'quota' ? 402 : kind === 'rate' ? 429 : kind === 'transient' ? 503 : 503
  const error = aiError(kind, status)
  if (retryAfterMs > 0) error.retryAfterMs = retryAfterMs
  return error
}

// Return actionable categories, never arbitrary upstream messages or credentials.
export function actionableProviderError(error) {
  const status = Number(error?.status || error?.statusCode) || 502
  const kind = isQuotaExhausted(error) ? 'quota'
    : isRateLimit(error) ? 'rate'
      : isModelUnavailableError(error) ? 'model_unavailable'
        : status === 401 ? 'auth'
          : status === 403 ? 'access'
            : status === 400 ? 'request_invalid'
              : isTransient(error) ? 'transient' : 'generic'
  return aiError(kind, status >= 400 && status <= 599 ? status : 502)
}

function userFacingPartialStreamError(error) {
  let kind = null
  let status = Number(error?.status || error?.statusCode || 502)
  if (isQuotaExhausted(error)) { kind = 'quota'; status = 402 }
  else if (isRateLimit(error)) { kind = 'rate'; status = 429 }
  else if (isTransient(error)) { kind = 'transient'; status = 503 }
  if (!kind) return error

  const visibleError = aiError(kind, status)
  const retryAfterMs = getRetryAfterMs(error)
  if (retryAfterMs > 0) visibleError.retryAfterMs = retryAfterMs
  visibleError.partial = true
  visibleError.message += ' Part of the answer was already shown; MockMate kept it and did not restart the provider request. Use the question\'s Retry control only if you want a fresh answer.'
  return visibleError
}

// One same-key recovery when a model has definitively disappeared. Do not
// retry every sibling or restart a stream once the user saw any tokens.
function enqueueActiveModelRecovery(queue, currentIndex, provId, previousModel, error, recoveredFamilies) {
  if (provId === OPENROUTER_FREE_ROUTE || currentRequestTrace()?.managedText?.aliases || !isModelUnavailableError(error)) return
  const alias = baseOf(provId)
  const family = modelFamily(alias)
  if (recoveredFamilies.has(family)) return
  const nextModel = selectActiveModel(alias)
  if (!nextModel || nextModel === previousModel) return
  recoveredFamilies.add(family)
  queue.splice(currentIndex + 1, 0, alias)
  providerDiagnostic('model_replacement_selected', { provider: family, previousModel, replacementModel: nextModel })
}

function createTextCompletion(llm, params, options, observation) {
  options?.signal?.throwIfAborted()
  const policy = currentRequestTrace()?.managedText
  if (policy) {
    if (policy.remaining <= 0) {
      throw Object.assign(new Error('Managed AI reached its retry limit. Please try again.'), {
        status: 503, code: 'managed_attempt_limit',
      })
    }
    policy.remaining -= 1
    options = { timeout: 20000, ...options, maxRetries: 0 }
  }
  // In-process, opt-in benchmark observer. Notify only at the actual provider
  // dispatch, after the abort and authenticated managed budget gates. Never
  // report request/response text, credentials or upstream error messages.
  if (!observation?.notify) return llm.chat.completions.create(params, options)
  const { notify, ...identity } = observation
  const emit = fields => { try { notify({ ...identity, ...fields }) } catch {} }
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
  emit({ state: 'started' })
  return (async () => {
    try {
      const response = await llm.chat.completions.create(params, options)
      const usage = response?.usage
      emit({
        state: 'settled', status: 200,
        returnedModel: typeof response?.model === 'string' && response.model ? response.model : null,
        inputTokens: count(usage?.prompt_tokens),
        outputTokens: count(usage?.completion_tokens),
        cachedInputTokens: count(usage?.prompt_tokens_details?.cached_tokens),
        cacheWriteInputTokens: count(usage?.prompt_tokens_details?.cache_write_tokens),
        providerReportedCostUsd: baseOf(identity.provider) === 'openrouter' && Number.isFinite(usage?.cost) && usage.cost >= 0 ? usage.cost : null,
      })
      return response
    } catch (error) {
      emit({ state: 'settled', status: count(error?.status ?? error?.statusCode), returnedModel: null,
        inputTokens: null, outputTokens: null, cachedInputTokens: null, cacheWriteInputTokens: null, providerReportedCostUsd: null })
      throw error
    }
  })()
}

export async function completeJSON({ messages, maxTokens = 1600, provider, primaryOnly = false, thinkingTokenFloor = 0, signal, onProviderAttempt, frugalOnce = false }) {
  signal?.throwIfAborted()
  if (provider !== OPENROUTER_FREE_ROUTE) assertProviderConfigured()
  // frugalOnce: single direct attempt past cooldown (never in managed mode,
  // where prepaid attempt budgets own retry policy).
  const frugal = frugalOnce && !currentRequestTrace()?.managedText
  const providerQueue = getFallbackProviders(provider, { primaryOnly: primaryOnly || frugal, ignoreCooldown: frugal })
  if (!providerQueue.length) throw textProviderCoolingError()
  let lastError, sawQuota = false, sawRate = false, sawTransient = false, retryAfterMs = 0
  // Full rehearsal grading shares one prepaid reservation across stages.
  // Cap each JSON call separately so an early stage cannot spend later grades'
  // fallback allowance. Non-rehearsal Managed and BYOK routing are unchanged.
  const stagePolicy = currentRequestTrace()?.managedText
  const stageStartRemaining = stagePolicy?.remaining

  const recoveredFamilies = new Set()
  for (let queueIndex = 0; queueIndex < providerQueue.length; queueIndex++) {
    signal?.throwIfAborted()
    const provId = providerQueue[queueIndex]
    let prov
    try { prov = resolveProvider(provId, { strict: primaryOnly || !!currentRequestTrace()?.managedText }) } catch { continue }
    const llm = clientFor(prov, quotaCapturingFetch(provId)), model = prov.model
    const providerStartedAt = Date.now()
    const attemptId = newProviderAttemptId()
    providerDiagnostic('attempt_started', { attemptId, operation: 'json', provider: provId, model, maxTokens: Object.values(completionBudget(prov, maxTokens, thinkingTokenFloor))[0], attemptIndex: queueIndex, contextChars: JSON.stringify(messages).length })

    // JSON mode is supported only for OpenAI/Groq here. Gemini's OpenAI-
    // compatible endpoint rejects reasoning_effort on live workloads, so do
    // not send that unsupported parameter in either JSON or streaming calls.
    const jsonMode = /openai\.com|groq\.com/i.test(prov.baseURL || '')
    // Claude 5-generation thinking is invisible here, eats max_tokens and adds latency.
    const claudeThinking = claudeThinkingFor(prov)
    let requestCount = 0
    const ask = async msgs => {
      let useExtras = true   // JSON-mode / reasoning / thinking params; dropped if this provider 400s on them
      for (let attempt = 0; ; attempt++) {
        try {
          signal?.throwIfAborted()
          const params = withOpenRouterDataPolicy({ model, ...completionBudget(prov, maxTokens, thinkingTokenFloor), messages: msgs }, prov)
          if (useExtras && jsonMode) params.response_format = { type: 'json_object' }
          if (useExtras && claudeThinking) params.thinking = claudeThinking
          if (stagePolicy?.jsonStageLimit && stageStartRemaining - stagePolicy.remaining >= stagePolicy.jsonStageLimit) {
            throw Object.assign(new Error('Managed AI reached its retry limit. Please try again.'), {
              status: 503, code: 'managed_attempt_limit',
            })
          }
          const requestIndex = requestCount++
          const requestStartedAt = Date.now()
          const r = await createTextCompletion(llm, params, { signal, maxRetries: 0 }, { notify: onProviderAttempt, id: `${attemptId}:${requestIndex}`, provider: provId, model })
          signal?.throwIfAborted()
          providerDiagnostic('request_usage', {
            attemptId, operation: 'json', provider: provId, model,
            requestIndex, retryCount: requestIndex, status: 200,
            contextChars: JSON.stringify(msgs).length,
            durationMs: Date.now() - requestStartedAt,
            inputTokens: r.usage?.prompt_tokens ?? null,
            outputTokens: r.usage?.completion_tokens ?? null,
          })
          noteRouteLatency(provId, { blockingMs: Date.now() - requestStartedAt })
          // A content-filter / safety refusal / some Gemini responses come back with an empty
          // choices array. Throw a transient-classified error so we retry, rather than a raw
          // TypeError on r.choices[0].
          const choice = r.choices?.[0]
          if (!choice?.message) { const e = new Error('provider returned no choices'); e.status = 503; throw e }
          if (choice.finish_reason === 'length') throw Object.assign(new Error('The model reached its output limit. Retry for a complete answer.'),{ code:'output_truncated',status:502 })
          return choice.message.content ?? ''
        } catch (e) {
          if (signal?.aborted || e?.name === 'AbortError' || e?.name === 'APIUserAbortError' || ['output_truncated', 'managed_attempt_limit'].includes(e?.code)) throw e
          // A 400 on optional JSON-mode/thinking can indicate incompatible provider features.
          // Drop the extras and retry once before treating it as a real failure.
          if (e?.status === 400 && useExtras && (jsonMode || claudeThinking)) {
            console.warn(`[llm] ${provId} rejected optional JSON-mode/reasoning/thinking params (400) → retrying without them`)
            if (claudeThinking) providerDiagnostic('thinking_setting_rejected', { attemptId, operation: 'json', provider: provId, model, ...thinkingRejectionDetails(e) }, 'warn')
            useExtras = false
            attempt--   // param-probe shouldn't consume a real transient/rate retry
            continue
          }
          // Rate limits belong to the router cooldown (including Retry-After).
          // Retrying here would hit the same endpoint before its reset. Only
          // transient network/server failures get bounded same-provider retries.
          if (currentRequestTrace()?.managedText || isQuotaExhausted(e) || isRateLimit(e) || !isTransient(e) || attempt >= 2) throw e
          await abortableSleep(800 * (attempt + 1), signal)
        }
      }
    }

    try {
      const raw = await ask(messages)
      let parsed
      try {
        parsed = extractJSON(raw)
      } catch {
        const fixed = await ask([
          { role: 'system', content: 'You repair malformed JSON. Output ONLY one valid JSON object — no prose, no code fences, no trailing commas.' },
          { role: 'user', content: 'Fix this into a single valid JSON object:\n\n' + String(raw || '') }
        ])
        parsed = extractJSON(fixed)
      }
      lastWorkingTextProvider = baseOf(provId)   // remember only AFTER a clean parse — not for garbage output
      providerDiagnostic('attempt_succeeded', { attemptId, operation: 'json', provider: provId, model, durationMs: Date.now() - providerStartedAt })
      return parsed
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError' || e?.name === 'APIUserAbortError' || ['output_truncated', 'managed_attempt_limit'].includes(e?.code)) throw e
      lastError = e
      if (quarantineModel(provId, model, e) && !primaryOnly) {
        enqueueActiveModelRecovery(providerQueue, queueIndex, provId, model, e, recoveredFamilies)
      }
      providerDiagnostic('attempt_failed', { attemptId, operation: 'json', provider: provId, model, status: e?.status || 0, durationMs: Date.now() - providerStartedAt, class: isQuotaExhausted(e) ? 'quota' : isRateLimit(e) ? 'rate_limit' : isTransient(e) ? 'transient' : 'hard_failure' }, 'warn')
      // Check quota BEFORE rate-limit: "insufficient_quota" also matches the rate-limit regex,
      // but out-of-credits is a different, more actionable problem.
      if (isQuotaExhausted(e)) { sawQuota = true; noteTextProviderFailure(provId, e, model); console.warn(`[MockMate] ${provId} out of quota → trying next provider`); continue }
      if (isRateLimit(e)) {
        sawRate = true
        const providerWaitMs = Math.max(RATE_LIMIT_BAN_MS, getRetryAfterMs(e))
        retryAfterMs = retryAfterMs > 0 ? Math.min(retryAfterMs, providerWaitMs) : providerWaitMs
        noteTextProviderFailure(provId, e, model)
        console.warn(`[MockMate] ${provId} rate-limited → trying next provider`)
        continue
      }
      if (isTransient(e)) {
        sawTransient = true
        noteTextProviderFailure(provId, e, model)
        console.warn(`[MockMate] ${provId} transient error (${e?.status || ''}) → trying next provider`)
        continue
      }
      // Genuine error (bad model id, invalid key, bad request) on THIS provider. Fail over to the
      // next configured provider. A 400/401/403/404 won't self-heal this session, so BENCH the
      // provider briefly — otherwise a permanently-broken key (e.g. a Gemini model your key can't
      // use) gets retried on every single request, spamming logs and adding latency to each turn.
      if (isProviderHardFail(e)) noteTextProviderFailure(provId, e, model)
      console.error(`[llm] ${provId} (${model}) failed (${e?.status || ''}): ${e?.message || e} → trying next provider`)
      continue
    }
  }

  // Preserve the distinct cause when only one class failed. If different configured
  // providers failed for different reasons, say so rather than disguising every outcome as quota.
  if (sawQuota || sawRate || sawTransient) {
    throw exhaustedProviderError({ sawQuota, sawRate, sawTransient, retryAfterMs })
  }
  // Every configured provider hit a genuine error. Keep the technical detail in the LOG (already
  // logged per-provider above), but show the USER a human message — never a raw "400 no body".
  console.error(`[llm] all providers failed — last: ${lastError?.status || ''} ${lastError?.message || lastError}`)
  throw actionableProviderError(lastError)
}

// Vision-capable providers — cheap/fast first so screen solve survives free-tier 429s.
// Prefer current Gemini Flash-Lite / GPT-6 Luna before heavier models; skip cooling slots.
export function listVisionProviders() {
  const list = []
  // Apply the same active/discovered/retired-model policy used by text.
  // Vision and text still maintain independent rate-limit health/cooldowns.
  for (const id of ['gemini_flash_lite', 'gemini', 'gemini_3_flash', 'openai_mini', 'openai']) {
    const c = CATALOG[id]
    const model = selectActiveModel(id, { vision: true })
    if (model) list.push({ id, key: process.env[c.envKey], baseURL: c.baseURL, model })
  }
  // Custom vision ids are not in the curated text catalog. These are explicit
  // user overrides and remain permitted unless the provider rejects that exact model.
  if (process.env.GROQ_API_KEY && process.env.GROQ_VISION_MODEL
    && !isQuarantinedModel('groq_vision', process.env.GROQ_VISION_MODEL)) {
    list.push({
      id: 'groq_vision',
      key: process.env.GROQ_API_KEY,
      baseURL: 'https://api.groq.com/openai/v1',
      model: process.env.GROQ_VISION_MODEL,
    })
  }
  if (process.env.VISION_API_KEY && process.env.VISION_MODEL && process.env.VISION_BASE_URL
    && !isQuarantinedModel('custom_vision', process.env.VISION_MODEL)) {
    list.push({
      id: 'custom_vision',
      key: process.env.VISION_API_KEY,
      baseURL: process.env.VISION_BASE_URL,
      model: process.env.VISION_MODEL,
    })
  }
  return list
}

function visionProviders(configured) {
  const ready = filterVisionProviders(configured)
  if (!ready.length) return []
  // Prefer last-working VISION provider among ready (do not resurrect a cooling provider).
  if (lastWorkingVisionProvider) {
    const hit = ready.find(p => p.id === lastWorkingVisionProvider)
    if (hit) return [hit, ...ready.filter(p => p.id !== hit.id)]
  }
  return ready
}

function visionDataUrl(imageBase64, mime = 'image/png') {
  const raw = String(imageBase64 || '')
  if (raw.startsWith('data:')) return raw
  return `data:${mime || 'image/png'};base64,${raw}`
}

/**
 * Vision completion with provider failover + cooldown.
 * Budget for ONE screen analysis: at most one image call per provider, failover on 429
 * without re-hitting the same provider. No same-provider 429 retry storm.
 *
 * @param {object} opts
 * @param {string} opts.imageBase64
 * @param {string} opts.prompt
 * @param {number} [opts.maxTokens]
 * @param {string} [opts.detail]
 * @param {string} [opts.mime]
 * @param {string} [opts.requestId] — diagnostic correlation only
 * @param {AbortSignal} [opts.signal]
 * @param {{ width?: number, height?: number }} [opts.imageDimensions]
 * @param {function} [opts._callProvider] — test inject
 */
export async function visionComplete({
  imageBase64, prompt, maxTokens = 1500, detail = 'low', mime = 'image/png',
  requestId = 'vision-unidentified', signal, imageDimensions, _callProvider,
} = {}) {
  // Each HTTP request owns its result and cancellation. Exact deduplication
  // happens in the renderer's session cache.
  signal?.throwIfAborted()
  const managed = process.env.MOCKMATE_MANAGED === '1'
  const configured = listVisionProviders()
  const providers = visionProviders(configured)
  if (!providers.length) {
    // All configured providers are in cooldown.
    if (configured.length) throw makeVisionRateLimitedError(managed, getVisionRetryAfterMs(configured))
    throw makeVisionUnavailableError(managed)
  }

  const dataUrl = visionDataUrl(imageBase64, mime)
  const imageBytes = estimateImageBytes(imageBase64)
  const dims = imageDimensions || null
  let lastError
  let failover = false
  const debug = process.env.MOCKMATE_DEBUG_VISION === '1'

  const callOne = _callProvider || (async (prov) => {
    const llm = clientFor(prov)
    const params = withOpenRouterDataPolicy({
      model: prov.model, ...completionBudget(prov, maxTokens),
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: dataUrl, detail } },
        { type: 'text', text: prompt },
      ] }],
    }, prov)
    markManagedVisionAttempt()
    const resp = await llm.chat.completions.create(params, { ...(signal ? { signal } : {}), timeout: 25000, maxRetries: 0 })
    return resp.choices?.[0]?.message?.content
  })

  for (let pi = 0; pi < providers.length; pi++) {
    const prov = providers[pi]
    signal?.throwIfAborted()
    if (isVisionCooling(prov.id)) continue
    if (pi > 0) failover = true

    for (let attempt = 0; ; attempt++) {
      // A cancellation may arrive while waiting between transient retries.
      // Never start another provider request after the caller has aborted.
      signal?.throwIfAborted()
      const t0 = Date.now()
      const traceAttempt = { attemptId: newProviderAttemptId(), operation: 'vision',
        provider: prov.id, model: prov.model, attemptIndex: pi, requestIndex: attempt }
      providerDiagnostic('attempt_started', traceAttempt)
      try {
        const raw = await callOne(prov)
        signal?.throwIfAborted()
        if (!raw) {
          const e = new Error('No response from vision model'); e.status = 502; throw e
        }
        markVisionSuccess(prov.id)
        lastWorkingVisionProvider = prov.id
        providerDiagnostic('attempt_succeeded', { ...traceAttempt, status: 200, durationMs: Date.now() - t0 })
        if (debug) {
          console.info('[vision]', visionTelemetry({
            screenRequestId: requestId, provider: prov.id, attempt, imageBytes,
            imageDimensions: dims, status: 'ok', latencyMs: Date.now() - t0, failover,
          }))
        }
        return raw
      } catch (e) {
        const kind = classifyVisionError(e)
        if (signal?.aborted || kind === 'cancelled') {
          providerDiagnostic('attempt_cancelled', { ...traceAttempt, durationMs: Date.now() - t0 }, 'info')
          signal?.throwIfAborted()
          throw e
        }
        lastError = e
        quarantineModel(prov.id, prov.model, e)
        providerDiagnostic('attempt_failed', { ...traceAttempt, class: kind, status: Number(e?.status) || null,
          durationMs: Date.now() - t0 }, 'warn')
        if (kind === 'rate') markVision429Family(prov.id, e)
        if (debug) {
          console.info('[vision]', visionTelemetry({
            screenRequestId: requestId, provider: prov.id, attempt, imageBytes,
            imageDimensions: dims, status: kind, latencyMs: Date.now() - t0,
            is429: kind === 'rate', cooldown: getVisionCooldown(prov.id),
            failover, cancelled: kind === 'cancelled',
          }))
        }
        if (kind === 'rate') {
          // Vision lane only — do not ban text providers for a screen 429.
          break // never re-hit this provider for this request
        }
        if (kind === 'auth' || kind === 'bad_request' || kind === 'quota') {
          // Do not retry this provider; try next only for auth if another vendor exists.
          if (kind === 'quota') { /* continue failover */ }
          break
        }
        if (shouldRetryVisionAttempt(kind, attempt)) {
          await abortableSleep(400 * (attempt + 1), signal)
          continue
        }
        if (!shouldFailoverVision(kind)) break
        break
      }
    }
  }

  if (isQuotaExhausted(lastError)) throw aiError('vision_quota', 402)
  // Report the last attempted provider's concrete failure. A previous 429
  // must not mask a later 401, 400, or transport error from a fallback vendor.
  if (classifyVisionError(lastError) === 'rate') {
    throw makeVisionRateLimitedError(managed, getVisionRetryAfterMs(configured))
  }
  if (classifyVisionError(lastError) === 'auth') {
    const e = aiError('vision_none', 401); e.code = 'VISION_AUTH'; throw e
  }
  throw lastError || makeVisionUnavailableError(managed)
}

/** Text-only repair — do NOT re-send the screenshot (avoids a second vision 429). */
export async function completeTextQuick({ prompt, maxTokens = 1200, signal, requestId } = {}) {
  signal?.throwIfAborted()
  assertProviderConfigured()
  const providerQueue = getFallbackProviders('auto')
  if (!providerQueue.length) throw textProviderCoolingError()
  let lastError
  const debug = process.env.MOCKMATE_DEBUG_VISION === '1'
  for (const provId of providerQueue) {
    signal?.throwIfAborted()
    let prov
    try { prov = resolveProvider(provId) } catch { continue }
    const t0 = Date.now()
    try {
      const llm = clientFor(prov)
      const resp = await llm.chat.completions.create(withOpenRouterDataPolicy({
        model: prov.model, ...completionBudget(prov, maxTokens),
        messages: [{ role: 'user', content: prompt }],
      }, prov), { ...(signal ? { signal } : {}), timeout: 15000, maxRetries: 0 })
      signal?.throwIfAborted()
      const raw = resp.choices?.[0]?.message?.content
      if (raw) {
        lastWorkingTextProvider = baseOf(provId)
        if (debug) {
          console.info('[vision-repair]', visionTelemetry({
            screenRequestId: requestId, provider: provId, status: 'ok',
            latencyMs: Date.now() - t0, repairAttempt: true, repairType: 'text',
          }))
        }
        return raw
      }
    } catch (e) {
      signal?.throwIfAborted()
      lastError = e
      const kind = classifyVisionError(e)
      if (kind === 'cancelled') throw e
      if (kind === 'rate') {
        noteTextProviderFailure(provId, e, prov.model)
        // Same API key is rate-limited — cool vision siblings for this repair path only.
        markVision429Family(baseOf(provId), e)
        continue
      }
      if (kind === 'quota') {
        noteTextProviderFailure(provId, e, prov.model)
        continue
      }
      if (kind === 'auth' || kind === 'bad_request') {
        if (isProviderHardFail(e)) noteTextProviderFailure(provId, e, prov.model)
        continue
      }
      if (isTransient(e)) {
        noteTextProviderFailure(provId, e, prov.model)
        continue
      }
      if (!isRateLimit(e)) throw e
    }
  }
  if (isQuotaExhausted(lastError)) throw aiError('vision_quota', 402)
  if (isRateLimit(lastError)) {
    const retryAfterMs = getVisionRetryAfterMs(listVisionProviders()) || getRetryAfterMs(lastError)
    throw makeVisionRateLimitedError(process.env.MOCKMATE_MANAGED === '1', retryAfterMs)
  }
  throw lastError || new Error('Could not repair screen-analysis response')
}


// Streaming text completion — emits tokens via onToken as they arrive (true SSE).
// Provider fallback only kicks in BEFORE the first token; once streaming has begun
// we don't restart on another provider (that would duplicate output).
// Two-phase stream deadline. Until the first answer token arrives, `firstTokenMs`
// bounds the wait so failover can still run. Each progress() call after that
// re-arms a shorter inactivity timer instead: the stream is ended only when it
// stalls, never because a healthy answer is long.
function withStreamDeadline(upstreamSignal, { firstTokenMs, stallMs }) {
  const controller = new AbortController()
  let timedOutKind = null   // null | 'first_token' | 'stall'
  let timer = null
  const abortFromUpstream = () => controller.abort(upstreamSignal?.reason)
  if (upstreamSignal?.aborted) abortFromUpstream()
  else upstreamSignal?.addEventListener?.('abort', abortFromUpstream, { once: true })
  const arm = (kind, ms) => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOutKind = kind
      controller.abort(new Error(kind === 'stall' ? 'LLM stream stalled' : 'LLM stream timed out'))
    }, ms)
    timer.unref?.()
  }
  arm('first_token', firstTokenMs)
  return {
    signal: controller.signal,
    timedOut: () => timedOutKind !== null,
    timeoutKind: () => timedOutKind,
    progress: () => { if (!controller.signal.aborted) arm('stall', stallMs) },
    cleanup: () => {
      clearTimeout(timer)
      upstreamSignal?.removeEventListener?.('abort', abortFromUpstream)
    },
  }
}

// Low-latency thinking setting for Claude models served by Anthropic directly.
// Other gateways may not accept the field, so it is only sent to api.anthropic.com.
function claudeThinkingFor(prov) {
  return /^https:\/\/api\.anthropic\.com\//i.test(String(prov?.baseURL || ''))
    ? claudeLowLatencyThinking(prov?.model)
    : null
}

// If Anthropic rejects the thinking setting for a model (for example because a
// future effort default no longer allows it), retry once without the field rather
// than failing the answer. Only a 400 before any output triggers the retry.
// A 400 with a thinking field is not proof that thinking caused the rejection.
export function thinkingRejectionDetails(error) {
  const body = error?.error?.error || error?.error || error?.body || {}
  const text = String(typeof body === 'string' ? body : body.message || error?.message || '')
  const fields = ['thinking', 'budget_tokens', 'output_config.effort', 'max_tokens', 'temperature', 'display', 'block_binding']
    .filter(field => text.includes(field))
  return {
    status: Number(error?.status) || 400,
    rejectedFields: fields,
    rejectionKind: /not supported|unsupported/i.test(text) ? 'unsupported_setting'
      : /extra|unexpected|not permitted/i.test(text) ? 'unexpected_field'
        : /effort/i.test(text) ? 'effort_constraint' : 'unclassified_400',
  }
}
async function createWithThinkingFallback(llm, params, requestOpts, onRejected) {
  try {
    return await createTextCompletion(llm, params, requestOpts)
  } catch (e) {
    if (!params.thinking || Number(e?.status) !== 400 || requestOpts?.signal?.aborted) throw e
    const { thinking: _rejected, ...withoutThinking } = params
    try { onRejected?.(e, thinkingRejectionDetails(e)) } catch {}
    return await createTextCompletion(llm, withoutThinking, requestOpts)
  }
}

export async function streamText({ messages, maxTokens = 700, provider, primaryOnly = false, thinkingTokenFloor = 0, onToken, onUsage, onProviderEvent, signal, frugalOnce = false }) {
  signal?.throwIfAborted()
  if (provider !== OPENROUTER_FREE_ROUTE) assertProviderConfigured()
  const frugal = frugalOnce && !currentRequestTrace()?.managedText
  const providerQueue = getFallbackProviders(provider, { primaryOnly: primaryOnly || frugal, ignoreCooldown: frugal })
  if (!providerQueue.length) throw textProviderCoolingError()
  let lastError, emitted = false, sawQuota = false, sawRate = false, sawTransient = false, retryAfterMs = 0
  const recoveredFamilies = new Set()
  for (let attemptIndex = 0; attemptIndex < providerQueue.length; attemptIndex++) {
    const provId = providerQueue[attemptIndex]
    let prov
    try { prov = resolveProvider(provId, { strict: primaryOnly || !!currentRequestTrace()?.managedText }) } catch { continue }
    const termination = observeStreamTermination({
      onResponse: response => noteRouteQuota(provId, response.headers),
    })
    const llm = clientFor(prov, termination.fetch), model = prov.model
    const providerStartedAt = Date.now()
    let firstTokenAt = null
    const attemptId = newProviderAttemptId()
    const deadline = withStreamDeadline(signal, {
      firstTokenMs: Number(process.env.LLM_STREAM_TIMEOUT_MS) || LIVE_PROVIDER_ATTEMPT_TIMEOUT_MS,
      stallMs: Number(process.env.LLM_STREAM_STALL_TIMEOUT_MS) || LIVE_STREAM_STALL_TIMEOUT_MS,
    })
    providerDiagnostic('attempt_started', {
      attemptId, operation: 'stream', provider: provId, model, maxTokens: Object.values(completionBudget(prov, maxTokens, thinkingTokenFloor))[0], attemptIndex, contextChars: JSON.stringify(messages).length,
      requestedProvider: provider || 'auto', selectionReason: attemptIndex > 0 ? 'fallback' : (provider && provider !== 'auto' ? 'requested' : 'automatic'),
    })
    try { onProviderEvent?.({ type: 'started', attemptId, attemptIndex, provider: provId, model }) } catch {}
    try {
      const params = withOpenRouterDataPolicy({ model, ...completionBudget(prov, maxTokens, thinkingTokenFloor), messages, stream: true }, prov)
      const claudeThinking = claudeThinkingFor(prov)
      if (claudeThinking) params.thinking = claudeThinking
      if (supportsStreamUsage(prov)) params.stream_options = { include_usage: true }
      let usage = null, finishReason = null
      // A live interview cannot wait indefinitely for the first answer text. The SDK
      // timeout only covers connecting (it clears once response headers arrive); the
      // first-token deadline below then lets failover run before anything is shown.
      // After the first token only a stall ends the stream (no new text for
      // LIVE_STREAM_STALL_TIMEOUT_MS), so a long, healthy answer is never cut off.
      // The router owns retries and failover within the Live time budget.
      const requestOpts = { timeout: LIVE_SDK_CONNECT_TIMEOUT_MS, maxRetries: 0, signal: deadline.signal }
      const recordThinkingRejection = (_e, details = {}) => {
        providerDiagnostic('thinking_setting_rejected', { attemptId, operation: 'stream', provider: provId, model, ...details }, 'warn')
      }
      // No speculative Gemini reasoning_effort probe: a known-rejected setting
      // caused an extra 400 and an avoidable round-trip on nearly every hint.
      const stream = await createWithThinkingFallback(llm, params, requestOpts, recordThinkingRejection)
      for await (const chunk of stream) {
        deadline.signal.throwIfAborted()
        if (chunk?.usage) usage = chunk.usage
        if (chunk?.choices?.[0]?.finish_reason) finishReason = chunk.choices[0].finish_reason
        const tok = chunk?.choices?.[0]?.delta?.content || ''
        if (tok) {
          if (!firstTokenAt) firstTokenAt = Date.now()
          emitted = true
          deadline.progress()
          onToken?.(tok)
        }
      }
      signal?.throwIfAborted()
      const completed = finishReason === 'stop' || termination.done
      if (finishReason === 'length') {
        if (usage && onUsage) onUsage({ model, input: usage.prompt_tokens || 0, output: usage.completion_tokens || 0, ...quotaUsageFields(provId) })
        throw Object.assign(new Error('The model reached its output limit. Partial answer retained; retry for a complete answer.'),{ code:'output_truncated',status:502 })
      }
      if (finishReason === 'content_filter') {
        if (usage && onUsage) onUsage({ model, input: usage.prompt_tokens || 0, output: usage.completion_tokens || 0, ...quotaUsageFields(provId) })
        throw Object.assign(new Error('The provider content filter stopped this answer.'), { code: 'output_filtered', status: 422 })
      }
      if (!completed) deadline.signal.throwIfAborted()
      if (!firstTokenAt) {
        const error = new Error('Provider closed the stream without any answer text.')
        error.status = 502
        throw error
      }
      if (!completed) {
        if (usage && onUsage) onUsage({ model, input: usage.prompt_tokens || 0, output: usage.completion_tokens || 0, ...quotaUsageFields(provId) })
        throw Object.assign(new Error('Provider closed the stream before the answer completed.'), { status: 502 })
      }
      lastWorkingTextProvider = baseOf(provId)
      if (firstTokenAt) noteRouteLatency(provId, { ttftMs: firstTokenAt - providerStartedAt })
      if (usage && onUsage) onUsage({ model, input: usage.prompt_tokens || 0, output: usage.completion_tokens || 0, ...quotaUsageFields(provId) })
      providerDiagnostic('attempt_succeeded', { attemptId, operation: 'stream', provider: provId, model, durationMs: Date.now() - providerStartedAt, ttftMs: firstTokenAt ? firstTokenAt - providerStartedAt : null, attemptIndex, status: 200, inputTokens: usage?.prompt_tokens ?? null, outputTokens: usage?.completion_tokens ?? null })
      try { onProviderEvent?.({ type: 'succeeded', attemptId, attemptIndex, provider: provId, model, durationMs: Date.now() - providerStartedAt }) } catch {}
      return
    } catch (e) {
      // Client disconnected (question superseded / overlay closed) — stop immediately and
      // do NOT fail over to another provider, which would re-spend tokens on a dead request.
      if (signal?.aborted) {
        providerDiagnostic('attempt_cancelled', { attemptId, operation: 'stream', provider: provId, model, emitted, durationMs: Date.now() - providerStartedAt }, 'warn')
        try { onProviderEvent?.({ type: 'cancelled', attemptId, attemptIndex, provider: provId, emitted }) } catch {}
        throw e
      }
      if (e?.code === 'managed_attempt_limit') throw e
      lastError = e
      if (quarantineModel(provId, model, e) && !emitted && !primaryOnly) {
        enqueueActiveModelRecovery(providerQueue, attemptIndex, provId, model, e, recoveredFamilies)
      }
      const timedOut = deadline.timedOut() || /timed? ?out|ETIMEDOUT/i.test(e?.message || '')
      if (timedOut && !e?.status) e.status = 504
      providerDiagnostic(timedOut ? 'attempt_timed_out' : 'attempt_failed', { attemptId, operation: 'stream', provider: provId, model, status: e?.status || 0, emitted, timeoutKind: deadline.timeoutKind(), durationMs: Date.now() - providerStartedAt, class: isQuotaExhausted(e) ? 'quota' : isRateLimit(e) ? 'rate_limit' : isTransient(e) ? 'transient' : 'hard_failure' }, 'warn')
      try { onProviderEvent?.({ type: timedOut ? 'timed_out' : 'failed', attemptId, attemptIndex, provider: provId, status: e?.status || 0, emitted }) } catch {}
      if (emitted) {
        if (e?.code === 'output_truncated') throw e
        // Keep the partial answer visible and never restart this paid generation. Cool the
        // failed provider for a later question and send a classified, actionable error to UI.
        noteTextProviderFailure(provId, e, model)
        throw userFacingPartialStreamError(e)
      }
      // Before any token: same failover classes as completeJSON (rate / transient / hard fail / quota).
      if (!shouldFailoverTextError(e, { emitted: false })) throw e
      if (isQuotaExhausted(e)) { sawQuota = true; noteTextProviderFailure(provId, e, model); console.warn(`[MockMate] ${provId} out of quota → trying next provider`); continue }
      if (isRateLimit(e)) {
        sawRate = true
        const providerWaitMs = Math.max(RATE_LIMIT_BAN_MS, getRetryAfterMs(e))
        retryAfterMs = retryAfterMs > 0 ? Math.min(retryAfterMs, providerWaitMs) : providerWaitMs
        noteTextProviderFailure(provId, e, model)
        console.warn(`[MockMate] ${provId} rate-limited → trying next provider`)
        continue
      }
      if (isTransient(e)) {
        sawTransient = true
        noteTextProviderFailure(provId, e, model)
        console.warn(`[MockMate] ${provId} transient error (${e?.status || ''}) → trying next provider`)
        continue
      }
      if (isProviderHardFail(e)) noteTextProviderFailure(provId, e, model)
      console.error(`[llm] ${provId} (${model}) stream failed (${e?.status || ''}): ${e?.message || e} → trying next provider`)
    } finally {
      deadline.cleanup()
    }
  }
  if (sawQuota || sawRate || sawTransient) {
    throw exhaustedProviderError({ sawQuota, sawRate, sawTransient, retryAfterMs })
  }
  if (isQuotaExhausted(lastError)) throw aiError('quota', 402)
  throw actionableProviderError(lastError)
}

// ── Deepgram (accurate speech-to-text) ──────────────────────────────────────
export function deepgramConfigured() { return !!process.env.DEEPGRAM_API_KEY }

// Mint a short-lived grant token so the browser can stream audio to Deepgram.
// Prefer a short-lived grant. Member / scoped Deepgram keys often 403 on /v1/auth/grant —
// for LOCAL Electron (BYOK :3002 or the local managed fork :4000) we fall back to the
// project API key as the WS token because that key already lives on this machine.
//
// NEVER return the raw key when MOCKMATE_HOSTED=1 (real remote production).
// Local MOCKMATE_MANAGED=1 is fine — it is still this laptop's key, not a multi-tenant leak.
// Opt out anytime with MOCKMATE_DEEPGRAM_KEY_FALLBACK=0.
//
// DEV NOTE: local/BYOK testing reads DEEPGRAM_API_KEY from the encrypted user config or a
// developer .env. Public installers never bundle it. Owner-scoped keys can mint grants; Member keys need
// this fallback. Tighten for production hosted only — do not break local solo testing.
export async function deepgramToken(opts = {}) {
  if (!process.env.DEEPGRAM_API_KEY) { const e = new Error('Deepgram not configured (set DEEPGRAM_API_KEY).'); e.status = 500; throw e }
  const key = process.env.DEEPGRAM_API_KEY
  const r = await fetchWithTimeout('https://api.deepgram.com/v1/auth/grant', {
    method: 'POST',
    headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl_seconds: 300 })   // 5 min — long enough to (re)establish the stream on reconnects
  }, 8000)
  try {
    if (r.ok) return await r.json()   // { access_token, expires_in }

    const remoteHosted = isHostedDeploy()
    const envAllowsFallback = process.env.MOCKMATE_DEEPGRAM_KEY_FALLBACK !== '0'
      && process.env.MOCKMATE_DEEPGRAM_KEY_FALLBACK !== 'false'
    // Route must opt in (typically after loopback check). Local managed is allowed; remote hosted is not.
    const fallbackAllowed = opts.allowApiKeyFallback === true && !remoteHosted && envAllowsFallback

    if (fallbackAllowed && (r.status === 403 || r.status === 401)) {
      return {
        access_token: key,
        // Cache refresh interval only: a long-lived API key is not a five-minute grant.
        // This does not assert that the key itself expires in one hour.
        expires_in: 3600,
        fallback: 'api_key',
        warning: 'byok_api_key_fallback',
        localOnly: true,
      }
    }

    const e = new Error(
      r.status === 429
        ? 'Deepgram is rate-limiting token grants. MockMate will retry the connection with backoff; if it continues, wait for the Deepgram reset and check Settings → Voice.'
        : r.status === 402
          ? 'Deepgram reports exhausted transcription usage or credits. Check Deepgram billing and audio-minute allowance in Settings → Voice; this is separate from LLM answer-generation limits.'
          : r.status === 403 || r.status === 401
            ? `Deepgram token grant failed (${r.status}). Use an Owner-scoped API key that can mint grants (Deepgram Console → API Keys), or ensure local key fallback is enabled on this machine.`
            : `Deepgram token grant failed (${r.status}). Check your Deepgram key in Settings → Voice.`
    )
    e.status = r.status
    if (r.status === 429) e.code = 'deepgram_rate_limit'
    else if (r.status === 402) e.code = 'deepgram_quota'
    else if (r.status === 401 || r.status === 403) e.code = 'deepgram_auth'
    const retryAfterMs = getRetryAfterMs({ headers: r.headers })
    if (retryAfterMs > 0) e.retryAfterMs = retryAfterMs
    throw e
  } finally {
    // Non-OK and fallback paths abandon the body without consuming it. The
    // canonical helper releases the deadline and best-effort cancels that body.
    await cancelResponse(r)
  }
}

/** True when the HTTP client is loopback (IPv4 / IPv6 / IPv4-mapped). */
export function isLoopbackAddress(ip) {
  const s = String(ip || '').replace(/^::ffff:/i, '')
  return s === '127.0.0.1' || s === '::1' || s === 'localhost'
}

// ── LiveKit room token — MockMate "Duo" ─────────────────────────────────────
// A shared room where a friend/mentor joins your interview live: shared transcript + screen +
// a PRIVATE AI co-pilot only the candidate sees (see src/Room.jsx). livekit-server-sdk is imported
// LAZILY inside the function so the shared engine still loads when Duo isn't installed/configured —
// Solo & Live must never break because an OPTIONAL feature's package is missing (same lazy pattern
// as the Mongo store). Configure LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET to enable.
export async function mintToken({ room, identity, name, role = 'candidate', requesterId = null } = {}) {
  const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL } = process.env
  const roomId = String(room || '').trim()
  const requestedRole = role === 'interviewer' ? 'interviewer' : role === 'candidate' ? 'candidate' : null
  if (!/^mock-[a-f0-9]{32,64}$/i.test(roomId)) { const e = new Error('A valid high-entropy MockMate room code is required'); e.status = 400; throw e }
  if (!requestedRole) { const e = new Error('role must be candidate or interviewer'); e.status = 400; throw e }
  if (!identity && !requesterId) { const e = new Error('identity is required'); e.status = 400; throw e }
  if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET || !LIVEKIT_URL) {
    const e = new Error('Duo/rooms are not configured — set LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET.'); e.status = 501; throw e
  }
  let AccessToken
  try { ({ AccessToken } = await import('livekit-server-sdk')) }
  catch { const e = new Error('Duo needs the livekit-server-sdk package — run `npm i livekit-server-sdk`.'); e.status = 501; throw e }
  const localIdentity = String(identity || 'peer').replace(/[^a-z0-9:_-]/gi, '_').slice(0, 96)
  const accountIdentity = requesterId ? ('u_' + String(requesterId).replace(/[^a-z0-9_-]/gi, '').slice(-40) + '_' + requestedRole) : localIdentity
  const metadata = JSON.stringify({ mockmateRole: requestedRole, accountBound: !!requesterId })
  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity: accountIdentity, name: String(name || accountIdentity).slice(0, 120), metadata, ttl: '2h' })
  at.addGrant({ roomJoin: true, room: roomId, canPublish: true, canSubscribe: true, canPublishData: true })
  return { token: await at.toJwt(), url: LIVEKIT_URL, identity: accountIdentity, role: requestedRole }
}

// ── Embeddings — powers document RAG (chunk → embed → retrieve, see shared/retrieval.js) ─────
// Provider-agnostic, reusing the configured LLM keys: OpenAI text-embedding-3-small (preferred),
// else Gemini gemini-embedding-001. Returns one vector per input string. Cheap; keep the doc index
// on the client and only hit this to embed chunks (once) + each question.
export function resolveEmbeddingProvider() {
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, baseURL: 'https://api.openai.com/v1', model: process.env.EMBED_MODEL || EMBEDDING_MODELS.openai }
  // text-embedding-004 was retired by Google on 2026-01-14. The stable text replacement is
  // gemini-embedding-001; deployments can opt into gemini-embedding-2 through EMBED_MODEL.
  if (process.env.GEMINI_API_KEY) return { key: process.env.GEMINI_API_KEY, baseURL: CATALOG.gemini.baseURL, model: process.env.EMBED_MODEL || EMBEDDING_MODELS.gemini }
  const e = new Error('Document search needs an OpenAI or Gemini key (for embeddings).'); e.status = 501; throw e
}

export async function embed(input, { signal } = {}) {
  signal?.throwIfAborted()
  const list = (Array.isArray(input) ? input : [input]).filter(t => t && String(t).trim())
  if (!list.length) return []
  const candidates = []
  if (process.env.OPENAI_API_KEY) candidates.push({ key: process.env.OPENAI_API_KEY, baseURL: 'https://api.openai.com/v1', model: process.env.OPENAI_EMBED_MODEL || process.env.EMBED_MODEL || EMBEDDING_MODELS.openai })
  if (process.env.GEMINI_API_KEY) candidates.push({ key: process.env.GEMINI_API_KEY, baseURL: CATALOG.gemini.baseURL, model: process.env.GEMINI_EMBED_MODEL || process.env.EMBED_MODEL || EMBEDDING_MODELS.gemini })
  if (!candidates.length) return resolveEmbeddingProvider() // throws the existing actionable 501
  let lastError
  for (const prov of candidates) {
    signal?.throwIfAborted()
    const llm = clientFor(prov)
    const attemptId = newProviderAttemptId()
    const startedAt = Date.now()
    const provider = /googleapis/i.test(prov.baseURL) ? 'gemini' : 'openai'
    providerDiagnostic('embedding_started', { attemptId, provider, model: prov.model, inputCount: list.length })
    try {
      const r = await llm.embeddings.create({ model: prov.model, input: list.map(t => String(t).slice(0, 8000)) }, { signal })
      const vectors = r.data.map(d => d.embedding)
      Object.defineProperties(vectors, {
        provider: { value: provider, enumerable: false },
        model: { value: prov.model, enumerable: false },
        embeddingModel: { value: `${provider}:${prov.model}`, enumerable: false },
      })
      providerDiagnostic('embedding_succeeded', { attemptId, provider, model: prov.model, inputCount: list.length, vectorCount: vectors.length, dimensions: vectors[0]?.length || 0, durationMs: Date.now() - startedAt })
      return vectors
    } catch (e) {
      if (signal?.aborted) {
        providerDiagnostic('embedding_cancelled', { attemptId, provider, model: prov.model, durationMs: Date.now() - startedAt })
        throw signal.reason
      }
      lastError = e
      providerDiagnostic('embedding_failed', { attemptId, provider, model: prov.model, inputCount: list.length, status: e?.status || 0, durationMs: Date.now() - startedAt }, 'warn')
    }
  }
  throw lastError
}


// ── Shared AI feedback report (peer mocks) ──────────────────────────────────
export async function makeReport({ transcript = [], candidateName = 'the candidate', provider, signal } = {}) {
  signal?.throwIfAborted()
  const candidateText = transcript.filter(t => t.role === 'candidate').map(t => t.text).join('\n')
  const delivery = analyze(candidateText)
  const convo = transcript.map(t => `${(t.role || 'speaker').toUpperCase()} (${t.speaker || ''}): ${t.text}`).join('\n\n')

  const system = `You are a fair, rigorous interview coach. Two real people just did a mock interview. Evaluate the CANDIDATE's performance honestly and specifically, the way a hiring panel would. Both participants will read this, so be constructive.
Return ONE JSON object, no prose, with this shape:
${REPORT_JSON_FIELDS}
  "summary": "<3-5 sentences; the single most important thing to improve>" }`
  const report = await completeJSON({
    maxTokens: 2600, provider, signal,
    messages: [{ role: 'system', content: system }, { role: 'user', content: `Candidate: ${candidateName}\n\nTranscript:\n${convo}` }]
  })
  signal?.throwIfAborted()
  report._delivery = delivery
  return report
}
