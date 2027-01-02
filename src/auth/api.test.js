// Round-5 review P1: desktop signup must branch on the response union and must
// NEVER store a token (or proceed into a session) when the backend requires
// email verification and withholds the token.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ls = new Map()
const ss = new Map()
vi.stubGlobal('localStorage', {
  get length() { return ls.size },
  key: index => Array.from(ls.keys())[index] ?? null,
  getItem: k => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)) },
  removeItem: k => { ls.delete(k) },
})

vi.stubGlobal('sessionStorage', {
  getItem: k => (ss.has(k) ? ss.get(k) : null),
  setItem: (k, v) => { ss.set(k, String(v)) },
  removeItem: k => { ss.delete(k) },
})
const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

import { signup, login, logout, fetchMe, updateProfile, getToken, setToken, clearToken, refreshSession, setUnauthorizedHandler } from './api.js'
import { verifyStalledJsonBodyTimeout } from '../../scripts/test-utils/stalledJsonBody.js'

const jsonResponse = (status, body) => Promise.resolve({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})

describe('signup response union (round-5 P1)', () => {
  beforeEach(async () => { fetchMock.mockReset(); ls.clear(); ss.clear(); await clearToken() })

  it('stores NO token and reports verificationRequired when the backend withholds the token', async () => {
    fetchMock.mockReturnValueOnce(jsonResponse(201, { verificationRequired: true, user: { id: 'u1', email: 'a@b.c' } }))
    const result = await signup({ name: 'A', email: 'a@b.c', password: 'password123' })
    expect(result.verificationRequired).toBe(true)
    expect(result.user?.email).toBe('a@b.c')
    expect(await getToken()).toBeNull()
  })

  it('stores the token and reports an authenticated session on immediate signup', async () => {
    fetchMock.mockReturnValueOnce(jsonResponse(201, { token: 'jwt-1', user: { id: 'u2', email: 'b@b.c' } }))
    const result = await signup({ name: 'B', email: 'b@b.c', password: 'password123' })
    expect(result.verificationRequired).toBe(false)
    expect(await getToken()).toBe('jwt-1')
  })

  it('never fabricates a session when the response has neither token nor verification flag', async () => {
    fetchMock.mockReturnValueOnce(jsonResponse(201, { user: { id: 'u3' } }))
    const result = await signup({ name: 'C', email: 'c@b.c', password: 'password123' })
    expect(result.verificationRequired).toBe(true)
    expect(await getToken()).toBeNull()
  })
})

