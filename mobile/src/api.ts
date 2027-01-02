import * as SecureStore from 'expo-secure-store'
import { CompanionSessionStore, stopCompanionRelay, type CompanionCleanupResult } from './domain/companionSession'
import { ApiError } from '../../shared/transport/errors.js'
import { fetchWithDeadline, releaseResponse } from '../../shared/transport/httpCore.js'
import { createAuthenticationGeneration, createCredentialGeneration } from '../../shared/auth/sessionGeneration.js'
import { normalizeReceivedCompanionSnapshot } from '../../shared/contracts/companion.js'

export { ApiError }

const TOKEN_KEY = 'mockmate.auth.token'
const OWNER_ID_KEY = 'mockmate.auth.owner-id'
const companionSessionStore = new CompanionSessionStore(SecureStore)
const configuredBase = (process.env.EXPO_PUBLIC_API_BASE || '').trim().replace(/\/$/, '')

export type User = {
  id: string
  name: string
  email: string
  plan?: string
  targetRole?: string
  language?: string
  createdAt?: string
  preferences?: {
    mobilePlaybook?: string
    mobileResponseStyle?: 'concise' | 'balanced' | 'detailed'
  }
}

export type Account = {
  user: User
  plan: string
  usage: { llmCalls: number; sttSeconds: number; period?: string }
  limits: { llmCalls: number | null; sttSeconds: number | null }
}

export type PracticeReport = { overallScore?: number; summary?: string; improvements?: string[] }

export type SyncedSession = {
  _id: string
  /** Server write counter. Send it back as expectedRevision so stale writes get a 409. */
  revision?: number
  mode: 'live' | 'solo' | 'mock' | 'coding'
  title?: string
  company?: string
  role?: string
  objective?: string
  customInstructions?: string
  responseStyle?: 'concise' | 'balanced' | 'detailed'
  selectedDocumentIds?: string[]
  createdAt: string
  updatedAt?: string
  transcript?: TranscriptTurn[]
  /** Editable session notes returned by hosted list/create/get/PATCH responses. */
  notes?: string
  score?: PracticeReport | null
}

export type HostedDocument = {
  id: string
  name: string
  type: 'resume' | 'jd' | 'knowledge' | 'supporting' | 'training' | 'document'
  chars: number
  createdAt: string
}

export type InterviewTurn = { say: string; kind?: 'question' | 'followup'; questionNumber?: number }
export type Hint = { fullAnswer?: string; sampleAnswer?: string; opener?: string; keyPoints?: string[]; skip?: boolean; confidence?: string }
export type TranscriptTurn = { role: 'interviewer' | 'candidate' | 'assistant'; text: string; kind?: 'question' | 'followup' | 'answer'; ts?: number }
export type TranscriptionResult = { transcript: string; duration: number; degraded?: boolean; fallback?: 'typed-input'; provider?: string }
export type LiveCompanionHint = {
  opener?: string
  keyPoints?: string[]
  watchOut?: string
  fullAnswer?: string
  confidence?: string
  incomplete?: boolean
}
export type LiveCompanionSnapshot = {
  questionId: string
  question: string
  status: 'waiting' | 'thinking' | 'ready' | 'failed'
  hint: LiveCompanionHint | null
  updatedAt: string
}
export type LiveCompanionState = {
  status: 'waiting' | 'paired' | 'expired'
  codeExpiresAt: string | null
  expiresAt: string
  snapshotRevision: number
  snapshot: LiveCompanionSnapshot | null
}

const credentialGeneration = createCredentialGeneration()
const authenticationGeneration = createAuthenticationGeneration()
let logoutFence: { token: string | null; revision: number } | null = null

type RequestCredential = { token: string | null; revision: number }
type RequestOptions = RequestInit & {
  auth?: boolean
  timeoutMs?: number
  credential?: RequestCredential
  allowStaleSuccess?: boolean
  /** Internal cleanup only: use the captured bearer without touching newer local state. */
  allowStaleCredential?: boolean
  /** Logout performs its own compare-and-set cleanup after the response. */
  invalidateCredential?: boolean
}

