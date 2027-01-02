/**
 * Offline router-quality metrics for MockMate's model routing.
 *
 * Definitions follow LLMRouterBench (arXiv:2601.07206), the 29-LLM / 5.6M-decision study that found
 * learned and commercial routers routinely failing to beat a *static* "Best Single" baseline. Three
 * numbers, all paired per case so the comparison never confuses a hard question with a bad route:
 *
 *   Gain@BestSingle  router mean − best fixed model mean. Negative means the routing costs quality.
 *   Gap@Oracle       per-case best-arm mean − router mean. The headroom a perfect router would need.
 *   CostSave         1 − router cost / baseline cost in whatever unit was recorded. Negative = pricier.
 *
 * Why this exists in the repo rather than in a notebook: `evals/pilot/run.mjs` declares arms C/D/G as
 * `not_run` and tells a future human to "measure Gain@BestSingle and CostSave" — but until now nothing
 * defined those terms, so a live run with an authorized budget would have produced scores and no
 * verdict. This module is pure arithmetic over a recorded matrix: no network, no keys, no provider
 * calls, no environment reads.
 *
 * Placement note: §7 P2-3 of the assessment named `evals/models/benchmark.mjs` as the home for these
 * metrics. They live here instead, because that harness measures latency and throughput streams while
 * these score an arm×case matrix; `evals/models/benchmark.mjs` should import this module when a live
 * arm actually produces the matrix, rather than the definitions being written twice.
 *
 * Honesty rules baked into the API, because this repo's failure mode is confident numbers:
 *   - an arm with no data returns `null` with a `reason`; it never returns 0 (0 reads like a loss),
 *   - cases an arm skipped are dropped and named in `dropped`, never imputed,
 *   - cost and quality are reported separately: cheaper-and-worse is not a win,
 *   - CIs come from a seeded paired bootstrap, so a report is reproducible from its inputs.
 */

const DEFAULT_SAMPLES = 2000
const DEFAULT_SEED = 20270101
const CI_LO = 0.025
const CI_HI = 0.975

/** Deterministic PRNG (mulberry32) so a bootstrap CI can be re-derived from a commit + inputs. */
function rng(seed) {
  let state = (seed >>> 0) || 1
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const mean = values => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null)

const finite = value => typeof value === 'number' && Number.isFinite(value)

/** Rows where a given arm has a usable number in `field`. */
function scoredRows(rows, armId, field = 'quality') {
  return rows.filter(row => finite(row?.[field]?.[armId]))
}

/** Mean of one arm over the cases it actually answered. */
export function armStats(rows, armId, field = 'quality') {
  const scored = scoredRows(rows, armId, field)
  return {
    armId,
    field,
    n: scored.length,
    mean: mean(scored.map(row => row[field][armId])),
    missing: rows.filter(row => !finite(row?.[field]?.[armId])).map(row => row.caseId),
  }
}

/**
 * The static baseline: pick the one arm with the best mean quality over the whole set, then use it
 * for every case. This is the comparison a router must survive before routing is justified at all.
 */
export function bestSingleArm(rows, candidates = [], field = 'quality') {
  let winner = { armId: null, mean: null, n: 0 }
  for (const armId of candidates) {
    const stats = armStats(rows, armId, field)
    if (stats.n && (winner.mean === null || stats.mean > winner.mean)) winner = { armId, mean: stats.mean, n: stats.n }
  }
  return winner
}

/** Per-case paired bootstrap of a statistic over rows. Returns the resample distribution. */
export function pairedBootstrap(rows, statistic, { samples = DEFAULT_SAMPLES, seed = DEFAULT_SEED } = {}) {
  if (!rows.length) return []
  const random = rng(seed)
  const out = new Array(samples)
  for (let i = 0; i < samples; i++) {
    const resample = new Array(rows.length)
    for (let j = 0; j < rows.length; j++) resample[j] = rows[Math.floor(random() * rows.length)]
    out[i] = statistic(resample)
  }
  return out
}

