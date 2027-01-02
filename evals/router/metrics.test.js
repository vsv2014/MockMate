// Offline router-quality metrics: definitions from LLMRouterBench (arXiv:2601.07206).
//
// WHY THIS FILE EXISTS. docs/AI_COMPETITIVE_ASSESSMENT_2027-01-01.md §6 row 3 (Routing / lanes /
// fallback) closes with "No falsifiable router metric yet" and P2-3 asks for exactly these three
// metrics: the repo asserts routing *decisions* (`pickTier` / `pickPlaybook` are unit-tested) but has
// never measured whether the router beats the one baseline that matters — "fix one model for
// everything". Published results say routers including commercial ones usually lose that comparison,
// so the honest default assumption is that ours does too until shown otherwise. The blocker was not
// keys: arms C/D/G in evals/pilot were declared `not_run` with a note telling a future human to
// "measure Gain@BestSingle", and nothing defined what that meant. This module defines them, so an
// authorized live run produces a verdict instead of a pile of scores.
//
// Zero provider calls. Everything here is arithmetic over a recorded score matrix.

import { describe, it, expect } from 'vitest'
import {
  armStats,
  bestSingleArm,
  gainAtBestSingle,
  gapAtOracle,
  costSave,
  pairedBootstrap,
  summariseRouting,
} from './metrics.js'

// A tiny hand-checkable matrix. quality = 0..1 grader score, cost = billed input tokens.
// `router` is the arm under test; `strong` is the best fixed single model.
const rows = [
  { caseId: 'a', quality: { router: 0.90, cheap: 0.60, strong: 0.85 }, cost: { router: 900, cheap: 200, strong: 1200 } },
  { caseId: 'b', quality: { router: 0.40, cheap: 0.35, strong: 0.80 }, cost: { router: 1100, cheap: 250, strong: 1300 } },
  { caseId: 'c', quality: { router: 0.75, cheap: 0.70, strong: 0.72 }, cost: { router: 800, cheap: 180, strong: 1000 } },
  { caseId: 'd', quality: { router: 0.95, cheap: 0.20, strong: 0.95 }, cost: { router: 1000, cheap: 220, strong: 1100 } },
]

const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length

describe('armStats', () => {
  it('averages only cases where the arm answered, and reports what it dropped', () => {
    const withHole = [...rows, { caseId: 'e', quality: { router: null, cheap: 0.5, strong: 0.9 }, cost: { router: null, cheap: 210, strong: 1200 } }]
    const stats = armStats(withHole, 'router')
    expect(stats.n).toBe(4)
    expect(stats.missing).toEqual(['e'])
    // A missing arm must never be scored as zero — that would manufacture a loss.
    expect(stats.mean).toBeCloseTo(mean([0.9, 0.4, 0.75, 0.95]), 10)
  })

  it('returns n=0 and a null mean instead of NaN when an arm has no data at all', () => {
    const stats = armStats(rows, 'unrun-arm')
    expect(stats.n).toBe(0)
    expect(stats.mean).toBeNull()
  })
})

describe('bestSingleArm', () => {
  it('picks the strongest *fixed* arm by mean quality over the whole set', () => {
    const best = bestSingleArm(rows, ['cheap', 'strong'])
    expect(best.armId).toBe('strong')
    expect(best.mean).toBeCloseTo(mean([0.85, 0.8, 0.72, 0.95]), 10)
  })

  it('reports nothing when no candidate arm has scores', () => {
    expect(bestSingleArm(rows, ['unrun-arm']).armId).toBeNull()
  })
})

describe('gainAtBestSingle', () => {
  it('is the per-case paired mean delta against the static best single', () => {
    const gain = gainAtBestSingle(rows, { router: 'router', baseline: 'strong' })
    // Hand check, per case: (0.90-0.85) + (0.40-0.80) + (0.75-0.72) + (0.95-0.95)
    //                  =          0.05 +        -0.40 +          0.03 +          0.00 = -0.32
    expect(gain.point).toBeCloseTo(-0.32 / 4, 10)
    expect(gain.n).toBe(4)
    expect(gain.point).toBeLessThan(0)
  })

  it('is exactly zero when the router simply is the best single model', () => {
    const gain = gainAtBestSingle(rows, { router: 'strong', baseline: 'strong' })
    expect(gain.point).toBe(0)
    expect(gain.ci).toEqual([0, 0])
  })

  it('only compares cases both arms answered, and names the ones it dropped', () => {
    const partial = [...rows, { caseId: 'f', quality: { router: 0.8, strong: null }, cost: { router: 900, strong: null } }]
    const gain = gainAtBestSingle(partial, { router: 'router', baseline: 'strong' })
    expect(gain.n).toBe(4)
    expect(gain.dropped).toEqual(['f'])
  })
})

describe('gapAtOracle', () => {
  it('measures the distance to the per-case best arm, never a negative headroom', () => {
    const gap = gapAtOracle(rows, { router: 'router', candidates: ['router', 'cheap', 'strong'] })
    // Per-case oracle: a 0.90, b 0.80, c 0.75, d 0.95 -> oracle mean 0.85 minus router mean 0.75.
    expect(gap.oracleMean).toBeCloseTo(0.85, 10)
    expect(gap.routerMean).toBeCloseTo(0.75, 10)
    expect(gap.point).toBeCloseTo(0.1, 10)
    expect(gap.point).toBeGreaterThanOrEqual(0)
  })

  it('is zero when the router already picks the oracle arm on every case', () => {
    const perfect = rows.map(r => ({ ...r, quality: { ...r.quality, router: Math.max(r.quality.cheap, r.quality.strong) } }))
    expect(gapAtOracle(perfect, { router: 'router', candidates: ['router', 'cheap', 'strong'] }).point).toBe(0)
  })
})

