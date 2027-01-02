import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createPartnerStoreFile } from './partnerStore.js'
import { createDurableInstitutionalPilot } from './institutionalDurable.js'
import { runSyntheticPracticeDemo } from '../../scripts/partner-rehearsal-demo.mjs'

const dirs = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const scenarioId = 'study-room-access'
const cohortId = 'cohort-2027'
const tenants = [{ id: 'school-a', adminIds: ['admin-a'] }]
const record = runSyntheticPracticeDemo().report.rehearsal
const fixtureFor = (accountId, rehearsalId) => ({ ownerId: accountId, record: { ...structuredClone(record), id: rehearsalId } })

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-inst-'))
  dirs.push(dir)
  const store = createPartnerStoreFile(dir)
  const readOwnedPractice = vi.fn(async ({ accountId, rehearsalId }) => fixtureFor(accountId, rehearsalId))
  const pilot = createDurableInstitutionalPilot({ tenants, store, readOwnedPractice })
  return { dir, store, readOwnedPractice, pilot }
}

async function enroll(pilot, account) {
  await pilot.invite('admin-a', 'school-a', cohortId, account)
  await pilot.accept(account, 'school-a', cohortId, { shareAggregatePractice: true })
}

describe('durable institutional pilot', () => {
  it('persists cohorts, enrollments, completions and audit across restarts', async () => {
    const { dir, store, pilot } = rig()
    await pilot.createCohort('admin-a', 'school-a', {
      id: cohortId, scenarioId, rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
    })
    for (const learner of ['learner-a', 'learner-b', 'learner-c', 'learner-d', 'learner-e']) {
      await enroll(pilot, learner)
      await pilot.recordCompletion(learner, 'school-a', cohortId, `rehearsal_${learner}`)
    }
    expect((await pilot.report('instructor-a', 'school-a', cohortId)).suppressed).toBe(false)
    await store.close()

    // Restart: brand-new store + pilot over the same directory.
    const store2 = createPartnerStoreFile(dir)
    const readOwnedPractice = vi.fn(async ({ accountId, rehearsalId }) => fixtureFor(accountId, rehearsalId))
    const pilot2 = createDurableInstitutionalPilot({ tenants, store: store2, readOwnedPractice })
    const report = await pilot2.report('admin-a', 'school-a', cohortId)
    expect(report).toMatchObject({
      suppressed: false, completedLearners: 5,
      meanAfterScore: record.comparison.afterScore,
    })
    expect((await pilot2.exportMyData('learner-c')).enrollments[0].completion.rehearsalId)
      .toBe('rehearsal_learner-c')
    expect(await pilot2.tenantsFor('learner-d')).toEqual(['school-a'])
    const audit = await pilot2.audit('admin-a', 'school-a')
    expect(audit.events.map(row => row.action)).toContain('record_completion')
    expect(JSON.stringify(audit)).not.toContain('learner-')
    await store2.close()
  })

  it('respects store-level account purge (no resurrection from memory)', async () => {
    const { store, pilot } = rig()
    await pilot.createCohort('admin-a', 'school-a', {
      id: cohortId, scenarioId, rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
    })
    await enroll(pilot, 'learner-a')
    await pilot.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A')
    await store.purgeUser('learner-a')
    expect((await pilot.exportMyData('learner-a')).enrollments).toEqual([])
    await expect(pilot.recordCompletion('learner-a', 'school-a', cohortId, 'rehearsal_A'))
      .rejects.toThrow(/not found/i)
    await store.close()
  })

  it('writes back only the tenant whose snapshot changed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-inst-diff-'))
    dirs.push(dir)
    const inner = createPartnerStoreFile(dir)
    const puts = []
    const store = {
      ...inner,
      listInstitutionalOrgs: () => inner.listInstitutionalOrgs(),
      putInstitutionalOrg: async org => { puts.push(org.tenantId); return inner.putInstitutionalOrg(org) },
      getPracticeRecord: (userId, rehearsalId) => inner.getPracticeRecord(userId, rehearsalId),
      putPracticeRecord: (userId, record) => inner.putPracticeRecord(userId, record),
    }
    const pilot = createDurableInstitutionalPilot({
      tenants: [
        { id: 'school-a', adminIds: ['admin-a'] },
        { id: 'school-b', adminIds: ['admin-b'] },
      ],
      store,
      readOwnedPractice: async () => null,
    })
    await pilot.createCohort('admin-a', 'school-a', {
      id: cohortId, scenarioId, rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
    })
    expect(puts).toEqual(['school-a'])
    puts.length = 0
    await pilot.invite('admin-a', 'school-a', cohortId, 'learner-a')
    expect(puts).toEqual(['school-a'])
    // Read-only operations write nothing.
    puts.length = 0
    await pilot.listCohorts('admin-a', 'school-a')
    await pilot.report('admin-a', 'school-a', cohortId)
    expect(puts).toEqual([])
    await inner.close()
  })

  it('keeps bootstrap admins authoritative over persisted snapshots', async () => {
    const { store, pilot } = rig()
    await pilot.createCohort('admin-a', 'school-a', {
      id: cohortId, scenarioId, rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
    })
    await store.close()
    // New operator bootstrap without admin-a: persisted snapshot must not
    // resurrect their admin rights.
    const store2 = createPartnerStoreFile(dirs[dirs.length - 1])
    const pilot2 = createDurableInstitutionalPilot({
      tenants: [{ id: 'school-a', adminIds: ['admin-new'] }],
      store: store2,
      readOwnedPractice: async () => null,
    })
    await expect(pilot2.audit('admin-a', 'school-a')).rejects.toThrow(/not found/i)
    expect(await pilot2.audit('admin-new', 'school-a')).toBeTruthy()
    expect(await pilot2.listCohorts('instructor-a', 'school-a')).toHaveLength(1)
    await store2.close()
  })
})
