import { describe, expect, it, vi } from 'vitest'
import {
  SESSION_SYNC_LIMITS,
  SessionSyncStore,
  createSerialOperationLane,
  overlayPendingSessionWrites,
  patchPendingSession,
  sessionSyncRetryDelay,
  sessionSyncStatus,
  synchronizePendingSessions,
  type SessionSyncStorage,
} from './sessionSync'
import type { Account, SyncedSession, TranscriptTurn } from '../api'
import { normalizeSessionDraft } from '../../../shared/contracts/session.js'
import { ApiError } from '../../../shared/transport/errors.js'

class MemoryStorage implements SessionSyncStorage {
  values = new Map<string, string>()
  async ensureDirectory() {}
  async readText(path: string) { return this.values.get(path) ?? null }
  async writeText(path: string, text: string) { this.values.set(path, text) }
  async remove(path: string) { this.values.delete(path) }
}

const owner = 'account-a'
const session = (id: string, revision = 0): SyncedSession => ({
  _id: id,
  mode: 'mock',
  title: `Session ${id}`,
  createdAt: new Date(1_800_000_000_000 + Number(id.replace(/\D/g, '') || 0)).toISOString(),
  revision,
})
const account: Account = {
  user: { id: owner, name: 'A', email: 'a@test.invalid' },
  plan: 'free',
  usage: { llmCalls: 1, sttSeconds: 2 },
  limits: { llmCalls: null, sttSeconds: null },
}
const turns: TranscriptTurn[] = [
  { role: 'interviewer', text: 'Tell me about yourself.', kind: 'question', ts: 1 },
  { role: 'candidate', text: 'I build interview tools.', kind: 'answer', ts: 2 },
]

function store(now = () => 1_800_000_000_000) {
  const storage = new MemoryStorage()
  return { storage, store: new SessionSyncStore('file:///sync', storage, now) }
}

