#!/usr/bin/env node
/**
 * Verify the reproducible backend packaging contract.
 *
 * This checks the *declared* packaging: that the Dockerfile, .dockerignore and
 * railway.toml agree with each other and with the code they package. It does
 * NOT build an image — building one needs a Docker daemon, which CI does not
 * have on every runner either.
 *
 * What it catches
 *   - a Dockerfile that stops copying a tree the service imports
 *   - a Dockerfile that stops installing one of the two lockfiles
 *   - a Railway config that points at a health endpoint that does not exist
 *   - a health endpoint that depends on the datastore (which would make an
 *     orchestrator restart a healthy process when Mongo is briefly unavailable)
 *   - a Dockerfile that runs the service as root
 *   - a start command that is not what the package script runs
 *
 * Run: node scripts/verify-backend-packaging.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const dockerfile = read('backend/Dockerfile')
const dockerignore = read('.dockerignore')
const railway = read('railway.toml')
const serverJs = read('backend/server.js')
const backendPkg = JSON.parse(read('backend/package.json'))

/* ── Dockerfile layout ──────────────────────────────────────────────────────── */

for (const tree of ['COPY api ./api', 'COPY shared ./shared', 'COPY backend ./backend']) {
  check(dockerfile.includes(tree), `Dockerfile must copy the runtime tree: "${tree}"`)
}
check(/COPY package\.json package-lock\.json/.test(dockerfile), 'Dockerfile must copy the root lockfile')
check(/COPY backend\/package\.json backend\/package-lock\.json/.test(dockerfile), 'Dockerfile must copy the backend lockfile')
check(/npm ci/.test(dockerfile), 'Dockerfile must install from the lockfile with npm ci')
check(/npm --prefix backend ci/.test(dockerfile), 'Dockerfile must install the backend lockfile')

