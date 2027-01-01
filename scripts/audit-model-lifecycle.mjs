#!/usr/bin/env node
// MockMate — scheduled model-lifecycle audit.
//
// Models retire and new ones ship constantly; the curated MODEL_LIFECYCLE
// table in shared/modelRegistry.js is only as fresh as its last manual
// `verifiedAt` review. This audit turns that chore into a scheduled check:
//
//   1. Internal drift (always runs, no network/keys):
//      - lifecycle entries whose retirementAt has passed but are still
//        labelled 'deprecated' (stale label — curation needed)
//      - entries retiring within 30 days (upcoming churn)
//      - catalog default models that are lifecycle-excluded (error)
//   2. Provider drift (per provider, when its model list is reachable):
//      - a catalog defaultModel missing from the provider's live /models
//        list (error — the default would fail at runtime)
//      Keys come from env (OPENAI_API_KEY etc.); providers without a key
//      are skipped with a warning, except OpenRouter whose model list is
//      public. Fetch failures are warnings, never silent passes: they are
//      listed in the summary.
//
// Exit code: 1 only on errors (excluded defaults, or a default missing from
// a successfully fetched provider list). Warnings (upcoming retirements,
// skipped providers) exit 0 but are printed and written to
// $GITHUB_STEP_SUMMARY when present, so the scheduled run stays visible.
//
// Run locally:  node scripts/audit-model-lifecycle.mjs
// In CI:        .github/workflows/model-lifecycle-audit.yml (weekly)

import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import process from 'node:process'
import { MODEL_CATALOG, MODEL_LIFECYCLE, isExcludedModel } from '../shared/modelRegistry.js'

const ENV_TO_PROVIDER = {
  OPENAI_API_KEY: 'openai',
  ANTHROPIC_API_KEY: 'anthropic',
  GEMINI_API_KEY: 'gemini',
  GROQ_API_KEY: 'groq',
  CEREBRAS_API_KEY: 'cerebras',
  OPENROUTER_API_KEY: 'openrouter',
}

// Catalog records are keyed by alias; several aliases share one provider
// (e.g. three OpenAI aliases, four Anthropic aliases). Group defaults by
// provider endpoint family, deduped by model id.
export function catalogDefaultsByProvider(catalog = MODEL_CATALOG) {
  const byProvider = new Map()
  for (const [alias, record] of Object.entries(catalog)) {
    const provider = ENV_TO_PROVIDER[record.envKey]
    if (!provider || !record.defaultModel) continue
    if (!byProvider.has(provider)) byProvider.set(provider, { envKey: record.envKey, baseURL: record.baseURL, defaults: new Map() })
    byProvider.get(provider).defaults.set(record.defaultModel, alias)
  }
  return byProvider
}

