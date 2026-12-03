import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSoloDraft, deleteSession, deleteSessionAsync, getSessionAsync, loadSessions, loadSessionsAsync, loadSoloDraft, saveSession, saveSoloDraft, replaceSavedEvaluationAsync } from './history.js'

const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
})

describe('session history persistence', () => {
  beforeEach(() => store.clear())

  it('stores a compact immutable interview setup snapshot', () => {
    const entry = saveSession({
      report: { overallScore: 82, verdict: 'Strong' },
      transcript: [{ role: 'candidate', text: 'Answer' }],
      config: { interviewSetup: {
        source: 'live', targetCompany: 'Acme', targetRole: 'Backend Engineer',
        selectedDocumentIds: ['d1'], customInstructions: 'Be concise',
        resumeText: 'Resume', jobDescriptionText: 'JD',
      } },
    })
    expect(entry.label).toBe('Acme · Backend Engineer')
    expect(entry.mode).toBe('live')
    expect(entry.setup).toEqual({
      selectedDocumentIds: ['d1'], playbookActive: true,
      resumeIncluded: true, jobDescriptionIncluded: true,
      language: 'English', responseStyle: 'balanced', modelStrategy: null,
    })
    expect(loadSessions()[0].company).toBe('Acme')
  })

  it('repairs a failed Live evaluation without losing transcript, Kit snapshot or creation time', async () => {
    const transcript = [{ role: 'interviewer', text: 'Q' }, { role: 'candidate', text: 'A' }]
    const before = saveSession({ runId: 'live-retry-1', report: { summary: 'Evaluation cancelled' }, transcript,
      evaluationStatus: 'cancelled', captureStatus: 'captured',
      config: { interviewSetup: { source: 'live', targetRole: 'Engineer',
        kitId: 'kit-1', resumeText: 'Private resume' } } })
    const after = await replaceSavedEvaluationAsync(before.id, { overallScore: 83, summary: 'Recovered score' },
      { expectedTranscript: transcript })
    expect(after.evaluationStatus).toBe('scored')
    expect(after.score).toBe(83)
    expect(after.ts).toBe(before.ts)
    expect(after.transcript).toEqual(before.transcript)
    expect(after.kitSnapshot.resumeText).toBe('Private resume')
    expect(loadSessions()[0].evaluationStatus).toBe('scored')
    await expect(replaceSavedEvaluationAsync(before.id, { overallScore: 90 })).rejects.toThrow(/not eligible/)
  })

  it('rejects changed transcript and invalid evaluation without changing saved data', async () => {
    const before = saveSession({ runId: 'live-retry-2', report: { summary: 'Pending' },
      evaluationStatus: 'failed', captureStatus: 'captured',
      transcript: [{ role: 'candidate', text: 'Original answer' }],
      config: { interviewSetup: { source: 'live' } } })
    await expect(replaceSavedEvaluationAsync(before.id, { overallScore: 101 })).rejects.toThrow(/numeric/)
    await expect(replaceSavedEvaluationAsync(before.id, { overallScore: 73 },
      { expectedTranscript: [{ role: 'candidate', text: 'Different' }] })).rejects.toThrow(/changed/)
    expect(loadSessions()[0].score).toBeNull()
    expect(loadSessions()[0].transcript).toEqual(before.transcript)
  })

  it('refuses to score provisional or interviewer-only history, even if called outside the UI', async () => {
    const provisional = saveSession({ runId: 'provisional-id', report: { summary: 'Pending' },
      evaluationStatus: 'pending', captureStatus: 'provisional',
      transcript: [{ role: 'candidate', text: 'Answer' }],
      config: { interviewSetup: { source: 'live' } } })
    await expect(replaceSavedEvaluationAsync(provisional.id, { overallScore: 77 }))
      .rejects.toThrow(/not eligible/)
    const interviewerOnly = saveSession({ runId: 'interviewer-id', report: { summary: 'Pending' },
      evaluationStatus: 'pending', captureStatus: 'captured',
      transcript: [{ role: 'interviewer', text: 'Question' }],
      config: { interviewSetup: { source: 'live' } } })
    await expect(replaceSavedEvaluationAsync(interviewerOnly.id, { overallScore: 77 }))
      .rejects.toThrow(/not eligible/)
    expect(loadSessions().find(row => row.id === 'provisional-id').score).toBeNull()
    expect(loadSessions().find(row => row.id === 'interviewer-id').score).toBeNull()
  })

  it('isolates interrupted Solo drafts by Kit while preserving the shared-profile draft key', () => {
    saveSoloDraft({ transcript: [{ text: 'shared draft' }], sessionId: 's-shared' })
    saveSoloDraft({ transcript: [{ text: 'kit draft' }], sessionId: 's-kit' }, 'kit-1')
    expect(loadSoloDraft().sessionId).toBe('s-shared')
    expect(loadSoloDraft('kit-1').sessionId).toBe('s-kit')
    clearSoloDraft('kit-1')
    expect(loadSoloDraft('kit-1')).toBeNull()
    expect(loadSoloDraft().sessionId).toBe('s-shared')
  })

  it('keeps a local immutable Kit context snapshot with a completed session', () => {
    const entry = saveSession({
      report: { overallScore: 91 },
      transcript: [{ role: 'candidate', text: 'A specific answer' }],
      config: { interviewSetup: {
        source: 'solo', kitId: 'kit-1', kitName: 'Backend at Acme',
        targetCompany: 'Acme', targetRole: 'Backend Engineer', candidateName: 'Ada',
        selectedDocumentIds: ['d1'], resumeText: 'Snapshot resume',
        jobDescriptionText: 'Snapshot JD', customInstructions: 'Probe tradeoffs',
        createdAt: '2026-01-02T00:00:00.000Z',
      } },
    })
    expect(entry.kitSnapshot).toMatchObject({
      id: 'kit-1', name: 'Backend at Acme', candidateName: 'Ada',
      targetRole: 'Backend Engineer', targetCompany: 'Acme',
      resumeText: 'Snapshot resume', jobDescriptionText: 'Snapshot JD',
      customInstructions: 'Probe tradeoffs', selectedDocumentIds: ['d1'],
    })
    expect(loadSessions()[0].kitSnapshot.resumeText).toBe('Snapshot resume')
  })

  it('drops oldest history first to preserve the newest session under quota pressure', () => {
    saveSession({ report: { overallScore: 50 }, transcript: [{ text: 'old'.repeat(100) }] })
    const original = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (String(value).length > 650) throw new Error('quota')
      store.set(key, String(value))
    }
    const newest = saveSession({ report: { overallScore: 90 }, transcript: [{ text: 'new' }] })
    localStorage.setItem = original
    expect(newest).not.toBeNull()
    expect(newest.storagePruned).toBe(1)
    expect(loadSessions()).toHaveLength(1)
    expect(loadSessions()[0].score).toBe(90)
  })

  it('preserves corrupt history bytes before writing a new session', () => {
    store.set('mm-sessions::guest', '{"broken confidential history":')
    const saved = saveSession({ report: { overallScore: 85 }, transcript: [{ text: 'new answer' }] })
    expect(saved).not.toBeNull()
    expect(loadSessions()).toHaveLength(1)
    expect(store.get('mm-sessions-corrupt-backup-v1::guest')).toBe('{"broken confidential history":')
  })

  it('refuses to replace unbacked-up corrupt history when quota blocks recovery', () => {
    store.set('mm-sessions::guest', '{"broken confidential history":')
    const original = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (key.includes('corrupt-backup')) throw new Error('quota')
      store.set(key, String(value))
    }
    try {
      expect(saveSession({ report: { overallScore: 90 } })).toBeNull()
      expect(store.get('mm-sessions::guest')).toBe('{"broken confidential history":')
    } finally { localStorage.setItem = original }
  })

  it('returns null when even the newest session cannot be stored', () => {
    const original = localStorage.setItem
    localStorage.setItem = () => { throw new Error('quota') }
    const result = saveSession({ report: { overallScore: 90 }, transcript: [{ text: 'new' }] })
    localStorage.setItem = original
    expect(result).toBeNull()
  })
})

