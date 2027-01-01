import { describe, it, beforeEach } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { createConnectorGateway } = require('./connector-gateway.cjs')

let dir, gateway, adapter, calls, opened, connectionStatus, driveFiles

function init({ withAdapter = true, owner = 'account-a' } = {}) {
  dir = mkdtempSync(path.join(tmpdir(), 'mockmate-composio-gateway-'))
  calls = []
  opened = []
  connectionStatus = 'PENDING'
  driveFiles = {
    jdFile12345: { title: 'Senior Frontend Engineer JD', revision: 'rev-1', text: 'Angular JD text for the Hyderabad role.' },
    notesFile99: { title: 'Project notes.txt', revision: 'rev-1', text: 'Design-system migration project notes.' },
  }
  adapter = {
    link: async args => { calls.push({ method: 'link', ...args }); return { connectionId: 'conn_fixture_1', redirectUrl: 'https://connect.composio.dev/fixture' } },
    getConnection: async args => { calls.push({ method: 'getConnection', ...args }); return { status: connectionStatus, connectedAccountId: 'conn_fixture_1' } },
    verifyConnection: async args => {
      calls.push({ method: 'verifyConnection', ...args })
      return { status: connectionStatus, connectedAccountId: 'conn_fixture_1', label: 'owner@example.com' }
    },
    listSources: async args => {
      calls.push({ method: 'listSources', ...args })
      return Object.entries(driveFiles).map(([sourceId, f]) => ({ sourceId, title: f.title, revision: f.revision }))
    },
    readSource: async args => {
      calls.push({ method: 'readSource', ...args })
      const file = driveFiles[args.sourceId]
      if (!file) throw new Error('Selected source was not found')
      if (args.knownRevision && args.knownRevision === file.revision)
        return { title: file.title, revision: file.revision, unchanged: true }
      return { title: file.title, revision: file.revision, text: file.text }
    },
    revokeConnection: async args => { calls.push({ method: 'revokeConnection', ...args }); return { revoked: true } },
  }
  gateway = createConnectorGateway({
    userData: dir,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('enc:' + s), decryptString: b => Buffer.from(b).toString().replace(/^enc:/, '') },
    openExternal: async url => { opened.push(url) },
    currentOwner: async () => owner,
    composioAdapter: withAdapter ? adapter : null,
  })
}

async function connect(owner = 'account-a') {
  const { flowId } = await gateway.startComposio(owner)
  assert.deepEqual(opened, ['https://connect.composio.dev/fixture'])
  assert.equal((await gateway.pollFlow(owner, flowId)).status, 'pending')
  connectionStatus = 'ACTIVE'
  const connected = await gateway.pollFlow(owner, flowId)
  assert.equal(connected.status, 'connected')
  return connected.account
}

