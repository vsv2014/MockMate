import { SPROUTS_JOB_PILOT_PATH } from '../../../shared/sproutsDataContract.js'
import { createSproutsJobsService } from '../partners/sproutsJobsService.js'
import { logEvent } from '../../../api/_lib/traceContext.js'

// Only the hosted authenticated backend mounts this route. Default service is
// permanently disabled until an approved durable ledger/entitlement adapter is
// explicitly wired; an environment/API-key change alone cannot enable spend.
export function registerSproutsJobsRoutes(app, { requireAuth, service = createSproutsJobsService() }) {
  const notCacheable = (_, res, next) => { res.set('Cache-Control', 'no-store'); next() }
  app.get(SPROUTS_JOB_PILOT_PATH, notCacheable, requireAuth, async (req, res) => {
    try { res.json(await service.availability(req.userId)) }
    catch (error) {
      logEvent('error', 'sprouts-jobs', 'availability_failed', { message: String(error?.message || error).slice(0, 300) })
      res.status(503).json({ available: false })
    }
  })
  app.post(SPROUTS_JOB_PILOT_PATH, notCacheable, requireAuth, async (req, res) => {
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', onClose)
    try {
      const summary = await service.search(req.userId, req.body, { signal: controller.signal })
      if (!controller.signal.aborted) res.json(summary)
    } catch (err) {
      if (controller.signal.aborted) return
      // No arbitrary provider or ledger diagnostic messages in response.
      const errors = {
        400: 'Use an explicit public job title and consent to this provider search.',
        402: 'The approved pilot spend limit has been reached.',
        403: 'This account is not eligible for the job intelligence pilot.',
        499: 'Job intelligence search cancelled.',
        502: 'Job intelligence returned an invalid result.',
        503: 'Job intelligence pilot unavailable or spend needs reconciliation. Do not retry automatically.',
      }
      const status = Object.hasOwn(errors, err?.status) ? err.status : 503
      logEvent(status >= 500 ? 'error' : 'warn', 'sprouts-jobs', 'search_failed', { status, message: String(err?.message || err).slice(0, 300) })
      res.status(status).json({ error: errors[status] })
    } finally { res.off('close', onClose) }
  })
}
