// Shared /api/* route registration.
// Deployments:
//   - Local BYOK (server.js): no auth, loopback-only.
//   - Managed backend (backend/server.js): auth + metering/model policy.
import { makeReport, availableProviders, allProviders, describeAutomaticRouting, listModels, getModelDiscoveryStatus, testProviderConnection, deepgramConfigured, deepgramToken, searchConfigured, mintToken, embed, isLoopbackAddress, isHostedDeploy } from './core.js'
import { interviewerTurn, evaluateSolo, generateHint, analyzeScreen, streamHint } from './interview.js'
import { findJobs } from './jobs.js'
import { publicJobDescription } from './publicJobDescription.js'
import { atsScore, tailorResume, referralMessage, resumeLatex } from './career.js'
import { archRuntimeSummary, recordArchMetric, reasoningPolicy as defaultReasoningPolicy } from '../../backend/src/arch.js'
import { applyArchReasoningPolicy, isProviderFailureError, OPERATION_BY_PATH } from './routePolicy.js'
import { errorPayload, setRetryAfterHeader } from './http.js'
import { withRequestTrace, currentRequestTrace, emitRequestDiagnostic, logEvent, attemptedManagedTextCompletion, attemptedManagedCompletion } from './traceContext.js'

export { applyArchReasoningPolicy, isProviderFailureError, OPERATION_BY_PATH } from './routePolicy.js'

function responseClosed(res) {
  return res.destroyed || res.writableEnded
}

export const API_ROUTE_CONTRACT = [
  { method: 'GET', path: '/api/providers' }, { method: 'GET', path: '/api/models' },
  { method: 'GET', path: '/api/arch' },
  { method: 'POST', path: '/api/deepgram-token' }, { method: 'POST', path: '/api/token' },
  { method: 'POST', path: '/api/embed' }, { method: 'POST', path: '/api/report' },
  { method: 'POST', path: '/api/interview' }, { method: 'POST', path: '/api/evaluate' },
  { method: 'POST', path: '/api/hint' }, { method: 'POST', path: '/api/analyze-screen' },
  { method: 'POST', path: '/api/jobs' }, { method: 'POST', path: '/api/public-job-description' },
  { method: 'POST', path: '/api/ats-score' },
  { method: 'POST', path: '/api/tailor-resume' }, { method: 'POST', path: '/api/referral' },
  { method: 'POST', path: '/api/resume-latex' }, { method: 'POST', path: '/api/hint-stream' },
]

export const LOCAL_ONLY_API_ROUTE_CONTRACT = [
  { method: 'POST', path: '/api/providers/test' },
]

