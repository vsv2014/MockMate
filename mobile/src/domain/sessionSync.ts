import { SESSION_LIMITS, normalizeSessionDraft, normalizeTranscript } from '../../../shared/contracts/session.js'
import { isOfflineApiError } from '../../../shared/transport/errors.js'
import type { Account, PracticeReport, SyncedSession, TranscriptTurn } from '../api'
import type { SessionDraft } from './session'

/**
 * Account-scoped offline cache and outbox for hosted session writes.
 *
 * This module deliberately has no Expo or network dependency. The adapter owns
 * file storage and the UI owns retries; both can be tested with deterministic
 * fixtures. A pending write is a complete transcript/score/notes patch, not a
 * list of turns to append, so retrying it cannot duplicate turns.
 */
export const SESSION_SYNC_LIMITS = Object.freeze({
  history: 50,
  pending: 20,
  drafts: 5,
  errorMessage: 240,
})

export type SessionSyncFailureKind = 'offline' | 'conflict' | 'error'
export type SessionSyncEntryState = 'pending' | 'offline' | 'conflict' | 'error'

export type PendingSessionWrite = {
  sessionId: string
  expectedRevision: number | null
  transcript?: TranscriptTurn[]
  notes?: string
  score?: PracticeReport | null
  /** Metadata for an offline-only session; not a confirmed history row. */
  sessionSnapshot?: SyncedSession
  updatedAt: string
  attempts: number
  nextRetryAt: number | null
  state: SessionSyncEntryState
  error?: string
}

export type SessionDraftRecord = {
  session: SyncedSession
  draft: SessionDraft
  transcript: TranscriptTurn[]
  updatedAt: string
}

export type SessionSyncState = {
  schema: 1
  ownerId: string
  account: Account | null
  history: SyncedSession[]
  pending: PendingSessionWrite[]
  drafts: SessionDraftRecord[]
}

export type SessionSyncInput = {
  sessionId: string
  expectedRevision?: number | null
  transcript?: TranscriptTurn[]
  notes?: string
  score?: PracticeReport | null
  /** Optional local metadata is committed atomically with the outbox entry. */
  session?: SyncedSession
}

export type SessionSyncStorage = {
  ensureDirectory(path: string): Promise<void>
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<void>
  remove(path: string): Promise<void>
}

export type SessionSyncFailure = {
  kind: SessionSyncFailureKind
}

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)
const cleanId = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const validId = (value: unknown, max = 128) => {
  const id = cleanId(value)
  return id.length > 0 && id.length <= max && !/[\u0000-\u001f/\\]/.test(id)
}
const validRevision = (value: unknown): value is number | null => value === null
  || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)

function ownerKey(ownerId: string) {
  const owner = cleanId(ownerId)
  if (!validId(owner)) throw new Error('This account cannot be used for offline session storage.')
  return encodeURIComponent(owner)
}

function emptyState(ownerId: string): SessionSyncState {
  return { schema: 1, ownerId, account: null, history: [], pending: [], drafts: [] }
}

function normalizeAccount(value: unknown, ownerId: string): Account | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const account = value as Account
  return account.user?.id === ownerId ? account : null
}

function safeError(kind: SessionSyncFailureKind) {
  if (kind === 'offline') return 'Not synced. Reconnect and retry from History.'
  if (kind === 'conflict') return 'Changed on another device. Review before retrying; your local changes were not overwritten.'
  return 'Could not sync this session. Your local changes are still saved; retry from History.'
}

function normalizeScore(value: unknown): PracticeReport | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Session score must be an object.')
  let size = 0
  try { size = JSON.stringify(value).length } catch { throw new Error('Session score could not be saved.') }
  if (size > SESSION_LIMITS.scoreJson!) throw new Error('Session score is too large to save offline.')
  return value as PracticeReport
}

function normalizeNotes(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Session notes must be text.')
  return value.trim().slice(0, SESSION_LIMITS.notes!)
}