// Normalize a provider /models payload to a Set of bare model ids.
// Handles the OpenAI shape ({data:[{id}]}) used by OpenAI/Anthropic/Groq/
// Cerebras/OpenRouter and Gemini's OpenAI-compatible endpoint, plus the
// native Gemini shape ({models:[{name:'models/<id>'}]}).
export function normalizeModelIds(payload) {
  const ids = new Set()
  const list = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : []
  for (const entry of list) {
    const raw = String(entry?.id || entry?.name || '').trim()
    if (!raw) continue
    ids.add(raw.replace(/^models\//, ''))
  }
  return ids
}

// Pure drift check over the curated lifecycle table. `today` is an ISO date
// string so tests are deterministic.
export function lifecycleDrift(lifecycle = MODEL_LIFECYCLE, today = new Date().toISOString().slice(0, 10), horizonDays = 30) {
  const stale = []
  const upcoming = []
  const horizon = new Date(`${today}T00:00:00Z`)
  horizon.setUTCDate(horizon.getUTCDate() + horizonDays)
  const horizonISO = horizon.toISOString().slice(0, 10)
  for (const [family, entries] of Object.entries(lifecycle)) {
    for (const [id, record] of Object.entries(entries || {})) {
      if (!record?.retirementAt) continue
      if (record.retirementAt <= today && record.status === 'deprecated')
        stale.push(`${family}::${id} retired ${record.retirementAt} but still labelled 'deprecated'`)
      else if (record.retirementAt > today && record.retirementAt <= horizonISO)
        upcoming.push(`${family}::${id} retires ${record.retirementAt}${record.suggestedAlternative ? ` (replacement: ${record.suggestedAlternative})` : ''}`)
    }
  }
  return { stale, upcoming }
}

// Pure check: catalog defaults excluded by lifecycle policy are errors
// (an excluded default would be remapped or refused at runtime).
export function excludedDefaults(catalog = MODEL_CATALOG, isExcluded = isExcludedModel) {
  const errors = []
  for (const [provider, group] of catalogDefaultsByProvider(catalog)) {
    const lifecycleProvider = provider === 'anthropic' ? 'claude_sonnet' : provider
    for (const [model, alias] of group.defaults) {
      if (isExcluded(lifecycleProvider, model)) errors.push(`${alias} default ${model} is lifecycle-excluded`)
    }
  }
  return errors
}

// Pure diff: which catalog defaults are absent from a fetched model list?
export function missingDefaults(providerDefaults, providerModelIds) {
  const missing = []
  for (const model of providerDefaults.keys()) {
    if (!providerModelIds.has(model)) missing.push(model)
  }
  return missing
}

async function fetchProviderModels(provider, group, env, fetchImpl = fetch) {
  const key = String(env[group.envKey] || '').trim()
  const isPublic = provider === 'openrouter'
  if (!key && !isPublic) return { skipped: `${group.envKey} not set` }
  const url = `${String(group.baseURL).replace(/\/$/, '')}/models`
  const headers = provider === 'anthropic'
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
    : key ? { Authorization: `Bearer ${key}` } : {}
  try {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20000) })
    if (!res.ok) return { skipped: `${url} returned HTTP ${res.status}` }
    const payload = await res.json()
    return { ids: normalizeModelIds(payload) }
  } catch (e) {
    return { skipped: `${url} unreachable (${e.message})` }
  }
}

export async function runAudit({ env = process.env, fetchImpl = fetch, today } = {}) {
  const errors = []
  const warnings = []
  const lines = []

  const { stale, upcoming } = lifecycleDrift(MODEL_LIFECYCLE, today)
  for (const s of stale) warnings.push(`stale lifecycle label: ${s}`)
  for (const u of upcoming) warnings.push(`upcoming retirement: ${u}`)
  errors.push(...excludedDefaults())

  const byProvider = catalogDefaultsByProvider()
  for (const [provider, group] of byProvider) {
    const result = await fetchProviderModels(provider, group, env, fetchImpl)
    if (result.skipped) {
      warnings.push(`provider check skipped (${provider}): ${result.skipped}`)
      continue
    }
    const missing = missingDefaults(group.defaults, result.ids)
    lines.push(`${provider}: ${result.ids.size} models listed, ${group.defaults.size} catalog defaults checked`)
    for (const model of missing) errors.push(`${provider} default ${model} (${group.defaults.get(model)}) missing from live model list`)
  }

  return { errors, warnings, lines }
}

async function main() {
  const { errors, warnings, lines } = await runAudit()
  const out = [
    '## Model lifecycle audit',
    '',
    ...lines.map(l => `- ${l}`),
    ...(warnings.length ? ['', '### Warnings', ...warnings.map(w => `- ⚠️ ${w}`)] : []),
    ...(errors.length ? ['', '### Errors', ...errors.map(e => `- ❌ ${e}`)] : []),
    '',
    errors.length ? `**Result: ${errors.length} error(s) — catalog drift needs curation.**` : '**Result: no drift errors.**',
  ]
  const text = out.join('\n')
  console.log(`\n${text}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`) } catch {}
  }
  process.exit(errors.length ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e); process.exit(2) })
}
