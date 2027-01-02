import { afterEach, describe, expect, it } from 'vitest'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createTestServer } from '../test-utils/createTestServer.js'
import { registerInstitutionalRoutes, INSTITUTIONAL_PATH, createStoredPracticeReader } from './institutional.js'
import { createDurableInstitutionalPilot } from '../institutionalDurable.js'
import { createPartnerStoreFile } from '../partnerStore.js'
import { runSyntheticPracticeDemo } from '../../../scripts/partner-rehearsal-demo.mjs'

const dirs = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const auth = (req, res, next) => {
  req.userId = req.get('X-Test-Account')
  if (req.userId) next()
  else res.status(401).json({ error: 'Authentication required.' })
}
const headers = account => ({ 'Content-Type': 'application/json', 'X-Test-Account': account })
const record = runSyntheticPracticeDemo().report.rehearsal

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-inst-route-'))
  dirs.push(dir)
  const store = createPartnerStoreFile(dir)
  const pilot = createDurableInstitutionalPilot({
    tenants: [{ id: 'school-a', adminIds: ['admin-a'] }],
    store,
    readOwnedPractice: createStoredPracticeReader(store),
  })
  const router = express.Router()
  registerInstitutionalRoutes(router, { requireAuth: auth, pilot, practiceStore: store })
  return { server: createTestServer('/', router), store }
}

const call = (base, account, method, suffix, body) => fetch(`${base}${INSTITUTIONAL_PATH}${suffix}`, {
  method, headers: headers(account), ...(body ? { body: JSON.stringify(body) } : {}),
})

describe('institutional hosted routes (durable)', () => {
  it('runs cohort lifecycle, practice submission and completion end to end', async () => {
    const { server, store } = rig()
    await server(async base => {
      const anon = await call(base, '', 'GET', '/tenants')
      expect(anon.status).toBe(401)
      await anon.json()

      const created = await call(base, 'admin-a', 'POST', '/tenants/school-a/cohorts', {
        id: 'cohort-1', scenarioId: record.scenarioId,
        rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
      })
      expect(created.status).toBe(201)
      expect(await created.json()).toMatchObject({ id: 'cohort-1', role: 'admin' })

      const foreign = await call(base, 'admin-a', 'POST', '/tenants/school-b/cohorts', {
        id: 'cohort-1', scenarioId: record.scenarioId, instructorId: 'instructor-a',
      })
      expect(foreign.status).toBe(404)
      await foreign.json()

      for (const [index, learner] of ['learner-a', 'learner-b', 'learner-c', 'learner-d', 'learner-e'].entries()) {
        const invite = await call(base, 'admin-a', 'POST', '/tenants/school-a/cohorts/cohort-1/invite', { learnerId: learner })
        expect(invite.status).toBe(200)
        await invite.json()
        const accept = await call(base, learner, 'POST', '/tenants/school-a/cohorts/cohort-1/accept', { shareAggregatePractice: true })
        expect(accept.status).toBe(200)
        await accept.json()
        const submitted = await call(base, learner, 'POST', '/practice', {
          record: { ...structuredClone(record), id: `rehearsal_learner-${index}` },
        })
        expect(submitted.status).toBe(201)
        await submitted.json()
        const completion = await call(base, learner, 'POST', '/tenants/school-a/cohorts/cohort-1/completion', {
          rehearsalId: `rehearsal_learner-${index}`,
        })
        expect(completion.status).toBe(201)
        const body = await completion.json()
        expect(body).toMatchObject({ beforeScore: record.comparison.beforeScore, afterScore: record.comparison.afterScore })
        expect(body.rehearsalId).toBe(`rehearsal_learner-${index}`)
        void index
      }

      const reportRes = await call(base, 'instructor-a', 'GET', '/tenants/school-a/cohorts/cohort-1/report')
      const report = await reportRes.json()
      expect(report).toMatchObject({ suppressed: false, completedLearners: 5 })
      expect(JSON.stringify(report)).not.toContain('learner-')

      const auditRes = await call(base, 'admin-a', 'GET', '/tenants/school-a/audit')
      const audit = await auditRes.json()
      expect(audit.events.map(row => row.action)).toContain('record_completion')
    })
    await store.close()
  })

  it('rejects forged scores at practice submission (server recomputes comparison)', async () => {
    const { server, store } = rig()
    await server(async base => {
      const forged = structuredClone(record)
      forged.comparison.afterScore = 100
      const res = await call(base, 'learner-a', 'POST', '/practice', { record: forged })
      expect(res.status).toBe(400)
      await res.json()
      expect(await store.getPracticeRecord('learner-a', record.id)).toBeNull()
    })
    await store.close()
  })

  it('exports and erases only the caller account', async () => {
    const { server, store } = rig()
    await server(async base => {
      await call(base, 'admin-a', 'POST', '/tenants/school-a/cohorts', {
        id: 'cohort-1', scenarioId: record.scenarioId,
        rubricVersion: record.rubricVersion, instructorId: 'instructor-a',
      }).then(res => res.json())
      await call(base, 'admin-a', 'POST', '/tenants/school-a/cohorts/cohort-1/invite', { learnerId: 'learner-a' }).then(res => res.json())
      await call(base, 'learner-a', 'POST', '/tenants/school-a/cohorts/cohort-1/accept', { shareAggregatePractice: true }).then(res => res.json())

      const mine = await (await call(base, 'learner-a', 'GET', '/me/export')).json()
      expect(mine.enrollments).toHaveLength(1)
      const erased = await (await call(base, 'learner-a', 'DELETE', '/me')).json()
      expect(erased).toEqual({ removedEnrollments: 1 })
      const after = await (await call(base, 'learner-a', 'GET', '/me/export')).json()
      expect(after.enrollments).toEqual([])
      const other = await (await call(base, 'admin-a', 'GET', '/me/export')).json()
      expect(other.enrollments).toEqual([])
    })
    await store.close()
  })
})