export function registerApiRoutes(app, opts = {}) {
  // Preserve renderer -> API -> provider correlation for every Express route.
  // The provider's AsyncLocalStorage stays isolated across concurrent requests.
  app.use('/api', (req, res, next) => withRequestTrace(req, () => {
    if (opts.enableLifecycleDiagnostics) {
      const trace = currentRequestTrace()
      const startedAt = performance.now()
      emitRequestDiagnostic('service', 'request_received')
      const finish = (event, status) => emitRequestDiagnostic('service', event,
        { requestId: trace.requestId, status, durationMs: Math.round(performance.now() - startedAt) })
      res.once('finish', () => finish('response_finished', res.statusCode))
      res.once('close', () => { if (!res.writableFinished) finish('response_disconnected') })
    }
    return next()
  }))
  const guard = opts.auth ? [].concat(opts.auth) : []
  const guardLight = opts.authLight ? [].concat(opts.authLight) : guard
  // STT quota enforcement is injected by the server (round-5/6 review): the Express
  // backend supplies a lease-reservation middleware (runs BEFORE this route mints
  // the grant) and a release callback used when minting fails; the public-disabled
  // Vercel handlers stay unaffected by default.
  const sttGuard = opts.sttGuard ? [].concat(opts.sttGuard) : []
  const issueManagedSttTicket = typeof opts.issueManagedSttTicket === 'function' ? opts.issueManagedSttTicket : null
  const onSttConsume = typeof opts.onSttConsume === 'function' ? opts.onSttConsume : null
  const onSttRelease = typeof opts.onSttRelease === 'function' ? opts.onSttRelease : null
  const report = typeof opts.report === 'function' ? opts.report : () => {}
  const onLlm = typeof opts.onLlm === 'function' ? opts.onLlm : null
  const onLlmFailure = typeof opts.onLlmFailure === 'function' ? opts.onLlmFailure : null
  // Metering must never fail a user request, but a silently failing meter is a
  // quota-accounting bug — log every failure instead of swallowing it.
  const runMeter = async (fn, req, path, kind) => {
    if (!fn) return
    try { await fn(req, path) }
    catch (e) { console.error(`[api] metering ${kind} failed for ${path}:`, e?.message || e) }
  }
  // Log a failed operation once, at the severity of its outcome: 5xx are
  // unrecovered server failures (stderr); 4xx are client/provider-reject
  // conditions the caller already sees (structured warn on stdout). Without
  // this, 4xx outcomes masquerade as errors here, and complete 5xx from the
  // token/embed handlers vanish entirely (the report hook is a noop hosted).
  const logApiFailure = (e, path) => {
    const status = Number(e?.status || e?.statusCode) || 500
    const message = String(e?.message || e).slice(0, 300)
    if (status >= 500) console.error(`[api] ${path} → ${status}: ${message}`)
    else logEvent('warn', 'api', 'request_failed', { path, status, message })
  }
  const resolveReasoningPolicy = typeof opts.reasoningPolicy === 'function' ? opts.reasoningPolicy : defaultReasoningPolicy

  const bodyWithPolicy = (path, raw = {}) => applyArchReasoningPolicy(path, raw, resolveReasoningPolicy)

  app.get('/api/providers', ...guardLight, (req, res) => {
    const providers = {
      providers: availableProviders(), allProviders: allProviders(), routing: describeAutomaticRouting(),
      deepgram: deepgramConfigured(), search: searchConfigured(),
    }
    const managedTextRouting = opts.describeManagedTextRouting?.()
    if (managedTextRouting) providers.managedTextRouting = managedTextRouting
    res.json(providers)
  })
  if (opts.enableLocalProviderTest === true) {
    app.post('/api/providers/test', ...guardLight, async (req, res) => {
      try {
        res.json(await testProviderConnection(req.body?.provider, { optimize: req.body?.optimize === true }))
      } catch (e) {
        logApiFailure(e, '/api/providers/test')
        const status = Number(e?.status || e?.statusCode) || 502
        res.status(status >= 400 && status <= 599 ? status : 502).json({
          ok: false,
          error: String(e?.message || 'Provider test failed.').slice(0, 240),
        })
      }
    })
  }
  app.get('/api/models', ...guardLight, async (req, res) => {
    try { const models = await listModels(); res.json({ models, ...getModelDiscoveryStatus(models) }) }
    catch (e) { logEvent('warn', 'api', 'models_unavailable', { message: String(e?.message || e).slice(0, 300) }); res.json({ models: [], discoveredProviders: [] }) }
  })
  app.get('/api/arch', ...guardLight, (req, res) => {
    try {
      const ip = req.ip || req.socket?.remoteAddress || ''
      const remoteHosted = isHostedDeploy()
        || (!isLoopbackAddress(ip) && Boolean(ip))
      res.json(archRuntimeSummary({ hosted: remoteHosted }))
    }
    catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/api/deepgram-token', ...guardLight, ...(issueManagedSttTicket ? [] : sttGuard), async (req, res) => {
    // Hosted mode must never return a direct-to-Deepgram credential: an STT
    // connection may remain open after the JWT expires, exceeding every fixed
    // grant reservation. The trusted gateway reserves/settles quota per socket.
    if (issueManagedSttTicket) {
      try { return res.json(await issueManagedSttTicket(req)) }
      catch (error) { return res.status(error.status || 503).json({ error: 'Managed transcription is temporarily unavailable.' }) }
    }
    const remoteHosted = isHostedDeploy()
    if (remoteHosted || Boolean(process.env.VERCEL)) {
      if (onSttRelease) await runMeter(onSttRelease, req, '/api/deepgram-token', 'stt-release')
      return res.status(503).json({
        error: 'Managed transcription gateway is not configured. Streaming access is disabled.',
        code: 'managed_stt_gateway_required',
      })
    }
    try {
      const ip = req.ip || req.socket?.remoteAddress || ''
      const allowApiKeyFallback = isLoopbackAddress(ip) || !ip
      const grant = await deepgramToken({ allowApiKeyFallback })
      // A direct grant is the local/BYOK compatibility path. Once it is issued,
      // settle the reservation as consumed (zero refund); a failed mint releases
      // it through onSttRelease. The managed gateway uses per-socket leases instead.
      if (onSttConsume) await runMeter(onSttConsume, req, '/api/deepgram-token', 'stt-consume')
      res.json(grant)
    } catch (e) {
      await runMeter(onSttRelease, req, '/api/deepgram-token', 'stt-release')
      report(e); logApiFailure(e, '/api/deepgram-token'); setRetryAfterHeader(res, e); res.status(e.status || 500).json(errorPayload(e))
    }
  })

  app.post('/api/token', ...guardLight, async (req, res) => {
    try { res.json(await mintToken({ ...(req.body || {}), requesterId: req.userId || null })) }
    catch (e) { report(e); logApiFailure(e, '/api/token'); setRetryAfterHeader(res, e); res.status(e.status || 500).json(errorPayload(e)) }
  })

  // Embeddings consume a provider request too. Managed deployments use the full guard so document
  // indexing/retrieval cannot become an unlimited paid-provider side channel.
  app.post('/api/embed', ...guard, async (req, res) => {
    const controller = new AbortController()
    const { signal } = controller
    const abort = () => controller.abort()
    if (res.destroyed) abort()
    else res.once('close', abort)
    const release = () => runMeter(onLlmFailure, req, '/api/embed', 'release')
    try {
      const raw = (req.body || {}).input
      const input = (Array.isArray(raw) ? raw : [raw]).filter(Boolean)
      if (input.length > 64) {
        await release()
        if (!signal.aborted) res.status(413).json({ error: 'Too many embedding inputs in one request.' })
        return
      }
      let vectors
      try {
        vectors = await embed(input, { signal })
      } catch (e) {
        await release()
        if (signal.aborted) return
        report(e); logApiFailure(e, '/api/embed'); setRetryAfterHeader(res, e); res.status(e.status || 500).json(errorPayload(e))
        return
      }
      if (vectors.length) await runMeter(onLlm, req, '/api/embed', 'consume')
      else await release()
      if (!signal.aborted) res.json({
        vectors,
        provider: vectors?.provider || null,
        model: vectors?.model || null,
        embeddingModel: vectors?.embeddingModel || null,
      })
    } finally {
      res.removeListener('close', abort)
    }
  })

  const post = (path, fn, key, { meter = true, lightAuth = false } = {}) => app.post(path, ...(lightAuth ? guardLight : guard), async (req, res) => {
    if (responseClosed(res)) {
      if (meter) await runMeter(onLlmFailure, req, path, 'release')
      return
    }
    const startedAt = Date.now()
    const ac = new AbortController()
    let closed = false
    let reservationSettled = false
    res.on('close', () => { closed = true; try { ac.abort(new Error('client_disconnected')) } catch {} })
    try {
      const out = await fn({ ...bodyWithPolicy(path, req.body || {}), signal: ac.signal })
      // Operation-scoped latency: adaptive routing must see THIS operation's p95,
      // not a global bucket contaminated by unrelated slow operations.
      recordArchMetric(`turn_latency_ms:${OPERATION_BY_PATH[path] || 'default'}`, Date.now() - startedAt)
      reservationSettled = true
      if (meter) await runMeter(onLlm, req, path, 'consume')
      if (!closed && !responseClosed(res)) res.json(key ? { [key]: out } : out)
    } catch (e) {
      // The provider may have received the request before cancellation or invalid output.
      if (!reservationSettled && meter) {
        if (attemptedManagedCompletion()) await runMeter(onLlm, req, path, 'consume')
        else await runMeter(onLlmFailure, req, path, 'release')
      }
      if (closed || responseClosed(res) || ac.signal.aborted || e?.name === 'AbortError') return
      if (isProviderFailureError(e, { closed, signal: ac.signal })) {
        recordArchMetric('provider_failure_count', 1)
      }
      report(e)
      logApiFailure(e, `POST ${path}`)
      setRetryAfterHeader(res, e); res.status(e.status || 500).json(errorPayload(e))
    }
  })

  post('/api/report', makeReport, 'report')
  post('/api/interview', interviewerTurn, 'turn')
  post('/api/evaluate', evaluateSolo, 'report')
  post('/api/hint', generateHint, 'hint')
  post('/api/analyze-screen', analyzeScreen, 'analysis')
  post('/api/jobs', findJobs)
  // Public posting extraction is read-only: authenticate when hosted, but never
  // consume or release an LLM reservation for this operation.
  post('/api/public-job-description', publicJobDescription, null, { meter: false, lightAuth: true })
  post('/api/ats-score', atsScore)
  post('/api/tailor-resume', tailorResume)
  post('/api/referral', referralMessage)
  post('/api/resume-latex', resumeLatex)

  app.post('/api/hint-stream', ...guard, (req, res) => streamHintOverSse(req, res, bodyWithPolicy('/api/hint-stream', req.body || {}), {
    onConsume: onLlm ? () => onLlm(req, '/api/hint-stream') : null,
    onRelease: onLlmFailure ? () => onLlmFailure(req, '/api/hint-stream') : null,
    report,
  }))
}

