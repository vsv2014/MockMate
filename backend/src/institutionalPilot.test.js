import { describe, expect, it, vi } from 'vitest'
import { runSyntheticPracticeDemo } from '../../scripts/partner-rehearsal-demo.mjs'
import { createLocalInstitutionalPilot } from './institutionalPilot.js'

const scenarioId = 'study-room-access'
const cohortId = 'cohort-2027'
const learners = ['learner-a', 'learner-b', 'learner-c', 'learner-d', 'learner-e']
const record = runSyntheticPracticeDemo().report.rehearsal
const fixtureFor = (accountId, rehearsalId) => ({ ownerId: accountId, record: { ...structuredClone(record), id: rehearsalId } })
function fixtures() {
  const readOwnedPractice = vi.fn(async ({ accountId, rehearsalId }) => fixtureFor(accountId, rehearsalId))
  const service = createLocalInstitutionalPilot({
    tenants: [
      { id: 'school-a', adminIds: ['admin-a'] },
      { id: 'school-b', adminIds: ['admin-b'] },
    ],
    readOwnedPractice,
  })
  for (const [tenant, admin, instructor] of [['school-a', 'admin-a', 'instructor-a'], ['school-b', 'admin-b', 'instructor-b']]) {
    service.createCohort(admin, tenant, { id: cohortId, scenarioId, rubricVersion: record.rubricVersion, instructorId: instructor })
  }
  return { service, readOwnedPractice }
}

function enroll(service, account, tenant = 'school-a', admin = 'admin-a') {
  service.invite(admin, tenant, cohortId, account)
  service.accept(account, tenant, cohortId, { shareAggregatePractice: true })
}

