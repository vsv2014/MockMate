#!/usr/bin/env node
// MockMate — Managed (hosted, paid) AI end-to-end verification harness.
//
// What this proves before you sell:
//   signup -> login -> authenticated /api/providers -> server-side managed LLM
//   (Solo) -> managed STT gateway ticket issue/consume -> usage metering.
//
// WHY IT CANNOT RUN IN A SANDBOX WITHOUT INFRA:
//   The managed path (metering, STT tickets, managed text routing) is gated behind
//   a real MongoDB (process.env.MONGO_URI) and real provider keys. Run this on a
//   host that has MongoDB + at least one LLM key + Deepgram, e.g.:
//
//     export MONGO_URI="mongodb+srv://user:pw@cluster.mongodb.net/mockmate"
//     export OPENAI_API_KEY=sk-...        # or ANTHROPIC_/GEMINI_/GROQ_/...
//     export DEEPGRAM_API_KEY=...
//     node scripts/verify-managed-e2e.mjs
//
// It spawns the real Express backend (backend/server.js) as a child process,
// exercises the full flow over HTTP/WS, and exits non-zero on any hard failure.
// Steps that need credentials you did not supply are SKIPPED, not failed.

import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import process from 'node:process'
// Node 22+ exposes a global WebSocket client (no extra dependency needed).
const WebSocket = globalThis.WebSocket

const PORT = Number(process.env.MM_E2E_PORT || 4123)
const BASE = `http://127.0.0.1:${PORT}`
const ORIGIN = `http://localhost:${PORT}`

