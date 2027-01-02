import 'dotenv/config'
// Must stay the first local import: installs hosted warn→stdout rerouting
// before rate limiters/SDKs imported below can warn at import time.
import './src/consoleRouting.js'
import dotenv from 'dotenv'
import os from 'os'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'
import express from 'express'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { createExportLimiter } from './src/middleware/exportLimit.js'
import { initStore, storeMode, storeReady, closeStore, store } from './src/store.js'
import authRoutes from './src/routes/auth.js'
import meRoutes from './src/routes/me.js'
import meExportRoutes from './src/routes/me.export.js'
import { requireAuth } from './src/middleware/auth.js'
import { checkCap, reserveSttLease, settleSttLease, recordLlm, releaseLlm, enforceManagedModelPolicy, describeManagedTextRouting } from './src/middleware/meter.js'
import { registerApiRoutes } from '../api/_lib/apiRoutes.js'
import { logEvent } from '../api/_lib/traceContext.js'
import { createErrorHandler } from './src/middleware/errorHandler.js'
import billingRoutes, { stripeWebhook } from './src/routes/billing.js'
import commercialRoutes from './src/routes/commercial.js'
import razorpayRoutes, { razorpayWebhook } from './src/routes/razorpay.js'
import composioRoutes from './src/routes/connectors.composio.js'
import { assertHostedConfig, envFlag, isPublicBind, parseCorsOrigins, hostedByokApiGate, managedAiDisabled } from './src/hostedConfig.js'
import { publicCapabilityStatus, reasoningPolicy } from './src/arch.js'
import { makeManagedSttGateway } from './src/managedSttGateway.js'
import { createHealthRouter } from './src/health.js'
import { registerSproutsJobsRoutes } from './src/routes/sproutsJobs.js'
import { initPartnerStore, partnerStore, closePartnerStore } from './src/partnerStore.js'
import { createPartnerServices, parseOriginAllowlist } from './src/partners/wiring.js'
import { registerAgentCallRoutes } from './src/routes/agentCall.js'
import { registerInstitutionalRoutes } from './src/routes/institutional.js'
import { registerReactiveResumeRoutes } from './src/routes/reactiveResume.js'

const MM_DATA_DIR = process.env.MOCKMATE_DATA_DIR
  || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'mockmate')
    : process.platform === 'win32' ? path.join(process.env.APPDATA || os.homedir(), 'mockmate')
      : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'mockmate'))
// `quiet: true` suppresses dotenv 18's "◇ injected env (N) from ..." banner.
// dotenv writes that banner to stderr even when the file is absent (0 vars),
// and Railway's log collector tags stderr lines as error-level entries.
try { dotenv.config({ path: path.join(MM_DATA_DIR, '.env'), quiet: true }) } catch {}

const PUBLIC_BIND = isPublicBind()
const HOSTED_ENV = envFlag('MOCKMATE_HOSTED')
function ensurePersistentLocalJwtSecret() {
  const secretFile = path.join(MM_DATA_DIR, '.jwt-secret')
  try {
    fs.mkdirSync(MM_DATA_DIR, { recursive: true })
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim()
      if (existing.length < 32) throw new Error('stored JWT secret is invalid')
      process.env.JWT_SECRET = existing
      return
    }
    const secret = String(process.env.JWT_SECRET || '').trim() || crypto.randomBytes(48).toString('hex')
    if (secret.length < 32) throw new Error('JWT secret must be at least 32 characters')
    const tmp = `${secretFile}.tmp-${process.pid}`
    fs.writeFileSync(tmp, secret, { mode: 0o600 })
    fs.renameSync(tmp, secretFile)
    process.env.JWT_SECRET = secret
  } catch (error) { throw new Error(`Could not persist the local JWT identity secret: ${error.message}`) }
}
if (PUBLIC_BIND || HOSTED_ENV) {
  if (!process.env.JWT_SECRET) { console.error('[backend] FATAL: JWT_SECRET is required in hosted/public mode.'); process.exit(1) }
} else {
  try { ensurePersistentLocalJwtSecret() }
  catch (error) { console.error(`[backend] FATAL: ${error.message}`); process.exit(1) }
}