describe('Composio gateway connector', () => {
  beforeEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); init() })

  it('connects through the adapter, opens the Composio link, and stores no provider token', async () => {
    const account = await connect()
    assert.equal(account.provider, 'composio')
    assert.equal(account.id, 'composio:conn_fixture_1')
    assert.match(account.scopes, /read-only/)
    assert.equal(calls[0].method, 'link')
    assert.equal(calls[0].userId, 'account-a')
    const stateJson = JSON.stringify(gateway.state('account-a'))
    assert.equal(stateJson.includes('jwt-fixture'), false)
    assert.equal(stateJson.includes('accessToken'), false)
    assert.deepEqual(gateway.state('account-b').accounts, [])
  })

  it('keeps connections account-scoped across owners', async () => {
    const account = await connect()
    assert.throws(() => gateway.setActive('account-b', 'composio', account.id))
    await assert.rejects(gateway.listSources('account-b', 'composio', account.id, ''), /not owned/)
    await assert.rejects(gateway.readSource('account-b', 'composio', account.id, 'jdFile12345'), /not owned/)
    await assert.rejects(gateway.verifyAccount('account-b', 'composio', account.id), /not owned/)
    // The adapter was only ever called for the owning MockMate account.
    assert.equal(calls.every(c => c.userId === undefined || c.userId === 'account-a'), true)
  })

  it('lists and reads selected Drive files through the adapter with the owner id', async () => {
    const account = await connect()
    const callsBefore = calls.length
    const listed = await gateway.listSources('account-a', 'composio', account.id, 'JD')
    assert.deepEqual(listed.sources.map(s => s.title), ['Senior Frontend Engineer JD', 'Project notes.txt'])
    const read = await gateway.readSource('account-a', 'composio', account.id, 'jdFile12345')
    assert.match(read.text, /Angular JD/)
    assert.equal(read.provider, 'composio')
    assert.match(read.sha256, /^[a-f0-9]{64}$/)
    const adapterCalls = calls.slice(callsBefore)
    assert.deepEqual(adapterCalls.map(c => c.method), ['listSources', 'readSource'])
    assert.equal(adapterCalls[1].userId, 'account-a')
    assert.equal(adapterCalls[1].connectedAccountId, 'conn_fixture_1')
    assert.equal(adapterCalls[1].sourceId, 'jdFile12345')
  })

  it('verifies access and refreshes the account label from the server', async () => {
    const account = await connect()
    const verified = await gateway.verifyAccount('account-a', 'composio', account.id)
    assert.equal(verified.ok, true)
    assert.equal(verified.account.label, 'owner@example.com')
    assert.equal(JSON.stringify(verified).includes('conn_fixture_1') && JSON.stringify(verified).includes('accessToken'), false)
  })

  it('syncs approved sources and stays fully paused during Live', async () => {
    const account = await connect()
    const read = await gateway.readSource('account-a', 'composio', account.id, 'jdFile12345')
    gateway.subscribe('account-a', {
      importId: 'imp_composio1', provider: 'composio', accountId: account.id,
      sourceId: 'jdFile12345', sha256: read.sha256, autoSync: true,
    })
    driveFiles.jdFile12345 = { ...driveFiles.jdFile12345, revision: 'rev-2', text: 'Updated Angular JD text.' }
    gateway.setLivePaused(true)
    const callsBeforePause = calls.length
    assert.equal((await gateway.syncNow('account-a', { manual: true })).paused, true)
    assert.equal(calls.length, callsBeforePause)
    gateway.setLivePaused(false)
    const pass = await gateway.syncNow('account-a', { manual: true })
    assert.equal(pass.updates.length, 1)
    assert.equal(pass.updates[0].provider, 'composio')
    gateway.acknowledgeSync('account-a', 'imp_composio1', pass.updates[0].sha256)
    assert.equal((await gateway.syncNow('account-a', { manual: true })).updates.length, 0)
  })

  it('revokes via the adapter on disconnect and removes local state', async () => {
    const account = await connect()
    await gateway.removeAccount('account-a', 'composio', account.id)
    const revoke = calls.find(c => c.method === 'revokeConnection')
    assert.equal(revoke.userId, 'account-a')
    assert.equal(revoke.connectedAccountId, 'conn_fixture_1')
    assert.deepEqual(gateway.state('account-a').accounts, [])
  })

  it('survives transient poll failures while the user completes browser authorization', async () => {
    let failures = 0
    adapter.getConnection = async () => {
      failures += 1
      if (failures <= 2) throw new Error('Composio connector request failed (HTTP 502)')
      return { status: 'ACTIVE', connectedAccountId: 'conn_fixture_1' }
    }
    const { flowId } = await gateway.startComposio('account-a')
    assert.equal((await gateway.pollFlow('account-a', flowId)).status, 'pending')
    assert.equal((await gateway.pollFlow('account-a', flowId)).status, 'pending')
    const connected = await gateway.pollFlow('account-a', flowId)
    assert.equal(connected.status, 'connected')
    assert.equal(connected.account.provider, 'composio')
  })

  it('ends the flow on terminal poll failures instead of polling forever', async () => {
    adapter.getConnection = async () => { throw new Error('Composio connector is not configured on this server') }
    const { flowId } = await gateway.startComposio('account-a')
    await assert.rejects(gateway.pollFlow('account-a', flowId), /not configured/)
    await assert.rejects(gateway.pollFlow('account-a', flowId), /not found/)
  })

  it('rejects an overlong authorization link instead of silently truncating it', async () => {
    adapter.link = async () => ({ connectionId: 'conn_fixture_1', redirectUrl: 'https://connect.example/' + 'x'.repeat(2100) })
    await assert.rejects(gateway.startComposio('account-a'), /usable authorization link/)
    assert.deepEqual(opened, [])
  })

  it('fails closed when no server adapter is configured', async () => {
    gateway.close()
    rmSync(dir, { recursive: true, force: true })
    init({ withAdapter: false })
    await assert.rejects(gateway.startComposio('account-a'), /not configured/)
  })
})