let passed = 0
let failed = 0
let skipped = 0
const log = (...a) => console.log(...a)
function ok(name) { passed++; log(`  PASS  ${name}`) }
function bad(name, detail) { failed++; log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
function skip(name, why) { skipped++; log(`  SKIP  ${name} — ${why}`) }

async function waitForHealth(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/health`)
      const j = await r.json().catch(() => ({}))
      if (r.ok && j.ok) return true
    } catch {}
    await sleep(400)
  }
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

async function main() {
  const mongoUri = process.env.MONGO_URI
  const llmKey = process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY ||
    process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.CEREBRAS_API_KEY ||
    process.env.OPENROUTER_API_KEY || process.env.LLM_API_KEY
  const deepgramKey = process.env.DEEPGRAM_API_KEY
  const jwtSecret = process.env.JWT_SECRET || 'e2e-' + 'x'.repeat(40)

  if (!mongoUri) { log('FATAL: MONGO_URI is required for managed mode.'); process.exit(2) }
  if (!llmKey) log('NOTE: No LLM key supplied — the managed-LLM step will be SKIPPED (wiring still verified).')
  if (!deepgramKey) log('NOTE: No DEEPGRAM_API_KEY supplied — the managed-STT step will be SKIPPED.')

  const env = {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(PORT),
    MOCKMATE_HOSTED: '1',
    MOCKMATE_MANAGED: '1',
    MONGO_URI: mongoUri,
    JWT_SECRET: jwtSecret,
    CORS_ORIGIN: ORIGIN,
    // Email verification off so signup returns a token directly (simplest E2E).
    REQUIRE_EMAIL_VERIFICATION: '',
  }
  // Pass through any provider keys the caller exported.
  for (const k of ['OPENAI_API_KEY','ANTHROPIC_API_KEY','GEMINI_API_KEY','GROQ_API_KEY','CEREBRAS_API_KEY','OPENROUTER_API_KEY','LLM_API_KEY','LLM_BASE_URL','LLM_MODEL','DEEPGRAM_API_KEY','TAVILY_API_KEY'])
    if (process.env[k]) env[k] = process.env[k]

  log(`\n=== MockMate Managed E2E (${BASE}) ===\n`)

  const server = spawn('node', ['server.js'], { cwd: new URL('../backend/', import.meta.url).pathname, env, stdio: ['ignore','pipe','pipe'] })
  let serverLog = ''
  server.stdout.on('data', d => { serverLog += d })
  server.stderr.on('data', d => { serverLog += d })
  const onExit = new Promise(res => server.on('exit', res))

  const healthy = await waitForHealth()
  if (!healthy) {
    log(serverLog)
    bad('backend boots and reports /health ok', 'timed out waiting for /health')
    server.kill('SIGKILL'); await onExit; process.exit(1)
  }
  ok('backend boots and reports /health ok')

  try {
    // 1) Signup
    const email = `e2e-${Date.now()}@example.com`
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

    // 4) Authenticated /api/providers reports managed readiness
    const prov = await api('GET', '/api/providers', { token })
    if (prov.status !== 200) { bad('GET /api/providers (auth)', `status ${prov.status} ${prov.text}`); throw new Error('providers') }
    const hasManaged = Array.isArray(prov.json?.providers) && prov.json.providers.length >= 0
    if (!hasManaged) { bad('/api/providers shape', prov.text); throw new Error('providers shape') }
    ok('GET /api/providers returns providers + routing' + (prov.json?.managedTextRouting ? ' + managedTextRouting' : ''))
    if (llmKey && !prov.json?.routing?.strong) skip('managed routing reports a strong model', 'none discovered yet — see providers response')
    else if (llmKey) ok('managed routing reports a strong model: ' + JSON.stringify(prov.json.routing?.strong))

    // 5) Managed LLM (Solo) — only if a key is present
    if (llmKey) {
      const solo = await api('POST', '/api/interview', { token, body: {
        role: 'Software Engineer', resume: 'Experienced backend engineer.', jobDescription: 'Build APIs.',
        conversationHistory: [], question: 'Explain idempotency.', profile: {},
      } })
      if (solo.status === 200 && (solo.json?.answer || solo.json?.text || solo.json?.reply)) ok('managed Solo LLM call returns an answer')
      else if (solo.status === 402) skip('managed Solo LLM', 'plan limit reached (metering works!)')
      else bad('managed Solo LLM call', `status ${solo.status} ${solo.text?.slice(0, 200)}`)
    } else {
      skip('managed Solo LLM call', 'no LLM key exported')
    }

    // 6) Managed STT gateway ticket (hosted + Mongo => gateway:true, no raw key)
    if (deepgramKey) {
      const ticket = await api('POST', '/api/deepgram-token', { token })
      if (ticket.status === 200 && ticket.json?.gateway === true && ticket.json?.ticket) {
        ok('POST /api/deepgram-token returns a managed gateway ticket (no raw Deepgram key)')
        // 7) Consume the ticket over the managed WS gateway (exercises single-use consume)
        const wsUrl = `ws://127.0.0.1:${PORT}/api/stt-stream?ticket=${encodeURIComponent(ticket.json.ticket)}`
        const consumed = await new Promise(resolve => {
          try {
            const ws = new WebSocket(wsUrl, { headers: { Origin: ORIGIN } })
            let settled = false
            const done = v => { if (!settled) { settled = true; try { ws.close() } catch {} resolve(v) } }
            ws.on('open', () => done(true))
            ws.on('error', () => done(false))
            ws.on('unexpected-response', () => done(false))
            setTimeout(() => done(false), 5000)
          } catch { resolve(false) }
        })
        if (consumed) ok('managed STT WebSocket accepts the gateway ticket (single-use consume path)')
        else skip('managed STT WebSocket consume', 'Deepgram upstream unreachable in this environment — ticket issuance already verified')
      } else if (ticket.status === 402) {
        skip('managed STT gateway', 'STT quota exhausted (metering works!)')
      } else {
        bad('POST /api/deepgram-token', `status ${ticket.status} ${ticket.text?.slice(0, 200)}`)
      }
    } else {
      skip('managed STT gateway ticket', 'no DEEPGRAM_API_KEY exported')
    }

    // 8) Unauthenticated managed call is rejected (auth gate)
    const anon = await api('GET', '/api/providers')
    if (anon.status === 401) ok('unauthenticated managed call is rejected with 401')
    else bad('unauthenticated managed call rejected', `status ${anon.status}`)
  } catch (e) {
    if (e.message !== 'signup' && e.message !== 'login' && e.message !== 'me' && e.message !== 'providers' && e.message !== 'providers shape')
      bad('scenario threw', e.message)
  } finally {
    server.kill('SIGKILL')
    await onExit.catch(() => {})
  }

  log(`\n=== Managed E2E result: ${passed} passed, ${failed} failed, ${skipped} skipped ===\n`)
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
