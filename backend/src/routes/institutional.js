// Authenticated institutional pilot routes (hosted backend only).
// accountId always comes from the verified JWT. Practice records submitted
// for completion are re-validated and re-grounded by the canonical rehearsal
// engine on the server before durable storage; completions reference those
// stored records, never client-supplied scores.
import { validateSession } from '../../../shared/rehearsal/engine.js'
import { logEvent } from '../../../api/_lib/traceContext.js'
import { createLocalInstitutionalPilot } from '../institutionalPilot.js'

export const INSTITUTIONAL_PATH = '/api/partners/institutional'

function fail(res, error) {
  const status = Number.isInteger(error?.status) ? error.status : 503
  const messages = {
    400: 'Invalid institutional request.',
    404: 'Institutional resource not found.',
    409: 'Institutional request conflicts with current state.',
    503: 'Institutional pilot unavailable.',
  }
  const safe = Object.hasOwn(messages, status) ? status : 503
  // Domain errors carry safe, user-facing text for 400/409; keep 404 generic.
  const message = safe === 404 ? messages[404]
    : safe === 503 ? messages[503]
    : String(error?.message || messages[safe]).slice(0, 200)
  logEvent(safe >= 500 ? 'error' : 'warn', 'institutional', 'request_failed', { status: safe, message: String(error?.message || error).slice(0, 300) })
  res.status(safe).json({ error: message })
}

export function registerInstitutionalRoutes(app, {
  requireAuth,
  pilot = null,
  practiceStore = null,
} = {}) {
  const noStore = (_, res, next) => { res.set('Cache-Control', 'no-store'); next() }
  const unavailable = res => res.status(503).json({ error: 'Institutional pilot is not configured on this server.' })

  app.get(`${INSTITUTIONAL_PATH}/tenants`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return res.json({ tenants: [], available: false })
    try { res.json({ available: true, tenants: await pilot.tenantsFor(req.userId) }) }
    catch (error) { fail(res, error) }
  })

  app.get(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try { res.json({ cohorts: await pilot.listCohorts(req.userId, req.params.tenantId) }) }
    catch (error) { fail(res, error) }
  })

  app.post(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      const body = req.body || {}
      const cohort = await pilot.createCohort(req.userId, req.params.tenantId, {
        id: body.id, instructorId: body.instructorId,
        scenarioId: body.scenarioId, rubricVersion: body.rubricVersion,
      })
      res.status(201).json(cohort)
    } catch (error) { fail(res, error) }
  })

  app.post(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/invite`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      res.json(await pilot.invite(req.userId, req.params.tenantId, req.params.cohortId, req.body?.learnerId))
    } catch (error) { fail(res, error) }
  })

  app.post(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/accept`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      res.json(await pilot.accept(req.userId, req.params.tenantId, req.params.cohortId, {
        shareAggregatePractice: req.body?.shareAggregatePractice,
      }))
    } catch (error) { fail(res, error) }
  })

  app.post(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/withdraw`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      res.json(await pilot.withdraw(req.userId, req.params.tenantId, req.params.cohortId))
    } catch (error) { fail(res, error) }
  })

  app.delete(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/enrollments/:learnerId`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      res.json(await pilot.removeEnrollment(
        req.userId, req.params.tenantId, req.params.cohortId, req.params.learnerId))
    } catch (error) { fail(res, error) }
  })

  // Submit (or re-submit the same revision of) an owned rehearsal record.
  // Server re-validation recomputes the comparison and verifies quote
  // grounding against the submitted answers; forged scores are rejected.
  app.post(`${INSTITUTIONAL_PATH}/practice`, noStore, requireAuth, async (req, res) => {
    if (!pilot || !practiceStore) return unavailable(res)
    try {
      let record
      try { record = validateSession(req.body?.record) }
      catch { return res.status(400).json({ error: 'Invalid rehearsal record.' }) }
      const existing = await practiceStore.getPracticeRecord(req.userId, record.id)
      if (existing && existing.record?.revision > record.revision) {
        return res.status(409).json({ error: 'A newer revision of this rehearsal is already stored.' })
      }
      await practiceStore.putPracticeRecord(req.userId, record)
      res.status(existing ? 200 : 201).json({
        rehearsalId: record.id, phase: record.phase, revision: record.revision,
        scenarioId: record.scenarioId, rubricVersion: record.rubricVersion,
      })
    } catch (error) { fail(res, error) }
  })

  app.post(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/completion`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try {
      const completion = await pilot.recordCompletion(
        req.userId, req.params.tenantId, req.params.cohortId, req.body?.rehearsalId)
      res.status(201).json(completion)
    } catch (error) { fail(res, error) }
  })

  app.get(`${INSTITUTIONAL_PATH}/tenants/:tenantId/cohorts/:cohortId/report`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try { res.json(await pilot.report(req.userId, req.params.tenantId, req.params.cohortId)) }
    catch (error) { fail(res, error) }
  })

  app.get(`${INSTITUTIONAL_PATH}/tenants/:tenantId/audit`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try { res.json(await pilot.audit(req.userId, req.params.tenantId)) }
    catch (error) { fail(res, error) }
  })

  app.get(`${INSTITUTIONAL_PATH}/me/export`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return res.json({ enrollments: [], available: false })
    try { res.json(await pilot.exportMyData(req.userId)) }
    catch (error) { fail(res, error) }
  })

  app.delete(`${INSTITUTIONAL_PATH}/me`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return unavailable(res)
    try { res.json(await pilot.eraseMyData(req.userId)) }
    catch (error) { fail(res, error) }
  })
}

// Convenience for wiring/tests that have only a practice store: builds the
// domain reader bound to stored, server-validated practice records.
export function createStoredPracticeReader(practiceStore) {
  if (!practiceStore) throw new Error('A practice store is required.')
  return ({ accountId, rehearsalId }) => practiceStore.getPracticeRecord(accountId, rehearsalId)
}

export { createLocalInstitutionalPilot }