describe('N06: late requests from a prior account never replace the active session', () => {
  beforeEach(async () => {
    fetchMock.mockReset()
    ls.clear()
    ss.clear()
    await clearToken()
    setUnauthorizedHandler(() => {})
  })

  it('ignores a stale 401 from account A after account B signs in', async () => {
    let finishOldRequest
    let loginNumber = 0
    fetchMock.mockImplementation(url => {
      if (String(url).endsWith('/auth/login')) {
        loginNumber += 1
        return jsonResponse(200, {
          token: loginNumber === 1 ? 'token-a' : 'token-b',
          user: { id: loginNumber === 1 ? 'account-a' : 'account-b' },
        })
      }
      if (String(url).endsWith('/auth/me')) {
        return new Promise(resolve => { finishOldRequest = resolve })
      }
      throw new Error('Unexpected endpoint ' + url)
    })

    await login({ email: 'a@test.example', password: 'test' })
    const oldRequest = fetchMe()
    for (let i = 0; i < 10 && !finishOldRequest; i++) await Promise.resolve()
    expect(finishOldRequest).toBeTypeOf('function')

    await login({ email: 'b@test.example', password: 'test' })
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    finishOldRequest(await jsonResponse(401, { error: 'expired' }))

    await expect(oldRequest).rejects.toThrow('previous session')
    expect(unauthorized).not.toHaveBeenCalled()
    expect(await getToken()).toBe('token-b')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it('does not switch account scope when a stale 200 /auth/me response arrives', async () => {
    let complete
    fetchMock.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
    const pending = fetchMe()
    for (let i = 0; i < 10 && !complete; i++) await Promise.resolve()
    expect(complete).toBeTypeOf('function')
    ss.set('mm-active-account-scope', 'account-b')
    complete(await jsonResponse(200, { user: { id: 'account-a' } }))
    expect((await pending).user.id).toBe('account-a')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it.each([
    ['account read', fetchMe],
    ['profile update', () => updateProfile({ name: 'Synthetic name' })],
  ])('discards a successful %s response from the prior credential', async (_, action) => {
    const started = Promise.withResolvers()
    const reply = Promise.withResolvers()
    await setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockImplementationOnce((_url, opts) => {
      started.resolve(opts.headers.Authorization)
      return reply.promise
    })

    const pending = action()
    expect(await started.promise).toBe('Bearer token-a')
    await setToken('token-b')
    ss.set('mm-active-account-scope', 'account-b')
    reply.resolve(await jsonResponse(200, { user: { id: 'account-a' } }))

    await expect(pending).rejects.toThrow('previous session')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it.each([
    ['refresh', refreshSession, { token: 'refreshed-token-a' }],
    ['logout', logout, { ok: true }],
  ])('does not mutate a replacement session after an older %s finally succeeds', async (operation, action, body) => {
    const started = Promise.withResolvers()
    const reply = Promise.withResolvers()
    await setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockImplementationOnce((url, opts) => {
      started.resolve([url, opts.headers.Authorization])
      return reply.promise
    })

    const pending = action()
    expect(await started.promise).toEqual([expect.stringMatching(new RegExp(`/auth/${operation}$`)), 'Bearer token-a'])
    await setToken('token-b')
    ss.set('mm-active-account-scope', 'account-b')
    reply.resolve(await jsonResponse(200, body))

    await pending
    expect(await getToken()).toBe('token-b')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it('keeps the credential retryable while server logout is pending and ignores a late refresh', async () => {
    const refreshing = Promise.withResolvers()
    const refreshReply = Promise.withResolvers()
    const revoking = Promise.withResolvers()
    const logoutReply = Promise.withResolvers()
    await setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockImplementationOnce(() => {
      refreshing.resolve()
      return refreshReply.promise
    }).mockImplementationOnce((_url, opts) => {
      revoking.resolve(opts.headers.Authorization)
      return logoutReply.promise
    })

    const refresh = refreshSession()
    await refreshing.promise
    const logoutRequest = logout()
    expect(await revoking.promise).toBe('Bearer token-a')
    expect(await getToken()).toBe('token-a')

    refreshReply.resolve(await jsonResponse(200, { token: 'refreshed-token-a' }))
    await expect(refresh).resolves.toBeNull()
    logoutReply.resolve(await jsonResponse(200, { ok: true }))
    await logoutRequest
    expect(await getToken()).toBeNull()
    expect(ss.has('mm-active-account-scope')).toBe(false)
  })

  it('keeps the credential and scope when offline revocation cannot be confirmed', async () => {
    await setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(logout()).rejects.toMatchObject({ code: 'server_revocation_incomplete' })
    expect(await getToken()).toBe('token-a')
    expect(ss.get('mm-active-account-scope')).toBe('account-a')

    fetchMock.mockReturnValueOnce(jsonResponse(200, { ok: true }))
    await expect(logout()).resolves.toBe(true)
    expect(await getToken()).toBeNull()
  })

  it('does not report a rejected server revocation as a completed sign-out', async () => {
    await setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockReturnValueOnce(jsonResponse(500, { error: 'revocation failed' }))
    await expect(logout()).rejects.toMatchObject({ code: 'server_revocation_incomplete', status: 500 })
    expect(await getToken()).toBe('token-a')
    expect(ss.get('mm-active-account-scope')).toBe('account-a')
  })
})

describe('desktop account and credential persistence', () => {
  async function desktop(base, { auth, connectors, sessionStore, recordings } = {}) {
    vi.stubEnv('VITE_API_BASE', base)
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    restoreWindow = () => {
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
      else delete globalThis.window
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: { auth, connectors, sessionStore, recordings } } })
    vi.resetModules()
    return import('./api.js')
  }

  let restoreWindow
  beforeEach(() => { fetchMock.mockReset(); ls.clear(); ss.clear() })
  afterEach(() => {
    restoreWindow?.()
    vi.unstubAllEnvs()
  })

  it('rejects manual sign-out if asynchronous native removal fails', async () => {
    const removal = Promise.withResolvers()
    const started = Promise.withResolvers()
    const auth = {
      getToken: async () => 'token-a',
      clearToken: vi.fn(() => { started.resolve(); return removal.promise }),
    }
    const api = await desktop('http://localhost:4000', { auth })
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockReturnValueOnce(jsonResponse(200, { ok: true }))

    const logout = api.logout()
    await started.promise
    removal.resolve({ ok: false, error: 'Synthetic private filesystem path' })
    await expect(logout).rejects.toThrow('Could not sign out on this device')
    expect(await api.getToken()).toBe('token-a')
    expect(ss.get('mm-active-account-scope')).toBe('account-a')
  })

  it('still discards an invalid session when native removal fails', async () => {
    const auth = {
      getToken: async () => 'expired-token-a',
      clearToken: vi.fn(async () => ({ ok: false })),
    }
    const api = await desktop('http://localhost:4000', { auth })
    ss.set('mm-active-account-scope', 'account-a')
    const expired = vi.fn()
    api.setUnauthorizedHandler(expired)
    fetchMock.mockReturnValueOnce(jsonResponse(401, { error: 'Invalid session' }))

    await expect(api.fetchMe()).rejects.toThrow('Your session expired')
    expect(auth.clearToken).toHaveBeenCalledOnce()
    expect(expired).toHaveBeenCalledOnce()
    expect(ss.has('mm-active-account-scope')).toBe(false)
  })

  it('deletes a hosted account, including its device-local recordings, without calling the local connector gateway', async () => {
    const connectors = { request: vi.fn(async () => ({ ok: false, error: 'invalid signature' })) }
    const sessionStore = { request: vi.fn(async ({ op }) => op === 'status' ? { enabled: true } : { ok: true }) }
    const recordings = { request: vi.fn(async () => ({ ok: true, value: { deleted: true, count: 2 } })) }
    const api = await desktop('https://mockmate.test', { connectors, sessionStore, recordings })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    ls.set('mm-docs::account-a', 'A')
    fetchMock.mockReturnValueOnce(jsonResponse(200, { ok: true }))

    await expect(api.deleteAccount()).resolves.toBe(true)
    expect(connectors.request).not.toHaveBeenCalled()
    expect(recordings.request).toHaveBeenCalledExactlyOnceWith({ op: 'account-delete-begin', scope: 'account-a' })
    expect(sessionStore.request).toHaveBeenLastCalledWith({ op: 'purge', scope: 'account-a' })
    expect(fetchMock).toHaveBeenCalledWith('https://mockmate.test/me', expect.objectContaining({
      method: 'DELETE',
      headers: expect.objectContaining({ Authorization: 'Bearer token-a' }),
    }))
    expect(ls.has('mm-docs::account-a')).toBe(false)
    expect(await api.getToken()).toBeNull()
  })

  it('stops account deletion when local recording cleanup fails and preserves the credential', async () => {
    const recordings = { request: vi.fn(async () => ({ ok: false, code: 'recording_active' })) }
    const api = await desktop('https://mockmate.test', { recordings })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')

    await expect(api.deleteAccount()).rejects.toThrow('Stop the active local recording')
    expect(recordings.request).toHaveBeenCalledWith({ op: 'account-delete-begin', scope: 'account-a' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await api.getToken()).toBe('token-a')
    expect(ss.get('mm-active-account-scope')).toBe('account-a')
  })

  it('releases the local account-deletion hold when the hosted deletion request fails', async () => {
    const recordings = { request: vi.fn(async () => ({ ok: true, value: { deleted: true, count: 1 } })) }
    const api = await desktop('https://mockmate.test', { recordings })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    fetchMock.mockReturnValueOnce(jsonResponse(503, { error: 'temporarily unavailable' }))

    await expect(api.deleteAccount()).rejects.toThrow('temporarily unavailable')
    expect(recordings.request.mock.calls).toEqual([
      [{ op: 'account-delete-begin', scope: 'account-a' }],
      [{ op: 'account-delete-cancel', scope: 'account-a' }],
    ])
    expect(await api.getToken()).toBe('token-a')
  })

  it('does not continue cleanup after the local recording purge resolves for a previous account', async () => {
    const started = Promise.withResolvers()
    const reply = Promise.withResolvers()
    const recordings = { request: vi.fn(() => { started.resolve(); return reply.promise }) }
    const api = await desktop('https://mockmate.test', { recordings })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    const deletion = api.deleteAccount()
    await started.promise
    await api.setToken('token-b')
    ss.set('mm-active-account-scope', 'account-b')
    reply.resolve({ ok: true, value: { deleted: true, count: 1 } })

    await expect(deletion).rejects.toThrow('previous session')
    expect(recordings.request).toHaveBeenCalledExactlyOnceWith({ op: 'account-delete-begin', scope: 'account-a' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await api.getToken()).toBe('token-b')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it('requires the local connector purge to succeed before deleting the account', async () => {
    const connectors = { request: vi.fn(async () => ({ ok: false, error: 'vault unavailable' })) }
    const api = await desktop('http://localhost:4000', { connectors })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')

    await expect(api.deleteAccount()).rejects.toThrow('vault unavailable')
    expect(connectors.request).toHaveBeenCalledWith({ op: 'purge' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await api.getToken()).toBe('token-a')
  })

  it('does not purge the new account when SQLite readiness resolves after an account change', async () => {
    const started = Promise.withResolvers()
    const ready = Promise.withResolvers()
    const sessionStore = { request: vi.fn(({ op }) => {
      if (op === 'status') { started.resolve(); return ready.promise }
      return Promise.resolve({ ok: true })
    }) }
    const api = await desktop('https://mockmate.test', { sessionStore })
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    const deletion = api.deleteAccount()
    await started.promise
    await api.setToken('token-b')
    ss.set('mm-active-account-scope', 'account-b')
    ready.resolve({ enabled: true })

    await expect(deletion).rejects.toThrow('previous session')
    expect(sessionStore.request.mock.calls).toEqual([[{ op: 'status' }]])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await api.getToken()).toBe('token-b')
  })

  it('purges only the deleted scope if the user switches accounts before the delete response', async () => {
    const started = Promise.withResolvers()
    const reply = Promise.withResolvers()
    const api = await desktop('https://mockmate.test')
    await api.setToken('token-a')
    ss.set('mm-active-account-scope', 'account-a')
    ls.set('mm-docs::account-a', 'A')
    ls.set('mm-docs::account-b', 'B')
    const unauthorized = vi.fn()
    api.setUnauthorizedHandler(unauthorized)
    fetchMock.mockImplementationOnce((_url, opts) => {
      started.resolve(opts.headers.Authorization)
      return reply.promise
    })
    const deletion = api.deleteAccount()
    expect(await started.promise).toBe('Bearer token-a')
    await api.setToken('token-b')
    ss.set('mm-active-account-scope', 'account-b')
    reply.resolve(await jsonResponse(200, { ok: true }))

    await expect(deletion).resolves.toBe(true)
    expect(ls.has('mm-docs::account-a')).toBe(false)
    expect(ls.get('mm-docs::account-b')).toBe('B')
    expect(await api.getToken()).toBe('token-b')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
    expect(unauthorized).not.toHaveBeenCalled()
  })
})

describe('sign-in and signup attempt ownership', () => {
  beforeEach(async () => { fetchMock.mockReset(); ls.clear(); ss.clear(); await clearToken() })

  it.each([login, signup])('ignores an older authentication response after a newer sign-in', async authenticate => {
    const reply = Promise.withResolvers()
    fetchMock.mockReturnValueOnce(reply.promise).mockReturnValueOnce(jsonResponse(200, {
      token: 'token-b', user: { id: 'account-b' },
    }))
    const older = authenticate({ email: 'a@test.invalid', password: 'synthetic-password' })
    await login({ email: 'b@test.invalid', password: 'synthetic-password' })
    reply.resolve(await jsonResponse(200, { token: 'token-a', user: { id: 'account-a' } }))

    await expect(older).rejects.toThrow('previous session')
    expect(await getToken()).toBe('token-b')
    expect(ss.get('mm-active-account-scope')).toBe('account-b')
  })

  it.each([login, signup])('keeps credentials unstored until an active attempt finishes account verification', async authenticate => {
    const verify = Promise.withResolvers()
    const reply = Promise.withResolvers()
    let active = true
    fetchMock.mockReturnValueOnce(jsonResponse(200, { token: 'token-a', user: { id: 'account-a' } }))
      .mockImplementationOnce((url, opts) => {
        verify.resolve([url, opts.headers.Authorization])
        return reply.promise
      })
    const pending = authenticate({ email: 'a@test.invalid', password: 'synthetic-password' }, {
      canCommit: () => active, withSession: true,
    })
    const outcome = await Promise.race([pending.then(() => null), verify.promise])
    expect(outcome).toEqual([expect.stringMatching(/\/auth\/me$/), 'Bearer token-a'])
    expect(await getToken()).toBeNull()
    expect(ss.has('mm-active-account-scope')).toBe(false)
    active = false
    reply.resolve(await jsonResponse(200, { user: { id: 'account-a' } }))

    await expect(pending).rejects.toThrow('previous session')
    expect(await getToken()).toBeNull()
    expect(ss.has('mm-active-account-scope')).toBe(false)
  })
})

describe('desktop auth response-lifetime deadlines', () => {
  beforeEach(async () => {
    fetchMock.mockReset()
    await clearToken()
    setUnauthorizedHandler(() => {})
  })
  afterEach(() => vi.useRealTimers())

  it('keeps the request deadline armed during JSON body consumption after headers', async () => {
    await verifyStalledJsonBodyTimeout({
      fetchMock,
      startRequest: () => fetchMe(),
      message: 'MockMate took too long to respond. Please try again.',
    })
  })
})
