import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyStalledJsonBodyTimeout } from '../../../scripts/test-utils/stalledJsonBody.js'
import { isOfflineApiError } from '../../../shared/transport/errors.js'

const secure = vi.hoisted(() => {
  const values = new Map<string, string>()
  return {
    values,
    getItemAsync: vi.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: vi.fn(async (key: string, value: string) => { values.set(key, value) }),
    deleteItemAsync: vi.fn(async (key: string) => { values.delete(key) }),
  }
})
vi.mock('expo-secure-store', () => secure)

const TOKEN_KEY = 'mockmate.auth.token'
const OWNER_KEY = 'mockmate.auth.owner-id'
const originalBase = process.env.EXPO_PUBLIC_API_BASE
const fetchMock = vi.fn()

beforeEach(() => {
  vi.resetModules()
  secure.values.clear()
  secure.getItemAsync.mockReset()
  secure.getItemAsync.mockImplementation(async (key: string) => secure.values.get(key) ?? null)
  secure.setItemAsync.mockReset()
  secure.setItemAsync.mockImplementation(async (key: string, value: string) => { secure.values.set(key, value) })
  secure.deleteItemAsync.mockReset()
  secure.deleteItemAsync.mockImplementation(async (key: string) => { secure.values.delete(key) })
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  process.env.EXPO_PUBLIC_API_BASE = 'https://api.mockmate.test'
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  if (originalBase === undefined) delete process.env.EXPO_PUBLIC_API_BASE
  else process.env.EXPO_PUBLIC_API_BASE = originalBase
})

describe('mobile response-lifetime deadlines', () => {
  it('keeps the timeout armed while JSON body consumption is stalled after headers', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    const { api } = await import('../api')
    await verifyStalledJsonBodyTimeout({
      fetchMock,
      startRequest: () => api.sessions(),
      message: 'MockMate took too long to respond. Try again.',
    })
  })
})