let hostedConfig
try { hostedConfig = assertHostedConfig() }
catch (error) { console.error(`[backend] FATAL: ${error.message}`); process.exit(1) }
if (hostedConfig?.hosted) process.env.MOCKMATE_HOSTED = '1'
const hostedByok = hostedConfig?.hosted && hostedConfig.managed === false
// Keep the server-side routing policy even in BYOK: never turn a public
// server into a local-key proxy. The managed API is gated separately.
process.env.MOCKMATE_MANAGED = '1'
// Operator guardrail (docs/MANAGED_VS_BYOK.md): managed mode spends THIS
// deployment's provider keys on end-user traffic. Keys must be paid-tier
// product keys on your own provider contracts — never pooled free-tier or
// consumer-plan keys (provider terms ban key transfer and limit
// circumvention, and one suspension stops every user). Prompts transit this
// server; keep request-content logging off (diagnostics are content-free by
// design) or treat those logs as the sensitive data they are.
if (hostedByok) console.log('[backend] Hosted BYOK profile: managed AI and transcription disabled.')
else logEvent('warn', 'backend', 'managed_mode_notice', { message: 'Managed mode: provider keys below are spent on end-user requests. Use paid-tier product keys on your own contracts only — never pooled free/consumer keys. See docs/MANAGED_VS_BYOK.md.' })

const app = express()

function sendToDesktop(message) {
  try {
    if (typeof process.send === 'function') process.send(message)
    else process.parentPort?.postMessage(message)
  } catch {}
}

const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0)
if (PUBLIC_BIND && Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set('trust proxy', trustProxyHops)

const CORS_ALLOW = hostedConfig?.corsOrigins || parseCorsOrigins()
function corsOriginAllowed(origin) {
  if (!origin) return true
  if (CORS_ALLOW.includes(origin)) return true
  if (!hostedConfig?.hosted && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true
  return false
}
const managedSttGateway = makeManagedSttGateway({ originAllowed: corsOriginAllowed })
app.use(cors({
  origin(origin, cb) {
    if (corsOriginAllowed(origin)) return cb(null, true)
    const error = new Error('CORS origin is not allowed')
    error.status = 403
    cb(error)
  },
  credentials: true,
}))

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  if (hostedConfig?.hosted) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  next()
})