function normalizePending(value: unknown, ownerId: string): PendingSessionWrite | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<PendingSessionWrite>
  if (!validId(item.sessionId) || !validRevision(item.expectedRevision)) return null
  if (!Number.isSafeInteger(item.attempts) || Number(item.attempts) < 0 || Number(item.attempts) > 100) return null
  if (!['pending', 'offline', 'conflict', 'error'].includes(item.state || '')) return null
  if (typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.updatedAt))) return null
  if (item.nextRetryAt !== null && (!Number.isSafeInteger(item.nextRetryAt) || Number(item.nextRetryAt) < 0)) return null
  let transcript: TranscriptTurn[] | undefined
  if (item.transcript !== undefined) {
    if (!Array.isArray(item.transcript)) return null
    transcript = normalizeTranscript(item.transcript) as TranscriptTurn[]
  }
  let score: PracticeReport | null | undefined
  if (hasOwn(item, 'score')) {
    try { score = normalizeScore(item.score) } catch { return null }
  }
  let notes: string | undefined
  if (hasOwn(item, 'notes')) {
    try { notes = normalizeNotes(item.notes) } catch { return null }
  }
  const sessionSnapshot = item.sessionSnapshot === undefined
    ? undefined : normalizeHistory([item.sessionSnapshot])[0]
  if (item.sessionSnapshot !== undefined && (!sessionSnapshot || sessionSnapshot._id !== item.sessionId)) return null
  return {
    sessionId: item.sessionId!,
    expectedRevision: item.expectedRevision === undefined ? null : item.expectedRevision,
    ...(transcript ? { transcript } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(score !== undefined ? { score } : {}),
    ...(sessionSnapshot ? { sessionSnapshot } : {}),
    updatedAt: item.updatedAt,
    attempts: item.attempts!,
    nextRetryAt: item.nextRetryAt ?? null,
    state: item.state!,
    ...(typeof item.error === 'string' ? { error: item.error.slice(0, SESSION_SYNC_LIMITS.errorMessage) } : {}),
  }
}

function normalizeSyncedSession(value: unknown): SyncedSession | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Partial<SyncedSession>
  if (!validId(item._id) || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) return null
  if (!['live', 'solo', 'mock', 'coding'].includes(item.mode || '')) return null
  if (item.transcript !== undefined && !Array.isArray(item.transcript)) return null
  const text = (input: unknown, limit: number) => typeof input === 'string' ? input.slice(0, limit) : undefined
  const session: SyncedSession = {
    _id: cleanId(item._id),
    mode: item.mode!,
    createdAt: item.createdAt,
    ...(item.transcript !== undefined ? { transcript: normalizeTranscript(item.transcript) as TranscriptTurn[] } : {}),
  }
  const title = text(item.title, SESSION_LIMITS.title!)
  const company = text(item.company, SESSION_LIMITS.company!)
  const role = text(item.role, SESSION_LIMITS.role!)
  const objective = text(item.objective, SESSION_LIMITS.objective!)
  const customInstructions = text(item.customInstructions, SESSION_LIMITS.customInstructions!)
  if (title !== undefined) session.title = title
  if (company !== undefined) session.company = company
  if (role !== undefined) session.role = role
  if (objective !== undefined) session.objective = objective
  if (customInstructions !== undefined) session.customInstructions = customInstructions
  if (['concise', 'balanced', 'detailed'].includes(item.responseStyle || '')) session.responseStyle = item.responseStyle
  if (item.selectedDocumentIds !== undefined) {
    if (!Array.isArray(item.selectedDocumentIds)) return null
    session.selectedDocumentIds = [...new Set(item.selectedDocumentIds
      .filter((id): id is string => typeof id === 'string')
      .map(id => id.trim()).filter(Boolean))].slice(0, SESSION_LIMITS.selectedDocumentIds!)
  }
  if (item.notes !== undefined) {
    try { session.notes = normalizeNotes(item.notes) } catch { return null }
  }
  if (typeof item.revision === 'number' && validRevision(item.revision)) session.revision = item.revision
  if (typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))) session.updatedAt = item.updatedAt
  if (hasOwn(item, 'score')) {
    try { session.score = normalizeScore(item.score) } catch { return null }
  }
  return session
}