const staleSession = () => new ApiError('This request belongs to a previous session.', 401)

function assertCredentialCurrent(credential: RequestCredential) {
  if (!credentialGeneration.isCurrent(credential.revision)) throw staleSession()
}

async function readRequestCredential(): Promise<RequestCredential> {
  const revision = credentialGeneration.snapshot()
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (!credentialGeneration.isCurrent(revision)
    || (logoutFence && token === logoutFence.token && credentialGeneration.isCurrent(logoutFence.revision))) {
    throw staleSession()
  }
  return { token, revision }
}

async function readLogoutCredential(): Promise<RequestCredential> {
  try {
    return await readRequestCredential()
  } catch (error) {
    // A stale generation and an unavailable SecureStore are different outcomes.
    // Neither may be collapsed into a missing credential and then allowed to
    // clear a replacement account's pairing during logout cleanup.
    if (error instanceof ApiError) throw error
    throw new ApiError('Could not securely restore this session. Check this device’s secure storage and retry.', 0)
  }
}

const credentialCleanupError = () => new ApiError(
  'Could not clear the saved session. Check this device’s secure storage and retry.', 0,
)

/** Compare the exact token and revision inside the serialized storage write lane. */
async function clearRequestCredential(credential: RequestCredential, {
  clearOwner = false,
  requireRemoval = false,
} = {}) {
  return credentialGeneration.exclusive(async () => {
    const stale = () => ({ credentialCleared: false, ownerCleared: true, stale: true })
    const failed = () => ({ credentialCleared: false, ownerCleared: false, stale: false })
    if (!credentialGeneration.isCurrent(credential.revision)) return stale()
    let latestToken: string | null
    try { latestToken = await SecureStore.getItemAsync(TOKEN_KEY) } catch {
      if (requireRemoval) throw credentialCleanupError()
      return failed()
    }
    if (!credentialGeneration.isCurrent(credential.revision) || latestToken !== credential.token) return stale()
    try {
      await SecureStore.deleteItemAsync(TOKEN_KEY)
    } catch {
      // Do not advance the generation or report ownership when the old token is
      // still present. Hosted deletion remains best-effort; interactive logout
      // and 401 cleanup fail visibly instead of running against an uncleared credential.
      if (requireRemoval) throw credentialCleanupError()
      return failed()
    }
    // Fence the captured credential only after SecureStore confirms removal.
    // The exclusive lane prevents a replacement write between compare and delete.
    const revision = credentialGeneration.advance()
    let ownerCleared = true
    if (clearOwner) {
      try { await SecureStore.deleteItemAsync(OWNER_ID_KEY) } catch { ownerCleared = false }
    }
    const credentialCleared = credentialGeneration.isCurrent(revision)
    return {
      credentialCleared,
      // A replacement login owns any remaining owner key; do not warn or clear it.
      ownerCleared: credentialCleared ? ownerCleared : true,
      stale: !credentialCleared,
    }
  })
}

