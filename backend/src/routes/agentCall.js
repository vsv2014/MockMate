// Authenticated AgentCall practice routes. Mounted by the hosted backend
// only; the pilot itself stays disabled (503) until the operator sets
// AGENTCALL_PILOT_ENABLED=1 with a server-side API key. Owner identity always
// comes from the verified JWT (req.userId), never the request body. The
// voice bridge is an ephemeral in-process relay to the provider socket —
// transcripts stay in memory until the user explicitly reviews them and
// requests a feedback draft for the existing metered evaluation path.
import crypto from 'crypto'
import { logEvent } from '../../../api/_lib/traceContext.js'
import { requireAgentCallConsent, practiceMeetingPlatform } from '../partners/agentCallTransport.js'
import { isPartnerOwnerCurrent } from '../partners/partnerOwners.js'

export const AGENTCALL_PATH = '/api/partners/agentcall/practices'
const PRACTICE_RE = /^[a-zA-Z0-9_-]{12,100}$/

function fail(res, error) {
  const message = String(error?.message || '')
  let status = 503
  let body = { error: 'AgentCall practice is unavailable for this account.' }
  if (/ownership/i.test(message)) { status = 403; body = { error: 'Call ownership not confirmed.' } }
  else if (/consent|disclosure|meeting|Invalid practice|purpose/i.test(message)) {
    status = 400
    body = { error: 'Practice purpose, participant consent, provider disclosure and a supported meeting link are required.' }
  } else if (/reconciliation/i.test(message)) {
    body = { error: 'Provider state needs manual reconciliation. Do not automatically retry.' }
  } else if (/budget|active call|slot|already|not ready|in progress/i.test(message)) {
    status = 409
    body = { error: 'An active practice call or pending speech already exists for this account.' }
  }
  logEvent(status >= 500 ? 'error' : 'warn', 'agent-call', 'request_failed', { status, message: message.slice(0, 300) })
  return res.status(status).json(body)
}