function percentile(values, q) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.min(sorted.length - 1, lo + 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

/** 95% paired-bootstrap interval around a point estimate, guarding the ordering of the bounds. */
function withCi(rows, statistic, point, options) {
  if (!Number.isFinite(point)) return [null, null]
  if (rows.length < 2) return [point, point]
  const dist = pairedBootstrap(rows, statistic, options)
  const lo = percentile(dist, CI_LO)
  const hi = percentile(dist, CI_HI)
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [point, point]
  return [Math.min(lo, hi), Math.max(lo, hi)]
}

function pairedDeltas(rows, router, baseline, field) {
  const usable = scoredRows(rows, router, field).filter(row => finite(row[field]?.[baseline]))
  const dropped = rows.filter(row => !usable.includes(row)).map(row => row.caseId)
  return { usable, dropped, deltas: usable.map(row => row[field][router] - row[field][baseline]) }
}

/**
 * Gain@BestSingle. Point estimate plus a 95% paired bootstrap interval; the interval crossing zero is
 * the whole question, so a "gain" whose CI includes 0 is not a gain.
 */
export function gainAtBestSingle(rows, { router, baseline, samples = DEFAULT_SAMPLES, seed = DEFAULT_SEED } = {}) {
  const { usable, dropped, deltas } = pairedDeltas(rows, router, baseline, 'quality')
  const point = mean(deltas)
  const ci = withCi(usable, sample => mean(sample.map(row => row.quality[router] - row.quality[baseline])), point, { samples, seed })
  return {
    metric: 'Gain@BestSingle',
    router,
    baseline,
    point,
    ci,
    n: usable.length,
    dropped,
    // A CI containing 0 means the sample cannot yet tell the two arms apart.
    significant: point === null ? null : ci[0] > 0 || ci[1] < 0,
    reason: point === null ? `no quality data for both arms (${router} vs ${baseline})` : undefined,
  }
}

/**
 * Gap@Oracle: mean over cases of (best available arm for that case − router). This is the ceiling the
 * router is missing, and it is computed over the cases where the router itself has a score.
 */
export function gapAtOracle(rows, { router, candidates = [], samples = DEFAULT_SAMPLES, seed = DEFAULT_SEED } = {}) {
  const arms = [...new Set([router, ...candidates])]
  const usable = scoredRows(rows, router, 'quality').filter(row =>
    arms.some(arm => arm !== router && finite(row.quality?.[arm])))
  const oracleValues = usable.map(row => Math.max(...arms
    .map(arm => row.quality?.[arm])
    .filter(finite)))
  const routerValues = usable.map(row => row.quality[router])
  const oracleMean = mean(oracleValues)
  const routerMean = mean(routerValues)
  const point = oracleMean === null || routerMean === null ? null : Math.max(0, oracleMean - routerMean)
  const ci = withCi(usable, sample => {
    const best = mean(sample.map(row => Math.max(...arms.map(arm => row.quality?.[arm]).filter(finite))))
    const ours = mean(sample.map(row => row.quality[router]))
    return best === null || ours === null ? null : Math.max(0, best - ours)
  }, point, { samples, seed })
  return { metric: 'Gap@Oracle', router, oracleMean, routerMean, point, ci, n: usable.length,
    dropped: rows.filter(row => !usable.includes(row)).map(row => row.caseId),
    reason: point === null ? `no comparable arms for ${router}` : undefined }
}

/**
 * CostSave versus a baseline arm, in the unit the caller recorded. Reported next to (never instead of)
 * the quality verdict, and always labelled — chars, est tokens and billed tokens are different things.
 */
export function costSave(rows, { router, baseline, unit = 'cost', samples = DEFAULT_SAMPLES, seed = DEFAULT_SEED } = {}) {
  const { usable, dropped, deltas } = pairedDeltas(rows, router, baseline, 'cost')
  const routerMean = mean(usable.map(row => row.cost[router]))
  const baselineMean = mean(usable.map(row => row.cost[baseline]))
  if (!usable.length || !Number.isFinite(baselineMean) || baselineMean === 0) {
    return { metric: 'CostSave', router, baseline, unit, point: null, routerMean: null, baselineMean: null,
      n: usable.length, dropped, reason: `no cost data for the comparison arm (${baseline})` }
  }
  const point = 1 - routerMean / baselineMean
  const ci = withCi(usable, sample => {
    const a = mean(sample.map(row => row.cost[router]))
    const b = mean(sample.map(row => row.cost[baseline]))
    return a === null || b === null || b === 0 ? null : 1 - a / b
  }, point, { samples, seed })
  return {
    metric: 'CostSave',
    router,
    baseline,
    unit,
    point,
    ci,
    routerMean,
    baselineMean,
    // Per-case saving is the paired mean delta, so a case mix cannot fake it.
    absolutePerCase: mean(deltas.map(delta => -delta)),
    n: usable.length,
    dropped,
  }
}

/**
 * The verdict object a report or PR body would quote. Quality and cost are separate fields on purpose:
 * the interesting case in the published literature is a router that saves money and loses quality,
 * which is a product decision, not a win.
 */
export function summariseRouting(rows, { router, candidates = [], baseline, unit = 'cost', samples = DEFAULT_SAMPLES, seed = DEFAULT_SEED } = {}) {
  const qualityArms = candidates.filter(arm => arm !== router && armStats(rows, arm, 'quality').n > 0)
  const missing = candidates.filter(arm => arm !== router && armStats(rows, arm, 'quality').n === 0)
  if (!armStats(rows, router, 'quality').n || !qualityArms.length) {
    return {
      status: 'insufficient_data',
      router,
      n: 0,
      missing,
      baseline: null,
      gainAtBestSingle: null,
      gapAtOracle: null,
      costSave: null,
      qualityVerdict: 'not measurable from this artifact',
      costVerdict: 'not measurable from this artifact',
      // Say what would have to exist, so a null is never mistaken for a zero.
      requiredToResolve: missing.length
        ? [`quality scores for: ${missing.join(', ')} (live arms need an authorized key budget)`]
        : [`quality scores for ${router}`],
    }
  }
  const chosen = baseline && qualityArms.includes(baseline) ? baseline : bestSingleArm(rows, qualityArms, 'quality').armId
  const gain = gainAtBestSingle(rows, { router, baseline: chosen, samples, seed })
  const gap = gapAtOracle(rows, { router, candidates: qualityArms, samples, seed })
  const save = costSave(rows, { router, baseline: chosen, unit, samples, seed })
  // Direction and significance are always stated together. "Loses" is only available when the
  // bootstrap interval excludes 0; on a small sample the correct sentence is "not shown to beat",
  // because a router that merely got unlucky is not evidence that routing is worthless either.
  const direction = gain.point > 0 ? `better than ${chosen} by ${gain.point.toFixed(4)}` : `worse than ${chosen} by ${Math.abs(gain.point).toFixed(4)}`
  const qualityVerdict = gain.significant
    ? `${gain.point > 0 ? 'beats' : 'loses to'} the best single model (${direction})`
    : `not shown to beat the best single model (${direction}, CI crosses 0)`
  const costVerdict = save.point === null
    ? 'no cost comparison'
    : (save.point > 0 ? `cheaper than ${chosen} by ${(save.point * 100).toFixed(1)}%` : `costlier than ${chosen}`)
  return {
    status: 'measured',
    router,
    baseline: chosen,
    candidates: qualityArms,
    n: gain.n,
    missing,
    gainAtBestSingle: gain,
    gapAtOracle: gap,
    costSave: save,
    qualityVerdict,
    costVerdict,
    verdict: `router ${qualityVerdict} against ${chosen}; ${costVerdict}`,
    caveats: [
      'quality scores must come from one fixed judge on identical inputs; a second judge is needed before any claim is published (MT-Bench position/verbosity bias)',
      `cost is in "${unit}" — only billed-token figures are a price claim`,
      'a CI that crosses zero is an inconclusive sample, not a tie to report as a win',
    ],
  }
}