// The service must actually import those trees, otherwise the check above is
// cargo cult. Derive the requirement from the code rather than hard-coding it.
const importRe = /from '(\.\.\/(?:[^']*?)(api|shared)\/[^']+)'/g
const importedTrees = new Set()
for (const file of ['backend/server.js', 'backend/src/arch.js', 'backend/src/store.js', 'backend/src/hostedConfig.js', 'backend/src/sessionDraft.js', 'backend/src/plans.js', 'backend/src/managedSttGateway.js', 'backend/src/documentDraft.js', 'backend/src/ablRevisions.js']) {
  const src = read(file)
  let m
  while ((m = importRe.exec(src)) !== null) importedTrees.add(m[2])
}
check(importedTrees.size > 0, 'Expected the backend to import from api/ or shared/ — the layout assumption is stale')
for (const tree of importedTrees) {
  check(dockerfile.includes(`COPY ${tree} ./${tree}`), `Dockerfile must copy ${tree}/ because the backend imports from it`)
}

/* ── Runtime identity ───────────────────────────────────────────────────────── */

check(/^USER node$/m.test(dockerfile), 'Dockerfile must drop to the unprivileged `node` user')
check(!/^USER root$/m.test(dockerfile), 'Dockerfile must not run the service as root')
check(/CMD \["node", "backend\/server\.js"\]/.test(dockerfile), 'Dockerfile CMD must run the same entrypoint as the package script')
check(backendPkg.scripts.start === 'node server.js', 'backend package start script must stay `node server.js`')

// The image must not bake in a Node version outside the engines range.
const nodeVersion = dockerfile.match(/FROM node:(\d+)\.(\d+)\.(\d+)/)
check(nodeVersion, 'Dockerfile must pin a Node base image')
if (nodeVersion) {
  const major = Number(nodeVersion[1])
  const engines = backendPkg.engines?.node || ''
  const required = Number((engines.match(/>=(\d+)/) || [])[1])
  check(required ? major === required : true, `Dockerfile Node ${major} does not satisfy backend engines "${engines}"`)
  check(!/FROM node:[^0-9]/.test(dockerfile), 'Dockerfile Node base image must be pinned to an exact version')
}

/* ── Health endpoints ───────────────────────────────────────────────────────── */

const healthModule = read('backend/src/health.js')
check(serverJs.includes('createHealthRouter'), 'The backend must mount the shared health router')
check(healthModule.includes("router.get('/livez'"), 'The health router must expose /livez for container liveness')
check(healthModule.includes("router.get('/health'"), 'The health router must expose /health')
check(healthModule.includes("router.get('/ready'"), 'The health router must expose /ready')

// /livez must not depend on the store: a datastore outage must not make an
// orchestrator restart a healthy process.
const livezBlock = healthModule.slice(healthModule.indexOf("router.get('/livez'"), healthModule.indexOf("router.get('/health'"))
check(/isProcessReady\(\)/.test(livezBlock), '/livez must report process liveness')
check(!/isReady\(\)|storeReady\(\)/.test(livezBlock), '/livez must not depend on the datastore — liveness and readiness are separate signals')
// /health and /ready must keep reporting store readiness.
const readyBlock = healthModule.slice(healthModule.indexOf("router.get('/ready'"))
check(/isReady\(\)/.test(readyBlock), '/ready must keep reporting store readiness')
// The combined helper must remain process AND store.
check(/const healthy = \(\) => processReady && storeReady\(\)/.test(serverJs),
  'the healthy() helper must combine processReady and storeReady()')

/* ── Railway config ─────────────────────────────────────────────────────────── */

check(/builder\s*=\s*"DOCKERFILE"/.test(railway), 'railway.toml must build with the Dockerfile so the image is reproducible')
check(/dockerfilePath\s*=\s*"backend\/Dockerfile"/.test(railway), 'railway.toml must point at backend/Dockerfile')
check(/healthcheckPath\s*=\s*"\/livez"/.test(railway), 'railway.toml healthcheck must use the liveness endpoint, not the readiness one')
check(!/healthcheckPath\s*=\s*"\/health"/.test(railway), 'railway.toml must not use /health as the container healthcheck — it depends on the datastore')
check(/startCommand\s*=\s*"node backend\/server\.js"/.test(railway), 'railway.toml start command must match the image CMD')
check(/HOST\s*=\s*"0\.0\.0\.0"/.test(railway), 'railway.toml must set HOST=0.0.0.0')
check(/MOCKMATE_HOSTED\s*=\s*"1"/.test(railway), 'railway.toml must set MOCKMATE_HOSTED=1')
check(/TRUST_PROXY_HOPS\s*=\s*"1"/.test(railway), 'railway.toml must set TRUST_PROXY_HOPS=1')

/* ── Startup logging hygiene ────────────────────────────────────────────────── */

// dotenv 18 writes "◇ injected env (0) from ..." to stderr even when no .env
// exists. Railway classifies stderr as error-level logs, so an unquieted call
// produces a false "error" entry on every clean deployment boot.
check(/dotenv\.config\(\{[^}]*\bquiet:\s*true\b/s.test(serverJs),
  'backend/server.js must pass quiet: true to dotenv.config so startup banners do not land on stderr')
check(/DOTENV_QUIET\s*=\s*"true"/.test(railway),
  'railway.toml must set DOTENV_QUIET=true as defense-in-depth against stderr startup banners')
check(/DOTENV_QUIET=true/.test(dockerfile),
  'Dockerfile must set DOTENV_QUIET=true so non-Railway container runs also stay quiet')

/* ── Hosted logging hygiene ─────────────────────────────────────────────────── */

// Hosted collectors (Railway) tag stderr lines as errors, and Node sends the
// warn-level console method to stderr. Hosted code must therefore never call
// it: warnings/notices go through logEvent (structured JSON on stdout, see
// api/_lib/traceContext.js), third-party library warnings are rerouted by
// backend/src/consoleRouting.js, and stderr is reserved for unrecovered
// failures via console.error. Boot-time and failover warnings were previously
// logged as false Railway "errors" through exactly this path.
function walkCodeFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkCodeFiles(rel))
    else if (/\.(js|cjs|mjs)$/.test(entry.name) && !entry.name.includes('.test.')) out.push(rel)
  }
  return out
}
const warnCallSites = []
const censusFiles = [
  ...walkCodeFiles('backend/src'),
  ...walkCodeFiles('api'),
  ...walkCodeFiles('shared'),
  'backend/server.js',
  'backend/server-entry.cjs',
]
for (const file of censusFiles) {
  read(file).split('\n').forEach((line, i) => {
    if (/console\.warn\s*\(/.test(line)) warnCallSites.push(`${file}:${i + 1}`)
  })
}
check(warnCallSites.length === 0,
  `hosted code must not call console.warn (stderr reads as error on Railway); use logEvent. Found: ${warnCallSites.slice(0, 10).join(', ')}`)

// The reroute must be installed before any module that instantiates rate
// limiters or SDKs can emit import-time warnings.
const routingImportAt = serverJs.indexOf('./src/consoleRouting.js')
const firstRouteImportAt = serverJs.search(/from '\.\/src\/routes\//)
check(routingImportAt !== -1 && (firstRouteImportAt === -1 || routingImportAt < firstRouteImportAt),
  'backend/server.js must import ./src/consoleRouting.js before any route module so import-time library warnings are rerouted')

// Fatal/warning safety net: structured log + exit(1) instead of raw stderr dumps.
check(/process\.on\('unhandledRejection'/.test(serverJs), 'backend/server.js must handle unhandledRejection with a structured fatal log')
check(/process\.on\('uncaughtException'/.test(serverJs), 'backend/server.js must handle uncaughtException with a structured fatal log')
check(/process\.on\('warning'/.test(serverJs), 'backend/server.js must reroute Node process warnings when --no-warnings is set')
check(/NODE_OPTIONS=--no-warnings/.test(dockerfile), 'Dockerfile must set NODE_OPTIONS=--no-warnings (paired with the server.js warning listener)')
check(/NODE_OPTIONS\s*=\s*"--no-warnings"/.test(railway), 'railway.toml must set NODE_OPTIONS=--no-warnings for the Nixpacks fallback path (paired with the server.js warning listener)')
check(/createErrorHandler\(\)/.test(serverJs), 'backend/server.js must register the JSON error handler (createErrorHandler) after all routes')

/* ── Silent-failure guards ──────────────────────────────────────────────────── */

// Failure paths that must stay loud: enumeration-proof auth recovery answers
// ok:true either way, but the catch must log server-side; growth-event and
// jobs-source promises must not swallow into empty catches/defaults; a Mongo
// read must not masquerade as not-found via catch-to-null.
check(!/catch\s*\{\s*res\.json\(\{\s*ok:\s*true/.test(read('backend/src/routes/auth.js')),
  'auth recovery catches must log failures server-side (uniform ok:true response is intentional, silence is not)')
check(!/\.catch\(\(\) => \{\}\)/.test(read('backend/src/commercialService.js')),
  'commercialService growth-event promises must not use empty catches')
check(!/\.catch\(\(\) => \[\]\)/.test(read('api/_lib/jobs.js')),
  'jobs source fetches must log failures instead of catch-to-empty')
check(!/\.lean\(\)\.catch\(/.test(read('backend/src/partnerStore.js')),
  'partnerStore Mongo reads must not catch-to-null (DB failure is not not-found)')
for (const helperFile of ['backend/src/routes/agentCall.js', 'backend/src/routes/institutional.js', 'backend/src/routes/reactiveResume.js', 'backend/src/routes/commercial.js', 'backend/src/routes/sproutsJobs.js']) {
  check(/logEvent\(/.test(read(helperFile)), `${helperFile} fail() helper must log failures via logEvent`)
}

// No duplicate keys inside a table.
const seen = new Map()
let table = 'root'
for (const line of railway.split('\n')) {
  const s = line.trim()
  if (!s || s.startsWith('#')) continue
  const t = s.match(/^\[(.+)\]$/)
  if (t) { table = t[1]; continue }
  const kv = s.match(/^([A-Za-z0-9_.]+)\s*=/)
  if (!kv) continue
  const key = `${table}.${kv[1]}`
  check(!seen.has(key), `railway.toml declares ${key} more than once`)
  seen.set(key, true)
}

/* ── .dockerignore ──────────────────────────────────────────────────────────── */

// Secrets and local state must never enter the image.
for (const pattern of ['.env', 'node_modules', '.git']) {
  check(dockerignore.includes(pattern), `.dockerignore must exclude ${pattern}`)
}
check(!/^\s*!\.env\s*$/m.test(dockerignore), '.dockerignore must not re-include .env')

/* ── Report ─────────────────────────────────────────────────────────────────── */

if (failures.length) {
  process.stderr.write('Backend packaging verification failed:\n')
  for (const f of failures) process.stderr.write(`  - ${f}\n`)
  process.exit(1)
}
process.stdout.write('Backend packaging: Dockerfile, .dockerignore and railway.toml agree with the backend code.\n')
process.stdout.write('  liveness (/livez) is independent of the datastore; readiness (/health, /ready) is not.\n')
process.stdout.write('  An actual image build still requires a Docker daemon and is verified separately.\n')