export function apiConfigured() { return Boolean(configuredBase) }

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  if (!configuredBase) throw new ApiError('Connect a hosted MockMate API before signing in.', 0)
  if (!/^https:\/\//i.test(configuredBase) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configuredBase)) {
    throw new ApiError('MockMate mobile requires an HTTPS API.', 0)
  }

  const {
    auth, timeoutMs = 15_000, signal: outerSignal,
    credential: providedCredential, allowStaleSuccess = false, allowStaleCredential = false,
    invalidateCredential = true, ...fetchOptions
  } = options
  const headers = new Headers(fetchOptions.headers)
  if (!(fetchOptions.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const credential = auth ? (providedCredential || await readRequestCredential()) : null
  if (credential) {
    if (!allowStaleCredential) assertCredentialCurrent(credential)
    if (credential.token) headers.set('Authorization', `Bearer ${credential.token}`)
  }

  let response: Response | undefined
  try {
    // fetch() resolves at headers. The shared wrapper keeps this deadline armed
    // through JSON/body consumption and releases it on every terminal path.
    response = await fetchWithDeadline(`${configuredBase}${path}`, {
      ...fetchOptions, headers, signal: outerSignal, timeoutMs,
      fetchImpl: (url, init) => fetch(url, init),
    })
    let data: any = null
    try { data = await response.json() } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      // Empty and non-JSON success responses retain the existing null result.
    }
    if (!response.ok) {
      if (response.status === 401 && auth && credential && invalidateCredential) {
        const clearance = await clearRequestCredential(credential, { requireRemoval: true })
        if (!clearance.credentialCleared) throw staleSession()
        try { onUnauthorized?.() } catch {}
      }
      throw new ApiError(data?.error || 'Something went wrong. Try again.', response.status, {
        ...(data?.code ? { code: data.code } : {}),
      })
    }
    if (credential && !allowStaleSuccess && !allowStaleCredential) assertCredentialCurrent(credential)
    return data as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    const aborted = error instanceof Error && error.name === 'AbortError'
    const cancelled = aborted && outerSignal?.aborted
    throw new ApiError(aborted
      ? (cancelled ? 'Request cancelled.' : 'MockMate took too long to respond. Try again.')
      : 'Can’t reach MockMate. Check your connection and try again.', 0, {
      code: cancelled ? 'request_cancelled' : aborted ? 'network_timeout' : 'network_unavailable',
    })
  } finally {
    releaseResponse(response)
  }
}

async function saveAuth(result: { token: string; user: User }, isCurrent: () => boolean) {
  return credentialGeneration.exclusive(async () => {
    if (!isCurrent()) throw staleSession()
    const revision = credentialGeneration.advance()
    try {
      await SecureStore.setItemAsync(TOKEN_KEY, result.token)
    } catch {
      throw new ApiError('Your account was accepted, but this device could not securely save the session. Sign in again after checking device storage/security settings.', 0)
    }
    // Needed to recover and clear the account-scoped companion ID if the user
    // signs out while the account endpoint is temporarily unreachable.
    try { await SecureStore.setItemAsync(OWNER_ID_KEY, result.user.id) } catch { /* account() retries this after sign-in */ }
    if (!isCurrent() || !credentialGeneration.isCurrent(revision)) {
      // A superseded attempt may have published while its secure write was in
      // flight. Remove only that candidate; the serialized newer attempt will
      // subsequently write its own token. Never call the unauthorized handler.
      try {
        if (await SecureStore.getItemAsync(TOKEN_KEY) === result.token) {
          await SecureStore.deleteItemAsync(TOKEN_KEY)
        }
      } catch {}
      throw staleSession()
    }
    return result.user
  })
}

/**
 * Signup response is an EXPLICIT UNION (round-5 review P1): with
 * REQUIRE_EMAIL_VERIFICATION the backend returns { verificationRequired, user }
 * and NO token. Callers must branch on verificationRequired and must never store
 * an undefined token or proceed into an authenticated session on that branch.
 */
export type SignupResult =
  | { verificationRequired: true; user: User | null }
  | { verificationRequired: false; user: User }

function normalizeCompanionState<T extends { snapshot: LiveCompanionSnapshot | null }>(state: T): T {
  return {
    ...state,
    snapshot: state.snapshot
      ? normalizeReceivedCompanionSnapshot(state.snapshot) as LiveCompanionSnapshot | null
      : null,
  }
}

function assertSessionRevision(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ApiError('A valid session revision is required before saving.', 400, { code: 'revision_required' })
  }
}

