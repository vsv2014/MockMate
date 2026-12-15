import { beforeEach, describe, expect, it, vi } from 'vitest'
import { webcrypto } from 'node:crypto'
import { listDocs, listKitDocs, getKitSelectedDocIds, setDocSelected, documentIndexStatus, documentSignature } from './docs.js'
import { setScopedItem } from './accountScope.js'
import {
  MAX_SOURCE_BYTES, normalizeSourceText, previewSelectedSource,
  approveSelectedSource, listApprovedImports, removeApprovedImport, applyApprovedRemoteUpdate, sha256,
} from './connectedSources.js'

const local = new Map()
const session = new Map()
function storage(map) {
  return {
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    get length() { return map.size },
    key: i => [...map.keys()][i] ?? null,
  }
}
const source = overrides => ({
  provider: 'github', title: 'Architecture', sourceId: 'repo/main/architecture.md',
  text: '# Architecture\nThe interview service is event driven and resilient.',
  accountLabel: 'personal', revision: 'sha-1', selectedByUser: true, ...overrides,
})
async function approved(input) {
  const preview = await previewSelectedSource(input)
  return (await approveSelectedSource(preview, input, { approved: true })).record
}
async function updateFor(record, revision, text) {
  return {
    importId: record.id, accountId: record.connectedAccountId, provider: record.provider,
    sourceId: record.sourceId, title: record.title, revision, text, sha256: await sha256(text),
  }
}
function pauseDigest(text) {
  let started
  let release
  const reached = new Promise(resolve => { started = resolve })
  const resume = new Promise(resolve => { release = resolve })
  vi.stubGlobal('crypto', { subtle: {
    async digest(algorithm, bytes) {
      if (new TextDecoder().decode(bytes) === text) {
        started()
        await resume
      }
      return webcrypto.subtle.digest(algorithm, bytes)
    },
  } })
  return { reached, release }
}

beforeEach(() => {
  local.clear(); session.clear(); session.set('mm-active-account-scope', 'alice')
  vi.stubGlobal('localStorage', storage(local))
  vi.stubGlobal('sessionStorage', storage(session))
  vi.stubGlobal('crypto', webcrypto)
})

