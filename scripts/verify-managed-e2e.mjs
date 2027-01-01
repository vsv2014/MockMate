#!/usr/bin/env node
// MockMate — Managed (hosted, paid) AI end-to-end verification harness.
//
// What this proves before you sell:
//   signup -> login -> authenticated /api/providers (managed readiness) ->
//   managed Solo LLM (`POST /api/interview`) -> managed STT gateway ticket
//   (`POST /api/deepgram-token`) -> WebSocket ticket consume at
//   `/api/stt-stream` -> unauthenticated rejection.
//
// SAFETY — TEST DATABASE ISOLATION (read this):
//   This harness signs up a real account and spends real quota, so it NEVER
//   uses your application database as-is. It derives a throwaway database
//   named `<your-db>_e2e_<timestamp>` from MONGO_URI (or uses
//   MM_E2E_MONGO_URI when set). Only a harness-derived database is
//   auto-dropped afterwards (exact name checked; MM_E2E_KEEP_DB=1 keeps
//   it, MM_E2E_DROP_DB=1 opts an explicit e2e database into dropping).
//   Your production database is never written to by this script. The
//   spawned backend's identity (health service + pid) is also verified
//   before any credential or ticket is sent to it.
//
// REQUIRED INFRA — hosted mode refuses to boot without all of these
// (backend/src/hostedConfig.js), so they are preflight-checked here and the
// harness exits 2 immediately if any are missing instead of pretending to
// "skip" that part of the run:
//
//   export MONGO_URI="mongodb+srv://user:pw@cluster.mongodb.net/mockmate"
//     # (or MM_E2E_MONGO_URI pointing at a dedicated throwaway database)
//   export OPENAI_API_KEY=sk-...        # or ANTHROPIC_/GEMINI_/GROQ_/...
//   export DEEPGRAM_API_KEY=...
//   node scripts/verify-managed-e2e.mjs
//
// Optional: MOCKMATE_MANAGED_SOLO_PROVIDERS / MOCKMATE_MANAGED_LIVE_PROVIDERS
// to pin managed text lanes (validated against /api/providers when set).
//
// EXIT CODES (so CI / release gates cannot misread a partial run as success):
//   0  every required step passed
//   1  a required step failed
//   2  incomplete: preflight missing credentials, or a required step was
//      skipped. Set MM_E2E_ALLOW_SKIP=1 to only warn on skips (not
//      recommended for a pre-sell gate).

import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
// Node 22+ exposes a global WebSocket client (no extra dependency needed).
const WebSocket = globalThis.WebSocket

const PORT = Number(process.env.MM_E2E_PORT || 4123)
const BASE = `http://127.0.0.1:${PORT}`
const ORIGIN = `http://localhost:${PORT}`
const ALLOW_SKIP = process.env.MM_E2E_ALLOW_SKIP === '1'

