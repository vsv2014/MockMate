import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../auth/api.js', () => ({ authedGet: vi.fn() }))

import { buildAccountExport, gatherLocalSections, readAllHostedHistory } from './accountExport.js'
import { exportLocalDocs } from './docs.js'

function memorySession(initial = {}) {
  const map = new Map(Object.entries(initial))
  return { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)) }, removeItem: k => { map.delete(k) } }
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    get length() { return map.size },
    key: i => [...map.keys()][i] ?? null,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memorySession())
})

describe('gatherLocalSections', () => {
  it('returns the device-side stores as empty defaults on a clean device', () => {
    const local = gatherLocalSections()
    expect(local).toEqual({
      profile: {}, savedJobs: [], liveCheckpoints: null, soloDrafts: null,
      careerDraft: {}, interviewKits: { schemaVersion: 1, kits: [], activeKitId: null },
      documents: { localIndex: { schemaVersion: 1, storageKey: 'mm-docs', docs: [], omitted: 0, omittedChars: 0, budgetChars: 2000000 } },
      sessionHistory: { desktopWeb: [] },
    })
  })

  it('reads the account-scoped rows the server has never seen', () => {
    vi.stubGlobal('sessionStorage', memorySession({ 'mm-active-account-scope': 'acct' }))
    vi.stubGlobal('localStorage', memoryStorage({
      'mm-saved-jobs::acct': JSON.stringify([{ id: 'job-1', title: 'Engineer', status: 'applied', notes: 'private note' }]),
      'mm-sessions::acct': JSON.stringify([{ id: 'solo_1', ts: Date.now(), transcript: [] }]),
    }))
    const local = gatherLocalSections()
    expect(local.savedJobs.map(job => job.id)).toEqual(['job-1'])
    // Scope suffix is honoured: nothing is read for another account.
    expect(gatherLocalSections().sessionHistory.desktopWeb.map(row => row.id)).toEqual(['solo_1'])
    // A different account's rows are never picked up by this scope.
    vi.stubGlobal('sessionStorage', memorySession({ 'mm-active-account-scope': 'other-acct' }))
    vi.stubGlobal('localStorage', memoryStorage({ 'mm-saved-jobs::acct': '[{"id":"leak"}]' }))
    expect(gatherLocalSections().savedJobs).toEqual([])
  })
})

describe('readAllHostedHistory', () => {
  it('keeps paging until the adapter returns a short page', async () => {
    const pages = [
      { sessions: Array.from({ length: 100 }, (_, i) => ({ id: `r${i}` })) },
      { sessions: [{ id: 'last' }] },
    ]
    const readPage = vi.fn(async () => pages.shift() || { sessions: [] })
    const rows = await readAllHostedHistory(readPage)
    expect(rows).toHaveLength(101)
    expect(readPage).toHaveBeenNthCalledWith(2, 100)
  })
})

