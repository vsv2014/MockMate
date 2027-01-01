// Operator-side hosted Apify run for the MockMate role-rehearsal Actor.
// Requires APIFY_TOKEN + APIFY_ACTOR_ID (the published Actor id) in the
// environment; without them this fails closed and spends nothing. The run
// POST is never retried automatically (an ambiguous timeout could already
// have started a billed run). Polling and dataset readback are bounded and
// the result item is shape-validated against the Actor dataset contract.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { fetchWithDeadline, cancelResponse, readBoundedJSON } from '../shared/transport/httpCore.js'

const API = 'https://api.apify.com/v2'
const MAX_BODY_BYTES = 1_048_576
const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'])
export const REQUIRED_RESULT_FIELDS = [
  'contractVersion', 'purpose', 'source', 'role', 'scenarioId',
  'scenarioVersion', 'rubricVersion', 'title', 'difficulty', 'prompt',
  'nextStep', 'requirements',
]

function validActorId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value)
}

async function apiJSON(url, options, fetchImpl) {
  let response
  try {
    response = await fetchWithDeadline(url, { ...options, timeoutMs: 15_000, fetchImpl, redirect: 'error' })
    if (!response.ok) throw new Error(`Apify request failed (HTTP ${response.status}).`)
    return await readBoundedJSON(response, MAX_BODY_BYTES)
  } finally { await cancelResponse(response) }
}

export function validateActorResultItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  return REQUIRED_RESULT_FIELDS.every(field => Object.hasOwn(item, field))
}

export async function runHostedActor({
  actorId, input, token, fetchImpl,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxPollAttempts = 60,
  pollIntervalMs = 2_000,
} = {}) {
  if (!validActorId(actorId)) throw new Error('APIFY_ACTOR_ID (published Actor id) is required.')
  if (typeof token !== 'string' || !token.trim()) throw new Error('APIFY_TOKEN is required.')
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Actor input must be a JSON object with an approved public role/JD.')
  }
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  // Single dispatch, no automatic retry: a lost response here is ambiguous
  // and the operator reconciles in the Apify console before any re-run.
  const started = await apiJSON(`${API}/acts/${encodeURIComponent(actorId)}/runs`, {
    method: 'POST', headers, body: JSON.stringify(input),
  }, fetchImpl)
  const run = started?.data
  if (!run?.id || typeof run.id !== 'string') throw new Error('Apify did not return a run id.')
  let status = run.status
  let datasetId = run.defaultDatasetId
  for (let attempt = 0; attempt < maxPollAttempts && !TERMINAL.has(status); attempt += 1) {
    await sleep(pollIntervalMs)
    const polled = await apiJSON(`${API}/actor-runs/${encodeURIComponent(run.id)}`, { headers }, fetchImpl)
    status = polled?.data?.status
    datasetId = polled?.data?.defaultDatasetId || datasetId
    if (typeof status !== 'string') throw new Error('Apify run status was unavailable.')
  }
  if (!TERMINAL.has(status)) throw new Error('Apify run did not finish within the polling bound; check the console before retrying.')
  if (status !== 'SUCCEEDED') throw new Error(`Apify run ended with status ${status}.`)
  if (!validActorId(datasetId)) throw new Error('Apify run did not return a dataset id.')
  const items = await apiJSON(
    `${API}/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true`,
    { headers: { Authorization: `Bearer ${token}` } }, fetchImpl)
  if (!Array.isArray(items) || !items.length || !items.every(validateActorResultItem)) {
    throw new Error('Apify dataset result did not match the declared Actor output contract.')
  }
  return { runId: run.id, status, datasetId, items }
}

async function main() {
  const [inputPath, outputPath, ...rest] = process.argv.slice(2)
  if (!inputPath || !outputPath || rest.length) {
    throw new Error('Usage: node scripts/apify-hosted-run.mjs INPUT.json OUTPUT.json (env APIFY_TOKEN, APIFY_ACTOR_ID)')
  }
  const input = JSON.parse(await readFile(inputPath, 'utf8'))
  const result = await runHostedActor({ actorId: process.env.APIFY_ACTOR_ID, input, token: process.env.APIFY_TOKEN })
  await writeFile(outputPath, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify({ runId: result.runId, status: result.status, items: result.items.length }))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    console.error(error?.message || 'Hosted Apify run failed; nothing was retried automatically.')
    process.exitCode = 1
  })
}