app.use((req, res, next) => {
  const supplied = String(req.get('X-MockMate-Request-Id') || '')
  req.requestId = /^[a-zA-Z0-9_-]{6,96}$/.test(supplied) ? supplied : `srv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  res.setHeader('X-MockMate-Request-Id', req.requestId)
  const started = Date.now()
  // /livez is probed by Railway + the Docker healthcheck every few seconds;
  // logging each hit to the access log is pure volume with no signal.
  res.on('finish', () => { if (req.path === '/livez') return; console.log(JSON.stringify({ ts: new Date().toISOString(), component: 'http', event: 'request_completed', level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', requestId: req.requestId, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - started, authenticated: !!req.userId })) })
  next()
})

app.post('/billing/webhook', express.raw({ type: 'application/json' }), stripeWebhook)
app.post('/razorpay/webhook', express.raw({ type: 'application/json' }), razorpayWebhook)
app.use(express.json({ limit: '2mb' }))

const apiLimiter = rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many AI requests. Please slow down for a moment.' } })
const mediaLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many media requests. Please wait a moment.' } })
const uploadLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many uploads. Please wait a moment.' } })
const exportLimiter = createExportLimiter()
app.use('/api', apiLimiter)
app.use('/transcribe', mediaLimiter)
app.use('/documents/upload', uploadLimiter)

let processReady = false
const healthy = () => processReady && storeReady()
// Liveness is deliberately independent of the datastore. A container whose Mongo
// connection is slow or briefly unavailable must NOT be restarted by the
// orchestrator: the process is alive and can serve requests it can serve.
// /health and /ready remain the combined readiness signals.
app.use(createHealthRouter({
  isReady: healthy,
  isProcessReady: () => processReady,
  storeMode,
  // The pid is exposed only for the Electron-owned loopback probe. A hosted or
  // public deployment must not disclose the process id.
  isHosted: () => Boolean(hostedConfig?.hosted || PUBLIC_BIND),
  pid: () => process.pid,
}))
app.get('/arch/capabilities', requireAuth, (req, res) => res.json(publicCapabilityStatus({ hosted: Boolean(hostedConfig?.hosted) })))
app.use('/auth', authRoutes)
app.use('/me', meRoutes)
// Privacy access request: GET /me/export and its paginated sections. Export is the
// heaviest read path under /me and no other limiter covers it, so it carries its own.
app.use('/me', exportLimiter, meExportRoutes)
app.use('/billing', billingRoutes)
app.use('/billing/razorpay', razorpayRoutes)
app.use('/commercial', commercialRoutes)
// Composio Google Drive connector: server-side key, JWT-scoped userId. Disabled
// (503) until COMPOSIO_API_KEY + COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID are set.
app.use('/connectors/composio', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many connector requests. Please slow down for a moment.' } }), composioRoutes)
// Partner pilot routes are registered after the durable partner store
// initializes (see startup below): SproutsData, AgentCall, institutional and
// the Reactive Resume connector. Paid pilots fail closed (503) until the
// operator enables them with server-side keys; see docs/PARTNER_ACCEPTANCE.md.

if (hostedByok) {
  app.use('/api', hostedByokApiGate(requireAuth))
  app.use('/transcribe', requireAuth, managedAiDisabled)
}

registerApiRoutes(app, {
  auth: [requireAuth, checkCap, enforceManagedModelPolicy],
  authLight: [requireAuth],
  ...(!hostedByok && hostedConfig?.hosted && process.env.MONGO_URI ? { describeManagedTextRouting } : {}),
  // Managed STT quota enforcement (round-5/6 review): the streaming lease is
  // reserved ATOMICALLY before the Deepgram grant is minted (no concurrent overrun,
  // no unmetered grants), and released again if minting fails. /transcribe keeps
  // the read-only pre-check plus actual-duration accounting.
  sttGuard: [reserveSttLease],
  issueManagedSttTicket: !hostedByok && process.env.MONGO_URI ? req => managedSttGateway.issueTicket(req) : null,
  onSttConsume: req => settleSttLease(req, 0, 'stt_grant_minted'),
  onSttRelease: req => settleSttLease(req, req._sttLeaseSeconds || 0, 'stt_grant_mint_failed'),
  onLlm: recordLlm,
  onLlmFailure: releaseLlm,
  reasoningPolicy,
})

const PORT = Number(process.env.PORT) || 4000
let server = null
let shuttingDown = false
let usageLeaseWatchdog = null
let usageLeaseReconciliation = null

function reconcileUsageLeases() {
  if (usageLeaseReconciliation) return usageLeaseReconciliation
  usageLeaseReconciliation = (async () => {
    if (typeof store().reconcileUsageLeases === 'function') {
      const result = await store().reconcileUsageLeases({ retryAfterMs: 1_000, maxCandidates: 100 })
      if (result.errors) console.error(`[backend] usage lease reconciliation incomplete: ${result.errors} error(s)`)
    }
    if (typeof store().reconcileSttStreams === 'function') {
      const result = await store().reconcileSttStreams({ maxCandidates: 256 })
      if (result.released) console.log(`[backend] reclaimed ${result.released} expired STT stream claim(s)`)
    }
  })().catch(error => {
    console.error('[backend] usage lease reconciliation failed:', error?.message || error)
  }).finally(() => { usageLeaseReconciliation = null })
  return usageLeaseReconciliation
}

async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  processReady = false
  console.log(`[backend] ${signal}: draining`)
  const force = setTimeout(() => process.exit(1), 10_000); force.unref?.()
  try {
    if (usageLeaseWatchdog) clearInterval(usageLeaseWatchdog)
    usageLeaseWatchdog = null
    await managedSttGateway.closeAll()
    if (server) await new Promise(resolve => server.close(() => resolve()))
    if (usageLeaseReconciliation) await usageLeaseReconciliation
    await closePartnerStore()
    await closeStore()
    clearTimeout(force)
    process.exit(0)
  } catch (error) {
    console.error('[backend] shutdown failed:', error?.message || error)
    clearTimeout(force)
    process.exit(1)
  }
}
process.once('SIGTERM', () => shutdown('SIGTERM'))
process.once('SIGINT', () => shutdown('SIGINT'))

// Fatal-runtime safety net. Without handlers, an uncaught throw or stray
// rejection dumps a raw stack to stderr and exits mid-flight, and Node
// warnings print to stderr as well — hosted collectors tag all of it as
// error-level noise. These handlers emit one structured line instead:
// warnings to stdout, fatal failures to stderr before exit(1) so the
// supervisor restarts from a known state.
const errorMessageText = error => String(error?.message || error || 'unknown').slice(0, 500)
const nodeWarningsSuppressed = (process.env.NODE_OPTIONS || '').includes('--no-warnings') || process.execArgv.includes('--no-warnings')
if (nodeWarningsSuppressed) {
  process.on('warning', warning => logEvent('warn', 'runtime', 'node_warning', { warningName: warning.name, message: errorMessageText(warning) }))
}
process.on('uncaughtException', error => {
  processReady = false
  logEvent('error', 'backend', 'uncaught_exception', { errorName: error?.name || 'Error', message: errorMessageText(error) })
  sendToDesktop({ type: 'server-error', message: errorMessageText(error) })
  process.exit(1)
})
process.on('unhandledRejection', reason => {
  processReady = false
  logEvent('error', 'backend', 'unhandled_rejection', { errorName: reason?.name || 'Error', message: errorMessageText(reason) })
  sendToDesktop({ type: 'server-error', message: errorMessageText(reason) })
  process.exit(1)
})

initStore()
  .then(async () => {
    await reconcileUsageLeases()
    const reconciliationInterval = Number(process.env.USAGE_LEASE_RECONCILE_MS || 60_000)
    if (reconciliationInterval >= 1_000 && (typeof store().reconcileUsageLeases === 'function'
      || typeof store().reconcileSttStreams === 'function')) {
      usageLeaseWatchdog = setInterval(() => { void reconcileUsageLeases() }, reconciliationInterval)
      usageLeaseWatchdog.unref?.()
    }
    if (storeMode() === 'mongo') {
      const { default: sessionRoutes } = await import('./src/routes/sessions.js')
      const { default: documentRoutes } = await import('./src/routes/documents.js')
      const { default: liveCompanionRoutes } = await import('./src/routes/liveCompanion.js')
      const { LiveCompanion } = await import('./src/models/LiveCompanion.js')
      const { default: uploadRoutes } = await import('./src/routes/uploads.js')
      const { default: transcribeRoutes } = await import('./src/routes/transcribe.js')
      // TTL cleanup is part of the privacy contract, not an optional index optimization.
      await LiveCompanion.createIndexes()
      app.use('/sessions', sessionRoutes)
      app.use('/companion', liveCompanionRoutes)
      app.use('/documents', documentRoutes)
      app.use('/documents/upload', uploadRoutes)
      app.use('/transcribe', transcribeRoutes)
    }
    // Durable partner pilots (hosted only). Failure here must not take down
    // the core API: partner routes simply stay unmounted and the failure is
    // logged. Entitlement seeding is idempotent operator provisioning.
    try {
      await initPartnerStore()
      if (hostedConfig?.hosted) {
        const partnerServices = createPartnerServices({ store: partnerStore() })
        await partnerServices.seedEntitlements()
        const orphaned = await partnerServices.resumeOrphanedPractices()
        if (orphaned.scanned) {
          console.log(`[backend] AgentCall restart sweep: ${orphaned.ended} ended, `
            + `${orphaned.pending + orphaned.reconciliation} pending/reconciliation of ${orphaned.scanned} interrupted practice(s)`)
        }
        registerSproutsJobsRoutes(app, { requireAuth, service: partnerServices.sproutsService })
        registerAgentCallRoutes(app, {
          requireAuth,
          pilot: partnerServices.agentCallPilot,
          ledger: partnerServices.agentCallLedger,
          createVoiceSession: partnerServices.createVoiceSession,
        })
        registerInstitutionalRoutes(app, {
          requireAuth,
          pilot: partnerServices.institutional,
          practiceStore: partnerStore(),
        })
        registerReactiveResumeRoutes(app, {
          requireAuth,
          connectorStore: partnerStore(),
          updateResumeText: async (userId, text) => Boolean(await store().updateUser(userId, { resume: text })),
          secret: process.env.JWT_SECRET || '',
          allowedOrigins: parseOriginAllowlist(),
        })
      }
    } catch (error) {
      logEvent('warn', 'backend', 'partner_pilot_wiring_failed', { message: String(error?.message || error).slice(0, 300) })
    }
    const HOST = process.env.HOST || '127.0.0.1'
    if (storeMode() !== 'mongo' && HOST !== '127.0.0.1' && HOST !== 'localhost') throw new Error(`Refusing to bind ${HOST} without Mongo storage (usage caps would be disabled).`)
    // Final JSON error handler — registered after every route (incl. partner routes above).
    app.use(createErrorHandler())
    server = app.listen(PORT, HOST, () => {
      processReady = true
      console.log(`[backend] auth${storeMode() === 'mongo' ? (hostedByok ? '+BYOK accounts' : '+managed AI') : ''} API on http://${HOST}:${PORT} (store: ${storeMode()})`)
      sendToDesktop({ type: 'ready', port: PORT })
    })
    server.on('upgrade', (req, socket, head) => {
      if (hostedByok) return socket.destroy()
      return managedSttGateway.handleUpgrade(req, socket, head)
    })
    server.on('error', e => {
      processReady = false
      console.error('[backend] listen failed:', e.message)
      sendToDesktop({ type: 'server-error', code: e.code, message: e.message })
      process.exit(1)
    })
  })
  .catch(e => {
    processReady = false
    console.error('[backend] startup failed:', e.message)
    sendToDesktop({ type: 'server-error', message: e.message })
    process.exit(1)
  })
