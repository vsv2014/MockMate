// Adapter from an evals/pilot artifact to the router metrics, with an anti-fabrication guard.
//
// The pilot already measures one thing offline that a routing claim needs: the input bytes production
// assembles per case (Arm A) versus a leaner single-lane structure (Arm B). It does NOT measure answer
// quality — with no keys and no judge, quality is simply unknown. This module turns the first half into
// CostSave and reports the second half as `insufficient_data`, and its tests exist mainly to prove it
// cannot leak a number it does not have: no dollar figure, no quality score, no imputed arm.

import { describe, it, expect } from 'vitest'
import { rowsFromPilot, pilotCostReport, assertNoFabricatedNumbers } from './fromPilot.js'

// A miniature artifact in the exact shape evals/pilot/run.mjs emits (the real one lives in out/, which
// is git-ignored, so the test carries its fixture inline rather than reading an untracked file).
const artifact = {
  headSha: 'deadbeef',
  deterministic: {
    promptBytes: [
      { id: 'a1', arm: 'A', domain: 'algorithms', totalChars: 5000, estInputTokens: 1250, armB_totalChars: 3000, armB_estInputTokens: 750 },
      { id: 'a2', arm: 'A', domain: 'system_design', totalChars: 4000, estInputTokens: 1000, armB_totalChars: 2000, armB_estInputTokens: 500 },
      // No Arm B counterpart: must be dropped from the paired comparison, never imputed.
      { id: 'a3', arm: 'A', gate: 'prompt_contract_source', chars: 72432 },
    ],
  },
  arms: {
    A_current_baseline: { status: 'measured' },
    B_competitor_principles: { status: 'measured_structure_only' },
    C_strong_single_model: { status: 'not_run', precondition: 'authorized key + MOCKMATE_RUN_LLM_EVALS=1' },
  },
  liveArmsBlocked: { reason: 'no credentials', requiredToComplete: ['A/B/C answer quality with a fixed judge'] },
}

describe('rowsFromPilot', () => {
  it('pairs the arms per case and names the rows it could not pair', () => {
    const { rows, dropped } = rowsFromPilot(artifact, { unit: 'prompt_chars' })
    expect(rows.map(r => r.caseId)).toEqual(['a1', 'a2'])
    expect(dropped).toEqual(['a3'])
    expect(rows[0].cost).toEqual({ A: 5000, B: 3000 })
  })

  it('switches unit without changing which cases qualify', () => {
    const { rows } = rowsFromPilot(artifact, { unit: 'est_input_tokens' })
    expect(rows[0].cost).toEqual({ A: 1250, B: 750 })
  })

  it('rejects an artifact that is not a pilot report instead of guessing', () => {
    expect(() => rowsFromPilot({})).toThrow(/promptBytes/)
    expect(() => rowsFromPilot({ deterministic: { promptBytes: [{ id: 'x' }] } })).toThrow(/no paired/)
  })
})

describe('pilotCostReport', () => {
  const report = pilotCostReport(artifact, { unit: 'prompt_chars' })

  it('computes the measured cost difference in the unit it was given', () => {
    // A mean 4500 vs B mean 2500 -> A costs 80% more input; the saving runs the other way.
    expect(report.costSave.n).toBe(2)
    expect(report.costSave.routerMean).toBeCloseTo(4500, 6)
    expect(report.costSave.baselineMean).toBeCloseTo(2500, 6)
    expect(report.costSave.point).toBeCloseTo(1 - 4500 / 2500, 8)
    expect(report.costSave.unit).toBe('prompt_chars')
    expect(report.costSave.absolutePerCase).toBeCloseTo(-2000, 6)
  })

  it('declares quality unmeasurable and repeats why, rather than returning a placeholder score', () => {
    expect(report.quality.status).toBe('insufficient_data')
    expect(report.quality.gainAtBestSingle).toBeNull()
    expect(report.quality.requiredToResolve.join(' ')).toMatch(/judge/)
    expect(report.blockedReason).toBe('no credentials')
  })

  it('carries the artifact identity so a quoted number can be traced to a commit', () => {
    expect(report.headSha).toBe('deadbeef')
    expect(report.provenance).toMatch(/chars\/4|prompt_chars/)
  })

  it('refuses to produce a dollar figure from a structure measurement', () => {
    assertNoFabricatedNumbers(report)
    const serialised = JSON.stringify(report)
    expect(serialised).not.toMatch(/"usd"|"\$|dollars|\/1M|pricePer/i)
    expect(serialised).not.toMatch(/"quality":\s*0[,.]/)
    // The arms that were never run stay named as never run.
    expect(report.notRun.join(',')).toBe('C')
  })
})
