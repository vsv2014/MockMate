// Authenticated Reactive Resume account connector (hosted backend only).
// The user's own Reactive Resume API key is verified against their instance,
// encrypted at rest, and used server-side only. Career-text import reuses the
// canonical shared parser and the same confirm-before-save rule as local
// file import: preview first, then confirm with the resume's updatedAt so a
// resume changed in between cannot be silently imported.
import {
  REACTIVE_RESUME_PROVIDER,
  createReactiveResumeClient,
  decryptConnectorKey,
  encryptConnectorKey,
  normalizeReactiveResumeOrigin,
  previewReactiveResume,
  validateReactiveResumeApiKey,
} from '../partners/reactiveResume.js'
import { logEvent } from '../../../api/_lib/traceContext.js'

export const REACTIVE_RESUME_PATH = '/api/partners/reactive-resume'

function fail(res, error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
    ? error.status : 502
  const safeMessages = {
    400: String(error?.message || 'Invalid Reactive Resume request.').slice(0, 240),
    401: 'Reactive Resume rejected the API key. Re-link with a current key.',
    409: 'Reactive Resume changed since it was loaded. Refresh before continuing.',
    502: 'Reactive Resume request failed. Try again later.',
    503: 'Reactive Resume connector is unavailable on this server.',
  }
  logEvent(status >= 500 ? 'error' : 'warn', 'reactive-resume', 'request_failed', { status, message: String(error?.message || error).slice(0, 300) })
  res.status(status).json({ error: safeMessages[status] || safeMessages[502] })
}

export function registerReactiveResumeRoutes(app, {
  requireAuth,
  connectorStore = null,
  updateResumeText = null,
  secret = process.env.JWT_SECRET || '',
  allowedOrigins = [],
  allowLoopbackHttp = false,
  fetchImpl = undefined,
} = {}) {
  const noStore = (_, res, next) => { res.set('Cache-Control', 'no-store'); next() }
  const base = `${REACTIVE_RESUME_PATH}`

  async function loadClient(req, res) {
    if (!connectorStore) {
      res.status(503).json({ error: 'Reactive Resume connector is unavailable on this server.' })
      return null
    }
    const link = await connectorStore.getAccountConnector(req.userId, REACTIVE_RESUME_PROVIDER)
    if (!link) {
      res.status(404).json({ error: 'Reactive Resume is not linked for this account.' })
      return null
    }
    let apiKey
    try { apiKey = decryptConnectorKey(secret, link.encryptedKey) }
    catch {
      res.status(503).json({ error: 'Stored Reactive Resume credential cannot be read. Unlink and link again.' })
      return null
    }
    return { client: createReactiveResumeClient({ origin: link.origin, apiKey, fetchImpl }), link }
  }

  app.get(`${base}/status`, noStore, requireAuth, async (req, res) => {
    try {
      if (!connectorStore) return res.json({ linked: false, available: false })
      const link = await connectorStore.getAccountConnector(req.userId, REACTIVE_RESUME_PROVIDER)
      res.json(link
        ? { linked: true, available: true, origin: link.origin, connectedAt: link.connectedAt || null }
        : { linked: false, available: true })
    } catch { res.status(503).json({ linked: false, available: false }) }
  })

  app.post(`${base}/link`, noStore, requireAuth, async (req, res) => {
    if (!connectorStore) return res.status(503).json({ error: 'Reactive Resume connector is unavailable on this server.' })
    try {
      const origin = normalizeReactiveResumeOrigin(req.body?.origin, { allowedOrigins, allowLoopbackHttp })
      const apiKey = validateReactiveResumeApiKey(req.body?.apiKey)
      const client = createReactiveResumeClient({ origin, apiKey, fetchImpl })
      const resumes = await client.listResumes()
      await connectorStore.putAccountConnector({
        userId: req.userId, provider: REACTIVE_RESUME_PROVIDER, origin,
        encryptedKey: encryptConnectorKey(secret, apiKey),
      })
      res.status(201).json({ linked: true, origin, resumeCount: resumes.length })
    } catch (error) { fail(res, error) }
  })

  app.delete(`${base}/link`, noStore, requireAuth, async (req, res) => {
    if (!connectorStore) return res.status(503).json({ error: 'Reactive Resume connector is unavailable on this server.' })
    try {
      const removed = await connectorStore.deleteAccountConnector(req.userId, REACTIVE_RESUME_PROVIDER)
      res.json({ linked: false, removed, note: 'Revoke the key in Reactive Resume Settings → Developer as well.' })
    } catch (error) { fail(res, error) }
  })

  app.get(`${base}/resumes`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try { res.json({ resumes: await loaded.client.listResumes() }) }
    catch (error) { fail(res, error) }
  })

  app.get(`${base}/resumes/:resumeId/preview`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try {
      const resume = await loaded.client.getResume(req.params.resumeId)
      res.json(previewReactiveResume(resume))
    } catch (error) { fail(res, error) }
  })

  app.post(`${base}/resumes/:resumeId/import`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try {
      if (!updateResumeText) throw Object.assign(new Error('unavailable'), { status: 503 })
      const expected = req.body?.expectedUpdatedAt
      const resume = await loaded.client.getResume(req.params.resumeId)
      if (typeof expected !== 'string' || !expected || resume.updatedAt !== expected) {
        return res.status(409).json({ error: 'Reactive Resume changed since preview. Review it again before importing.' })
      }
      const preview = previewReactiveResume(resume)
      const saved = await updateResumeText(req.userId, preview.text)
      if (!saved) return res.status(404).json({ error: 'Account not found.' })
      res.json({ saved: true, resumeId: resume.id, name: resume.name, chars: preview.text.length })
    } catch (error) { fail(res, error) }
  })

  app.get(`${base}/resumes/:resumeId/export`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try {
      const resume = await loaded.client.getResume(req.params.resumeId)
      res.json({ resumeId: resume.id, name: resume.name, updatedAt: resume.updatedAt, data: resume.data })
    } catch (error) { fail(res, error) }
  })

  app.post(`${base}/resumes`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try {
      const id = await loaded.client.createResume(req.body?.name)
      res.status(201).json({ resumeId: id })
    } catch (error) { fail(res, error) }
  })

  app.post(`${base}/resumes/:resumeId/basics`, noStore, requireAuth, async (req, res) => {
    const loaded = await loadClient(req, res)
    if (!loaded) return
    try {
      const meta = await loaded.client.patchBasics(req.params.resumeId, {
        name: req.body?.name, headline: req.body?.headline,
        expectedUpdatedAt: req.body?.expectedUpdatedAt,
      })
      res.json(meta)
    } catch (error) { fail(res, error) }
  })
}