describe('Track B reviewed import', () => {
  it('allows only explicitly selected, supported nonempty, size-limited text', async () => {
    await expect(previewSelectedSource(source({ selectedByUser: false }))).rejects.toThrow(/Select/)
    await expect(previewSelectedSource(source({ provider: 'mailbox' }))).rejects.toThrow(/Unsupported/)
    await expect(previewSelectedSource(source({ provider: '__proto__' }))).rejects.toThrow(/Unsupported/)
    await expect(previewSelectedSource(source({ provider: 'constructor' }))).rejects.toThrow(/Unsupported/)
    await expect(previewSelectedSource(source({ sourceId: 'repo/path\nother' }))).rejects.toThrow(/Invalid source identifier characters/)
    await expect(previewSelectedSource(source({ sourceId: 'repo/path\u0000' }))).rejects.toThrow(/Invalid source identifier characters/)
    await expect(previewSelectedSource(source({ text: 'x'.repeat(MAX_SOURCE_BYTES + 1) }))).rejects.toThrow(/250 KiB/)
    expect(() => normalizeSourceText('bad\u0000text')).toThrow(/control/)
    expect(normalizeSourceText('a\r\nb')).toBe('a\nb')
  })

  it('requires approval, imports unselected and deduplicates exact revision/content', async () => {
    const input = source()
    const preview = await previewSelectedSource(input)
    await expect(approveSelectedSource(preview, input)).rejects.toThrow(/approval/i)
    const first = await approveSelectedSource(preview, input, { approved: true })
    expect(first.existing).toBe(false)
    expect(listDocs()).toHaveLength(1)
    expect(listDocs()[0].selected).toBe(false)
    const again = await approveSelectedSource(preview, input, { approved: true })
    expect(again.existing).toBe(true)
    expect(listDocs()).toHaveLength(1)
    expect(listApprovedImports()).toHaveLength(1)
    expect(listApprovedImports()[0].selectedForLive).toBe(false)
    expect(setDocSelected(first.record.documentId, true).selected).toBe(true)
    expect(listApprovedImports()[0].selectedForLive).toBe(true)
    expect(removeApprovedImport(first.record.id)).toBe(true)
    expect(listDocs()).toHaveLength(0)
    expect(listApprovedImports()).toHaveLength(0)
  })

  it('deduplicates overlapping approvals of the same connected source', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const preview = await previewSelectedSource(input)
    const gate = pauseDigest(input.text)
    const first = approveSelectedSource(preview, input, { approved: true })
    const second = approveSelectedSource(preview, input, { approved: true })
    await gate.reached
    gate.release()
    const results = await Promise.all([first, second])
    expect(results.map(result => result.existing).sort()).toEqual([false, true])
    expect(results[0].record.id).toBe(results[1].record.id)
    expect(listDocs()).toHaveLength(1)
    expect(listApprovedImports()).toHaveLength(1)
  })

  it('deduplicates renamed connected accounts without combining distinct accounts', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const first = await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })

    const renamed = { ...input, accountLabel: 'Work GitHub' }
    const retry = await approveSelectedSource(await previewSelectedSource(renamed), renamed, { approved: true })
    expect(retry).toEqual({ record: first.record, existing: true })
    expect(listDocs()).toHaveLength(1)
    expect(listApprovedImports()).toHaveLength(1)

    const otherAccount = { ...renamed, connectedAccountId: 'github:5678' }
    const other = await approveSelectedSource(await previewSelectedSource(otherAccount), otherAccount, { approved: true })
    expect(other.existing).toBe(false)
    expect(listDocs()).toHaveLength(2)
  })

  it('rejects edits between preview and approval and changes of signed-in account', async () => {
    const input = source()
    const preview = await previewSelectedSource(input)
    await expect(approveSelectedSource(preview, source({ text: 'Edited' }), { approved: true })).rejects.toThrow(/Source changed/)
    session.set('mm-active-account-scope', 'bob')
    await expect(approveSelectedSource(preview, input, { approved: true })).rejects.toThrow(/Account changed/)
    expect(listDocs()).toEqual([])
  })

  it('updates only approved account-bound imports and preserves AI retrieval selection', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const preview = await previewSelectedSource(input)
    const { record } = await approveSelectedSource(preview, input, { approved: true })
    expect(setDocSelected(record.documentId, true)?.selected).toBe(true)
    const changed = 'This updated selected source replaces the previous version without changing document ID.'
    const update = {
      importId: record.id, accountId: 'github:1234', provider: 'github',
      sourceId: input.sourceId, title: input.title, revision: 'sha-2',
      text: changed, sha256: await sha256(changed),
    }
    await expect(applyApprovedRemoteUpdate({ ...update, accountId: 'github:other' })).rejects.toThrow(/does not match/)
    const applied = await applyApprovedRemoteUpdate(update)
    expect(applied.unchanged).toBe(false)
    expect(applied.record.versions).toHaveLength(1)
    expect(applied.record.documentId).toBe(record.documentId)
    expect(listDocs()[0].selected).toBe(true)
    expect((await applyApprovedRemoteUpdate(update)).unchanged).toBe(true)
    session.set('mm-active-account-scope', 'bob')
    await expect(applyApprovedRemoteUpdate(update)).rejects.toThrow(/does not match/)
  })

  it('keeps approvals and removals made while a different import is verifying a remote update', async () => {
    const record = await approved(source({ connectedAccountId: 'github:1234' }))
    const removed = await approved(source({ sourceId: 'repo/main/old.md', connectedAccountId: 'github:1234' }))
    const update = await updateFor(record, 'sha-2', 'The new approved version describes service failover.')
    const digest = pauseDigest(update.text)
    const pending = applyApprovedRemoteUpdate(update)
    await digest.reached
    const added = await approved(source({ sourceId: 'repo/main/new.md', connectedAccountId: 'github:1234' }))
    expect(removeApprovedImport(removed.id)).toBe(true)
    digest.release()
    await pending

    const imports = listApprovedImports()
    expect(imports.map(row => row.id).sort()).toEqual([record.id, added.id].sort())
    expect(imports.every(row => row.documentPresent)).toBe(true)
    expect(imports.find(row => row.id === record.id).revision).toBe('sha-2')
    expect(listDocs().map(doc => doc.id).sort()).toEqual([record.documentId, added.documentId].sort())
  })

  it('does not let a slow update overwrite a newer update to the same import', async () => {
    const record = await approved(source({ connectedAccountId: 'github:1234' }))
    const slow = await updateFor(record, 'sha-2', 'The older content covers the single-region service.')
    const newer = await updateFor(record, 'sha-3', 'The latest content covers active-active regional failover.')
    const digest = pauseDigest(slow.text)
    const slowResult = Promise.allSettled([applyApprovedRemoteUpdate(slow)])
    await digest.reached
    await applyApprovedRemoteUpdate(newer)
    digest.release()
    const [outcome] = await slowResult

    expect(listApprovedImports()[0]).toMatchObject({
      id: record.id, documentId: record.documentId, revision: 'sha-3', sha256: newer.sha256,
      versions: [{ revision: record.revision, sha256: record.sha256 }],
    })
    expect(documentIndexStatus(record.documentId).documentRevision).toBe(documentSignature(newer.text))
    expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'source_sync_superseded' } })
  })

  it('defers local writes when synchronization pauses during hash verification', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const record = await approved(input)
    const update = await updateFor(record, 'sha-2', 'The new approved version describes service failover.')
    const digest = pauseDigest(update.text)
    let canCommit = true
    const pending = applyApprovedRemoteUpdate(update, { canCommit: () => canCommit })
    await digest.reached
    canCommit = false
    digest.release()

    await expect(pending).resolves.toMatchObject({ deferred: true })
    expect(listApprovedImports()).toMatchObject([{ id: record.id, revision: record.revision, sha256: record.sha256 }])
    expect(documentIndexStatus(record.documentId).documentRevision).toBe(documentSignature(input.text))
  })

  it('reimports explicitly approved changed content into the same connected document', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const first = await approved(input)
    expect(setDocSelected(first.documentId, true)?.selected).toBe(true)
    expect((await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })).existing).toBe(true)
    expect(listDocs()).toMatchObject([{ id: first.documentId, selected: true }])
    const changed = { ...input, revision: 'sha-2', text: 'Approved replacement describing active-active failover.' }
    const preview = await previewSelectedSource(changed)
    await expect(approveSelectedSource(preview, changed)).rejects.toThrow(/approval/i)
    const second = await approveSelectedSource(preview, changed, { approved: true })

    expect(second.record).toMatchObject({
      id: first.id, documentId: first.documentId, revision: 'sha-2', sha256: preview.sha256,
      versions: [{ revision: first.revision, sha256: first.sha256 }],
    })
    expect(listDocs()).toMatchObject([{ id: first.documentId, selected: false }])
    expect(listApprovedImports()).toMatchObject([{ id: first.id, documentPresent: true, selectedForLive: false }])
    expect(documentIndexStatus(first.documentId).documentRevision).toBe(documentSignature(changed.text))
  })

  it('reports retrieval readiness only for a persisted index matching the current text', async () => {
    const input = source()
    const preview = await previewSelectedSource(input)
    const { record } = await approveSelectedSource(preview, input, { approved: true })
    expect(documentIndexStatus(record.documentId)).toMatchObject({ state: 'needs_indexing' })
    const signature = documentSignature(input.text)
    expect(setScopedItem('mm-docs-index-v1', JSON.stringify({
      [record.documentId]: {
        sig: signature, dimensions: 3, embeddingModel: 'unit-embedding',
        chunks: [{ text: input.text, vector: [0.1, 0.2, 0.3] }],
      },
    }))).toBe(true)
    expect(documentIndexStatus(record.documentId)).toMatchObject({
      state: 'ready', documentRevision: signature, indexRevision: signature,
      embeddingModel: 'unit-embedding', chunkCount: 1,
    })
    const updatedText = 'This is the new source revision requiring a fresh embedding index.'
    await applyApprovedRemoteUpdate({
      importId: record.id, accountId: 'github:123', provider: 'github',
      sourceId: input.sourceId, title: input.title, revision: 'sha-2',
      text: updatedText, sha256: await sha256(updatedText),
    }).catch(() => {}) // no linked remote account: source must reject this update
    expect(documentIndexStatus(record.documentId).state).toBe('ready')
    session.set('mm-active-account-scope', 'bob')
    expect(documentIndexStatus(record.documentId).state).toBe('missing')
    session.set('mm-active-account-scope', 'alice')
    expect(documentIndexStatus(record.documentId).state).toBe('ready')
    expect(removeApprovedImport(record.id)).toBe(true)
    expect(documentIndexStatus(record.documentId).state).toBe('missing')
  })

  it('invalidates a previously ready index when a connected source revision changes', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const preview = await previewSelectedSource(input)
    const { record } = await approveSelectedSource(preview, input, { approved: true })
    const signature = documentSignature(input.text)
    setScopedItem('mm-docs-index-v1', JSON.stringify({
      [record.documentId]: { sig: signature, dimensions: 2, embeddingModel: 'test',
        chunks: [{ text: input.text, vector: [0.5, 0.6] }] },
    }))
    expect(documentIndexStatus(record.documentId).state).toBe('ready')
    const updatedText = 'New revision must invalidate the previously persisted vector index.'
    await applyApprovedRemoteUpdate({
      importId: record.id, accountId: 'github:1234', provider: 'github',
      sourceId: input.sourceId, title: input.title, revision: 'sha-2',
      text: updatedText, sha256: await sha256(updatedText),
    })
    expect(documentIndexStatus(record.documentId).state).toBe('needs_indexing')
  })

  it('retains source account isolation and prevents automatic Kit retrieval', async () => {
    const input = source({ kitId: 'kit-1' })
    const preview = await previewSelectedSource(input)
    await approveSelectedSource(preview, input, { approved: true })
    expect(listDocs()).toHaveLength(0)
    expect(listKitDocs('kit-1')).toHaveLength(1)
    expect(getKitSelectedDocIds('kit-1')).toEqual([])
    session.set('mm-active-account-scope', 'bob')
    expect(listApprovedImports()).toEqual([])
    expect(listKitDocs('kit-1')).toEqual([])
    session.set('mm-active-account-scope', 'alice')
    expect(listKitDocs('kit-1')).toHaveLength(1)
  })

  it('rolls back the document if saving sync revision metadata fails', async () => {
    const input = source({ connectedAccountId: 'github:1234' })
    const { record } = await approveSelectedSource(await previewSelectedSource(input), input, { approved: true })
    setDocSelected(record.documentId, true)
    const text = 'A different set of deployment notes.'
    const update = {
      importId: record.id, accountId: record.connectedAccountId, provider: record.provider,
      sourceId: record.sourceId, title: record.title, revision: 'sha-2', text, sha256: await sha256(text),
    }
    const setItem = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (key.startsWith('mm-arch-approved-imports-v1')) throw new Error('Storage quota')
      setItem(key, value)
    }
    try {
      await expect(applyApprovedRemoteUpdate(update)).rejects.toThrow()
    } finally {
      localStorage.setItem = setItem
    }
    expect(listApprovedImports()).toMatchObject([{ revision: 'sha-1', selectedForLive: true }])
    expect(documentIndexStatus(record.documentId).documentRevision).toBe(documentSignature(input.text))
    expect((await applyApprovedRemoteUpdate(update)).record.revision).toBe('sha-2')
  })
})