// ── Shared /api/hint-stream SSE core ─────────────────────────────────────────
// ONE implementation for both deploy targets: the Express route above and the
// serverless wrapper (api/hint-stream.js). These used to be two hand-maintained
// copies that drifted (reservation handling, fallback_count, flushHeaders,
// error payload shape); keep every behavior change here so both stay identical.
// onConsume/onRelease are the managed-metering reservation hooks (null in BYOK
// and serverless deploys): consume when the model produced work, release when
// the request never reached a provider.
export async function streamHintOverSse(req, res, body, { onConsume = null, onRelease = null, report = () => {} } = {}) {
  const startedAt = Date.now()
  let closed = false
  let providerStarted = false
  let emittedToken = false
  let reservationSettled = false
  const ac = new AbortController()
  const ended = () => closed || responseClosed(res)
  const send = (event, data) => { if (!ended()) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }
  const settleReservation = async (fn, kind) => {
    if (reservationSettled) return
    reservationSettled = true
    if (!fn) return
    try { await fn() }
    catch (e) { console.error(`[api] hint-stream metering ${kind} failed:`, e?.message || e) }
  }
  const consumeReservation = () => settleReservation(onConsume, 'consume')
  const releaseReservation = () => settleReservation(onRelease, 'release')

  if (ended()) {
    await releaseReservation()
    return
  }
  res.on('close', () => { closed = true; try { ac.abort() } catch {} })
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders?.()

  try {
    const out = await streamHint(body, {
      onMeta: m => send('meta', m),
      onToken: t => {
        if (!emittedToken) recordArchMetric('llm_ttft_ms', Date.now() - startedAt)
        emittedToken = true
        send('token', t)
      },
      onUsage: u => send('usage', u),
      onProviderEvent: e => {
        providerStarted = true
        if (e?.event === 'fallback' || (e?.type === 'started' && Number(e?.attemptIndex) > 0)) {
          recordArchMetric('fallback_count', 1)
        }
        send('provider', e)
      },
      signal: ac.signal,
    })
    recordArchMetric('turn_latency_ms:hint', Date.now() - startedAt)
    if (out?.skipped && !attemptedManagedTextCompletion()) await releaseReservation()
    else await consumeReservation()
    if (out?.emptyOutput) {
      recordArchMetric('empty_output_count', 1)
      send('error', { error: 'The model returned no visible answer. Please retry.', code: 'empty_output' })
    } else send(out?.skipped ? 'skip' : 'done', {})
  } catch (e) {
    if (emittedToken || providerStarted) await consumeReservation()
    else await releaseReservation()
    if (!ended() && !ac.signal.aborted && e?.name !== 'AbortError') {
      if (isProviderFailureError(e, { closed, signal: ac.signal })) {
        recordArchMetric('provider_failure_count', 1)
      }
      report(e)
      logApiFailure(e, '/api/hint-stream')
      send('error', errorPayload(e))
    }
  }
  if (!ended()) res.end()
}
