import { describe, expect, it, vi } from 'vitest'
import { createComposioRouter } from './connectors.composio.js'
import { createTestServer } from '../test-utils/createTestServer.js'

function fakeAuth(req, res, next) {
  req.userId = req.headers['x-test-user'] || ''
  if (!req.userId) return res.status(401).json({ error: 'Missing token' })
  next()
}

function fakeAdapter({ configured = true } = {}) {
  return {
    isConfigured: () => configured,
    linkUser: vi.fn(async userId => ({ connectionId: 'conn_1', redirectUrl: 'https://connect.example/' + userId })),
    getConnection: vi.fn(async (userId, connectionId) => ({ status: 'ACTIVE', connectedAccountId: connectionId })),
    verifyConnection: vi.fn(async (userId, connectedAccountId) => ({ status: 'ACTIVE', connectedAccountId, label: 'a@example.com' })),
    listSources: vi.fn(async () => [{ sourceId: 'jdFile12345', title: 'JD', revision: 'r1' }]),
    readSource: vi.fn(async ({ sourceId }) => ({ title: 'JD', revision: 'r1', text: 'job text', mimeType: 'text/plain', sourceId })),
    revokeConnection: vi.fn(async () => ({ revoked: true })),
  }
}

const withServer = adapter => createTestServer('/connectors/composio', createComposioRouter({ adapter, authenticate: fakeAuth }))
const auth = { 'x-test-user': 'owner-a', 'content-type': 'application/json' }

describe('Composio connector routes', () => {
  it('derives the Composio userId from the JWT, never from the request body', async () => {
    const adapter = fakeAdapter()
    await withServer(adapter)(async base => {
      const res = await fetch(base + '/connectors/composio/link', {
        method: 'POST', headers: auth, body: JSON.stringify({ userId: 'victim-owner', user_id: 'victim-owner' }),
      })
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toMatchObject({ connectionId: 'conn_1' })
      expect(adapter.linkUser).toHaveBeenCalledWith('owner-a')
    })
  })

  it('fails closed with 503 when the server has no Composio key configured', async () => {
    const adapter = fakeAdapter({ configured: false })
    await withServer(adapter)(async base => {
      const res = await fetch(base + '/connectors/composio/link', { method: 'POST', headers: auth, body: '{}' })
      expect(res.status).toBe(503)
      expect(adapter.linkUser).not.toHaveBeenCalled()
    })
  })

  it('requires authentication', async () => {
    await withServer(fakeAdapter())(async base => {
      const res = await fetch(base + '/connectors/composio/status?connectionId=conn_1')
      expect(res.status).toBe(401)
    })
  })

  it('validates identifiers and forwards owner-scoped reads', async () => {
    const adapter = fakeAdapter()
    await withServer(adapter)(async base => {
      const bad = await fetch(base + '/connectors/composio/sources/read?connectedAccountId=conn_1&sourceId=bad%2Fid', { headers: auth })
      expect(bad.status).toBe(400)
      const ok = await fetch(base + '/connectors/composio/sources/read?connectedAccountId=conn_1&sourceId=jdFile12345&knownRevision=r0', { headers: auth })
      expect(ok.status).toBe(200)
      expect(adapter.readSource).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'owner-a', connectedAccountId: 'conn_1', sourceId: 'jdFile12345', knownRevision: 'r0',
      }))
      const missing = await fetch(base + '/connectors/composio/sources/read?sourceId=jdFile12345', { headers: auth })
      expect(missing.status).toBe(400)
    })
  })

  it('revokes through the owner-scoped delete route', async () => {
    const adapter = fakeAdapter()
    await withServer(adapter)(async base => {
      const res = await fetch(base + '/connectors/composio/accounts/conn_1', { method: 'DELETE', headers: auth })
      expect(res.status).toBe(200)
      expect(adapter.revokeConnection).toHaveBeenCalledWith('owner-a', 'conn_1')
    })
  })
})
