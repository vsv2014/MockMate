#!/usr/bin/env node
/**
 * Competitive benchmark runner — free tier (BYOK / dry-run).
 *
 * This runner never spends money on the developer's behalf. It has two modes:
 *
 *   --dry-run (default)
 *       Plans the run, prints the scenario breakdown and the exact commands that
 *       would be issued, and writes **no** provider calls. Safe in CI.
 *
 *   --live --provider <id>
 *       Sends one request per scenario to a provider the developer has already
 *       configured and paid for themselves (BYOK). The runner refuses to start
 *       unless BOTH gates are set, and it caps the number of requests:
 *
 *         MOCKMATE_RUN_BENCHMARK_LIVE=1     explicit opt-in
 *         MOCKMATE_BENCHMARK_MAX_REQUESTS=N  hard spend cap (default 40)
 *
 *       A request cap is enforced *before* the first call and again before each
 *       call, so an interrupted run cannot exceed it.
 *
 * The deterministic grader (`grade.js`) scores every answer. The live tier adds
 * no LLM judge, so the scorecard stays comparable to the free tier.
 *
 * Usage:
 *   node evals/benchmark/run.mjs --dry-run
 *   node evals/benchmark/run.mjs --live --provider groq --set held-out
 *   node evals/benchmark/run.mjs --live --provider groq --set dev --max 10
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_SCENARIOS_RESOLVED } from './devScenarios.js'
import { HELD_OUT_SCENARIOS } from './heldOutScenarios.js'
import { gradeRun } from './grade.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '../..')

const SETS = {
  dev: DEV_SCENARIOS_RESOLVED,
  'held-out': HELD_OUT_SCENARIOS,
  all: [...DEV_SCENARIOS_RESOLVED, ...HELD_OUT_SCENARIOS],
}

/** Providers that offer a genuinely free tier for evaluation-scale traffic. */
const FREE_TIER_HINTS = [
  { provider: 'groq', note: 'Free developer tier with a generous per-minute rate limit.' },
  { provider: 'gemini', note: 'Google AI Studio free tier (key from aistudio.google.com).' },
  { provider: 'openrouter', note: 'Free models available on OpenRouter (`:free` model suffixes).' },
  { provider: 'cerebras', note: 'Free developer tier for open models.' },
]

function parseArgs(argv) {
  const args = { dryRun: true, set: 'held-out', provider: '', max: 0, out: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--live') args.dryRun = false
    else if (a === '--dry-run') args.dryRun = true
    else if (a === '--set') args.set = argv[++i]
    else if (a === '--provider') args.provider = argv[++i]
    else if (a === '--max') args.max = Number(argv[++i])
    else if (a === '--out') args.out = argv[++i]
    else if (a === '--help' || a === '-h') args.help = true
  }
  return args
}

function usage() {
  process.stdout.write(`
Competitive benchmark runner (free tier / BYOK)

  --dry-run              Plan the run only. No provider calls. Default.
  --live                 Send real requests to a provider you already pay for.
  --set <dev|held-out|all>
  --provider <id>        Provider id from the MockMate model registry.
  --max <n>              Cap the number of requests (hard limit).
  --out <path>           Write the JSON report here.

Live gates (both required):
  MOCKMATE_RUN_BENCHMARK_LIVE=1
  MOCKMATE_BENCHMARK_MAX_REQUESTS=<n>

Free-tier providers worth trying first:
${FREE_TIER_HINTS.map(h => `  ${h.provider.padEnd(12)} ${h.note}`).join('\n')}
`)
}

function summarise(scenarios) {
  const byWorkflow = {}
  const byCapability = {}
  for (const sc of scenarios) {
    byWorkflow[sc.workflow] = (byWorkflow[sc.workflow] || 0) + 1
    for (const cap of [...sc.requires, ...sc.forbids]) byCapability[cap] = (byCapability[cap] || 0) + 1
  }
  return { total: scenarios.length, byWorkflow, byCapability }
}

/**
 * Build the interview prompt for a scenario. It mirrors the production shape:
 * a system frame, the prior turns, the résumé fact card, then the question.
 * @param {object} sc
 */