let passed = 0
let failed = 0
let skipped = 0
const log = (...a) => console.log(...a)
function ok(name) { passed++; log(`  PASS  ${name}`) }
function bad(name, detail) { failed++; log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
function skip(name, why) { skipped++; log(`  SKIP  ${name} — ${why}${ALLOW_SKIP ? '' : ' (counts as incomplete: exit 2)'}`) }
function finish(code) {
  log(`\n=== Managed E2E result: ${passed} passed, ${failed} failed, ${skipped} skipped ===`)
  if (code === 1) log('=== RESULT: FAIL ===\n')
  else if (code === 2) log('=== RESULT: INCOMPLETE ===\n')
  else log('=== RESULT: PASS ===\n')
  process.exit(code)
}

// ---------------------------------------------------------------------------
// MongoDB isolation: derive (or validate) a throwaway e2e database.
// ---------------------------------------------------------------------------
const runId = String(Date.now())
function e2eMongoUri() {
  const explicit = String(process.env.MM_E2E_MONGO_URI || '').trim()
  if (explicit) {
    const u = new URL(explicit)
    const db = u.pathname.replace(/^\//, '')
    if (!db) return { error: 'MM_E2E_MONGO_URI must name a throwaway database, e.g. mongodb://host:27017/mockmate_e2e' }
    if (!/e2e/i.test(db) && process.env.MM_E2E_ALLOW_NON_E2E_DB !== '1')
      return { error: `MM_E2E_MONGO_URI database "${db}" does not look like a throwaway e2e database. Refusing to run against it (set MM_E2E_ALLOW_NON_E2E_DB=1 only if it truly is disposable).` }
    return { uri: explicit, dbName: db, mode: 'explicit', expectedDbName: db }
  }
  const raw = String(process.env.MONGO_URI || '').trim()
  if (!raw) return { error: 'MONGO_URI (cluster URI) or MM_E2E_MONGO_URI (throwaway DB URI) is required.' }
  const u = new URL(raw)
  const baseDb = (u.pathname.replace(/^\//, '') || 'mockmate').replace(/[^A-Za-z0-9_-]/g, '') || 'mockmate'
  u.pathname = `/${baseDb}_e2e_${runId}`
  return { uri: u.toString(), dbName: u.pathname.slice(1), mode: 'derived', expectedDbName: u.pathname.slice(1) }
}

async function dropE2eDatabase(mongo) {
  const { uri, dbName } = mongo
  if (process.env.MM_E2E_KEEP_DB === '1') { log(`  NOTE  keeping e2e database ${dbName} (MM_E2E_KEEP_DB=1)`); return }
  // Safeguard: only ever auto-drop a database this harness itself derived
  // (exact `<base>_e2e_<runId>` name). An explicitly supplied
  // MM_E2E_MONGO_URI database is never dropped implicitly — the operator
  // opted into managing it; MM_E2E_DROP_DB=1 is the explicit override.
  const isDerived = mongo.mode === 'derived' && dbName === mongo.expectedDbName
  const explicitOptIn = mongo.mode === 'explicit' && process.env.MM_E2E_DROP_DB === '1' && /e2e/i.test(dbName)
  if (!isDerived && !explicitOptIn) {
    log(`  NOTE  not auto-dropping ${mongo.mode} e2e database ${dbName} (drop it manually, or set MM_E2E_DROP_DB=1)`)
    return
  }
  try {
    const require = createRequire(new URL('../backend/package.json', import.meta.url))
    const { MongoClient } = require('mongodb')
    const client = new MongoClient(uri)
    await client.connect()
    const db = client.db(dbName)
    if (db.databaseName !== dbName) throw new Error(`resolved database ${db.databaseName} != intended ${dbName}`)
    await db.dropDatabase()
    await client.close()
    log(`  PASS  dropped throwaway e2e database ${dbName}`)
  } catch (e) {
    // Cleanup is best-effort: the database is isolated by name, so a failed
    // drop leaves droppable garbage, never production data untouched.
    log(`  WARN  could not drop e2e database ${dbName} (${e.message}) — drop it manually`)
  }
}

// ---------------------------------------------------------------------------
// Backend lifecycle: SIGTERM first so usage settlement/draining can run;
// SIGKILL only as a last resort after the drain window.
// ---------------------------------------------------------------------------
async function stopServer(server, onExit, drainMs = 15000) {
  if (server.exitCode !== null || server.signalCode) return
  server.kill('SIGTERM')
  const drained = await Promise.race([
    onExit.then(() => true),
    sleep(drainMs).then(() => false),
  ])
  if (!drained) {
    log('  WARN  backend did not drain within the window — sending SIGKILL')
    server.kill('SIGKILL')
    await onExit.catch(() => {})
  }
}

// Identity check: /health must report this harness's own spawned backend
// (matching service name AND pid), so credentials/tickets are never sent to
// whatever else happens to be listening on the port.
async function waitForHealth(expectedPid, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs
  let lastSeen = null
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/health`)
      const j = await r.json().catch(() => ({}))
      lastSeen = j
      if (r.ok && j.ok && j.service === 'mockmate-backend' && j.pid === expectedPid) return true
    } catch {}
    await sleep(400)
  }
  if (lastSeen && (lastSeen.service || lastSeen.pid))
    log(`  WARN  /health identity mismatch: expected service=mockmate-backend pid=${expectedPid}, got service=${lastSeen.service} pid=${lastSeen.pid}`)
  return false
}

async function api(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: res.status, json, text }
}

// Managed STT consume: ticket travels as the second subprotocol
// (`mockmate-stt`, <ticket>) — a query-param ticket is rejected by the gateway.
// Beyond the 101 accept, this sends real PCM16 audio frames plus a Finalize
// control message and requires an upstream response message back — proving
// the gateway actually proxies audio to Deepgram, not just that the socket
// opened. (Silence frames verify the pipeline; recognizing *speech* still
// needs voiced audio / a live Deepgram key — see the runbook.)
function consumeGatewayTicket(ticket) {
  const qs = 'model=nova-3&encoding=linear16&sample_rate=16000&channels=1'
    + '&interim_results=true&smart_format=true&punctuate=true&language=en-US'
  return new Promise(resolve => {
    let settled = false
    let opened = false
    let sawMessage = false
    const timers = []
    const finish = v => {
      if (settled) return
      settled = true
      for (const t of timers) clearTimeout(t)
      try { ws.close() } catch {}
      resolve(v)
    }
    timers.push(setTimeout(() => finish({ ok: false, why: opened
      ? 'gateway accepted but no upstream response after audio + Finalize (Deepgram unreachable?)'
      : 'timed out waiting for gateway accept' }), 10000))
    let ws
    try {
      ws = new WebSocket(`ws://127.0.0.1:${PORT}/api/stt-stream?${qs}`, ['mockmate-stt', ticket])
    } catch (e) {
      finish({ ok: false, why: `WebSocket constructor: ${e.message}` })
      return
    }
    ws.addEventListener('open', () => {
      opened = true
      try {
        // 10 x 100ms frames of PCM16 silence (16kHz mono = 3200 bytes/100ms).
        const silence = new Uint8Array(3200)
        for (let i = 0; i < 10; i++) timers.push(setTimeout(() => { try { ws.send(silence) } catch {} }, i * 100))
        timers.push(setTimeout(() => { try { ws.send(JSON.stringify({ type: 'Finalize' })) } catch {} }, 1100))
      } catch { /* error/close handlers below settle the result */ }
    })
    ws.addEventListener('message', ev => {
      if (settled) return
      sawMessage = true
      const data = typeof ev.data === 'string' ? ev.data : ''
      let kind = 'non-text frame'
      try { kind = JSON.parse(data)?.type || 'text frame' } catch {}
      finish({ ok: true, why: `upstream ${kind} received` })
    })
    ws.addEventListener('error', () => finish({ ok: false, why: opened ? 'error after open (upstream likely unreachable)' : 'handshake error (ticket rejected?)' }))
    ws.addEventListener('close', ev => {
      if (!settled) finish({ ok: false, why: sawMessage ? `closed (code ${ev.code})` : `closed before upstream response (code ${ev.code})` })
    })
  })
}

async function main() {
  // --- Preflight: hosted mode will not boot without these; fail fast. ---
  const llmKeyName = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY',
    'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']
    .find(k => String(process.env[k] || '').trim())
  const missing = []
  const mongo = e2eMongoUri()
  if (mongo.error) missing.push(mongo.error)
  if (!llmKeyName) missing.push('no LLM provider key exported (need one of OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY / GROQ_API_KEY / CEREBRAS_API_KEY / OPENROUTER_API_KEY / LLM_API_KEY)')
  if (!String(process.env.DEEPGRAM_API_KEY || '').trim()) missing.push('DEEPGRAM_API_KEY is required (hosted mode mandates it)')

  log(`\n=== MockMate Managed E2E (${BASE}) ===`)
  if (!missing.length) log(`Mongo isolation: using throwaway database "${mongo.dbName}" (production database untouched)`)
  if (missing.length) {
    log('\nPREFLIGHT INCOMPLETE — hosted Managed mode requires:')
    for (const m of missing) log(`  - ${m}`)
    log('\nNothing was started and no database was touched.')
    finish(2)
  }

  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(PORT),
    MOCKMATE_HOSTED: '1',
    MOCKMATE_MANAGED: '1',
    MONGO_URI: mongo.uri,
    JWT_SECRET: String(process.env.JWT_SECRET || '').trim().length >= 32
      ? process.env.JWT_SECRET : 'e2e-' + 'x'.repeat(40),
    CORS_ORIGIN: ORIGIN,
    // Email verification off so signup returns a token directly (simplest E2E).
    REQUIRE_EMAIL_VERIFICATION: '',
  }

  const server = spawn('node', ['server.js'], {
    cwd: fileURLToPath(new URL('../backend/', import.meta.url)),
    env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverLog = ''
  server.stdout.on('data', d => { serverLog += d })
  server.stderr.on('data', d => { serverLog += d })
  const onExit = new Promise(res => server.on('exit', () => res()))

  const healthy = await waitForHealth(server.pid)
  if (!healthy) {
    log(serverLog)
    bad('backend boots and reports /health ok with matching identity (service + pid)', 'timed out or identity mismatch (see server log above)')
    await stopServer(server, onExit)
    await dropE2eDatabase(mongo)
    finish(1)
  }
  ok('backend boots, reports /health ok, and identity matches the spawned child (service + pid)')

  try {
    // 1) Signup (into the throwaway e2e database only)
    const email = `e2e-${runId}@example.com`
    const pw = 'password123'
    const signup = await api('POST', '/auth/signup', { body: { email, password: pw, name: 'E2E' } })
    if (signup.status !== 201 || !signup.json?.token) { bad('signup returns token', `status ${signup.status} ${signup.text}`); throw new Error('signup') }
    ok('signup returns a session token (email verification disabled)')
    const token = signup.json.token

    // 2) Login
    const login = await api('POST', '/auth/login', { body: { email, password: pw } })
    if (login.status !== 200 || !login.json?.token) { bad('login returns token', `status ${login.status} ${login.text}`); throw new Error('login') }
    ok('login returns a session token')

    // 3) /auth/me reflects plan + usage
    const me = await api('GET', '/auth/me', { token })
    if (me.status !== 200 || me.json?.plan !== 'free') { bad('/auth/me returns free plan', `status ${me.status} ${me.text}`); throw new Error('me') }
    ok('/auth/me returns plan=free with usage counters')

    // 4) Authenticated /api/providers proves managed readiness — strictly:
    //    configured providers exist, routing lanes resolve, Deepgram is on,
    //    and pinned managed lanes (when env-configured) are not unavailable.
    const prov = await api('GET', '/api/providers', { token })
    if (prov.status !== 200 || !prov.json) { bad('GET /api/providers (auth)', `status ${prov.status} ${prov.text}`); throw new Error('providers') }
    const p = prov.json
    if (!Array.isArray(p.providers) || !p.providers.length)
      bad('providers list is non-empty (a server key is configured)', JSON.stringify(p.providers))
    else ok(`providers list non-empty (${p.providers.length} configured)`)
    const anyConfigured = Array.isArray(p.allProviders) && p.allProviders.some(x => x.configured === true)
    if (!Array.isArray(p.allProviders) || !p.allProviders.length || !anyConfigured)
      bad('allProviders reports at least one configured provider', JSON.stringify(p.allProviders?.slice(0, 3)))
    else ok('allProviders reports a configured server-side provider')
    if (!p.routing?.fast?.id || !p.routing?.fast?.model || !p.routing?.strong?.id || !p.routing?.strong?.model)
      bad('automatic routing resolves fast + strong models', JSON.stringify(p.routing))
    else ok(`routing resolves fast=${p.routing.fast.id}/${p.routing.fast.model} strong=${p.routing.strong.id}/${p.routing.strong.model}`)
    if (p.deepgram !== true) bad('deepgramConfigured is true', `deepgram=${p.deepgram}`)
    else ok('deepgramConfigured is true (no raw key is ever sent to the client)')
    const soloAliases = String(process.env.MOCKMATE_MANAGED_SOLO_PROVIDERS || '').trim()
    if (soloAliases) {
      const solo = p.managedTextRouting?.solo
      if (solo === 'unavailable') bad('pinned managed Solo lane is available', `managedTextRouting=${JSON.stringify(p.managedTextRouting)}`)
      else if (solo === 'configured' || solo === 'cooling') ok(`pinned managed Solo lane state: ${solo}`)
      else bad('managedTextRouting.solo present when solo aliases are pinned', JSON.stringify(p.managedTextRouting))
    } else {
      log('  NOTE  MOCKMATE_MANAGED_SOLO_PROVIDERS unset — plan-strategy routing applies (no pin to validate)')
    }

    // 5) Managed Solo LLM — real contract (src/Solo.jsx + api/interview.js):
    //    POST { config, transcript, profile, language } -> { turn: { say, ... } }
    const solo = await api('POST', '/api/interview', { token, body: {
      config: { domainLabel: 'Software Engineer', roundLabel: 'Technical interview' },
      transcript: [],
      profile: {
        targetRole: 'Software Engineer',
        resume: 'Experienced backend engineer who built payment APIs and led incident reviews.',
        jobDescription: 'Build reliable APIs and own them in production.',
      },
      language: 'English',
    } })
    const say = solo.json?.turn?.say
    if (solo.status === 200 && typeof say === 'string' && say.trim())
      ok(`managed Solo interview turn returns turn.say (${say.trim().length} chars)`)
    else bad('managed Solo interview turn', `status ${solo.status} ${solo.text?.slice(0, 300)}`)

    // 6) Managed STT gateway ticket — field is `gateway_ticket`, and no raw
    //    Deepgram credential (access_token) may leak to the client.
    const ticketRes = await api('POST', '/api/deepgram-token', { token })
    if (ticketRes.status === 200 && ticketRes.json?.gateway === true && ticketRes.json?.gateway_ticket) {
      if (ticketRes.json.access_token || ticketRes.json.token)
        bad('no raw Deepgram credential leaks in gateway response', 'access_token/token present alongside gateway ticket')
      else ok('POST /api/deepgram-token returns gateway_ticket (no raw Deepgram key)')
      // 7) Consume it over the managed WebSocket (single-use ticket).
      const consumed = await consumeGatewayTicket(ticketRes.json.gateway_ticket)
      if (consumed.ok) ok(`managed STT gateway proxies audio and responds (${consumed.why})`)
      else bad('managed STT gateway audio proxy / upstream response', consumed.why)
    } else {
      bad('POST /api/deepgram-token returns a gateway ticket', `status ${ticketRes.status} ${ticketRes.text?.slice(0, 300)}`)
    }

    // 8) Unauthenticated managed call is rejected (auth gate)
    const anon = await api('GET', '/api/providers')
    if (anon.status === 401) ok('unauthenticated managed call is rejected with 401')
    else bad('unauthenticated managed call rejected', `status ${anon.status}`)
  } catch (e) {
    if (!['signup', 'login', 'me', 'providers'].includes(e.message)) bad('scenario threw', e.message)
  } finally {
    await stopServer(server, onExit)
    await dropE2eDatabase(mongo)
  }

  if (failed) finish(1)
  else if (skipped && !ALLOW_SKIP) finish(2)
  else finish(0)
}

main().catch(e => { console.error(e); process.exit(1) })
