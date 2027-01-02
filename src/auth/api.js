// Single API wrapper for the auth/SaaS backend. Every authenticated call goes
// through here — token attachment, JSON handling, and 401 handling live in ONE place.
import { sqliteEnabled, sqliteRequest } from '../lib/desktopSessionStore'
import { diagnostic, createDiagnosticRequestId } from '../lib/diagnostics'
import { activeAccountScope, setActiveAccountScope, clearActiveAccountScope, purgeScopedStorage } from '../lib/accountScope'
import { ApiError } from '../../shared/transport/errors.js'
import { cancelResponse, fetchWithDeadline, releaseResponse } from '../../shared/transport/httpCore.js'
import { createAuthenticationGeneration } from '../../shared/auth/sessionGeneration.js'

export { ApiError }

const electronAuth = typeof window !== 'undefined' ? window.electronAPI?.auth : null
const API_BASE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE) ||
  (typeof window !== 'undefined' && window.electronAPI?.getApiBase?.()) ||
  'http://localhost:4000'

export const usesDeviceLocalAccounts = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(API_BASE)

let memToken = null
let credentialRevision = 0
let logoutFence = null
const authenticationGeneration = createAuthenticationGeneration()
let managedVerification = null
export async function getToken() {
  if (electronAuth) { try { return await electronAuth.getToken() } catch { return null } }
  return memToken
}
export async function getRequestCredential() {
  const revision = credentialRevision
  const token = await getToken()
  if (revision !== credentialRevision || (logoutFence && token === logoutFence.token)) {
    throw new ApiError('This request belongs to a previous session.', 401)
  }
  return { token, revision }
}

export async function setToken(token, expectedRevision = credentialRevision) {
  if (expectedRevision !== credentialRevision) return false
  const revision = ++credentialRevision
  if (electronAuth) {
    let result
    try { result = await electronAuth.setToken(token) }
    catch (error) {
      diagnostic('auth', 'token_store_failed', { errorName: error?.name || 'Error' }, 'error')
      throw new ApiError('MockMate could not securely save your session. Restart the app and try again.', 0)
    }
    // Blast-radius review fix: the IPC handler RESOLVES with {ok:false} on disk/keychain
    // failure — a rejected promise is not the only failure shape. Never treat it as success.
    if (result && result.ok === false) {
      diagnostic('auth', 'token_store_failed', { reason: result.error || 'unknown' }, 'error')
      throw new ApiError('MockMate could not securely save your session. Restart the app and try again.', 0)
    }
  } else {
    memToken = token
  }
  return revision === credentialRevision
}
export async function clearToken(expectedRevision = credentialRevision, { requireRemoval = false } = {}) {
  if (expectedRevision !== credentialRevision) return false
  const revision = ++credentialRevision
  if (electronAuth) {
    let removed
    try { removed = (await electronAuth.clearToken())?.ok !== false }
    catch { removed = false }
    if (!removed && revision === credentialRevision) {
      diagnostic('auth', 'token_remove_failed', {}, 'error')
      if (requireRemoval) throw new ApiError('Could not sign out on this device. Please try again.', 0)
    }
  } else memToken = null
  return revision === credentialRevision
}

async function matchesRequestCredential({ token, revision }) {
  return revision === credentialRevision && token === await getToken() && revision === credentialRevision
}

async function clearRequestCredential(revision, options) {
  if (!await clearToken(revision, options) || credentialRevision !== revision + 1) return false
  clearActiveAccountScope()
  return true
}

let onUnauthorized = () => {}
export function setUnauthorizedHandler(fn) { onUnauthorized = fn || (() => {}) }
async function handleUnauthorized(source, credential, canInvalidate = () => true) {
  const matches = canInvalidate() && await matchesRequestCredential(credential)
  if (!matches || !canInvalidate()) return false
  const cleared = await clearRequestCredential(credential.revision)
  if (!cleared || credentialRevision !== credential.revision + 1) return false
  diagnostic('auth', 'session_unauthorized', { source }, 'warn')
  try { onUnauthorized() } catch {}
  return true
}