describe('mobile authentication generations', () => {
  it('does not save a credential for a verification-required signup', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({
      verificationRequired: true, user: { id: 'account-a', name: 'A', email: 'a@test.invalid' },
    }, { status: 201 }))
    const { api } = await import('../api')
    await expect(api.signup('A', 'a@test.invalid', 'synthetic-password')).resolves.toMatchObject({
      verificationRequired: true,
      user: { id: 'account-a' },
    })
    expect(secure.setItemAsync).not.toHaveBeenCalled()
    expect(await api.hasToken()).toBe(false)
  })

  it.each(['login', 'signup'] as const)('does not publish a %s credential after the form loses ownership', async action => {
    const started = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<Response>()
    let active = true
    fetchMock.mockImplementationOnce(() => { started.resolve(); return reply.promise })
    const { api } = await import('../api')
    const options = { canCommit: () => active }
    const pending = action === 'signup'
      ? api.signup('A', 'a@test.invalid', 'synthetic-password', options)
      : api.login('a@test.invalid', 'synthetic-password', options)
    await started.promise
    active = false
    reply.resolve(Response.json({ token: 'token-a', user: { id: 'account-a', name: 'A', email: 'a@test.invalid' } }))
    await expect(pending).rejects.toThrow('previous session')
    expect(secure.setItemAsync).not.toHaveBeenCalled()
    expect(await api.hasToken()).toBe(false)
  })

  it('requests verification recovery without attaching or changing a credential', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }))
    const { api } = await import('../api')
    await expect(api.resendVerification('a@test.invalid')).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.mockmate.test/auth/resend-verification')
    expect(JSON.parse(options.body)).toEqual({ email: 'a@test.invalid' })
    expect(new Headers(options.headers).get('Authorization')).toBeNull()
    expect(secure.setItemAsync).not.toHaveBeenCalled()
  })

  it('stops the relay before revoking and clearing the captured credential', async () => {
    const companionId = '64f000000000000000000001'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    const relayStarted = Promise.withResolvers<void>()
    const relayReply = Promise.withResolvers<Response>()
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    secure.values.set(companionKey, companionId)
    fetchMock.mockImplementation((url) => {
      if (String(url).endsWith(`/companion/${companionId}`)) {
        relayStarted.resolve()
        return relayReply.promise
      }
      if (String(url).endsWith('/auth/logout')) return Promise.resolve(Response.json({ ok: true }))
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api } = await import('../api')
    const pending = api.logout('account-a', companionId)
    await relayStarted.promise
    try {
      // tokenVersion makes the old bearer unusable after /auth/logout. Keep it
      // until the relay DELETE has completed, then verify the request order.
      expect(secure.values.has(TOKEN_KEY)).toBe(true)
      expect(secure.values.has(companionKey)).toBe(true)
      relayReply.resolve(Response.json({ ok: true }))
      await pending
      expect(secure.values.has(TOKEN_KEY)).toBe(false)
      expect(secure.values.has(companionKey)).toBe(false)
      expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
        `https://api.mockmate.test/companion/${companionId}`,
        'https://api.mockmate.test/auth/logout',
      ])
    } finally {
      relayReply.resolve(Response.json({ ok: true }))
      await pending.catch(() => {})
    }
  })

  it('completes token revocation but reports an owner-key cleanup failure', async () => {
    const companionId = '64f000000000000000000001'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(OWNER_KEY, 'account-a')
    secure.values.set(companionKey, companionId)
    secure.deleteItemAsync.mockImplementation(async (key: string) => {
      if (key === OWNER_KEY) throw new Error('owner deletion failed')
      secure.values.delete(key)
    })
    fetchMock.mockResolvedValue(Response.json({ ok: true }))
    const { api } = await import('../api')
    await expect(api.logout('account-a', companionId)).resolves.toEqual({
      relayStopped: true,
      companionIdCleared: true,
      ownerIdCleared: false,
      serverRevoked: true,
    })
    expect(secure.values.has(TOKEN_KEY)).toBe(false)
    expect(secure.values.get(OWNER_KEY)).toBe('account-a')
    expect(secure.values.has(companionKey)).toBe(false)
  })

  it('preserves the saved session when server revocation is offline or rejected', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(OWNER_KEY, 'account-a')
    const { api } = await import('../api')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(api.logout('account-a')).rejects.toMatchObject({ code: 'server_revocation_incomplete' })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-a')
    expect(secure.values.get(OWNER_KEY)).toBe('account-a')

    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }))
    await expect(api.logout('account-a')).resolves.toMatchObject({ serverRevoked: true })
    expect(secure.values.has(TOKEN_KEY)).toBe(false)
  })

  it('reports incomplete server revocation when the captured token is already invalid', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(OWNER_KEY, 'account-a')
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'invalid' }, { status: 401 }))
    const { api } = await import('../api')
    await expect(api.logout('account-a')).resolves.toMatchObject({ serverRevoked: false })
    expect(secure.values.has(TOKEN_KEY)).toBe(false)
  })

  it('rejects a stale logout without clearing a replacement login or pairing', async () => {
    const oldCompanionId = '64f000000000000000000001'
    const newCompanionId = '64f000000000000000000002'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    const lookupStarted = Promise.withResolvers<void>()
    const lookupReply = Promise.withResolvers<string | null>()
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(OWNER_KEY, 'account-a')
    secure.values.set(companionKey, oldCompanionId)
    secure.getItemAsync.mockImplementation(async (key: string) => {
      if (key === companionKey) {
        lookupStarted.resolve()
        return lookupReply.promise
      }
      return secure.values.get(key) ?? null
    })
    fetchMock.mockImplementation((url) => {
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve(Response.json({
          token: 'token-b', user: { id: 'account-a', name: 'A', email: 'a@test.invalid' },
        }))
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api } = await import('../api')
    const pending = api.logout('account-a')
    const rejection = expect(pending).rejects.toMatchObject({ name: 'ApiError', status: 401 })
    try {
      await lookupStarted.promise
      await api.login('a@test.invalid', 'password')
      await api.rememberCompanionId('account-a', newCompanionId)
      lookupReply.resolve(oldCompanionId)
      await rejection
      expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
      expect(secure.values.get(companionKey)).toBe(newCompanionId)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      lookupReply.resolve(oldCompanionId)
      await pending.catch(() => {})
    }
  })

  it('does not let a late logout clear a replacement session companion', async () => {
    const oldCompanionId = '64f000000000000000000001'
    const newCompanionId = '64f000000000000000000002'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    const relayStarted = Promise.withResolvers<void>()
    const relayReply = Promise.withResolvers<Response>()
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    secure.values.set(companionKey, oldCompanionId)
    fetchMock.mockImplementation((url) => {
      if (String(url).endsWith(`/companion/${oldCompanionId}`)) {
        relayStarted.resolve()
        return relayReply.promise
      }
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve(Response.json({
          token: 'token-b', user: { id: 'account-a', name: 'A', email: 'a@test.invalid' },
        }))
      }
      if (String(url).endsWith('/auth/logout')) return Promise.resolve(Response.json({ ok: true }))
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api } = await import('../api')
    const pending = api.logout('account-a', oldCompanionId)
    await relayStarted.promise
    await api.login('a@test.invalid', 'password')
    await api.rememberCompanionId('account-a', newCompanionId)
    try {
      const rejection = expect(pending).rejects.toMatchObject({ name: 'ApiError', status: 401 })
      relayReply.resolve(Response.json({ ok: true }))
      await rejection
      expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
      expect(secure.values.get(companionKey)).toBe(newCompanionId)
    } finally {
      relayReply.resolve(Response.json({ ok: true }))
      await pending.catch(() => {})
    }
  })

  it('does not let a stale 401 delete a newer account token or sign it out', async () => {
    const oldReply = Promise.withResolvers<Response>()
    const oldStarted = Promise.withResolvers<void>()
    let loginCount = 0
    fetchMock.mockImplementation((url, options: RequestInit) => {
      if (String(url).endsWith('/auth/login')) {
        loginCount += 1
        const account = loginCount === 1 ? 'a' : 'b'
        return Promise.resolve(Response.json({
          token: `token-${account}`,
          user: { id: `account-${account}`, name: account, email: `${account}@test.invalid` },
        }))
      }
      if (String(url).endsWith('/sessions')) {
        expect(new Headers(options.headers).get('Authorization')).toBe('Bearer token-a')
        oldStarted.resolve()
        return oldReply.promise
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api, setUnauthorizedHandler } = await import('../api')
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    await api.login('a@test.invalid', 'password')

    const oldRequest = api.sessions()
    await oldStarted.promise
    await api.login('b@test.invalid', 'password')
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
    oldReply.resolve(Response.json({ error: 'expired' }, { status: 401 }))

    await expect(oldRequest).rejects.toThrow('previous session')
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('fences an older sign-in response even when a newer sign-in finished first', async () => {
    const firstReply = Promise.withResolvers<Response>()
    const firstStarted = Promise.withResolvers<void>()
    let loginCount = 0
    fetchMock.mockImplementation((url) => {
      if (!String(url).endsWith('/auth/login')) throw new Error(`Unexpected URL ${url}`)
      loginCount += 1
      if (loginCount === 1) {
        firstStarted.resolve()
        return firstReply.promise
      }
      return Promise.resolve(Response.json({
        token: 'token-b', user: { id: 'account-b', name: 'B', email: 'b@test.invalid' },
      }))
    })
    const { api } = await import('../api')
    const first = api.login('a@test.invalid', 'password')
    await firstStarted.promise
    await api.login('b@test.invalid', 'password')
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')

    firstReply.resolve(Response.json({
      token: 'token-a', user: { id: 'account-a', name: 'A', email: 'a@test.invalid' },
    }))
    await expect(first).rejects.toThrow('previous session')
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
  })
})

describe('mobile restore and account deletion', () => {
  it('keeps the saved credential when account restore cannot reach the network', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    fetchMock.mockRejectedValue(new Error('offline'))
    const { api } = await import('../api')
    const error = await api.account().catch(cause => cause)
    expect(error).toMatchObject({ status: 0, code: 'network_unavailable' })
    expect(isOfflineApiError(error)).toBe(true)
    expect(await api.hasToken()).toBe(true)
    expect(secure.values.get('mockmate.auth.owner-id')).toBe('account-a')
  })

  it('does not classify an unauthorized credential-cleanup failure as offline', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('secure deletion failed'))
    fetchMock.mockResolvedValue(Response.json({ error: 'expired' }, { status: 401 }))
    const { api } = await import('../api')
    const error = await api.account().catch(cause => cause)
    expect(error).toMatchObject({ status: 0 })
    expect(isOfflineApiError(error)).toBe(false)
    expect(await api.hasToken()).toBe(true)
  })

  it('preserves the credential when hosted account deletion fails', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    fetchMock.mockResolvedValue(Response.json({ error: 'temporarily unavailable' }, { status: 503 }))
    const { api } = await import('../api')
    await expect(api.deleteAccount()).rejects.toMatchObject({ status: 503 })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-a')
    expect(secure.values.get('mockmate.auth.owner-id')).toBe('account-a')
  })

  it('does not notify the auth handler when a replacement session owns the device', async () => {
    const deleteStarted = Promise.withResolvers<void>()
    const deleteReply = Promise.withResolvers<Response>()
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    fetchMock.mockImplementation((url, options: RequestInit) => {
      if (String(url).endsWith('/me') && options.method === 'DELETE') {
        deleteStarted.resolve()
        return deleteReply.promise
      }
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve(Response.json({
          token: 'token-b', user: { id: 'account-b', name: 'B', email: 'b@test.invalid' },
        }))
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api, setUnauthorizedHandler } = await import('../api')
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    const pending = api.deleteAccount()
    await deleteStarted.promise
    await api.login('b@test.invalid', 'password')
    deleteReply.resolve(Response.json({ ok: true }))
    await expect(pending).resolves.toMatchObject({
      ok: true,
      localCredentialCleared: false,
      localCredentialCleanupRequired: false,
    })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
    expect(unauthorized).not.toHaveBeenCalled()
  })

  it('notifies the auth handler after deleting the currently owned credential', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    fetchMock.mockResolvedValue(Response.json({ ok: true }))
    const { api, setUnauthorizedHandler } = await import('../api')
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    await expect(api.deleteAccount()).resolves.toMatchObject({
      ok: true,
      localCredentialCleared: true,
      localCredentialCleanupRequired: false,
    })
    expect(secure.values.has(TOKEN_KEY)).toBe(false)
    expect(unauthorized).toHaveBeenCalledOnce()
  })

  it('reports owner-key cleanup without reversing hosted deletion or token revocation', async () => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(OWNER_KEY, 'account-a')
    secure.deleteItemAsync
      .mockImplementationOnce(async (key: string) => { secure.values.delete(key) })
      .mockRejectedValueOnce(new Error('owner deletion failed'))
    fetchMock.mockResolvedValue(Response.json({ ok: true }))
    const { api, setUnauthorizedHandler } = await import('../api')
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    await expect(api.deleteAccount()).resolves.toMatchObject({
      ok: true,
      localCredentialCleared: false,
      localCredentialCleanupRequired: true,
    })
    expect(secure.values.has(TOKEN_KEY)).toBe(false)
    expect(secure.values.get(OWNER_KEY)).toBe('account-a')
    expect(unauthorized).toHaveBeenCalledOnce()
  })

  it.each(['read', 'delete'] as const)('reports incomplete local cleanup after hosted deletion when SecureStore %s fails', async (failure) => {
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set('mockmate.auth.owner-id', 'account-a')
    if (failure === 'read') {
      secure.getItemAsync.mockResolvedValueOnce('token-a').mockRejectedValueOnce(new Error('secure read failed'))
    } else {
      secure.deleteItemAsync.mockRejectedValueOnce(new Error('secure deletion failed'))
    }
    fetchMock.mockResolvedValue(Response.json({ ok: true }))
    const { api, setUnauthorizedHandler } = await import('../api')
    const unauthorized = vi.fn()
    setUnauthorizedHandler(unauthorized)
    await expect(api.deleteAccount()).resolves.toMatchObject({
      ok: true,
      localCredentialCleared: false,
      localCredentialCleanupRequired: true,
    })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-a')
    expect(unauthorized).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/me'), expect.objectContaining({ method: 'DELETE' }))
  })
})

