/**
 * Turn an `evals/pilot/run.mjs` artifact into router metrics.
 *
 * The pilot measures, with zero provider calls, the input each arm assembles per case: Arm A is
 * production routing/packing/gates as they run today, Arm B is a clean-room leaner structure written
 * from reading the public reference implementation. That is a real, paired, *structural* cost
 * measurement. What the pilot cannot measure is answer quality — no keys, no judge — so this adapter
 * reports CostSave and returns quality as `insufficient_data`, naming the blocked arms.
 *
 * The guard rail is the point of the module: `assertNoFabricatedNumbers` throws on a non-finite value
 * or a currency-shaped field, because a structure measurement dressed up as a price is exactly the
 * kind of confident-but-unbacked number this repo keeps having to retract.
 */
import { costSave, summariseRouting } from './metrics.js'

const UNITS = ['prompt_chars', 'est_input_tokens']

function pick(row, arm, unit) {
  if (arm === 'A') return unit === 'prompt_chars' ? row.totalChars : row.estInputTokens
  if (arm === 'B') return unit === 'prompt_chars' ? row.armB_totalChars : row.armB_estInputTokens
  return undefined
}

/**
 * Pair every case that both arms produced a number for.
 *
 * @param {object} artifact a JSON file written by evals/pilot/run.mjs --out
 * @param {{unit?: string, router?: string, baseline?: string}} [opts]
 */
export function rowsFromPilot(artifact, { unit = 'prompt_chars', router = 'A', baseline = 'B' } = {}) {
  if (!UNITS.includes(unit)) throw new Error(`unknown unit "${unit}" (expected one of ${UNITS.join(', ')})`)
  const rows0 = artifact?.deterministic?.promptBytes
  if (!Array.isArray(rows0)) throw new Error('artifact has no deterministic.promptBytes — is this an evals/pilot/run.mjs output?')
  const rows = []
  const dropped = []
  for (const row of rows0) {
    const a = pick(row, router, unit)
    const b = pick(row, baseline, unit)
    // Drop, never impute: an unpaired case contributes nothing to a paired comparison.
    if (!Number.isFinite(a) || !Number.isFinite(b)) { dropped.push(row.id); continue }
    rows.push({ caseId: row.id, domain: row.domain ?? null, cost: { [router]: a, [baseline]: b } })
  }
  if (!rows.length) throw new Error(`no paired ${router}/${baseline} rows for unit "${unit}" in this artifact`)
  return { rows, dropped, router, baseline, unit }
}

/** Arms the artifact itself declares as never run, so a reader sees what is missing, not just what is. */
export function notRunArms(artifact) {
  return Object.entries(artifact?.arms ?? {})
    .filter(([, value]) => value && value.status === 'not_run')
    .map(([key]) => key.match(/^([A-H])/)?.[1] ?? key)
}

/**
 * @returns {{costSave: object, quality: object, notRun: string[], blockedReason: string|null,
 *            headSha: string|null, provenance: string}}
 */
export function pilotCostReport(artifact, { unit = 'prompt_chars', router = 'A', baseline = 'B', samples, seed } = {}) {
  const { rows, dropped } = rowsFromPilot(artifact, { unit, router, baseline })
  const save = costSave(rows, { router, baseline, unit, samples, seed })
  const quality = summariseRouting(rows, { router, candidates: [baseline], unit })
  const estTokenNote = 'est_input_tokens is a chars/4 estimate from the pilot, not a tokenizer count'
  return {
    status: 'measured_cost_only',
    headSha: artifact.headSha ?? null,
    generatedAt: artifact.generatedAt ?? null,
    router,
    baseline,
    unit,
    n: save.n,
    dropped,
    costSave: save,
    quality: {
      ...quality,
      // Pilot rows carry no judge scores, so there is nothing for Gain@BestSingle to read.
      requiredToResolve: quality.requiredToResolve.concat(
        (artifact.liveArmsBlocked?.requiredToComplete ?? []).slice(0, 1),
      ),
    },
    notRun: notRunArms(artifact),
    blockedReason: artifact.liveArmsBlocked?.reason ?? null,
    provenance: `input ${unit} assembled by production functions from evals/pilot; ${estTokenNote}; `
      + 'no billed-token or currency figure is derived here',
    caveats: [
      'a prompt-structure difference is not a price: converting to money needs billed tokens from a provider usage report',
      'quality is unknown, so no routing decision in this report is justified on answer quality',
      'Arm B is a clean-room structure comparison (evals/pilot/armB.js), not the competitor running',
    ],
  }
}

const FORBIDDEN_FIELD = /usd|dollar|currency|priceper|cost_?\$|\$/i

/** Throw if a report contains a non-finite number or a currency-shaped value. Cheap, and worth it. */
export function assertNoFabricatedNumbers(value, path = 'report') {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${path}: non-finite number ${value}`)
  if (typeof value === 'number' && FORBIDDEN_FIELD.test(path)) throw new Error(`${path}: currency figure has no billed-token source`)
  if (Array.isArray(value)) value.forEach((item, i) => assertNoFabricatedNumbers(item, `${path}[${i}]`))
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN_FIELD.test(key) && (typeof item === 'number' || /^\$|usd|inr/i.test(String(item)))) {
        throw new Error(`${path}.${key}: currency figure has no billed-token source`)
      }
      assertNoFabricatedNumbers(item, `${path}.${key}`)
    }
  }
  return value
}

const pct = value => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'n/a')

/** Plain-text table for the CLI. Never prints a number the artifact did not measure. */
export function formatReport(report) {
  const lines = []
  lines.push(`router metrics — head ${report.headSha ?? 'unknown'} · ${report.n} paired cases · unit ${report.unit}`)
  if (report.dropped.length) lines.push(`  dropped (unpaired): ${report.dropped.join(', ')}`)
  const save = report.costSave
  const num = value => (Number.isFinite(value) ? value.toFixed(value % 1 ? 1 : 0) : 'n/a')
  lines.push(`  CostSave (${report.router} vs ${report.baseline}): ${pct(save.point)}  [CI ${pct(save.ci?.[0])} .. ${pct(save.ci?.[1])}]  (negative = ${report.router} costs more)`)
  const perCase = -save.absolutePerCase
  lines.push(`    mean ${report.router} ${num(save.routerMean)} vs mean ${report.baseline} ${num(save.baselineMean)} ${report.unit} per case; `
    + `${report.router} carries ${perCase >= 0 ? '+' : '-'}${num(Math.abs(perCase))} ${report.unit} per case`)
  lines.push(`  Gain@BestSingle: ${report.quality.status} — ${report.quality.requiredToResolve?.[0] ?? 'no comparable arm'}`)
  lines.push(`  Gap@Oracle:    ${report.quality.status === 'insufficient_data' ? 'not computable without scores' : 'see summariseRouting'}`)
  if (report.notRun.length) lines.push(`  arms never run: ${report.notRun.join(', ')}`)
  if (report.blockedReason) lines.push(`  blocked because: ${report.blockedReason}`)
  lines.push('  provenance: ' + report.provenance)
  for (const caveat of report.caveats) lines.push(`  ! ${caveat}`)
  return lines.join('\n')
}
