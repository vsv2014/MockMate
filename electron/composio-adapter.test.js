import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const assert = require('node:assert/strict')
const { createComposioBackendAdapter } = require('./composio-adapter.cjs')

function harness(responseBody = {}, status = 200) {
  const calls = []
  const fetchImpl = vi.fn(async (url, options) => {
    calls.push({ url, options })
    return new Response(JSON.stringify(responseBody), { status, headers: { 'content-type': 'application/json' } })
  })
  const adapter = createComposioBackendAdapter({
    baseUrl: 'http://localhost:4000/', getToken: async () => 'jwt-fixture', fetchImpl,
  })
  return { adapter, calls }
}

describe('desktop Composio backend transport', () => {
  it('calls only the MockMate server with the session JWT and never sends a userId or Composio key', async () => {
    const { adapter, calls } = harness({ connectionId: 'conn_1', redirectUrl: 'https://connect.example/x' })
    const link = await adapter.link({ userId: 'owner-a' })
    assert.equal(link.connectionId, 'conn_1')
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /^http:\/\/localhost:4000\/connectors\/composio\/link$/)
    assert.equal(calls[0].options.headers.Authorization, 'Bearer jwt-fixture')
    assert.equal(calls[0].options.body, '{}')
    assert.equal(JSON.stringify(calls[0]).includes('owner-a'), false)
    assert.equal(JSON.stringify(calls[0]).toLowerCase().includes('composio_api_key'), false)
    assert.equal(JSON.stringify(calls[0]).includes('sk-'), false)
  })

  it('reads sources through the server route with encoded identifiers', async () => {
    const { adapter, calls } = harness({ title: 'JD', revision: 'r1', text: 'text' })
    await adapter.readSource({ userId: 'owner-a', connectedAccountId: 'conn 1', sourceId: 'jdFile12345', knownRevision: 'r 1' })
    assert.match(calls[0].url, /\/connectors\/composio\/sources\/read\?connectedAccountId=conn%201&sourceId=jdFile12345&knownRevision=r%201/)
  })

  it('surfaces sanitized server errors', async () => {
    const { adapter } = harness({ error: 'Composio connector is not configured on this server' }, 503)
    await expect(adapter.link({ userId: 'owner-a' })).rejects.toThrow(/not configured/)
  })

  it('turns a missing/failed session-token read into a sign-in error, never a raw fs error', async () => {
    const fetchImpl = vi.fn()
    const adapter = createComposioBackendAdapter({
      baseUrl: 'http://localhost:4000',
      getToken: async () => { throw new Error("ENOENT: no such file or directory, open 'auth-token.bin'") },
      fetchImpl,
    })
    await expect(adapter.link({ userId: 'owner-a' })).rejects.toThrow(/Sign in/)
    await expect(adapter.link({ userId: 'owner-a' })).rejects.not.toThrow(/ENOENT/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fails before any network call when signed out', async () => {
    const fetchImpl = vi.fn()
    const adapter = createComposioBackendAdapter({ baseUrl: 'http://localhost:4000', getToken: async () => null, fetchImpl })
    await expect(adapter.link({ userId: 'owner-a' })).rejects.toThrow(/Sign in/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
