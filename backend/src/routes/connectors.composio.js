// Composio Google Drive connector API (server-side).
//
// Authenticated by the MockMate JWT via requireAuth. The Composio userId is
// ALWAYS the token's account id (req.userId) — request bodies/query can never
// select another user's Composio connections. The shared COMPOSIO_API_KEY
// stays in this server's environment (see composioDrive.js).
import { Router } from 'express'
import { requireAuth } from '../middleware/auth.js'
import { createComposioDriveAdapter } from '../composioDrive.js'

const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,200}$/
const SOURCE_ID_RE = /^[A-Za-z0-9_-]{8,160}$/
const clean = (value, max = 300) => String(value ?? '').trim().slice(0, max)

export function createComposioRouter({ adapter = null, authenticate = requireAuth } = {}) {
  const router = Router()
  const resolveAdapter = () => adapter || createComposioDriveAdapter()
  async function handle(res, fn) {
    try { await fn() } catch (error) {
      res.status(error.statusCode || 500).json({ error: error.message || 'Composio connector request failed' })
    }
  }
  function accountIdParam(req, res) {
    const value = clean(req.params.connectedAccountId || req.body?.connectedAccountId || req.query.connectedAccountId, 200)
    if (!ACCOUNT_ID_RE.test(value)) { res.status(400).json({ error: 'Invalid Composio connection identifier' }); return null }
    return value
  }
  router.post('/link', authenticate, (req, res) => handle(res, async () => {
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    const link = await drive.linkUser(req.userId)
    res.json({ connectionId: link.connectionId, redirectUrl: link.redirectUrl })
  }))
  router.get('/status', authenticate, (req, res) => handle(res, async () => {
    const connectionId = clean(req.query.connectionId, 200)
    if (!ACCOUNT_ID_RE.test(connectionId)) return res.status(400).json({ error: 'Invalid connection identifier' })
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    res.json(await drive.getConnection(req.userId, connectionId))
  }))
  router.post('/verify', authenticate, (req, res) => handle(res, async () => {
    const connectedAccountId = accountIdParam(req, res)
    if (!connectedAccountId) return
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    res.json(await drive.verifyConnection(req.userId, connectedAccountId))
  }))
  router.get('/sources', authenticate, (req, res) => handle(res, async () => {
    const connectedAccountId = accountIdParam(req, res)
    if (!connectedAccountId) return
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    const sources = await drive.listSources({
      userId: req.userId, connectedAccountId, query: clean(req.query.q, 140),
    })
    res.json({ sources })
  }))
  router.get('/sources/read', authenticate, (req, res) => handle(res, async () => {
    const connectedAccountId = accountIdParam(req, res)
    if (!connectedAccountId) return
    const sourceId = clean(req.query.sourceId, 200)
    if (!SOURCE_ID_RE.test(sourceId)) return res.status(400).json({ error: 'Invalid Drive file ID' })
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    const source = await drive.readSource({
      userId: req.userId, connectedAccountId, sourceId,
      knownRevision: clean(req.query.knownRevision, 120) || null,
    })
    res.json(source)
  }))
  router.delete('/accounts/:connectedAccountId', authenticate, (req, res) => handle(res, async () => {
    const connectedAccountId = accountIdParam(req, res)
    if (!connectedAccountId) return
    const drive = resolveAdapter()
    if (!drive.isConfigured()) return res.status(503).json({ error: 'Composio connector is not configured on this server' })
    res.json(await drive.revokeConnection(req.userId, connectedAccountId))
  }))
  return router
}

export default createComposioRouter()