export function buildPrompt(sc) {
  const lines = []
  lines.push('You are helping a candidate answer a live interview question.')
  lines.push('Rules: answer only the question asked; be concrete and brief; state assumptions when the question is under-specified; never invent metrics, employers, projects or figures that were not given.')
  if (sc.profile?.resume) lines.push(`Candidate résumé (only this is known about them):\n${sc.profile.resume}`)
  if (sc.turns?.length) {
    lines.push('Earlier interviewer turns:')
    for (const t of sc.turns) lines.push(`- ${t}`)
  }
  lines.push(`Question: ${sc.question}`)
  return lines.join('\n')
}

/**
 * Resolve a live provider client. Kept in a separate module-level function so a
 * test can assert the *planning* behaviour without any network access.
 */
async function callProvider(provider, prompt, maxTokens) {
  // Imported lazily so a dry run never touches provider SDKs.
  const { completeText } = await import('../../api/_lib/core.js')
  return completeText({ prompt, maxTokens })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) { usage(); return 0 }

  const scenarios = SETS[args.set]
  if (!scenarios) {
    process.stderr.write(`Unknown set "${args.set}". Use dev, held-out or all.\n`)
    return 2
  }

  const plan = summarise(scenarios)
  const hardCap = Number(process.env.MOCKMATE_BENCHMARK_MAX_REQUESTS || 0)
  const requested = args.max > 0 ? args.max : (hardCap || 0)

  if (args.dryRun) {
    process.stdout.write(`Benchmark dry run — no provider calls will be made.\n`)
    process.stdout.write(`set: ${args.set}\n`)
    process.stdout.write(`scenarios: ${plan.total}\n`)
    process.stdout.write(`workflows: ${JSON.stringify(plan.byWorkflow, null, 2)}\n`)
    process.stdout.write(`capabilities: ${JSON.stringify(plan.byCapability, null, 2)}\n`)
    process.stdout.write(`planned requests: ${requested || plan.total}\n`)
    process.stdout.write(`\nTo run for real against a provider you already pay for:\n`)
    process.stdout.write(`  MOCKMATE_RUN_BENCHMARK_LIVE=1 MOCKMATE_BENCHMARK_MAX_REQUESTS=10 \\\n`)
    process.stdout.write(`    node evals/benchmark/run.mjs --live --provider groq --set ${args.set}\n`)
    return 0
  }

  // ── Live gates ────────────────────────────────────────────────────────────
  if (process.env.MOCKMATE_RUN_BENCHMARK_LIVE !== '1') {
    process.stderr.write('Live benchmark requires MOCKMATE_RUN_BENCHMARK_LIVE=1. No requests were sent.\n')
    return 3
  }
  if (!args.provider) {
    process.stderr.write('Live benchmark requires --provider <id>. No requests were sent.\n')
    return 3
  }
  const cap = hardCap > 0 ? hardCap : 0
  if (!cap) {
    process.stderr.write('Live benchmark requires MOCKMATE_BENCHMARK_MAX_REQUESTS to be set. No requests were sent.\n')
    return 3
  }
  const limit = Math.min(cap, requested || cap, scenarios.length)

  const answers = {}
  const errors = []
  let sent = 0
  for (const sc of scenarios.slice(0, limit)) {
    if (sent >= limit) break
    sent += 1
    try {
      const text = await callProvider(args.provider, buildPrompt(sc), 1200)
      answers[sc.id] = typeof text === 'string' ? text : String(text?.content || text?.text || '')
    } catch (err) {
      errors.push({ id: sc.id, message: String(err?.message || err), status: err?.status || null })
    }
  }

  const run = gradeRun(scenarios.slice(0, limit), answers)
  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'live',
    provider: args.provider,
    set: args.set,
    requestsSent: sent,
    requestCap: cap,
    errors,
    summary: { total: run.total, passed: run.passed, passRate: run.passRate },
    byWorkflow: run.byWorkflow,
    results: run.results,
  }
  const outPath = args.out || path.join(REPO_ROOT, 'evals', 'benchmark', `report-${args.set}.json`)
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2))
  process.stdout.write(`Benchmark complete: ${run.passed}/${run.total} passed (${(run.passRate * 100).toFixed(1)}%)\n`)
  process.stdout.write(`Report: ${outPath}\n`)
  if (errors.length) process.stdout.write(`Provider errors: ${errors.length}\n`)
  return 0
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  main().then(code => process.exit(code)).catch(err => {
    process.stderr.write(String(err?.stack || err) + '\n')
    process.exit(1)
  })
}