function normalizeHistory(value: unknown): SyncedSession[] {
  if (!Array.isArray(value)) return []
  const byId = new Map<string, SyncedSession>()
  for (const candidate of value) {
    const session = normalizeSyncedSession(candidate)
    if (session) byId.set(session._id, session)
  }
  return [...byId.values()]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, SESSION_SYNC_LIMITS.history)
}

/** Apply pending overlays to any hosted snapshot, including a cache-write fallback. */
export function overlayPendingSessionWrites(
  history: SyncedSession[],
  pending: PendingSessionWrite[],
): SyncedSession[] {
  const byId = new Map(normalizeHistory(history).map(session => [session._id, session]))
  for (const entry of pending) {
    const confirmed = byId.get(entry.sessionId)
    const snapshot = entry.sessionSnapshot
    if (!confirmed && !snapshot) continue
    // Hosted list rows are summaries. Retain fuller local metadata when the
    // summary omits it, then apply only the pending patch's explicit fields.
    const base = confirmed || snapshot!
    const optimistic: SyncedSession = {
      ...(snapshot || {}), ...(confirmed || {}),
      _id: base._id, mode: base.mode, createdAt: base.createdAt,
    }
    if (entry.transcript !== undefined) optimistic.transcript = entry.transcript
    if (hasOwn(entry, 'notes')) optimistic.notes = entry.notes ?? ''
    if (hasOwn(entry, 'score')) optimistic.score = entry.score ?? null
    byId.set(entry.sessionId, optimistic)
  }
  return normalizeHistory([...byId.values()])
}

function normalizeDraft(value: unknown): SessionDraftRecord | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<SessionDraftRecord>
  const session = normalizeSyncedSession(item.session)
  if (!session || !item.draft || typeof item.draft !== 'object' || !Array.isArray(item.transcript)
    || typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.updatedAt))) return null
  const transcript = normalizeTranscript(item.transcript) as TranscriptTurn[]
  return {
    session: { ...session, transcript },
    draft: normalizeSessionDraft(item.draft),
    transcript,
    updatedAt: item.updatedAt,
  }
}

function normalizeState(value: unknown, ownerId: string): SessionSyncState {
  if (!value || typeof value !== 'object') return emptyState(ownerId)
  const item = value as Partial<SessionSyncState>
  if (item.schema !== 1 || item.ownerId !== ownerId) return emptyState(ownerId)
  const pending = Array.isArray(item.pending)
    ? item.pending.map(entry => normalizePending(entry, ownerId)).filter((entry): entry is PendingSessionWrite => entry !== null).slice(0, SESSION_SYNC_LIMITS.pending)
    : []
  return {
    schema: 1,
    ownerId,
    account: normalizeAccount(item.account, ownerId),
    history: normalizeHistory(item.history),
    pending,
    drafts: Array.isArray(item.drafts)
      ? item.drafts.map(normalizeDraft).filter((draft): draft is SessionDraftRecord => draft !== null)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, SESSION_SYNC_LIMITS.drafts)
      : [],
  }
}

/** Retry delays are bounded and deterministic; conflicts never auto-retry. */
export function sessionSyncRetryDelay(attempts: number) {
  const count = Math.max(0, Math.min(4, Math.floor(attempts)))
  return [1_000, 5_000, 30_000, 120_000, 300_000][count] ?? 300_000
}

export function sessionSyncStatus(sessionId: string, pending: PendingSessionWrite[] = []): 'synced' | SessionSyncEntryState {
  const entry = pending.find(item => item.sessionId === sessionId)
  return entry?.state || 'synced'
}

export type SessionSyncPatch = (entry: PendingSessionWrite) => Promise<SyncedSession>

/**
 * Serialize recovery network operations for one account. The caller owns one
 * lane per account so a history refresh cannot overlap a retry/preflight/patch.
 * A failed operation rejects only its caller and never blocks the next attempt.
 */
export function createSerialOperationLane() {
  let tail: Promise<void> = Promise.resolve()
  return <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation)
    tail = result.then(() => undefined, () => undefined)
    return result
  }
}