export async function verifyManagedAuthorization(credential, signal) {
  if (!credential.token || credential.revision !== credentialRevision || signal?.aborted) return
  if (managedVerification?.revision === credential.revision) {
    managedVerification.signals.add(signal)
    return
  }
  const check = { revision: credential.revision, signals: new Set([signal]) }
  managedVerification = check
  const timeout = AbortSignal.timeout(3000)
  const canInvalidate = () => !timeout.aborted && [...check.signals].some(requestSignal => !requestSignal?.aborted)
  // Provider authentication can also return 401. Only the account endpoint
  // can invalidate the exact credential. Use only its HTTP status.
  try {
    const response = await fetch(`${API_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${credential.token}`, 'X-MockMate-Request-Id': createDiagnosticRequestId('auth') },
      signal: timeout,
      redirect: 'error',
    })
    void response.body?.cancel().catch(() => {})
    if (response.status === 401) await handleUnauthorized('/auth/me', credential, canInvalidate)
  } catch {} finally {
    if (managedVerification === check) managedVerification = null
  }
}

async function request(path, { method = 'GET', body, auth = false, timeoutMs = 15000, credential, invalidateCredential = true, allowStaleCredential = false } = {}) {
  const requestId = createDiagnosticRequestId('auth')
  const startedAt = performance.now()
  const headers = { 'X-MockMate-Request-Id': requestId }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (auth) {
    credential ||= await getRequestCredential()
    if (!allowStaleCredential && credential.revision !== credentialRevision) throw new ApiError('This request belongs to a previous session.', 401)
    if (credential.token) headers.Authorization = `Bearer ${credential.token}`
  }

  let res
  diagnostic('auth', 'request_started', { requestId, path, method, authenticated: auth, timeoutMs })
  try {
    res = await fetchWithDeadline(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      timeoutMs,
      fetchImpl: (...args) => fetch(...args),
    })

    if (res.status === 401 && auth && invalidateCredential) {
      // The fixed 401 result does not need the body. Cancel/release its deadline
      // before native credential removal or account-scope work can await storage.
      await cancelResponse(res)
      // A slow request sent with account A's token must never clear account B's
      // freshly authenticated session after a user switch.
      if (!await handleUnauthorized(path, credential)) {
        throw new ApiError('This request belongs to a previous session.', 401)
      }
      throw new ApiError('Your session expired. Please sign in again.', 401)
    }

    let data = null
    try { data = await res.json() } catch (error) {
      if (error?.name === 'AbortError') throw error
      // Empty and non-JSON responses retain the existing null result.
    }
    if (!res.ok) {
      diagnostic('auth', 'request_rejected', { requestId, path, method, status: res.status, durationMs: Math.round(performance.now() - startedAt) }, 'warn')
      throw new ApiError(data?.error || 'Something went wrong. Please try again.', res.status)
    }
    diagnostic('auth', 'request_completed', { requestId, path, method, status: res.status, durationMs: Math.round(performance.now() - startedAt) })
    return data
  } catch (err) {
    if (err instanceof ApiError) throw err
    diagnostic('auth', 'request_failed', { requestId, path, method, durationMs: Math.round(performance.now() - startedAt), reason: err?.name === 'AbortError' ? 'timeout' : 'network' }, 'error')
    throw new ApiError(
      err?.name === 'AbortError'
        ? 'MockMate took too long to respond. Please try again.'
        : usesDeviceLocalAccounts
          ? 'MockMate’s account service did not start. Restart the app and try again.'
          : 'Can’t reach MockMate. Check your connection and try again.',
      0,
    )
  } finally {
    releaseResponse(res)
  }
}

function rememberUser(user) { if (user?.id) setActiveAccountScope(user.id); return user }

function startAuthentication(canCommit = () => true) {
  return authenticationGeneration.start(canCommit)
}

function assertAuthenticationCurrent(isCurrent) {
  if (!isCurrent()) throw new ApiError('This request belongs to a previous session.', 401)
}

async function finishAuthentication(data, isCurrent, withSession) {
  assertAuthenticationCurrent(isCurrent)
  // Verify the candidate credential before publishing it to Electron or changing scope.
  // A rejected candidate cannot clear the currently stored account.
  const session = withSession ? await request('/auth/me', {
    auth: true, invalidateCredential: false, credential: { token: data.token, revision: credentialRevision },
  }) : null
  assertAuthenticationCurrent(isCurrent)
  if (withSession && !session?.user) throw new ApiError('Authenticated session has no account identity', 0)

  const writtenRevision = credentialRevision + 1
  const saved = await setToken(data.token)
  if (saved && !isCurrent()) await clearToken(writtenRevision)
  assertAuthenticationCurrent(() => saved && isCurrent())
  return withSession ? session : rememberUser(data.user)
}

export async function forgotPassword(email) { return request('/auth/forgot-password', { method: 'POST', body: { email } }) }
/**
 * Signup response is an EXPLICIT UNION (round-5 review P1):
 *   { verificationRequired: true, user }              — no token until verified
 *   { verificationRequired: false, user }             — authenticated (token stored)
 * Callers must branch on verificationRequired and must NEVER proceed into an
 * authenticated session on the verification branch.
 */