describe('mobile logout credential-restore failures', () => {
  it('does not clear the credential or companion when secure token removal fails', async () => {
    const companionId = '64f000000000000000000001'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(companionKey, companionId)
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('secure deletion failed'))
    fetchMock.mockResolvedValue(Response.json({ ok: true }))
    const { api } = await import('../api')
    await expect(api.logout('account-a', companionId)).rejects.toMatchObject({ name: 'ApiError', status: 0 })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-a')
    expect(secure.values.get(companionKey)).toBe(companionId)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
      `https://api.mockmate.test/companion/${companionId}`,
      'https://api.mockmate.test/auth/logout',
    ])
  })

  it('does not confuse SecureStore failure with a missing credential', async () => {
    const companionId = '64f000000000000000000001'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(companionKey, companionId)
    secure.getItemAsync.mockRejectedValueOnce(new Error('secure storage unavailable'))
    const { api } = await import('../api')
    await expect(api.logout('account-a', companionId)).rejects.toMatchObject({
      name: 'ApiError', status: 0,
      message: 'Could not securely restore this session. Check this device’s secure storage and retry.',
    })
    expect(secure.values.get(TOKEN_KEY)).toBe('token-a')
    expect(secure.values.get(companionKey)).toBe(companionId)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not clean up a replacement pairing when the credential read becomes stale', async () => {
    const oldCompanionId = '64f000000000000000000001'
    const newCompanionId = '64f000000000000000000002'
    const companionKey = `mockmate.phone-companion.id.${encodeURIComponent('account-a')}`
    const readStarted = Promise.withResolvers<void>()
    const readReply = Promise.withResolvers<string | null>()
    secure.values.set(TOKEN_KEY, 'token-a')
    secure.values.set(companionKey, oldCompanionId)
    secure.getItemAsync.mockImplementationOnce(() => {
      readStarted.resolve()
      return readReply.promise
    })
    fetchMock.mockImplementation((url) => {
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve(Response.json({
          token: 'token-b', user: { id: 'account-a', name: 'A', email: 'a@test.invalid' },
        }))
      }
      throw new Error(`Unexpected URL ${url}`)
    })
    const { api } = await import('../api')
    const pending = api.logout('account-a', oldCompanionId)
    const rejection = expect(pending).rejects.toThrow('previous session')
    await readStarted.promise
    await api.login('a@test.invalid', 'password')
    await api.rememberCompanionId('account-a', newCompanionId)
    readReply.resolve('token-a')
    await rejection
    expect(secure.values.get(TOKEN_KEY)).toBe('token-b')
    expect(secure.values.get(companionKey)).toBe(newCompanionId)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})