function revisionConflict(message = 'Changed elsewhere') {
  return Object.assign(new Error(message), { status: 409, code: 'revision_conflict' })
}

/**
 * Preflight a pending patch against the hosted revision before writing it.
 *
 * A revision mismatch always remains a conflict for explicit review. In
 * particular, if a previous PATCH succeeded but its local acknowledgement could
 * not be committed, never send a blind stale PATCH or silently adopt the hosted
 * row. The caller can fetch/review that row and explicitly resolve the conflict.
 */
export async function patchPendingSession(
  entry: PendingSessionWrite,
  fetchHosted: (sessionId: string) => Promise<SyncedSession>,
  patch: () => Promise<SyncedSession>,
): Promise<SyncedSession> {
  if (entry.expectedRevision === null) throw revisionConflict('Revision required')
  const hosted = await fetchHosted(entry.sessionId)
  if (hosted._id !== entry.sessionId) throw new Error('The hosted session response did not match the pending session.')
  if (hosted.revision !== entry.expectedRevision) throw revisionConflict()
  return patch()
}

/**
 * Retry complete patches in order. Conflicts are never automatically retried;
 * callers must explicitly resolve them after inspecting the server revision.
 */
export async function synchronizePendingSessions(
  store: SessionSyncStore,
  ownerId: string,
  patch: SessionSyncPatch,
  { dueOnly = false }: { dueOnly?: boolean } = {},
) {
  const entries = dueOnly ? await store.retryDue(ownerId) : await store.pending(ownerId)
  const synced: SyncedSession[] = []
  const failed: PendingSessionWrite[] = []
  for (const entry of entries) {
    if (entry.state === 'conflict') continue
    let session: SyncedSession
    try {
      session = await patch(entry)
    } catch (cause) {
      const error = cause as { status?: unknown; code?: unknown }
      const kind: SessionSyncFailureKind = isOfflineApiError(cause) ? 'offline'
        : error?.status === 409 || error?.code === 'revision_conflict' ? 'conflict' : 'error'
      const next = await store.markFailed(ownerId, entry.sessionId, { kind }, entry.updatedAt)
      if (next) failed.push(next)
      continue
    }
    // The hosted write succeeded. A local cache failure is not a network
    // failure and must not trigger a blind second PATCH with a stale revision.
    const cleared = await store.markSynced(ownerId, entry.sessionId, session, entry.updatedAt)
    if (cleared) synced.push(session)
  }
  // A newer local edit may have arrived while a request was in flight. Report
  // the remaining queue instead of claiming that everything is synchronized.
  const pending = await store.pending(ownerId)
  return { synced, failed, pending }
}

export class SessionSyncStore {
  private readonly lanes = new Map<string, Promise<void>>()

  constructor(
    private readonly rootUri: string,
    private readonly storage: SessionSyncStorage,
    private readonly now: () => number = Date.now,
  ) {}

  private path(ownerId: string) {
    return `${this.rootUri.replace(/\/+$/, '')}/${ownerKey(ownerId)}.json`
  }