describe('offline mobile session cache and outbox', () => {
  it('keeps a bounded, deduplicated recent history and profile readable offline', async () => {
    const { store: sync } = store()
    await sync.cacheAccount(owner, account)
    await sync.cacheHistory(owner, [session('1'), session('1', 2), session('2')])
    expect(await sync.cachedAccount(owner)).toEqual(account)
    expect((await sync.cachedHistory(owner)).map(item => item._id)).toEqual(['2', '1'])
    expect((await sync.cachedHistory(owner))[1]?.revision).toBe(2)

    await sync.cacheHistory(owner, Array.from({ length: SESSION_SYNC_LIMITS.history + 5 }, (_, i) => session(String(i + 1))))
    expect((await sync.cachedHistory(owner))).toHaveLength(SESSION_SYNC_LIMITS.history)
    expect(await sync.cachedAccount('account-b')).toBeNull()
  })

  it('never restores a profile under a different account owner', async () => {
    const { storage, store: sync } = store()
    await expect(sync.cacheAccount(owner, { ...account, user: { ...account.user, id: 'account-b' } })).rejects.toThrow('does not belong')
    storage.values.set('file:///sync/account-a.json', JSON.stringify({ schema: 1, ownerId: owner, account: { ...account, user: { ...account.user, id: 'account-b' } } }))
    expect(await sync.cachedAccount(owner)).toBeNull()
  })

  it('persists a bounded mid-session draft and clears it only after confirmation', async () => {
    const { store: sync } = store()
    const draft = normalizeSessionDraft({ mode: 'mock', role: 'SWE', objective: 'Practice' })
    await sync.cacheDraft(owner, { session: session('1'), draft, transcript: turns, updatedAt: new Date().toISOString() })
    expect((await sync.drafts(owner))[0]?.transcript).toEqual(turns)
    expect((await sync.drafts('account-b'))).toEqual([])
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.markSynced(owner, '1', { ...session('1', 1), transcript: turns })
    expect(await sync.drafts(owner)).toEqual([])
  })

  it('queues a complete patch and replaces the same session instead of duplicating turns', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: [...turns, { role: 'interviewer', text: 'Why this?', kind: 'followup', ts: 3 }] })
    const pending = await sync.pending(owner)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.transcript).toHaveLength(3)
    expect(pending[0]?.expectedRevision).toBe(0)
    expect(sessionSyncStatus('1', pending)).toBe('pending')
  })

  it('preserves notes through cached overlays and explicit empty-note patches', async () => {
    const { store: sync } = store()
    await sync.cacheHistory(owner, [{ ...session('1', 2), notes: 'Hosted notes' }])
    await sync.cacheHistory(owner, [{ ...session('1', 2), notes: '' }])
    expect((await sync.cachedHistory(owner))[0]?.notes).toBe('')
    await sync.cacheHistory(owner, [{ ...session('1', 2), notes: 'Hosted notes' }])
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 2, notes: 'Offline notes' })
    expect((await sync.pending(owner))[0]).toMatchObject({ notes: 'Offline notes', expectedRevision: 2 })
    expect((await sync.cachedHistory(owner))[0]?.notes).toBe('Offline notes')

    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 2, notes: '' })
    expect((await sync.pending(owner))[0]?.notes).toBe('')
    expect((await sync.cachedHistory(owner))[0]?.notes).toBe('')
    await sync.markFailed(owner, '1', { kind: 'conflict' })
    expect((await sync.pending(owner))[0]?.notes).toBe('')
  })

  it('clears a pending patch only after the confirmed server session arrives', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const confirmed = { ...session('1', 1), transcript: turns }
    await sync.markSynced(owner, '1', confirmed)
    expect(await sync.pending(owner)).toEqual([])
    expect((await sync.cachedHistory(owner)).filter(item => item._id === '1')).toHaveLength(1)
    expect(sessionSyncStatus('1', await sync.pending(owner))).toBe('synced')
  })

  it('preserves a conflict and never automatically retries or overwrites it', async () => {
    let now = 1_800_000_000_000
    const { store: sync } = store(() => now)
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const conflict = await sync.markFailed(owner, '1', { kind: 'conflict' })
    expect(conflict).toMatchObject({ state: 'conflict', nextRetryAt: null, attempts: 1 })
    now += 1_000_000
    expect(await sync.retryDue(owner, now)).toEqual([])
    expect((await sync.pending(owner))[0]?.transcript).toEqual(turns)
    expect(await sync.discardPending(owner, '1')).toBe(true)
    expect(await sync.pending(owner)).toEqual([])
  })

  it('uses bounded backoff for offline retries and retains the local patch', async () => {
    let now = 1_000
    const { store: sync } = store(() => now)
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const first = await sync.markFailed(owner, '1', { kind: 'offline' })
    expect(first?.nextRetryAt).toBe(now + sessionSyncRetryDelay(1))
    expect(await sync.retryDue(owner, now)).toEqual([])
    now = first!.nextRetryAt!
    expect(await sync.retryDue(owner, now)).toHaveLength(1)
    expect((await sync.pending(owner))[0]?.transcript).toEqual(turns)
  })

  it('distinguishes network retries from local credential and storage failures', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const localFailure = await synchronizePendingSessions(sync, owner, async () => {
      throw new ApiError('Could not clear the saved session.', 0)
    })
    expect(localFailure.failed[0]).toMatchObject({ state: 'error' })
    expect((await sync.pending(owner))[0]?.transcript).toEqual(turns)

    await sync.enqueue(owner, { sessionId: '2', expectedRevision: 0, transcript: turns })
    const networkFailure = await synchronizePendingSessions(sync, owner, async () => {
      throw new ApiError('Can’t reach MockMate.', 0, { code: 'network_unavailable' })
    })
    expect(networkFailure.failed[0]).toMatchObject({ state: 'offline' })
    expect((await sync.pending(owner)).find(item => item.sessionId === '2')?.transcript).toEqual(turns)
  })

  it('normalizes transcript limits and rejects oversized score data', async () => {
    const { store: sync } = store()
    await expect(sync.enqueue(owner, {
      sessionId: '1', expectedRevision: 0,
      transcript: [{ role: 'candidate', text: 'x'.repeat(20_000) }],
    })).resolves.toMatchObject({ transcript: [{ text: expect.stringMatching(/^x+$/) }] })
    await expect(sync.enqueue(owner, {
      sessionId: '2', expectedRevision: 0,
      score: { summary: 'x'.repeat(40_000) },
    })).rejects.toThrow('too large')
  })

  it('drops malformed cached rows without rendering or replacing the snapshot', async () => {
    const { storage, store: sync } = store()
    const raw = JSON.stringify({ schema: 1, ownerId: owner, history: [{ ...session('bad'), mode: 'not-a-mode' }], pending: [], drafts: [] })
    storage.values.set('file:///sync/account-a.json', raw)
    expect(await sync.cachedHistory(owner)).toEqual([])
    expect(storage.values.get('file:///sync/account-a.json')).toBe(raw)
  })

  it('does not hide an unreadable outbox or overwrite it with an empty cache', async () => {
    const { storage, store: sync } = store()
    storage.values.set('file:///sync/account-a.json', '{not-json')
    await expect(sync.pending(owner)).rejects.toThrow('unreadable')
    expect(storage.values.get('file:///sync/account-a.json')).toBe('{not-json')
    await expect(sync.clear(owner)).resolves.toBeUndefined()
    expect(storage.values.has('file:///sync/account-a.json')).toBe(false)
  })

  it('does not turn a cache commit failure into a second hosted patch', async () => {
    const { storage, store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    vi.spyOn(storage, 'writeText').mockRejectedValueOnce(new Error('disk full'))
    const patch = vi.fn(async () => ({ ...session('1', 1), transcript: turns }))
    await expect(synchronizePendingSessions(sync, owner, patch)).rejects.toThrow('disk full')
    expect(patch).toHaveBeenCalledTimes(1)
    expect((await sync.pending(owner))[0]?.attempts).toBe(0)
  })

  it('keeps a cache-write failure conflicted instead of blindly repatching', async () => {
    const { storage, store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const confirmed = { ...session('1', 1), transcript: turns }
    vi.spyOn(storage, 'writeText').mockRejectedValueOnce(new Error('disk full'))
    const hostedResponses = [session('1'), confirmed]
    const fetchHosted = vi.fn(async (_id: string) => hostedResponses.shift()!)
    const patch = vi.fn(async () => confirmed)
    const run = () => synchronizePendingSessions(sync, owner, entry => patchPendingSession(entry, fetchHosted, patch))

    await expect(run()).rejects.toThrow('disk full')
    expect(patch).toHaveBeenCalledTimes(1)
    const result = await run()
    expect(result.synced).toEqual([])
    expect(result.failed[0]).toMatchObject({ sessionId: '1', state: 'conflict' })
    expect(result.pending[0]).toMatchObject({
      sessionId: '1', state: 'conflict', expectedRevision: 0, transcript: turns,
    })
    expect(fetchHosted).toHaveBeenCalledTimes(2)
    // The second run prefetched the hosted row and required explicit review;
    // it did not PATCH again or silently adopt the hosted revision.
    expect(patch).toHaveBeenCalledTimes(1)
  })

  it('preflights a revision mismatch without sending a blind patch', async () => {
    const { store: sync } = store()
    const pending = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const patch = vi.fn(async () => ({ ...session('1', 1), transcript: turns }))
    const hosted = {
      ...session('1', 2),
      transcript: [{ role: 'candidate' as const, text: 'A different hosted answer', kind: 'answer' as const }],
    }
    await expect(patchPendingSession(pending, async () => hosted, patch)).rejects.toMatchObject({
      status: 409,
      code: 'revision_conflict',
    })
    expect(patch).not.toHaveBeenCalled()
    expect((await sync.pending(owner))[0]?.transcript).toEqual(turns)
  })

  it('keeps confirmed history separate from pending overlays and discard', async () => {
    const { store: sync } = store()
    await sync.cacheHistory(owner, [session('1')])
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    expect((await sync.cachedHistory(owner))[0]?.transcript).toEqual(turns)
    await sync.cacheHistory(owner, [])
    expect((await sync.cachedHistory(owner))[0]?.transcript).toEqual(turns)
    await sync.discardPending(owner, '1')
    expect(await sync.cachedHistory(owner)).toEqual([])

    await sync.enqueue(owner, { sessionId: 'offline-only', expectedRevision: 0, transcript: turns, session: session('offline-only') })
    expect((await sync.cachedHistory(owner)).map(item => item._id)).toEqual(['offline-only'])
    await sync.discardPending(owner, 'offline-only')
    expect(await sync.cachedHistory(owner)).toEqual([])
  })

  it('keeps full local metadata when a hosted history row is only a summary', async () => {
    const { store: sync } = store()
    const full = { ...session('1'), transcript: turns, objective: 'Keep this context', notes: 'Keep these notes', score: { overallScore: 7 } }
    await sync.cacheHistory(owner, [full])
    const { transcript: _transcript, notes: _notes, score: _score, ...summary } = full
    // A summary-only refresh must not erase confirmed full data even when there
    // is no pending patch to provide the overlay.
    await sync.cacheHistory(owner, [summary])
    expect((await sync.cachedHistory(owner))[0]).toMatchObject({
      objective: 'Keep this context', transcript: turns, notes: 'Keep these notes', score: { overallScore: 7 },
    })
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, score: { overallScore: 8 } })
    await sync.cacheHistory(owner, [summary])
    expect((await sync.cachedHistory(owner))[0]).toMatchObject({
      objective: 'Keep this context', transcript: turns, notes: 'Keep these notes', score: { overallScore: 8 },
    })
  })

  it('overlays pending patches on fresh hosted rows without rewriting the cache', async () => {
    const { storage, store: sync } = store()
    const full = { ...session('1'), transcript: turns, objective: 'Keep this context', notes: 'Hosted notes' }
    await sync.cacheHistory(owner, [full])
    const localTurns = [...turns, { role: 'candidate' as const, text: 'Local answer', kind: 'answer' as const }]
    await sync.enqueue(owner, {
      sessionId: '1', expectedRevision: 0, transcript: localTurns, notes: 'Local notes',
      session: { ...full, transcript: localTurns, notes: 'Local notes' },
    })
    const before = storage.values.get('file:///sync/account-a.json')
    const freshHosted = { ...session('1', 2), title: 'Fresh hosted title' }
    const merged = overlayPendingSessionWrites([freshHosted], await sync.pending(owner))
    expect(merged[0]).toMatchObject({
      title: 'Fresh hosted title', revision: 2, objective: 'Keep this context', transcript: localTurns, notes: 'Local notes',
    })
    expect(storage.values.get('file:///sync/account-a.json')).toBe(before)
  })

  it('does not let a stale hosted list overwrite a newer confirmed revision', async () => {
    const { store: sync } = store()
    await sync.cacheHistory(owner, [session('1', 3)])
    await sync.cacheHistory(owner, [session('1', 2)])
    expect((await sync.cachedHistory(owner))[0]?.revision).toBe(3)
  })

  it('serializes simultaneous account writes instead of losing a queue entry', async () => {
    const { store: sync } = store()
    await Promise.all([
      sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns }),
      sync.enqueue(owner, { sessionId: '2', expectedRevision: 0, transcript: [] }),
    ])
    expect((await sync.pending(owner)).map(item => item.sessionId).sort()).toEqual(['1', '2'])
  })

  it('keeps a newer local edit when an older hosted response finishes late', async () => {
    const { store: sync } = store()
    const first = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let started!: () => void
    const patchStarted = new Promise<void>(resolve => { started = resolve })
    const synchronization = synchronizePendingSessions(sync, owner, async () => {
      started()
      await gate
      return { ...session('1', 1), transcript: turns }
    })
    await patchStarted
    const newerTurns = [...turns, { role: 'candidate' as const, text: 'A newer answer', kind: 'answer' as const }]
    const newer = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 1, transcript: newerTurns })
    expect(newer.updatedAt).not.toBe(first.updatedAt)
    release()
    const result = await synchronization
    expect(result.synced).toEqual([])
    expect(result.pending).toHaveLength(1)
    expect(result.pending[0]).toMatchObject({ expectedRevision: 1, transcript: newerTurns })
  })

  it('does not expose another account’s cache or pending writes', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    expect(await sync.pending('account-b')).toEqual([])
    await sync.clear(owner)
    expect(await sync.cachedHistory(owner)).toEqual([])
  })

  it('retries complete patches once and records conflicts without dropping local data', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const patch = vi.fn(async () => ({ ...session('1', 1), transcript: turns }))
    const result = await synchronizePendingSessions(sync, owner, patch)
    expect(result.synced).toHaveLength(1)
    expect(result.failed).toEqual([])
    expect(patch).toHaveBeenCalledTimes(1)
    expect(await sync.pending(owner)).toEqual([])

    await sync.enqueue(owner, { sessionId: '2', expectedRevision: 0, transcript: turns })
    const conflict = await synchronizePendingSessions(sync, owner, async () => {
      throw Object.assign(new Error('changed'), { status: 409, code: 'revision_conflict' })
    })
    expect(conflict.failed[0]).toMatchObject({ sessionId: '2', state: 'conflict' })
    expect((await sync.pending(owner))[0]?.transcript).toEqual(turns)
  })

  it('does not silently replace a conflict when another local edit arrives', async () => {
    const { store: sync } = store()
    await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.markFailed(owner, '1', { kind: 'conflict' })
    await expect(sync.enqueue(owner, { sessionId: '1', expectedRevision: 1, transcript: [] })).rejects.toThrow('conflict')
  })

  it('requires an explicit hosted revision to resolve a conflict without losing either side', async () => {
    const { store: sync } = store()
    const pending = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.markFailed(owner, '1', { kind: 'conflict' })
    const hosted: SyncedSession = { ...session('1', 4), transcript: [{ role: 'candidate', text: 'Hosted answer', kind: 'answer' }] }
    expect(await sync.resolveConflict(owner, '1', hosted, 'not-the-current-edit')).toBe(false)
    expect((await sync.pending(owner))[0]?.state).toBe('conflict')
    expect(await sync.resolveConflict(owner, '1', hosted, pending.updatedAt)).toBe(true)
    expect((await sync.pending(owner))[0]).toMatchObject({ expectedRevision: 4, state: 'pending', transcript: turns })
    expect((await sync.cachedHistory(owner))[0]?.transcript).toEqual(turns)
    await sync.discardPending(owner, '1')
    expect((await sync.cachedHistory(owner))[0]?.transcript).toEqual(hosted.transcript)
  })

  it('does not adopt a stale hosted row over a newer cached revision', async () => {
    const { store: sync } = store()
    const pending = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.markFailed(owner, '1', { kind: 'conflict' })
    await sync.cacheHistory(owner, [session('1', 5)])
    expect(await sync.resolveConflict(owner, '1', session('1', 4), pending.updatedAt)).toBe(false)
    expect((await sync.pending(owner))[0]).toMatchObject({ state: 'conflict', expectedRevision: 0 })
    expect((await sync.cachedHistory(owner))[0]?.revision).toBe(5)
  })

  it('does not let a late older acknowledgement overwrite a newer confirmed row', async () => {
    const { store: sync } = store()
    const pending = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    const newerTurns = [{ role: 'candidate' as const, text: 'Newer hosted answer', kind: 'answer' as const }]
    await sync.cacheHistory(owner, [{ ...session('1', 2), transcript: newerTurns }])
    expect(await sync.markSynced(owner, '1', { ...session('1', 1), transcript: turns }, pending.updatedAt)).toBe(false)
    expect(await sync.pending(owner)).toHaveLength(1)
    expect((await sync.cachedHistory(owner))[0]?.revision).toBe(2)
    await sync.discardPending(owner, '1')
    expect((await sync.cachedHistory(owner))[0]?.transcript).toEqual(newerTurns)
  })

  it('ignores a late acknowledgement after its pending entry was discarded', async () => {
    const { store: sync } = store()
    const pending = await sync.enqueue(owner, { sessionId: '1', expectedRevision: 0, transcript: turns })
    await sync.discardPending(owner, '1')
    expect(await sync.markSynced(owner, '1', { ...session('1', 1), transcript: turns }, pending.updatedAt)).toBe(false)
    expect(await sync.pending(owner)).toEqual([])
    expect(await sync.cachedHistory(owner)).toEqual([])
  })

  it('serializes reconnect refresh and retry work and recovers after failure', async () => {
    const lane = createSerialOperationLane()
    const events: string[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let markStarted!: () => void
    const started = new Promise<void>(resolve => { markStarted = resolve })
    const refresh = lane(async () => {
      events.push('refresh:start')
      markStarted()
      await gate
      events.push('refresh:end')
      throw new Error('refresh failed')
    })
    const retry = lane(async () => {
      events.push('retry:start')
      events.push('retry:end')
      return 'synced'
    })
    await started
    expect(events).toEqual(['refresh:start'])
    const refreshResult = expect(refresh).rejects.toThrow('refresh failed')
    release()
    await refreshResult
    await expect(retry).resolves.toBe('synced')
    expect(events).toEqual(['refresh:start', 'refresh:end', 'retry:start', 'retry:end'])
  })
})