describe('costSave', () => {
  it('is the relative cost of the router versus the baseline, in the unit it was fed', () => {
    const save = costSave(rows, { router: 'router', baseline: 'strong', unit: 'input_tokens' })
    // router mean 950 vs strong mean 1150 -> 1 - 950/1150.
    expect(save.routerMean).toBeCloseTo(950, 10)
    expect(save.baselineMean).toBeCloseTo(1150, 10)
    expect(save.point).toBeCloseTo(1 - 950 / 1150, 10)
    expect(save.unit).toBe('input_tokens')
    expect(save.absolutePerCase).toBeCloseTo(200, 10)
  })

  it('is negative when the router is the more expensive arm', () => {
    const flipped = rows.map(r => ({ ...r, cost: { ...r.cost, router: r.cost.strong + 500 } }))
    expect(costSave(flipped, { router: 'router', baseline: 'strong' }).point).toBeLessThan(0)
  })

  it('refuses to divide by a missing baseline', () => {
    const save = costSave(rows, { router: 'router', baseline: 'unrun-arm' })
    expect(save.point).toBeNull()
    expect(save.reason).toMatch(/no cost data/)
  })
})

describe('pairedBootstrap', () => {
  it('is reproducible for a fixed seed and resamples cases as pairs', () => {
    const stat = sample => mean(sample.map(r => r.quality.router - r.quality.strong))
    const a = pairedBootstrap(rows, stat, { samples: 300, seed: 7 })
    const b = pairedBootstrap(rows, stat, { samples: 300, seed: 7 })
    expect(a).toEqual(b)
    expect(a.length).toBe(300)
    const c = pairedBootstrap(rows, stat, { samples: 300, seed: 8 })
    expect(c).not.toEqual(a)
  })

  it('brackets the point estimate it is asked to bound', () => {
    const gain = gainAtBestSingle(rows, { router: 'router', baseline: 'strong', samples: 500, seed: 11 })
    expect(gain.ci[0]).toBeLessThanOrEqual(gain.point + 1e-12)
    expect(gain.ci[1]).toBeGreaterThanOrEqual(gain.point - 1e-12)
    expect(gain.ci[0]).toBeLessThanOrEqual(gain.ci[1])
  })

  it('degrades to the point estimate on a single case instead of producing NaN', () => {
    const gain = gainAtBestSingle([rows[0]], { router: 'router', baseline: 'strong' })
    expect(Number.isFinite(gain.ci[0])).toBe(true)
    expect(gain.ci[0]).toBe(gain.point)
    expect(gain.ci[1]).toBe(gain.point)
  })
})

describe('summariseRouting', () => {
  it('states the verdict in the direction the data supports', () => {
    const report = summariseRouting(rows, { router: 'router', candidates: ['cheap', 'strong'], unit: 'input_tokens' })
    expect(report.baseline).toBe('strong')
    expect(report.gainAtBestSingle.point).toBeLessThan(0)
    expect(report.n).toBe(4)
    // Four cases cannot license the word "loses": the interval still crosses zero.
    expect(report.qualityVerdict).toContain('not shown to beat')
    expect(report.qualityVerdict).toContain('worse than strong')
    expect(report.verdict).toContain('cheaper than strong')

    // A sample that really does separate the arms is allowed to say it lost — this is the sentence
    // the routing work has to survive, and it is the one published router benchmarks keep finding.
    const many = Array.from({ length: 60 }, (_, i) => {
      const strong = 0.7 + (i % 7) * 0.02
      return { caseId: `c${i}`, quality: { router: strong - 0.08, cheap: 0.3, strong }, cost: { router: 1000, cheap: 200, strong: 1200 } }
    })
    const lost = summariseRouting(many, { router: 'router', candidates: ['cheap', 'strong'], unit: 'input_tokens' })
    expect(lost.gainAtBestSingle.significant).toBe(true)
    expect(lost.qualityVerdict).toContain('loses to the best single model')
    expect(lost.gapAtOracle.point).toBeGreaterThan(0)
  })

  it('reports insufficient_data rather than inventing a comparison when an arm was never run', () => {
    const report = summariseRouting(rows, { router: 'router', candidates: ['C_strong_single_model'], unit: 'input_tokens' })
    expect(report.status).toBe('insufficient_data')
    expect(report.gainAtBestSingle).toBeNull()
    // The reason must name the missing arm, so a reader cannot mistake null for zero.
    expect(report.missing.join(',')).toContain('C_strong_single_model')
  })

  it('keeps quality and cost verdicts separate, because a cheaper router that loses quality is not a win', () => {
    const report = summariseRouting(rows, { router: 'router', candidates: ['cheap', 'strong'], unit: 'input_tokens' })
    expect(report.costSave.baseline).toBe('strong')
    expect(report.qualityVerdict).not.toBe(report.costVerdict)
    expect(report.caveats.join(' ')).toMatch(/token/i)
  })
})