describe('buildAccountExport', () => {
  const sessionsPage = (count, nextBefore) => ({
    sessions: Array.from({ length: count }, (_, i) => ({ id: `s${i}`, transcript: [] })), nextBefore,
  })

  const stubFetch = () => {
    let sessionCalls = 0
    let commercialCalls = 0
    const fetchPage = vi.fn(async path => {
      if (path === '/me/export') return { version: 1, hosted: true, profile: { id: 'u1' }, localOnly: ['savedJobs'] }
      if (path.startsWith('/me/export/sessions')) {
        sessionCalls += 1
        return sessionCalls === 1 ? sessionsPage(100, 'session-cursor-1') : sessionsPage(4, null)
      }
      if (path.startsWith('/me/export/documents')) return { documents: [{ id: 'd1', text: 'resume text' }], nextBefore: null }
      if (path.startsWith('/me/export/companion')) return { companion: [{ id: 'c1', status: 'paired' }] }
      if (path.startsWith('/me/export/commercial')) {
        commercialCalls += 1
        return commercialCalls === 1
          ? { commercial: Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, kind: 'signup' })), nextBefore: 'commercial-cursor-1' }
          : { commercial: [{ id: 'r100', kind: 'referral' }], nextBefore: null }
      }
      if (path.startsWith('/me/export/usage')) return { usage: [{ period: '2026-12', llmCalls: 5, sttSeconds: 60 }] }
      throw new Error(`unexpected path ${path}`)
    })
    return { fetchPage, seen: () => ({ sessionCalls, commercialCalls }) }
  }

  it('follows compound cursors and merges the local stores', async () => {
    const { fetchPage, seen } = stubFetch()
    const local = { savedJobs: [{ id: 'job-1' }], sessionHistory: { desktopWeb: [{ id: 'solo_1' }] } }
    const result = await buildAccountExport({
      fetchPage, local: { ...local, documents: { localIndex: { docs: [{ id: 'doc-1', text: 'resume text' }] } } },
      readHistoryPage: null, now: () => '2027-01-02T00:00:00.000Z',
    })

    expect(result.counts).toEqual({
      hostedSessions: 104, hostedDocuments: 1, hostedCommercial: 101, localSessions: 1,
      localDocuments: 1, localDocumentTextOmitted: 0,
    })
    expect(result.complete).toBe(true)
    expect(result.partial.truncatedSections).toEqual([])
    expect(result.generatedAt).toBe('2027-01-02T00:00:00.000Z')
    expect(result.notIncluded).toEqual(['byokProviderKeys', 'localRecordingMedia'])
    expect(result.local.savedJobs).toEqual([{ id: 'job-1' }])
    // Cursor paging: the second sessions request carries the first page's cursor.
    const sessionPaths = fetchPage.mock.calls.map(call => call[0]).filter(p => p.startsWith('/me/export/sessions'))
    expect(sessionPaths[1]).toContain('before=session-cursor-1')
    expect(seen().commercialCalls).toBe(2)
    const commercialPaths = fetchPage.mock.calls.map(call => call[0]).filter(p => p.startsWith('/me/export/commercial'))
    expect(commercialPaths[1]).toContain('before=commercial-cursor-1')
  })

  it('exports only profile content when the deployment holds no hosted data', async () => {
    const fetchPage = vi.fn(async path => {
      if (path === '/me/export') return { version: 1, hosted: false, profile: { id: 'u1' } }
      if (path === '/me/export/usage') return { usage: [] }
      if (path === '/me/export/commercial') return { commercial: [], nextBefore: null }
      throw new Error(`unexpected path ${path}`)
    })
    const result = await buildAccountExport({
      fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage: null,
    })
    expect(result.hosted.sessions).toEqual([])
    expect(fetchPage.mock.calls.map(call => call[0])).toEqual([
      '/me/export', '/me/export/commercial', '/me/export/usage',
    ])
  })

  it('falls back to the paged desktop history adapter when localStorage holds none', async () => {
    const { fetchPage } = stubFetch()
    const readHistoryPage = vi.fn(async offset => (offset === 0
      ? { sessions: [{ id: 'db_1' }, { id: 'db_2' }] }
      : { sessions: [] }))
    const result = await buildAccountExport({
      fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage,
    })
    expect(result.local.sessionHistory.desktopWeb.map(row => row.id)).toEqual(['db_1', 'db_2'])
    expect(result.counts.localSessions).toBe(2)
  })

  it('reports a page-budget stop as a partial export instead of a quiet short file', async () => {
    // Every page is full and the cursor never runs out: the loop must stop at the
    // budget and say so.
    let sessionPage = 0
    const fetchPage = vi.fn(async path => {
      if (path === '/me/export') return { version: 1, hosted: true }
      if (path.startsWith('/me/export/sessions')) return { sessions: Array.from({ length: 100 }, (_, i) => ({ id: `s${i}` })), nextBefore: `session-cursor-${++sessionPage}` }
      if (path.startsWith('/me/export/documents')) return { documents: [], nextBefore: null }
      if (path.startsWith('/me/export/companion')) return { companion: [] }
      if (path.startsWith('/me/export/commercial')) return { commercial: [], nextBefore: null }
      if (path === '/me/export/usage') return { usage: [] }
      throw new Error(`unexpected path ${path}`)
    })
    const result = await buildAccountExport({ fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage: null })
    expect(result.counts.hostedSessions).toBe(200 * 100)
    expect(result.complete).toBe(false)
    expect(result.partial.truncatedSections).toEqual(['sessions'])
  })

  it('merges the local document text the server has never seen', async () => {
    vi.stubGlobal('sessionStorage', memorySession({ 'mm-active-account-scope': 'acct' }))
    vi.stubGlobal('localStorage', memoryStorage({
      'mm-docs::acct': JSON.stringify([
        { id: 'd1', name: 'resume.pdf', type: 'resume', text: 'Twelve years designing services.', addedAt: '2026-12-01T00:00:00.000Z' },
        { id: 'd2', name: 'notes', type: 'knowledge', text: 'private notes', kitId: 'kit-9', addedAt: '2026-12-02T00:00:00.000Z' },
      ]),
    }))
    const local = gatherLocalSections()
    const docs = local.documents.localIndex.docs
    expect(docs.map(d => d.id).sort()).toEqual(['d1', 'd2'])
    expect(docs.find(d => d.id === 'd2').kitId).toBe('kit-9')
    expect(docs.find(d => d.id === 'd1').text).toContain('Twelve years')
    expect(local.documents.localIndex.omitted).toBe(0)

    const fetchPage = vi.fn(async path => (path === '/me/export'
      ? { version: 1, hosted: false, profile: {} }
      : path === '/me/export/usage' ? { usage: [] } : { commercial: [], nextBefore: null }))
    const result = await buildAccountExport({ fetchPage, readHistoryPage: null })
    expect(result.counts.localDocuments).toBe(2)
  })

  it('honours the text budget and counts what it left out', () => {
    vi.stubGlobal('sessionStorage', memorySession({ 'mm-active-account-scope': 'acct' }))
    vi.stubGlobal('localStorage', memoryStorage({
      'mm-docs::acct': JSON.stringify([
        { id: 'big', name: 'huge', type: 'knowledge', text: 'x'.repeat(5), addedAt: '2026-12-02T00:00:00.000Z' },
        { id: 'small', name: 'small', type: 'knowledge', text: 'yy', addedAt: '2026-12-01T00:00:00.000Z' },
      ]),
    }))
    const indexed = exportLocalDocs({ maxChars: 5 })
    expect(indexed.docs.map(d => d.id)).toEqual(['big'])
    expect(indexed.omitted).toBe(1)
    expect(indexed.omittedChars).toBe(2)
  })

  it('never invents a credential field in the export document', async () => {
    const { fetchPage } = stubFetch()
    const result = await buildAccountExport({ fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage: null })
    const text = JSON.stringify(result)
    expect(text).not.toContain('token')
    expect(text).not.toContain('passwordHash')
    expect(text).not.toContain('authorization')
  })
})
