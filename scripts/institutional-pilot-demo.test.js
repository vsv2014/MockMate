import { describe, expect, it } from 'vitest'
import { runSyntheticInstitutionalPilot } from './institutional-pilot-demo.mjs'
import { runSyntheticPracticeDemo } from './partner-rehearsal-demo.mjs'

describe('institutional pilot CLI synthetic aggregate', () => {
  it('runs a consented five-member cohort through the local service with canonical fixture scores only', async () => {
    const output = await runSyntheticInstitutionalPilot()
    const canonical = runSyntheticPracticeDemo().report.rehearsal
    expect(output).toEqual({
      synthetic: true, purpose: 'practice-only', grading: expect.stringMatching(/handwritten fixture/),
      cohort: {
        cohortId: 'synthetic-cohort', suppressed: false, minimumCompletions: 5,
        optedInLearners: 5, completedLearners: 5, meanBeforeScore: canonical.comparison.beforeScore,
        meanAfterScore: canonical.comparison.afterScore, meanChangedScore: canonical.comparison.changedScore,
      },
    })
    const serialized = JSON.stringify(output)
    expect(serialized).not.toMatch(/synthetic-learner|rehearsal_synthetic_institution/)
    expect(serialized).not.toContain(canonical.initial)
    expect(serialized).not.toContain(canonical.revised)
  })
})