export async function signup({ name, email, password }, { canCommit, withSession = false } = {}) {
  const isCurrent = startAuthentication(canCommit)
  const data = await request('/auth/signup', { method: 'POST', body: { name, email, password } })
  assertAuthenticationCurrent(isCurrent)
  if (data?.verificationRequired || !data?.token) {
    if (!data?.verificationRequired) diagnostic('auth', 'signup_no_token_no_verification', {}, 'warn')
    return { verificationRequired: true, user: data?.user || null, emailDelivery: data?.emailDelivery || null }
  }
  const result = await finishAuthentication(data, isCurrent, withSession)
  return withSession ? { verificationRequired: false, user: result.user, session: result }
    : { verificationRequired: false, user: result }
}
export async function resendVerification(email) {
  return request('/auth/resend-verification', { method: 'POST', body: { email } })
}
export async function login({ email, password }, { canCommit, withSession = false } = {}) {
  const isCurrent = startAuthentication(canCommit)
  const data = await request('/auth/login', { method: 'POST', body: { email, password } })
  assertAuthenticationCurrent(isCurrent)
  if (!data?.token) throw new ApiError('Sign-in did not return a session. Please try again.', 0)
  return finishAuthentication(data, isCurrent, withSession)
}
export async function fetchMe() {
  // AuthGate is responsible for applying the account scope only after it
  // confirms this async response still belongs to the active auth generation.
  const credential = await getRequestCredential()
  const account = await request('/auth/me', { auth: true, credential })
  if (credential.revision !== credentialRevision) throw new ApiError('This request belongs to a previous session.', 401)
  return account
}
export async function updateProfile(patch) {
  const credential = await getRequestCredential()
  const { user } = await request('/me', { method: 'PATCH', body: patch, auth: true, credential })
  if (credential.revision !== credentialRevision) throw new ApiError('This request belongs to a previous session.', 401)
  return rememberUser(user)
}
export async function logout() {
  authenticationGeneration.invalidate()
  const captured = await getRequestCredential().catch(error => {
    if (error?.status === 401) return null
    throw error
  })
  if (!captured?.token) return false

  // Fence the old credential immediately, but do not delete it. A refresh or
  // login that captured the old revision can no longer publish after this
  // point. If the server cannot be reached, the stored token remains retryable
  // under the new revision.
  const fencedRevision = ++credentialRevision
  const credential = { ...captured, revision: fencedRevision }
  const fence = { token: captured.token }
  logoutFence = fence

  try {
    try {
      // Do not fire-and-forget this request. A complete logout means the server
      // revoked the account tokens as well as removing the local credential.
      // Disable the generic 401 handler here so this operation can make its own
      // compare-and-set decision without clearing a replacement login.
      await request('/auth/logout', {
        method: 'POST', auth: true, credential, invalidateCredential: false, allowStaleCredential: true,
      })
    } catch (error) {
      // A replacement login owns the device now; never clear or report its session
      // as the old account's failed logout.
      if (!await matchesRequestCredential(credential)) return false
      if (error?.status === 401) {
        // The captured token is already invalid. It is safe to dispose of that
        // exact local credential, but a newer credential must remain untouched.
        return clearRequestCredential(credential.revision, { requireRemoval: true })
      }
      throw new ApiError(
        'MockMate could not confirm server sign-out. Your session is still active on this device; check your connection and retry.',
        error?.status || 0,
        { code: 'server_revocation_incomplete', cause: error },
      )
    }

    // A login that won while the request was in flight owns the device now.
    if (!await matchesRequestCredential(credential)) return false
    return clearRequestCredential(credential.revision, { requireRemoval: true })
  } finally {
    if (logoutFence === fence) logoutFence = null
  }
}
export async function deleteAccount() {
  const scope = activeAccountScope()
  const credential = await getRequestCredential()
  const isCurrent = () => credential.revision === credentialRevision && scope === activeAccountScope()
  const assertCurrent = () => {
    if (!isCurrent()) throw new ApiError('This request belongs to a previous session.', 401)
  }
  let localRecordingDeletionStarted = false
  let remoteAccountDeleted = false
  try {
    assertCurrent()
    // The connector vault is available only to accounts signed by the device-local service.
    // For those accounts, delete the vault entry while its owner can still be authenticated.
    if (usesDeviceLocalAccounts && typeof window !== 'undefined' && window.electronAPI?.connectors?.request) {
      const result = await window.electronAPI.connectors.request({ op: 'purge' })
      if (!result?.ok) throw new Error('Could not securely remove connected-account credentials. Account deletion was stopped: ' + (result?.error || 'vault unavailable'))
      assertCurrent()
    }
    if (typeof window !== 'undefined' && typeof window.electronAPI?.recordings?.request === 'function') {
      const result = await window.electronAPI.recordings.request({ op: 'account-delete-begin', scope })
      if (!result?.ok) {
        const message = result?.code === 'recording_active'
          ? 'Stop the active local recording before deleting this account.'
          : 'Could not safely remove this account’s local recordings. Account deletion was stopped; retry after resolving the local storage issue.'
        throw new Error(message)
      }
      localRecordingDeletionStarted = true
      assertCurrent()
    }
    const hasSqlite = await sqliteEnabled()
    assertCurrent()
    if (hasSqlite) await sqliteRequest('purge', {}, scope)
    assertCurrent()
    await request('/me', { method: 'DELETE', auth: true, timeoutMs: 30000, credential })
    remoteAccountDeleted = true
    // The account was deleted even if the user has since signed into another one.
    purgeScopedStorage(scope)
    if (isCurrent() && await clearToken(credential.revision)
      && credentialRevision === credential.revision + 1 && scope === activeAccountScope()) {
      clearActiveAccountScope()
      try { onUnauthorized() } catch {}
    }
    return true
  } catch (error) {
    // If server/account cleanup did not complete and this credential still owns the
    // namespace, release the local deletion hold. Never send a stale account-scoped
    // cancel after another account has become active.
    if (localRecordingDeletionStarted && !remoteAccountDeleted && isCurrent()
      && typeof window !== 'undefined' && typeof window.electronAPI?.recordings?.request === 'function') {
      try { await window.electronAPI.recordings.request({ op: 'account-delete-cancel', scope }) } catch {}
    }
    throw error
  }
}
export async function refreshSession() {
  const credential = await getRequestCredential()
  const { token } = await request('/auth/refresh', { method: 'POST', auth: true, credential })
  if (!token) return token
  const matches = await matchesRequestCredential(credential)
  return matches && await setToken(token, credential.revision) ? token : null
}