describe('legacy History deletion (SQLite override)', () => {
  const originalWindow = globalThis.window
  const key = 'mm-sessions::guest'
  const backup = 'mm-sessions-corrupt-backup-v1::guest'
  const request = vi.fn(async () => ({ enabled: false }))

  beforeEach(() => {
    store.clear()
    request.mockClear()
    globalThis.window = { electronAPI: { sessionStore: { request } } }
  })
  afterEach(() => { globalThis.window = originalWindow })

  it.each([
    ['throws', () => { throw new Error('quota') }],
    ['drops the write', () => {}],
  ])('reports a legacy deletion failure when storage %s', async (_, failWrite) => {
    const raw = JSON.stringify([{ id: 'remove-session', ts: Date.now() }])
    store.set(key, raw)
    const original = localStorage.setItem
    localStorage.setItem = (storageKey, value) => storageKey === key ? failWrite() : original(storageKey, value)
    try {
      await expect(deleteSessionAsync('remove-session')).rejects.toThrow(/write failed|could not be verified/)
      expect(store.get(key)).toBe(raw)
    } finally { localStorage.setItem = original }
  })

  it('acknowledges a legacy deletion after persisting the other rows', async () => {
    const keep = { id: 'keep-session', ts: Date.now() }
    const remove = { id: 'remove-session', ts: Date.now() }
    store.set(key, JSON.stringify([keep, remove]))
    await expect(deleteSessionAsync(remove.id)).resolves.toBeUndefined()
    expect(JSON.parse(store.get(key))).toEqual([keep])
    expect(request).toHaveBeenCalledExactlyOnceWith({ op: 'status' })
  })

  it('leaves malformed legacy history intact when the backup write is dropped', async () => {
    const raw = '{"incomplete":'
    store.set(key, raw)
    const original = localStorage.setItem
    localStorage.setItem = (storageKey, value) => {
      if (storageKey !== backup) original(storageKey, value)
    }
    try {
      await expect(deleteSessionAsync('remove-session')).rejects.toThrow(/could not be backed up/)
      expect(store.get(key)).toBe(raw)
      expect(store.has(backup)).toBe(false)
    } finally { localStorage.setItem = original }
  })

  it('keeps the original malformed bytes in the scoped backup after deletion', async () => {
    const raw = '{"incomplete":'
    store.set(key, raw)
    await expect(deleteSessionAsync('remove-session')).resolves.toBeUndefined()
    expect(store.get(key)).toBe('[]')
    expect(store.get(backup)).toBe(raw)
  })

  it('keeps the synchronous legacy deletion API best-effort', () => {
    const raw = JSON.stringify([{ id: 'remove-session', ts: Date.now() }])
    store.set(key, raw)
    const original = localStorage.setItem
    localStorage.setItem = () => { throw new Error('quota') }
    try {
      expect(deleteSession('remove-session')).toBeUndefined()
      expect(store.get(key)).toBe(raw)
    } finally { localStorage.setItem = original }
  })
})