export const api = {
  hasToken: async () => Boolean(await SecureStore.getItemAsync(TOKEN_KEY)),
  storedOwnerId: async () => {
    try { return (await SecureStore.getItemAsync(OWNER_ID_KEY)) || '' } catch { return '' }
  },
  login: async (email: string, password: string, { canCommit }: { canCommit?: () => boolean } = {}) => {
    const isCurrent = authenticationGeneration.start(canCommit)
    const result = await request<{ token: string; user: User }>('/auth/login', {
      method: 'POST', body: JSON.stringify({ email, password }),
    })
    return saveAuth(result, isCurrent)
  },
  signup: async (name: string, email: string, password: string, { canCommit }: { canCommit?: () => boolean } = {}): Promise<SignupResult> => {
    const isCurrent = authenticationGeneration.start(canCommit)
    const result = await request<{ token?: string; user: User; verificationRequired?: boolean }>('/auth/signup', {
      method: 'POST', body: JSON.stringify({ name, email, password }),
    })
    if (!isCurrent()) throw staleSession()
    if (result.verificationRequired || !result.token) {
      return { verificationRequired: true, user: result.user ?? null }
    }
    const user = await saveAuth({ token: result.token, user: result.user }, isCurrent)
    return { verificationRequired: false, user }
  },
  // The hosted endpoint deliberately gives the same response for existing and
  // unknown addresses. Show a conditional delivery notice, not proof of delivery.
  resendVerification: (email: string) => request<{ ok: boolean }>('/auth/resend-verification', {
    method: 'POST', body: JSON.stringify({ email }),
  }),
  account: async () => {
    const credential = await readRequestCredential()
    const result = await request<Account>('/auth/me', { auth: true, credential })
    await credentialGeneration.exclusive(async () => {
      assertCredentialCurrent(credential)
      if (await SecureStore.getItemAsync(TOKEN_KEY) !== credential.token) throw staleSession()
      try { await SecureStore.setItemAsync(OWNER_ID_KEY, result.user.id) } catch { /* account remains available for this session */ }
    })
    return result
  },
  sessions: () => request<{ sessions: SyncedSession[] }>('/sessions', { auth: true }),
  session: (id: string) => request<{ session: SyncedSession }>(`/sessions/${encodeURIComponent(id)}`, { auth: true }),
  storedCompanionId: async (ownerId: string) => {
    try { return await companionSessionStore.load(ownerId) }
    catch { throw new ApiError('Could not securely restore this phone companion. Check this device’s secure storage and retry.', 0) }
  },
  rememberCompanionId: async (ownerId: string, companionId: string) => {
    try { await credentialGeneration.exclusive(() => companionSessionStore.save(ownerId, companionId)) }
    catch { throw new ApiError('Could not securely save this phone companion on this device.', 0) }
  },
  forgetCompanionId: async (ownerId: string) => {
    try { await credentialGeneration.exclusive(() => companionSessionStore.clear(ownerId)); return true }
    catch { return false }
  },
  pairCompanion: async (code: string) => normalizeCompanionState(await request<{
    companionId: string
    status: 'paired'
    snapshotRevision: number
    snapshot: LiveCompanionSnapshot | null
    expiresAt: string
  }>('/companion/pair', { method: 'POST', auth: true, body: JSON.stringify({ code }) })),
  companionState: async (id: string, signal?: AbortSignal) => normalizeCompanionState(await request<LiveCompanionState>(`/companion/${encodeURIComponent(id)}`, {
    auth: true, signal, timeoutMs: 10_000,
  })),
  endCompanion: (id: string) => request<{ ok: boolean }>(`/companion/${encodeURIComponent(id)}`, { method: 'DELETE', auth: true }),
  createSession: (draft: { mode: string; company: string; role: string; objective: string; title: string; customInstructions: string; responseStyle: string; selectedDocumentIds: string[]; notes?: string }) =>
    request<{ session: SyncedSession }>('/sessions', { method: 'POST', auth: true, body: JSON.stringify({ ...draft, source: 'mobile' }) }),
  evaluate: (body: Record<string, unknown>) => request<{ report: PracticeReport }>('/api/evaluate', {
    method: 'POST', auth: true, body: JSON.stringify(body), timeoutMs: 90_000,
  }),
  patchSession: async (id: string, patch: { transcript?: TranscriptTurn[]; notes?: string; score?: PracticeReport | null; expectedRevision: number }) => {
    // Keep the client fail-closed as well as the server: JavaScript callers
    // cannot accidentally turn a missing revision into an unconditional write.
    assertSessionRevision(patch.expectedRevision)
    return request<{ session: SyncedSession }>(`/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH', auth: true, body: JSON.stringify(patch),
    })
  },
  saveScore: (id: string, score: PracticeReport | null, expectedRevision: number) =>
    api.patchSession(id, { score, expectedRevision }),
  updateSession: (id: string, transcript: TranscriptTurn[], expectedRevision: number) =>
    api.patchSession(id, { transcript, expectedRevision }),
  updatePreferences: (preferences: NonNullable<User['preferences']>) =>
    request<{ user: User }>('/me', { method: 'PATCH', auth: true, body: JSON.stringify({ preferences }) }),
  documents: () => request<{ documents: HostedDocument[] }>('/documents', { auth: true }),
  addDocument: (draft: { name: string; type: HostedDocument['type']; text: string }) =>
    request<{ document: HostedDocument }>('/documents', { method: 'POST', auth: true, body: JSON.stringify(draft) }),
  uploadDocument: (file: { uri: string; name: string; mimeType?: string | null }, type: HostedDocument['type']) => {
    const body = new FormData()
    body.append('type', type)
    body.append('name', file.name)
    body.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' } as any)
    return request<{ document: HostedDocument }>('/documents/upload', { method: 'POST', auth: true, body, timeoutMs: 45_000 })
  },
  deleteDocument: (id: string) => request<{ ok: boolean }>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE', auth: true }),
  documentContext: (question: string, documentIds: string[]) => request<{ context: string }>('/documents/context', {
    method: 'POST', auth: true, body: JSON.stringify({ question, documentIds }),
  }),
  nextInterviewTurn: (body: Record<string, unknown>) => request<{ turn: InterviewTurn }>('/api/interview', {
    method: 'POST', auth: true, body: JSON.stringify(body),
  }),
  hint: (body: Record<string, unknown>) => request<{ hint: Hint }>('/api/hint', {
    method: 'POST', auth: true, body: JSON.stringify(body),
  }),
  transcribe: (file: { uri: string; name?: string; mimeType?: string }, language = 'en') => {
    const body = new FormData()
    body.append('language', language)
    body.append('audio', { uri: file.uri, name: file.name || 'question.m4a', type: file.mimeType || 'audio/mp4' } as any)
    return request<TranscriptionResult>('/transcribe', { method: 'POST', auth: true, body, timeoutMs: 45_000 })
  },
  deleteAccount: async () => {
    authenticationGeneration.invalidate()
    const credential = await readRequestCredential()
    const result = await request<{ ok: boolean }>('/me', {
      method: 'DELETE', auth: true, credential, allowStaleSuccess: true,
    })
    // The server-side deletion is authoritative. Cleanup is compare-and-set so
    // a late success cannot erase a newer login; storage failures stay best-effort.
    const clearance = await clearRequestCredential(credential, { clearOwner: true })
    const localCredentialCleared = clearance.credentialCleared && clearance.ownerCleared
    // Notify when this deletion revoked the captured token, even if the owner
    // key needs a warning. A late success must not sign out a replacement login.
    if (clearance.credentialCleared) try { onUnauthorized?.() } catch {}
    return {
      ...result,
      localCredentialCleared,
      // A stale generation means a replacement login owns the device and must
      // not be warned about or cleared by this late hosted deletion.
      localCredentialCleanupRequired: Boolean(credential.token) && !clearance.stale && !localCredentialCleared,
    }
  },
  logout: async (ownerId?: string, activeCompanionId?: string): Promise<CompanionCleanupResult> => {
    authenticationGeneration.invalidate()
    const captured = await readLogoutCredential()
    let resolvedOwnerId = ownerId || ''
    if (!resolvedOwnerId) {
      try { resolvedOwnerId = (await SecureStore.getItemAsync(OWNER_ID_KEY)) || '' } catch {}
    }

    // Capture the account-scoped pairing before removing the recovery owner key.
    let companionId = activeCompanionId || ''
    let companionLookupSucceeded = Boolean(resolvedOwnerId || companionId)
    if (!companionId && resolvedOwnerId) {
      try { companionId = await companionSessionStore.load(resolvedOwnerId) }
      catch { companionLookupSucceeded = false }
    }
    // Fence the captured credential without deleting it. Normal requests that
    // try to restore the same token during logout are rejected; a replacement
    // login has a different token/revision and remains allowed to win.
    if (!credentialGeneration.isCurrent(captured.revision)) throw staleSession()
    const fencedRevision = credentialGeneration.advance()
    const credential = { ...captured, revision: fencedRevision }
    const fence = { token: captured.token, revision: fencedRevision }
    logoutFence = fence
    try {
    const assertCurrent = () => {
      if (!credentialGeneration.isCurrent(credential.revision)) throw staleSession()
    }
    assertCurrent()

    const stopRelay = async (id: string) => {
      if (!credential.token) throw new ApiError('No authenticated session is available for relay cleanup.', 0)
      // The relay DELETE must use the captured bearer before /auth/logout
      // increments tokenVersion. It is forbidden from changing local credential
      // state, including when the server responds with 401.
      return request(`/companion/${encodeURIComponent(id)}`, {
        method: 'DELETE', auth: true, credential, allowStaleCredential: true, invalidateCredential: false,
      })
    }
    const relayStopped = await stopCompanionRelay(companionId, stopRelay)
    assertCurrent()

    let serverRevoked: boolean | undefined
    if (credential.token) {
      try {
        // Await revocation before declaring sign-out complete. Generic 401
        // cleanup is disabled so this captured credential cannot clear a newer
        // login; an invalid token is reported as an incomplete server revocation.
        await request('/auth/logout', {
          method: 'POST', auth: true, credential, allowStaleCredential: true, invalidateCredential: false,
        })
        serverRevoked = true
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) serverRevoked = false
        else {
          assertCurrent()
          throw new ApiError(
            'MockMate could not confirm server sign-out. Your session is still active on this device; check your connection and retry.',
            error instanceof ApiError ? error.status : 0,
            { code: 'server_revocation_incomplete', cause: error },
          )
        }
      }
      assertCurrent()
    }

    // Keep the credential until server revocation has been confirmed (or the
    // token is already invalid). Thus offline/rejected attempts remain retryable
    // with their original secure-store state instead of losing the only credential.
    const clearance = await clearRequestCredential(credential, {
      clearOwner: true,
      requireRemoval: Boolean(credential.token),
    })
    if (clearance.stale) throw staleSession()
    if (!clearance.credentialCleared) {
      return {
        relayStopped: false, companionIdCleared: false, ownerIdCleared: false, serverRevoked,
      }
    }

    let companionIdCleared = false
    if (resolvedOwnerId) {
      // The old token has now been removed. Clear the pairing only if no
      // replacement login has published a different credential in the meantime.
      companionIdCleared = await credentialGeneration.exclusive(async () => {
        try {
          const latestToken = await SecureStore.getItemAsync(TOKEN_KEY)
          if (latestToken !== null) return false
          await companionSessionStore.clear(resolvedOwnerId)
          return true
        } catch { return false }
      })
    }
    // A replacement login during cleanup owns the device; do not report the old
    // account's cleanup as a completed sign-out for that new session.
    const latestToken = await SecureStore.getItemAsync(TOKEN_KEY)
    if (latestToken !== null && latestToken !== credential.token) throw staleSession()
    return {
      relayStopped: relayStopped && companionLookupSucceeded,
      companionIdCleared,
      ownerIdCleared: clearance.ownerCleared,
      serverRevoked,
    }
    } finally {
      if (logoutFence === fence) logoutFence = null
    }
  },
}
