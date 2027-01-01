// Local demonstration only: synthetic identifiers and handcrafted rehearsal
// grades. No partner access, real cohort data, candidate identity or provider.
// The report is a privacy-minimized practice aggregate, not hiring evidence.
import { fileURLToPath } from 'node:url'
import { createLocalInstitutionalPilot } from '../backend/src/institutionalPilot.js'
import { runSyntheticPracticeDemo } from './partner-rehearsal-demo.mjs'

export async function runSyntheticInstitutionalPilot() {
  const demo = runSyntheticPracticeDemo()
  const record = demo.report.rehearsal
  const rehearsals = new Map()
  const pilot = createLocalInstitutionalPilot({
    tenants: [{ id: 'synthetic-institution', adminIds: ['synthetic-admin'] }],
    readOwnedPractice: async ({ accountId, rehearsalId }) => {
      const owned = rehearsals.get(accountId)
      return owned?.record.id === rehearsalId ? owned : null
    },
  })
  const tenantId = 'synthetic-institution'
  const cohortId = 'synthetic-cohort'
  pilot.createCohort('synthetic-admin', tenantId, {
    id: cohortId, scenarioId: record.scenarioId, rubricVersion: record.rubricVersion,
    instructorId: 'synthetic-instructor',
  })
  for (let i = 0; i < 5; i++) {
    const accountId = 'synthetic-learner-' + i
    const rehearsalId = 'rehearsal_synthetic_institution_' + i
    rehearsals.set(accountId, { ownerId: accountId, record: { ...record, id: rehearsalId } })
    pilot.invite('synthetic-admin', tenantId, cohortId, accountId)
    pilot.accept(accountId, tenantId, cohortId, { shareAggregatePractice: true })
    await pilot.recordCompletion(accountId, tenantId, cohortId, rehearsalId)
  }
  return {
    synthetic: true,
    purpose: 'practice-only',
    grading: demo.grading,
    cohort: pilot.report('synthetic-instructor', tenantId, cohortId),
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(JSON.stringify(await runSyntheticInstitutionalPilot(), null, 2))
}
