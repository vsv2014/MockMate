import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import gatewayModule from '../electron/connector-gateway.cjs'
import {
  applyApprovedRemoteUpdate, approveSelectedSource, listApprovedImports, previewSelectedSource,
} from '../src/lib/connectedSources.js'
import { listDocs, retrieveContext, setDocSelected } from '../src/lib/docs.js'

const { embed } = vi.hoisted(() => ({ embed: vi.fn() }))
vi.mock('../src/lib/apiClient', () => ({ apiFetch: embed }))

function storage() {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    get length() { return data.size },
    key: index => [...data.keys()][index] ?? null,
  }
}

afterEach(() => vi.unstubAllGlobals())

it('runs the Composio Drive pack through connect, preview, approval, Solo and Live-offline', async () => {
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  const owner = 'composio-flow-owner'
  sessionStorage.setItem('mm-active-account-scope', owner)
  const directory = mkdtempSync(join(tmpdir(), 'mockmate-composio-flow-'))
  const connectorRequest = vi.fn().mockRejectedValue(new Error('Provider network blocked'))
  vi.stubGlobal('window', { electronAPI: { connectors: { request: connectorRequest } } })

  const jdId = 'jdFile12345'
  const notesId = 'projectNotes77'
  const drive = new Map([
    [jdId, { title: 'Senior Frontend Engineer JD', revision: 'jd-rev-1', text: 'Senior Frontend Engineer JD. Angular, TypeScript and accessibility for a Hyderabad hybrid role.' }],
    [notesId, { title: 'Project notes.txt', revision: 'notes-rev-1', text: 'Project notes: led the Angular design-system migration and cut bundle size by a third.' }],
  ])
  // The fake Composio adapter is the network boundary: every gateway Composio
  // operation must land here, scoped to the MockMate owner id.
  const adapterCalls = []
  const composioAdapter = {
    link: vi.fn(async args => { adapterCalls.push(['link', args]); return { connectionId: 'conn_fixture_1', redirectUrl: 'https://connect.composio.dev/fixture' } }),
    getConnection: vi.fn(async args => { adapterCalls.push(['getConnection', args]); return { status: 'ACTIVE', connectedAccountId: 'conn_fixture_1' } }),
    verifyConnection: vi.fn(async args => { adapterCalls.push(['verifyConnection', args]); return { status: 'ACTIVE', connectedAccountId: 'conn_fixture_1', label: 'owner@example.com' } }),
    listSources: vi.fn(async args => {
      adapterCalls.push(['listSources', args])
      return [...drive.entries()].map(([sourceId, f]) => ({ sourceId, title: f.title, revision: f.revision }))
    }),
    readSource: vi.fn(async args => {
      adapterCalls.push(['readSource', args])
      const file = drive.get(args.sourceId)
      if (!file) throw new Error('Selected source was not found or is not permitted')
      if (args.knownRevision && args.knownRevision === file.revision)
        return { title: file.title, revision: file.revision, unchanged: true }
      return { title: file.title, revision: file.revision, text: file.text }
    }),
    revokeConnection: vi.fn(async args => { adapterCalls.push(['revokeConnection', args]); return { revoked: true } }),
  }
  const gateway = gatewayModule.createConnectorGateway({
    userData: directory,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
    currentOwner: async () => owner,
    openExternal: async () => {},
    composioAdapter,
  })
  try {
    // Connect the dedicated account through the gateway + Composio adapter.
    const { flowId } = await gateway.startComposio(owner)
    const connected = await gateway.pollFlow(owner, flowId)
    expect(connected.status).toBe('connected')
    const account = connected.account
    expect(account).toMatchObject({ provider: 'composio', id: 'composio:conn_fixture_1' })
    expect(adapterCalls.filter(([m]) => m === 'link')).toHaveLength(1)
    expect(adapterCalls[0][1]).toMatchObject({ userId: owner })

    // Choose the JD and the project notes; read each through the adapter.
    const listed = await gateway.listSources(owner, 'composio', account.id, '')
    expect(listed.sources.map(s => s.sourceId)).toEqual([jdId, notesId])
    embed.mockReset()
    const inputs = []
    for (const source of listed.sources) {
      const read = await gateway.readSource(owner, 'composio', account.id, source.sourceId)
      inputs.push({ ...read, provider: 'composio', accountLabel: account.label, connectedAccountId: account.id })
    }
    const readCalls = adapterCalls.filter(([m]) => m === 'readSource')
    expect(readCalls).toHaveLength(2)
    expect(readCalls.every(([, args]) => args.userId === owner && args.connectedAccountId === 'conn_fixture_1')).toBe(true)

    // Deterministic preview with zero LLM/embedding calls and no writes.
    for (const input of inputs) {
      const callsBefore = adapterCalls.length
      const preview = await previewSelectedSource(input)
      expect(await previewSelectedSource(input)).toEqual(preview)
      expect(preview.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(adapterCalls).toHaveLength(callsBefore)
    }
    expect(embed).not.toHaveBeenCalled()
    expect(listApprovedImports()).toEqual([])
    expect(listDocs()).toEqual([])

    // Explicit approval is required; then the pack imports once, deduped on reimport.
    const records = []
    for (const input of inputs) {
      const preview = await previewSelectedSource(input)
      await expect(approveSelectedSource(preview, input)).rejects.toThrow(/approval/i)
      const { record } = await approveSelectedSource(preview, input, { approved: true })
      records.push(record)
      gateway.subscribe(owner, {
        importId: record.id, provider: 'composio', accountId: account.id,
        sourceId: record.sourceId, sha256: record.sha256, autoSync: false,
      })
      const again = await approveSelectedSource(preview, input, { approved: true })
      expect(again).toMatchObject({ existing: true, record: { id: record.id } })
    }
    expect(listApprovedImports()).toHaveLength(2)
    expect(listDocs()).toHaveLength(2)
    expect(listDocs().every(doc => doc.selected === false)).toBe(true)
    expect(embed).not.toHaveBeenCalled()

    // Solo grounding: enable retrieval on the saved pack and retrieve from it.
    for (const record of records) setDocSelected(record.documentId, true)
    embed.mockRejectedValue(new Error('Fixture embedding provider unavailable'))
    const jdGrounding = await retrieveContext('Angular TypeScript accessibility Hyderabad role', {
      docIds: records.map(r => r.documentId),
    })
    expect(jdGrounding).toContain('Angular, TypeScript and accessibility')
    const notesGrounding = await retrieveContext('design-system migration bundle size', {
      docIds: records.map(r => r.documentId),
    })
    expect(notesGrounding).toContain('design-system migration')

    // Live-offline: pause the gateway, block the connector transport, and prove
    // loading the saved pack + sync attempts make zero connector/adapter calls.
    gateway.setLivePaused(true)
    const callsBeforeLive = adapterCalls.length
    expect(await gateway.syncNow(owner, { manual: true })).toMatchObject({ paused: true, updates: [] })
    embed.mockRejectedValue(new Error('Embedding provider unavailable'))
    const liveGrounding = await retrieveContext('Angular design-system migration', {
      docIds: records.map(r => r.documentId),
    })
    expect(liveGrounding.length).toBeGreaterThan(0)
    expect(adapterCalls).toHaveLength(callsBeforeLive)
    expect(connectorRequest).not.toHaveBeenCalled()
    gateway.setLivePaused(false)

    // A changed JD syncs onto the same document id — still no duplicates.
    const jd = drive.get(jdId)
    drive.set(jdId, { ...jd, revision: 'jd-rev-2', text: 'Senior Frontend Engineer JD. React, TypeScript and design systems for a Hyderabad hybrid role.' })
    const pass = await gateway.syncNow(owner, { manual: true, importId: records[0].id })
    expect(pass.updates).toHaveLength(1)
    const applied = await applyApprovedRemoteUpdate(pass.updates[0])
    expect(applied.record).toMatchObject({ id: records[0].id, documentId: records[0].documentId, revision: 'jd-rev-2' })
    gateway.acknowledgeSync(owner, records[0].id, pass.updates[0].sha256)
    expect(listDocs()).toHaveLength(2)
    expect(listApprovedImports()).toHaveLength(2)
    expect(listApprovedImports().find(r => r.id === records[0].id)).toMatchObject({ documentId: records[0].documentId })
  } finally {
    gateway.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