describe('desktop history migration', () => {
  const originalWindow = globalThis.window
  const originalSessionStorage = globalThis.sessionStorage

  afterEach(() => {
    globalThis.window = originalWindow
    globalThis.sessionStorage = originalSessionStorage
  })

  function desktopHistory(scope, importError) {
    const row = { id: 'legacy-run', ts: Date.now(), report: { summary: 'Saved interview' } }
    const original = JSON.stringify([row])
    store.set(`mm-sessions::${scope}`, original)
    globalThis.sessionStorage = { getItem: () => scope }
    const sessions = new Map()
    const request = vi.fn(async ({ op, runId, raw }) => {
      switch (op) {
        case 'status': return { ok: true, enabled: true }
        case 'list': return { ok: true, value: { sessions: [...sessions.values()], total: sessions.size } }
        case 'get': return { ok: true, value: sessions.get(runId) ?? null }
        case 'delete':
          sessions.delete(runId)
          return { ok: true }
        case 'import':
          if (importError) return { ok: false, code: importError }
          for (const row of JSON.parse(raw)) sessions.set(row.id, row)
          return { ok: true, value: { verified: true } }
      }
    })
    globalThis.window = { electronAPI: { sessionStore: { request } } }
    return { row, original, request }
  }

  it('keeps an already imported and deleted session closed while preserving original migration bytes', async () => {
    const { row, original } = desktopHistory('deleted-archive')
    expect((await loadSessionsAsync()).sessions).toEqual([row])
    await deleteSessionAsync(row.id)

    expect(await getSessionAsync(row.id)).toBeNull()
    expect(await getSessionAsync(row.id, { legacyReadOnly: true })).toBeNull()
    expect(store.get('mm-sessions::deleted-archive')).toBe(original)
  })

  it('opens original history as read-only only when the user chooses the failed-migration listing', async () => {
    const { row } = desktopHistory('read-only-archive', 'legacy_id_invalid_or_duplicate')
    const listing = await loadSessionsAsync()
    expect(listing.sessions).toEqual([{ ...row, legacyReadOnly: true }])

    expect(await getSessionAsync(row.id)).toBeNull()
    expect(await getSessionAsync(row.id, { legacyReadOnly: true })).toEqual({ ...row, legacyReadOnly: true })
  })

  it('does not show stale local rows when an earlier SQLite import already exists', async () => {
    const { row } = desktopHistory('changed-archive', 'legacy_source_changed')
    expect((await loadSessionsAsync()).sessions).toEqual([])
    expect(await getSessionAsync(row.id, { legacyReadOnly: true })).toBeNull()
  })

  it('does not delete in a different account after the SQLite availability check', async () => {
    const { request, row } = desktopHistory('deleting-account')
    request.mockImplementationOnce(async () => {
      globalThis.sessionStorage = { getItem: () => 'replacement-account' }
      return { ok: true, enabled: true }
    })
    await expect(deleteSessionAsync(row.id)).rejects.toThrow('account_changed')
    expect(request).toHaveBeenCalledExactlyOnceWith({ op: 'status' })
  })
})