describe('repository-local institutional pilot (synthetic only)', () => {
  it('isolates identical cohort IDs across tenants and keeps roles server-owned', () => {
    const { service } = fixtures()
    expect(() => service.createCohort('instructor-a', 'school-a', { id: 'other', scenarioId, instructorId: 'instructor-a' })).toThrow(/not found/i)
    expect(() => service.invite('admin-a', 'school-b', cohortId, 'learner-a')).toThrow(/not found/i)
    expect(() => service.report('instructor-a', 'school-b', cohortId)).toThrow(/not found/i)
    expect(() => service.withdraw('learner-a', 'school-b', cohortId)).toThrow(/not found/i)
    expect(() => service.report('learner-a', 'school-a', cohortId)).toThrow(/not found/i)
    expect(() => service.audit('instructor-a', 'school-a')).toThrow(/not found/i)
    expect(service.listCohorts('instructor-a', 'school-a')).toHaveLength(1)
    expect(service.listCohorts('instructor-a', 'school-b')).toEqual([])
    expect(service.listCohorts('learner-a', 'school-a')).toEqual([])
    expect(() => service.invite('admin-a', 'school-a', cohortId, 'instructor-a')).toThrow(/role conflict/i)
  })

  it('requires invitation, affirmative learner sharing consent and a trusted owned rehearsal', async () => {
    const { service, readOwnedPractice } = fixtures()
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/not found/i)
    service.invite('admin-a', 'school-a', cohortId, 'learner-a')
    expect(service.listCohorts('learner-a', 'school-a')[0].enrollmentStatus).toBe('invited')
    expect(() => service.accept('learner-a', 'school-a', cohortId, { shareAggregatePractice: false })).toThrow(/consent/i)
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/not found/i)
    expect(readOwnedPractice).not.toHaveBeenCalled()
    service.accept('learner-a', 'school-a', cohortId, { shareAggregatePractice: true })
    readOwnedPractice.mockResolvedValueOnce(fixtureFor('learner-b', 'rehearsal_A'))
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/not found/i)
    readOwnedPractice.mockResolvedValueOnce(fixtureFor('learner-a', 'rehearsal_B'))
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/not found/i)
    const forged = fixtureFor('learner-a', 'rehearsal_A')
    forged.record.comparison.afterScore = 100
    readOwnedPractice.mockResolvedValueOnce(forged)
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/comparison/i)
    const before = service.exportMyData('learner-a')
    expect(before.enrollments[0].completion).toBeNull()
    const result = await service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')
    expect(result).toEqual({ rehearsalId: 'rehearsal_A', beforeScore: record.comparison.beforeScore, afterScore: record.comparison.afterScore, changedScore: record.comparison.changedScore })
    expect(readOwnedPractice).toHaveBeenLastCalledWith({ accountId: 'learner-a', rehearsalId: 'rehearsal_A' })
    expect(await service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).toEqual(result)
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_B')).rejects.toThrow(/already/i)
    expect(service.exportMyData('learner-a').enrollments[0].completion).toEqual(result)
  })

  it('suppresses small cohorts, reports only aggregate scores, and excludes other tenants', async () => {
    const { service } = fixtures()
    for (const [index, account] of learners.entries()) {
      enroll(service, account)
      await service.recordCompletion(account, 'school-a', cohortId, 'rehearsal_' + index)
      if (index < 4) expect(service.report('admin-a', 'school-a', cohortId)).toEqual({ cohortId, suppressed: true, minimumCompletions: 5 })
    }
    enroll(service, 'learner-a', 'school-b', 'admin-b')
    expect(service.report('admin-b', 'school-b', cohortId).suppressed).toBe(true)
    const aggregate = service.report('instructor-a', 'school-a', cohortId)
    expect(aggregate).toEqual({
      cohortId, suppressed: false, minimumCompletions: 5,
      optedInLearners: 5, completedLearners: 5,
      meanBeforeScore: record.comparison.beforeScore, meanAfterScore: record.comparison.afterScore,
      meanChangedScore: record.comparison.changedScore,
    })
    const encoded = JSON.stringify(aggregate)
    expect(encoded).not.toContain('learner-')
    expect(encoded).not.toContain('rehearsal_')
    expect(encoded).not.toContain(record.initial)
    expect(service.exportMyData('learner-b').enrollments.map(x => x.tenantId)).toEqual(['school-a'])
    aggregate.meanAfterScore = 999
    expect(service.report('admin-a', 'school-a', cohortId).meanAfterScore).toBe(record.comparison.afterScore)
  })

  it('withdraws and erases own contributions, exports only own rows, and records content-free audit', async () => {
    const { service } = fixtures()
    for (const account of learners) {
      enroll(service, account)
      await service.recordCompletion(account, 'school-a', cohortId, 'rehearsal_' + account)
    }
    enroll(service, 'learner-a', 'school-b', 'admin-b')
    expect(service.exportMyData('learner-a').enrollments).toHaveLength(2)
    service.withdraw('learner-a', 'school-a', cohortId)
    expect(service.report('admin-a', 'school-a', cohortId).suppressed).toBe(true)
    expect(service.exportMyData('learner-a').enrollments).toHaveLength(1)
    expect(service.eraseMyData('learner-a')).toEqual({ removedEnrollments: 1 })
    expect(service.eraseMyData('learner-a')).toEqual({ removedEnrollments: 0 })
    expect(service.exportMyData('learner-a').enrollments).toEqual([])
    expect(service.exportMyData('learner-b').enrollments).toHaveLength(1)
    expect(() => service.removeEnrollment('admin-b', 'school-a', cohortId, 'learner-b')).toThrow(/not found/i)
    service.removeEnrollment('admin-a', 'school-a', cohortId, 'learner-b')
    expect(service.exportMyData('learner-b').enrollments).toEqual([])
    const audit = service.audit('admin-a', 'school-a')
    const encoded = JSON.stringify(audit)
    expect(audit.events.map(x => x.action)).toContain('withdraw')
    expect(audit.events.map(x => x.action)).toContain('remove_enrollment')
    expect(encoded).not.toContain('learner-')
    expect(encoded).not.toContain('rehearsal_')
    expect(encoded).not.toContain(record.initial)
    expect(service.audit('admin-b', 'school-b').events.some(x => x.action === 'erase')).toBe(true)
  })

  it('fences pending reads across withdrawal/re-enrollment and simultaneous submissions', async () => {
    const { service, readOwnedPractice } = fixtures()
    enroll(service, 'learner-a')
    let release
    readOwnedPractice.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    const pending = service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')
    service.withdraw('learner-a', 'school-a', cohortId)
    enroll(service, 'learner-a')
    release(fixtureFor('learner-a', 'rehearsal_A'))
    await expect(pending).rejects.toThrow(/not found/i)
    expect(service.exportMyData('learner-a').enrollments[0].completion).toBeNull()
    const results = await Promise.allSettled([
      service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A'),
      service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_B'),
    ])
    expect(results.map(x => x.status)).toEqual(['fulfilled', 'rejected'])
    expect(service.exportMyData('learner-a').enrollments[0].completion.rehearsalId).toBe('rehearsal_A')
  })

  it('rejects incomplete, wrong-rubric or scenario records and unknown cohorts', async () => {
    const { service, readOwnedPractice } = fixtures()
    enroll(service, 'learner-a')
    const incomplete = fixtureFor('learner-a', 'rehearsal_A')
    incomplete.record.phase = 'evaluate'
    incomplete.record.comparison = null
    readOwnedPractice.mockResolvedValueOnce(incomplete)
    await expect(service.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')).rejects.toThrow(/complete/i)
    service.createCohort('admin-a', 'school-a', { id: 'legacy', scenarioId, rubricVersion: '1.0.0', instructorId: 'instructor-a' })
    service.invite('admin-a', 'school-a', 'legacy', 'learner-a')
    service.accept('learner-a', 'school-a', 'legacy', { shareAggregatePractice: true })
    await expect(service.recordCompletion('learner-a', 'school-a', 'legacy', 'rehearsal_A')).rejects.toThrow(/rubric mismatch/i)
    service.createCohort('admin-a', 'school-a', { id: 'different', scenarioId: 'equipment-loans', instructorId: 'instructor-a' })
    service.invite('admin-a', 'school-a', 'different', 'learner-a')
    service.accept('learner-a', 'school-a', 'different', { shareAggregatePractice: true })
    await expect(service.recordCompletion('learner-a', 'school-a', 'different', 'rehearsal_A')).rejects.toThrow(/scenario/i)
    expect(() => service.createCohort('admin-a', 'school-a', { id: 'other', scenarioId: 'unknown', instructorId: 'instructor-a' })).toThrow(/scenario/i)
    expect(() => service.audit('admin-a', 'school-b')).toThrow(/not found/i)
    expect(() => service.report('admin-a', 'school-a', 'unknown')).toThrow(/not found/i)
  })
})