export function registerAgentCallRoutes(app, { requireAuth, pilot = null, ledger = null, createVoiceSession = null } = {}) {
  const noStore = (_, res, next) => { res.set('Cache-Control', 'no-store'); next() }
  const voiceSessions = new Map()

  function dropVoice(practiceId) {
    const entry = voiceSessions.get(practiceId)
    if (!entry) return
    voiceSessions.delete(practiceId)
    entry.live.current = false
    try { entry.session.disconnect(entry.ownerId) } catch {}
  }
  function ownedVoice(req, res, practiceId) {
    const entry = voiceSessions.get(practiceId)
    if (!entry || entry.ownerId !== req.userId) {
      res.status(404).json({ error: 'Practice voice session not found.' })
      return null
    }
    return entry
  }

  app.get(AGENTCALL_PATH, noStore, requireAuth, async (req, res) => {
    try {
      if (!pilot || !ledger) return res.json({ practices: [], available: false })
      const rows = await ledger.listForOwner(req.userId)
      res.json({
        available: true,
        practices: rows.map(row => ({
          practiceId: row.practiceId, state: row.state, status: row.state,
          callId: row.callId || null, createdAt: row.createdAt || null,
        })),
      })
    } catch { res.status(503).json({ practices: [], available: false }) }
  })

  app.post(AGENTCALL_PATH, noStore, requireAuth, async (req, res) => {
    const unavailable = () => res.status(503).json({ error: 'AgentCall practice pilot is not enabled on this server.' })
    if (!pilot) return unavailable()
    try {
      const body = req.body || {}
      const practiceId = body.practiceId === undefined
        ? `practice-${crypto.randomUUID()}`
        : body.practiceId
      if (typeof practiceId !== 'string' || !PRACTICE_RE.test(practiceId)) {
        return res.status(400).json({ error: 'Invalid practice identifier.' })
      }
      const input = {
        purpose: body.purpose, participantConsent: body.participantConsent,
        providerDisclosure: body.providerDisclosure, meetingUrl: body.meetingUrl,
      }
      requireAgentCallConsent(input)
      practiceMeetingPlatform(input.meetingUrl)
      const started = await pilot.start(req.userId, practiceId, input)
      res.status(201).json(started)
    } catch (error) { fail(res, error) }
  })

  app.get(`${AGENTCALL_PATH}/:practiceId`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return res.status(503).json({ error: 'AgentCall practice pilot is not enabled on this server.' })
    try { res.json(await pilot.status(req.userId, req.params.practiceId)) }
    catch (error) { fail(res, error) }
  })

  app.delete(`${AGENTCALL_PATH}/:practiceId`, noStore, requireAuth, async (req, res) => {
    if (!pilot) return res.status(503).json({ error: 'AgentCall practice pilot is not enabled on this server.' })
    try {
      const ended = await pilot.end(req.userId, req.params.practiceId)
      dropVoice(req.params.practiceId)
      res.json(ended)
    } catch (error) { fail(res, error) }
  })

  app.post(`${AGENTCALL_PATH}/:practiceId/voice/connect`, noStore, requireAuth, async (req, res) => {
    if (!pilot || !createVoiceSession) {
      return res.status(503).json({ error: 'AgentCall voice bridge is not enabled on this server.' })
    }
    const { practiceId } = req.params
    try {
      if (voiceSessions.has(practiceId)) {
        return res.status(409).json({ error: 'A voice session already exists for this practice. Reconcile before reconnecting.' })
      }
      const row = await ledger.getOwned({ ownerId: req.userId, practiceId })
      if (!row || row.state !== 'active' || !row.callId) {
        return res.status(404).json({ error: 'No active owned call is available for a voice session.' })
      }
      const live = { current: true }
      const session = createVoiceSession({
        binding: {
          ownerId: req.userId, callId: row.callId,
          purpose: 'mock-interview', participantConsent: true, providerDisclosure: true,
          speakerRoles: req.body?.speakerRoles,
        },
        isCurrent: ownerId => live.current && ownerId === req.userId && isPartnerOwnerCurrent(ownerId),
        authorizeDispatch: payload => ledger.authorizeDispatch(payload),
      })
      voiceSessions.set(practiceId, { session, ownerId: req.userId, live })
      await session.connect(req.userId)
      res.json(session.status(req.userId))
    } catch (error) { fail(res, error) }
  })

  app.post(`${AGENTCALL_PATH}/:practiceId/voice/speak`, noStore, requireAuth, async (req, res) => {
    const entry = ownedVoice(req, res, req.params.practiceId)
    if (!entry) return
    try {
      await entry.session.speak(req.userId, req.body?.text)
      res.json(entry.session.status(req.userId))
    } catch (error) { fail(res, error) }
  })

  app.get(`${AGENTCALL_PATH}/:practiceId/voice/status`, noStore, requireAuth, async (req, res) => {
    const entry = ownedVoice(req, res, req.params.practiceId)
    if (!entry) return
    try { res.json(entry.session.status(req.userId)) }
    catch (error) { fail(res, error) }
  })

  app.get(`${AGENTCALL_PATH}/:practiceId/voice/transcript`, noStore, requireAuth, async (req, res) => {
    const entry = ownedVoice(req, res, req.params.practiceId)
    if (!entry) return
    try { res.json(entry.session.reviewTranscript(req.userId)) }
    catch (error) { fail(res, error) }
  })

  app.post(`${AGENTCALL_PATH}/:practiceId/voice/feedback-draft`, noStore, requireAuth, async (req, res) => {
    const entry = ownedVoice(req, res, req.params.practiceId)
    if (!entry) return
    try { res.json(entry.session.feedbackDraft(req.userId, { reviewed: req.body?.reviewed === true })) }
    catch (error) { fail(res, error) }
  })

  app.delete(`${AGENTCALL_PATH}/:practiceId/voice`, noStore, requireAuth, async (req, res) => {
    const entry = ownedVoice(req, res, req.params.practiceId)
    if (!entry) return
    dropVoice(req.params.practiceId)
    res.json({ disconnected: true, note: 'Local disconnect only; confirm provider end separately.' })
  })

  return { voiceSessions }
}