  private async readState(ownerId: string): Promise<SessionSyncState> {
    const raw = await this.storage.readText(this.path(ownerId))
    if (!raw) return emptyState(ownerId)
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || parsed.schema !== 1 || parsed.ownerId !== ownerId) {
        throw new Error('invalid snapshot')
      }
      return normalizeState(parsed, ownerId)
    } catch {
      // Never turn an unreadable outbox into an empty cache and overwrite it.
      throw new Error('Offline session data is unreadable. Recover or clear it from device storage before syncing.')
    }
  }

  private async writeState(state: SessionSyncState) {
    await this.storage.ensureDirectory(this.rootUri)
    await this.storage.writeText(this.path(state.ownerId), JSON.stringify(state))
  }

  /** Reads wait for an in-flight mutation so callers never observe half a write. */
  private async readSnapshot(ownerId: string): Promise<SessionSyncState> {
    const lane = this.lanes.get(ownerKey(ownerId))
    if (lane) await lane.catch(() => {})
    return this.readState(ownerId)
  }

  /** Serialize each account's lane; different accounts stay independent. */
  private async exclusive<T>(ownerId: string, operation: () => Promise<T> | T): Promise<T> {
    const key = ownerKey(ownerId)
    const previous = this.lanes.get(key) || Promise.resolve()
    let release = () => {}
    const current = new Promise<void>(resolve => { release = resolve })
    const lane = previous.catch(() => {}).then(() => current)
    this.lanes.set(key, lane)
    await previous.catch(() => {})
    try {
      return await operation()
    } finally {
      release()
      if (this.lanes.get(key) === lane) this.lanes.delete(key)
    }
  }

  private async update<T>(ownerId: string, operation: (state: SessionSyncState) => Promise<T> | T): Promise<T> {
    return this.exclusive(ownerId, async () => {
      const state = await this.readState(ownerId)
      return operation(state)
    })
  }

  async cachedAccount(ownerId: string): Promise<Account | null> {
    return (await this.readSnapshot(ownerId)).account
  }

  async cachedHistory(ownerId: string): Promise<SyncedSession[]> {
    const state = await this.readSnapshot(ownerId)
    return overlayPendingSessionWrites(state.history, state.pending)
  }

  async pending(ownerId: string): Promise<PendingSessionWrite[]> {
    return (await this.readSnapshot(ownerId)).pending
  }

  async drafts(ownerId: string): Promise<SessionDraftRecord[]> {
    return (await this.readSnapshot(ownerId)).drafts
  }

  async cacheDraft(ownerId: string, record: SessionDraftRecord): Promise<void> {
    const normalized = normalizeDraft(record)
    if (!normalized) throw new Error('This practice draft could not be saved offline.')
    await this.update(ownerId, async state => {
      const drafts = state.drafts.filter(item => item.session._id !== normalized.session._id)
      if (drafts.length >= SESSION_SYNC_LIMITS.drafts) throw new Error('The offline draft limit was reached. Finish or discard an older draft first.')
      state.drafts = [normalized, ...drafts].slice(0, SESSION_SYNC_LIMITS.drafts)
      await this.writeState(state)
    })
  }

  async clearDraft(ownerId: string, sessionId: string): Promise<void> {
    await this.update(ownerId, async state => {
      state.drafts = state.drafts.filter(item => item.session._id !== sessionId)
      await this.writeState(state)
    })
  }

  async cacheAccount(ownerId: string, account: Account): Promise<void> {
    if (account.user?.id !== ownerId) throw new Error('The cached profile does not belong to this account.')
    await this.update(ownerId, async state => {
      state.account = account
      await this.writeState(state)
    })
  }

  async cacheHistory(ownerId: string, sessions: SyncedSession[]): Promise<void> {
    await this.update(ownerId, async state => {
      // A successful hosted list is a snapshot, not a reason to resurrect rows
      // deleted on another device. Pending local overlays remain separate.
      const incoming = normalizeHistory(sessions)
      const byId = new Map(incoming.map(session => [session._id, session]))
      // A list request can finish after a PATCH acknowledgement. Never let its
      // older revision replace the newer confirmed row it raced with. Hosted
      // list rows are summaries, so at the same revision retain fuller cached
      // fields (especially transcripts) when the summary omits them.
      for (const existing of state.history) {
        const current = byId.get(existing._id)
        if (!current) continue
        const existingRevision = existing.revision
        const currentRevision = current.revision
        if (typeof existingRevision === 'number'
          && (typeof currentRevision !== 'number' || existingRevision > currentRevision)) {
          byId.set(existing._id, existing)
        } else {
          byId.set(existing._id, { ...existing, ...current })
        }
      }
      state.history = normalizeHistory([...byId.values()])
      await this.writeState(state)
    })
  }

  /** Adds or replaces one complete local patch. No turn is appended twice. */
  async enqueue(ownerId: string, input: SessionSyncInput): Promise<PendingSessionWrite> {
    if (!validId(input.sessionId)) throw new Error('This session cannot be queued for synchronization.')
    if (input.expectedRevision !== undefined && !validRevision(input.expectedRevision)) throw new Error('This session revision is invalid.')
    if (input.transcript === undefined && input.notes === undefined && !hasOwn(input, 'score')) throw new Error('Choose transcript, notes, or score changes to synchronize.')
    return this.update(ownerId, async state => {
      const previous = state.pending.find(item => item.sessionId === input.sessionId)
      if (previous?.state === 'conflict') throw new Error('This session has a sync conflict. Review it before making another local change.')
      let transcript: TranscriptTurn[] | undefined
      if (input.transcript !== undefined) {
        if (!Array.isArray(input.transcript)) throw new Error('Transcript must be a list of turns.')
        transcript = normalizeTranscript(input.transcript) as TranscriptTurn[]
      }
      const notes = input.notes !== undefined ? normalizeNotes(input.notes) : undefined
      const score = hasOwn(input, 'score') ? normalizeScore(input.score) : undefined
      const existingSnapshot = state.history.find(item => item._id === input.sessionId)
      const sessionSnapshot = input.session === undefined
        ? previous?.sessionSnapshot || (existingSnapshot ? normalizeHistory([existingSnapshot])[0] : undefined)
        : normalizeHistory([input.session])[0]
      if (input.session !== undefined && (!sessionSnapshot || sessionSnapshot._id !== input.sessionId)) {
        throw new Error('The local session metadata does not match this sync entry.')
      }
      // Monotonic per-session update times distinguish a newer edit even when
      // the device clock has several writes in the same millisecond.
      const previousTime = previous ? Date.parse(previous.updatedAt) : NaN
      const timestamp = Number.isFinite(previousTime) ? Math.max(this.now(), previousTime + 1) : this.now()
      const entry: PendingSessionWrite = {
        sessionId: input.sessionId,
        expectedRevision: input.expectedRevision !== undefined ? input.expectedRevision : previous?.expectedRevision ?? null,
        ...(transcript !== undefined ? { transcript } : previous?.transcript !== undefined ? { transcript: previous.transcript } : {}),
        ...(notes !== undefined ? { notes } : hasOwn(previous || {}, 'notes') ? { notes: previous!.notes } : {}),
        ...(score !== undefined ? { score } : hasOwn(previous || {}, 'score') ? { score: previous!.score } : {}),
        ...(sessionSnapshot ? { sessionSnapshot } : {}),
        updatedAt: new Date(timestamp).toISOString(),
        attempts: previous?.attempts || 0,
        nextRetryAt: null,
        state: 'pending',
      }
      const without = state.pending.filter(item => item.sessionId !== input.sessionId)
      if (without.length >= SESSION_SYNC_LIMITS.pending) throw new Error('The offline sync queue is full. Sync or discard an older session first.')
      state.pending = [...without, entry]
      await this.writeState(state)
      return entry
    })
  }

  /** A confirmed server response clears only the exact patch it acknowledged. */
  async markSynced(ownerId: string, sessionId: string, session?: SyncedSession, expectedUpdatedAt?: string): Promise<boolean> {
    return this.update(ownerId, async state => {
      const current = state.pending.find(item => item.sessionId === sessionId)
      if (!current) return false
      const confirmed = session ? normalizeHistory([session])[0] : undefined
      if (session && (!confirmed || confirmed._id !== sessionId)) {
        throw new Error('The hosted session response was invalid; the local patch is still saved.')
      }
      const existing = state.history.find(item => item._id === sessionId)
      if (confirmed && typeof existing?.revision === 'number' && typeof confirmed.revision === 'number'
        && existing.revision > confirmed.revision) {
        // A late older response must not overwrite a newer confirmed row or
        // clear a patch that still needs review against that newer row.
        return false
      }
      if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
        // The older request did reach the host. Keep its confirmed base, but do
        // not clear or overwrite the newer local patch that arrived meanwhile.
        if (confirmed) {
          const byId = new Map(state.history.map(item => [item._id, item]))
          byId.set(confirmed._id, confirmed)
          state.history = normalizeHistory([...byId.values()])
          await this.writeState(state)
        }
        return false
      }
      state.pending = state.pending.filter(item => item.sessionId !== sessionId)
      state.drafts = state.drafts.filter(item => item.session._id !== sessionId)
      if (confirmed) {
        const byId = new Map(state.history.map(item => [item._id, item]))
        byId.set(confirmed._id, confirmed)
        state.history = normalizeHistory([...byId.values()])
      }
      await this.writeState(state)
      return true
    })
  }

  /** Records a safe, non-content failure and leaves the local patch intact. */
  async markFailed(ownerId: string, sessionId: string, failure: SessionSyncFailure, expectedUpdatedAt?: string): Promise<PendingSessionWrite | null> {
    return this.update(ownerId, async state => {
      const previous = state.pending.find(item => item.sessionId === sessionId)
      if (!previous || (expectedUpdatedAt !== undefined && previous.updatedAt !== expectedUpdatedAt)) return null
      const attempts = previous.attempts + 1
      const entry: PendingSessionWrite = {
        ...previous,
        attempts,
        state: failure.kind,
        error: safeError(failure.kind),
        nextRetryAt: failure.kind === 'conflict' ? null : this.now() + sessionSyncRetryDelay(attempts),
      }
      state.pending = state.pending.map(item => item.sessionId === sessionId ? entry : item)
      await this.writeState(state)
      return entry
    })
  }

  /**
   * Explicitly adopt a freshly fetched hosted revision for a reviewed conflict.
   * The local patch remains intact; the hosted row is cached so discarding the
   * patch later reveals the hosted version rather than losing it.
   */
  async resolveConflict(
    ownerId: string,
    sessionId: string,
    hosted: SyncedSession,
    expectedUpdatedAt?: string,
  ): Promise<boolean> {
    const confirmed = normalizeHistory([hosted])[0]
    if (!confirmed || confirmed._id !== sessionId || !validRevision(confirmed.revision) || confirmed.revision === null) {
      throw new Error('The hosted session has no usable revision; its changes were not overwritten.')
    }
    return this.update(ownerId, async state => {
      const current = state.pending.find(item => item.sessionId === sessionId)
      if (!current || current.state !== 'conflict'
        || (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt)) return false
      const byId = new Map(state.history.map(item => [item._id, item]))
      const existing = byId.get(confirmed._id)
      // A review dialog can remain open while another refresh arrives. Never
      // replace a newer confirmed cached row with the older fetched snapshot.
      if (existing && typeof existing.revision === 'number' && existing.revision > confirmed.revision!) return false
      byId.set(confirmed._id, confirmed)
      state.history = normalizeHistory([...byId.values()])
      const { error: _error, ...withoutError } = current
      state.pending = state.pending.map(item => item.sessionId === sessionId ? {
        ...withoutError,
        expectedRevision: confirmed.revision!,
        state: 'pending',
        nextRetryAt: null,
      } : item)
      await this.writeState(state)
      return true
    })
  }

  /** Explicit user action only: discard this device's unconfirmed local patch. */
  async discardPending(ownerId: string, sessionId: string): Promise<boolean> {
    return this.update(ownerId, async state => {
      const before = state.pending.length
      state.pending = state.pending.filter(item => item.sessionId !== sessionId)
      if (state.pending.length === before) return false
      state.drafts = state.drafts.filter(item => item.session._id !== sessionId)
      await this.writeState(state)
      return true
    })
  }

  async retryDue(ownerId: string, at = this.now()): Promise<PendingSessionWrite[]> {
    const state = await this.readSnapshot(ownerId)
    return state.pending.filter(item => item.state !== 'conflict' && item.attempts < 5
      && (item.nextRetryAt === null || item.nextRetryAt <= at))
  }

  async clear(ownerId: string): Promise<void> {
    // Explicit account-data removal must also recover an unreadable file.
    // Normal reads/enqueues still fail closed rather than overwriting it.
    await this.exclusive(ownerId, async () => {
      await this.storage.remove(this.path(ownerId))
    })
  }
}