function openUrl(url) {
  if (typeof window !== 'undefined' && window.electronAPI?.openExternal) window.electronAPI.openExternal(url)
  else if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener')
}
export async function startCheckout() { const { url } = await request('/billing/checkout', { method: 'POST', auth: true }); if (url) openUrl(url); return url }
export async function startCreditCheckout(packId, referralCode) { const data = await request('/billing/checkout/credits', { method: 'POST', auth: true, body: { pack: packId, ...(referralCode ? { referralCode } : {}) } }); if (data?.url) openUrl(data.url); return data }
export async function getReferralDashboard() { const data = await request('/commercial/referrals', { auth: true }); return data?.referral || null }
export async function openBillingPortal() { const { url } = await request('/billing/portal', { method: 'POST', auth: true }); if (url) openUrl(url); return url }
/** Authenticated GET for the account export sections. Reuses `request`, so the
 *  401 verification path and credential revision checks apply unchanged. */
export async function authedGet(path, { timeoutMs = 15000 } = {}) {
  return request(path, { auth: true, timeoutMs })
}
export function startGoogleAuth() { openUrl(`${API_BASE}/auth/google`) }
export async function consumeOAuthRedirectToken({ canCommit = () => true } = {}) {
  if (typeof window === 'undefined' || !window.location?.search) return null
  try {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    if (!code) return null
    // Remove the one-time code before any network request. The session token
    // never appears in a URL; a failed scrub must not exchange it either.
    params.delete('code')
    const query = params.toString()
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash || ''}`
    if (!window.history?.replaceState) return null
    window.history.replaceState({}, '', cleanUrl)

    // Google uses the same candidate-verification and stale-attempt rules as
    // password login. In particular, do not publish its token before /auth/me
    // accepts it or after a newer sign-in has taken ownership.
    const isCurrent = startAuthentication(canCommit)
    const data = await request('/auth/google/exchange', { method: 'POST', body: { code } })
    assertAuthenticationCurrent(isCurrent)
    if (!data?.token) throw new ApiError('Sign-in did not return a session. Please try again.', 0)
    await finishAuthentication(data, isCurrent, true)
    return data.token
  } catch (error) {
    diagnostic('auth', 'oauth_redirect_exchange_failed', { errorName: error?.name || 'Error' }, 'warn')
    return null
  }
}
