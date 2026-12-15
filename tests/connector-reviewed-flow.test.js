import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import gatewayModule from '../electron/connector-gateway.cjs'
import {
  applyApprovedRemoteUpdate, approveSelectedSource, listApprovedImports, previewSelectedSource,
} from '../src/lib/connectedSources.js'
import { documentIndexStatus, listDocs, retrieveContext, setDocSelected } from '../src/lib/docs.js'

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

it('reviews, imports, reimports, synchronizes and retrieves a selected source offline', async () => {
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
  const owner = 'review-test-owner'
  sessionStorage.setItem('mm-active-account-scope', owner)
  const directory = mkdtempSync(join(tmpdir(), 'mockmate-reviewed-flow-'))
  let revision = 'revision-1'
  let text = '# Deployment notes\nKubernetes rolling deployment uses health probes.'
  const fetchProvider = vi.fn(async url => {
    if (url === 'https://github.com/login/device/code')
      return Response.json({ device_code: 'fixture-device', user_code: 'FIXTURE', expires_in: 900, interval: 5 })
    if (url === 'https://github.com/login/oauth/access_token')
      return Response.json({ access_token: 'fixture-token', scope: 'read:user' })
    if (url === 'https://api.github.com/user') return Response.json({ id: 1234, login: 'fixture-user' })
    if (url === 'https://api.github.com/repos/example/notes') return Response.json({ default_branch: 'main' })
    if (url === 'https://api.github.com/repos/example/notes/git/trees/main?recursive=1')
      return Response.json({ tree: [{ type: 'blob', path: 'deployment.md', sha: revision, size: Buffer.byteLength(text) }] })
    if (url === 'https://api.github.com/repos/example/notes/contents/deployment.md')
      return Response.json({ type: 'file', encoding: 'base64', name: 'deployment.md', sha: revision,
        size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') })
    throw new Error('Unexpected connector request')
  })
  const gateway = gatewayModule.createConnectorGateway({
    userData: directory,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
    currentOwner: async () => owner,
    fetchImpl: fetchProvider,
  })
  try {
    const provider = 'github'
    const { flowId } = await gateway.startGithub(owner, 'FixtureClientId')
    const { account } = await gateway.pollFlow(owner, flowId)
    const { sources: [source] } = await gateway.listSources(owner, provider, account.id, 'example/notes')
    const read = await gateway.readSource(owner, provider, account.id, source.sourceId)
    const input = { ...read, accountLabel: account.label, connectedAccountId: account.id }
    const callsBeforePreview = fetchProvider.mock.calls.length
    const preview = await previewSelectedSource(input)
    expect(await previewSelectedSource(input)).toEqual(preview)
    expect(preview.sha256).toBe(read.sha256)
    expect(preview.excerpt).toBe(text)
    expect(embed).not.toHaveBeenCalled()
    expect(fetchProvider).toHaveBeenCalledTimes(callsBeforePreview)
    expect(listApprovedImports()).toEqual([])
    expect(listDocs()).toEqual([])
    await expect(approveSelectedSource(preview, input)).rejects.toThrow(/approval/i)
    const { record } = await approveSelectedSource(preview, input, { approved: true })
    const subscription = { importId: record.id, provider, accountId: account.id, sourceId: source.sourceId, sha256: record.sha256 }
    gateway.subscribe(owner, { ...subscription, autoSync: true })

    expect(await approveSelectedSource(preview, input, { approved: true })).toMatchObject({ existing: true, record: { id: record.id } })
    gateway.subscribe(owner, { ...subscription, autoSync: false })
    expect(gateway.state(owner).subscriptions[0]).toMatchObject({ autoSync: true })
    expect(listDocs()).toMatchObject([{ id: record.documentId, selected: false }])
    setDocSelected(record.documentId, true)

    revision = 'revision-2'
    text = '# Deployment notes\nKubernetes rollback uses release revision history.'
    const callsBeforePause = fetchProvider.mock.calls.length
    gateway.setLivePaused(true)
    expect(await gateway.syncNow(owner)).toMatchObject({ paused: true, updates: [] })
    expect(fetchProvider).toHaveBeenCalledTimes(callsBeforePause)
    gateway.setLivePaused(false)

    const pass = await gateway.syncNow(owner)
    expect(pass.runStatus).toBe('awaiting_apply')
    expect(pass.updates).toHaveLength(1)
    const [update] = pass.updates
    gateway.reportApplyFailure(owner, record.id, '0'.repeat(64))
    expect(gateway.state(owner).syncRuns[0].status).toBe('awaiting_apply')
    const applied = await applyApprovedRemoteUpdate(update)
    expect(applied.record).toMatchObject({ id: record.id, documentId: record.documentId, revision,
      versions: [{ revision: 'revision-1' }], selectedForLive: true })
    gateway.acknowledgeSync(owner, record.id, update.sha256)
    expect(gateway.state(owner).syncRuns[0]).toMatchObject({ status: 'completed', pending: 0 })
    expect(documentIndexStatus(record.documentId).state).toBe('needs_indexing')
    expect(listApprovedImports()).toHaveLength(1)

    const callsBeforeRetrieval = fetchProvider.mock.calls.length
    embed.mockRejectedValueOnce(new Error('Fixture embedding provider unavailable'))
    const grounding = await retrieveContext('Kubernetes rollback release revision history', { docIds: [record.documentId] })
    expect(grounding).toContain('Kubernetes rollback uses release revision history.')
    expect(grounding).not.toContain('health probes')
    expect(fetchProvider).toHaveBeenCalledTimes(callsBeforeRetrieval)

    revision = 'revision-3'
    text = 'Deployment notes from an older pending sync.'
    const { updates: [delayed] } = await gateway.syncNow(owner, { manual: true })
    revision = 'revision-4'
    text = 'Manually reviewed deployment notes with a new rollback plan.'
    const latestRead = await gateway.readSource(owner, provider, account.id, source.sourceId)
    const latestInput = { ...input, ...latestRead }
    const latestPreview = await previewSelectedSource(latestInput)
    const latest = await approveSelectedSource(latestPreview, latestInput, { approved: true })
    gateway.subscribe(owner, { ...subscription, sha256: latest.record.sha256, autoSync: false })
    await expect(applyApprovedRemoteUpdate(delayed)).rejects.toMatchObject({ code: 'source_sync_superseded' })
    expect(listApprovedImports()).toMatchObject([{ id: record.id, revision: 'revision-4' }])

    revision = 'revision-5'
    text = 'Next approved sync that persists locally before its IPC acknowledgement.'
    const { updates: [unacknowledged] } = await gateway.syncNow(owner, { manual: true })
    await applyApprovedRemoteUpdate(unacknowledged)
    revision = 'revision-6'
    text = 'Newest deployment revision with a verified database migration.'
    const { updates: [newest] } = await gateway.syncNow(owner, { manual: true })
    await applyApprovedRemoteUpdate(newest)
    gateway.acknowledgeSync(owner, record.id, newest.sha256)
    await expect(applyApprovedRemoteUpdate(unacknowledged)).rejects.toMatchObject({ code: 'source_sync_superseded' })
    expect(listApprovedImports()).toMatchObject([{ id: record.id, revision: 'revision-6' }])

    const acknowledgedText = text
    revision = 'revision-7'
    text = 'A draft deployment revision that gets reverted after local apply.'
    const { updates: [beforeRevert] } = await gateway.syncNow(owner, { manual: true })
    await applyApprovedRemoteUpdate(beforeRevert)
    revision = 'revision-8'
    text = acknowledgedText
    const { updates: [reverted] } = await gateway.syncNow(owner, { manual: true })
    expect(reverted).toMatchObject({ revision: 'revision-8', sha256: newest.sha256 })
    await applyApprovedRemoteUpdate(reverted)
    gateway.acknowledgeSync(owner, record.id, reverted.sha256)
    await expect(applyApprovedRemoteUpdate(beforeRevert)).rejects.toMatchObject({ code: 'source_sync_superseded' })
    expect(listApprovedImports()).toMatchObject([{ id: record.id, revision: 'revision-8' }])

    revision = 'revision-9'
    text = 'This update arrives after its provider has reverted to the old text.'
    const { updates: [outOfOrder] } = await gateway.syncNow(owner, { manual: true })
    revision = 'revision-10'
    text = acknowledgedText
    const { updates: [unchangedRevert] } = await gateway.syncNow(owner, { manual: true })
    expect((await applyApprovedRemoteUpdate(unchangedRevert)).unchanged).toBe(true)
    gateway.acknowledgeSync(owner, record.id, unchangedRevert.sha256)
    await expect(applyApprovedRemoteUpdate(outOfOrder)).rejects.toMatchObject({ code: 'source_sync_superseded' })
    expect(listApprovedImports()).toMatchObject([{ id: record.id, revision: 'revision-10' }])
  } finally {
    gateway.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