describe('revision-checked hosted session patches', () => {
  beforeEach(() => {
    secure.values.set(TOKEN_KEY, 'token-a')
  })

  it('sends the expected revision with a complete transcript patch', async () => {
    fetchMock.mockResolvedValue(Response.json({ session: { _id: 'session-1', revision: 5 } }))
    const { api } = await import('../api')
    const transcript = [{ role: 'candidate' as const, text: 'My answer', kind: 'answer' as const }]
    await api.updateSession('session-1', transcript, 4)
    const [url, options] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe('https://api.mockmate.test/sessions/session-1')
    expect(JSON.parse(String(options.body))).toEqual({ transcript, expectedRevision: 4 })
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer token-a')
  })

  it('sends notes, including an explicit empty value, with a valid revision', async () => {
    fetchMock.mockResolvedValue(Response.json({ session: { _id: 'session-1', revision: 1, notes: '' } }))
    const { api } = await import('../api')
    await api.patchSession('session-1', { expectedRevision: 0, notes: '' })
    const [, options] = fetchMock.mock.calls[0]!
    expect(JSON.parse(String(options.body))).toEqual({ expectedRevision: 0, notes: '' })
  })

  it('fails closed before fetch when an optional helper receives no valid revision', async () => {
    const { api } = await import('../api')
    await expect(api.saveScore('session-1', null, undefined as unknown as number)).rejects.toMatchObject({
      status: 400,
      code: 'revision_required',
    })
    await expect(api.patchSession('session-1', { expectedRevision: Number.NaN, notes: 'no write' })).rejects.toMatchObject({
      status: 400,
      code: 'revision_required',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('preserves a deterministic revision conflict for the offline outbox', async () => {
    fetchMock.mockResolvedValue(Response.json({ error: 'Changed elsewhere', code: 'revision_conflict' }, { status: 409 }))
    const { api } = await import('../api')
    await expect(api.patchSession('session-1', { expectedRevision: 4, score: null })).rejects.toMatchObject({
      status: 409,
      code: 'revision_conflict',
    })
  })
})
