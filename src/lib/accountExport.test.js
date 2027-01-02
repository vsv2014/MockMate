import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../auth/api.js', () => ({ authedGet: vi.fn() }))

import { buildAccountExport, gatherLocalSections, readAllHostedHistory } from './accountExport.js'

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
    let commercialSkip = null
    const fetchPage = vi.fn(async path => {
      if (path === '/me/export') return { version: 1, hosted: true, profile: { id: 'u1' }, localOnly: ['savedJobs'] }
      if (path.startsWith('/me/export/sessions')) {
        sessionCalls += 1
        return sessionCalls === 1 ? sessionsPage(100, '2026-11-01T00:00:00.000Z') : sessionsPage(4, null)
      }
      if (path.startsWith('/me/export/documents')) return { documents: [{ id: 'd1', text: 'resume text' }], nextBefore: null }
      if (path.startsWith('/me/export/companion')) return { companion: [{ id: 'c1', status: 'paired' }] }
      if (path.startsWith('/me/export/commercial')) {
        commercialSkip = Number(new URLSearchParams(path.split('?')[1] || '').get('skip') ?? 0)
        return commercialSkip === 0
          ? { commercial: Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, kind: 'signup' })), nextSkip: 100 }
          : { commercial: [{ id: 'r100', kind: 'referral' }], nextSkip: null }
      }
      if (path.startsWith('/me/export/usage')) return { usage: [{ period: '2026-12', llmCalls: 5, sttSeconds: 60 }] }
      throw new Error(`unexpected path ${path}`)
    })
    return { fetchPage, seen: () => ({ sessionCalls, commercialSkip }) }
  }

  it('follows both cursor styles and merges the local stores', async () => {
    const { fetchPage, seen } = stubFetch()
    const local = { savedJobs: [{ id: 'job-1' }], sessionHistory: { desktopWeb: [{ id: 'solo_1' }] } }
    const result = await buildAccountExport({
      fetchPage, local, readHistoryPage: null, now: () => '2027-01-02T00:00:00.000Z',
    })

    expect(result.counts).toEqual({
      hostedSessions: 104, hostedDocuments: 1, hostedCommercial: 101, localSessions: 1,
    })
    expect(result.generatedAt).toBe('2027-01-02T00:00:00.000Z')
    expect(result.notIncluded).toEqual(['byokProviderKeys', 'localRecordingMedia'])
    expect(result.local.savedJobs).toEqual([{ id: 'job-1' }])
    // Cursor paging: the second sessions request carries the first page's cursor.
    const sessionPaths = fetchPage.mock.calls.map(call => call[0]).filter(p => p.startsWith('/me/export/sessions'))
    expect(sessionPaths[1]).toContain('before=2026-11-01T00%3A00%3A00.000Z')
    expect(seen().commercialSkip).toBe(100)
  })

  it('exports only profile content when the deployment holds no hosted data', async () => {
    const fetchPage = vi.fn(async path => {
      if (path === '/me/export') return { version: 1, hosted: false, profile: { id: 'u1' } }
      if (path === '/me/export/usage') return { usage: [] }
      if (path === '/me/export/commercial?skip=0') return { commercial: [], nextSkip: null }
      throw new Error(`unexpected path ${path}`)
    })
    const result = await buildAccountExport({
      fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage: null,
    })
    expect(result.hosted.sessions).toEqual([])
    expect(fetchPage.mock.calls.map(call => call[0])).toEqual([
      '/me/export', '/me/export/commercial?skip=0', '/me/export/usage',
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

  it('never invents a credential field in the export document', async () => {
    const { fetchPage } = stubFetch()
    const result = await buildAccountExport({ fetchPage, local: { sessionHistory: { desktopWeb: [] } }, readHistoryPage: null })
    const text = JSON.stringify(result)
    expect(text).not.toContain('token')
    expect(text).not.toContain('passwordHash')
    expect(text).not.toContain('authorization')
  })
})
