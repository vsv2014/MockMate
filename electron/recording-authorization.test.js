import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const { createRecordingAuthorizer } = require('./recording-authorization.cjs')
const mainSource = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')

function hostedTokenVerifier(fetchImpl) {
  const start = mainSource.indexOf('async function verifyHostedRecordingToken(')
  const end = mainSource.indexOf('\nfunction getRecordingAuthorizer()', start)
  if (start < 0 || end < 0) throw new Error('hosted_recording_verifier_source_not_found')
  const context = { API_BASE: 'https://mockmate.example/', AbortSignal, fetch: fetchImpl }
  vm.runInNewContext(`${mainSource.slice(start, end)}\nglobalThis.verify = verifyHostedRecordingToken`, context)
  return context.verify
}

describe('main-process recording account authorization', () => {
  it('distinguishes hosted session rejection from a transient network/service failure', async () => {
    const cancel = vi.fn(async () => {})
    const rejected = hostedTokenVerifier(vi.fn(async () => ({ ok: false, status: 401, body: { cancel } })))
    await expect(rejected('hosted-token')).resolves.toBeNull()
    expect(cancel).toHaveBeenCalledOnce()

    const unavailable = hostedTokenVerifier(vi.fn(async () => ({ ok: false, status: 503, body: { cancel } })))
    await expect(unavailable('hosted-token')).rejects.toMatchObject({ code: 'recording_auth_service_unavailable' })

    const offline = hostedTokenVerifier(vi.fn(async () => { throw new TypeError('fetch failed') }))
    await expect(offline('hosted-token')).rejects.toMatchObject({ code: 'recording_auth_network_unavailable' })

    const interruptedBody = hostedTokenVerifier(vi.fn(async () => ({
      ok: true, json: async () => { throw new TypeError('connection reset while reading body') },
    })))
    await expect(interruptedBody('hosted-token')).rejects.toMatchObject({ code: 'recording_auth_network_unavailable' })

    const malformedBody = hostedTokenVerifier(vi.fn(async () => ({
      ok: true, json: async () => { throw new SyntaxError('invalid account response') },
    })))
    await expect(malformedBody('hosted-token')).resolves.toBeNull()
  })

  it('authorizes only a locally signed account offline and binds the lease to the live token generation', async () => {
    let token = 'locally-signed-a'
    let revision = 4
    const verifyRemoteToken = vi.fn(async () => ({ scope: 'hosted-a' }))
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token }),
      getRevision: () => revision,
      verifyLocalToken: value => value === 'locally-signed-a' ? { scope: 'account-a', sessionVersion: 3 } : null,
      verifyRemoteToken,
    })

    const lease = await authorizer.authorize('account-a')
    expect(lease).toMatchObject({ scope: 'account-a', kind: 'local', revision: 4 })
    await expect(lease.isCurrent()).resolves.toBe(true)
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
    expect(verifyRemoteToken).not.toHaveBeenCalled()

    token = 'different-account-token'
    revision += 1
    await expect(lease.isCurrent()).resolves.toBe(false)
  })

  it('allows guest scope only when the main-process token file is genuinely absent', async () => {
    let snapshot = { token: null }
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => snapshot,
      verifyLocalToken: () => null,
      verifyRemoteToken: async () => null,
    })
    const guest = await authorizer.authorize('guest')
    expect(guest).toMatchObject({ scope: 'guest', kind: 'guest' })
    await expect(guest.isCurrent()).resolves.toBe(true)

    snapshot = { token: 'unverified-subject-token' }
    await expect(authorizer.authorize('guest')).resolves.toBeNull()
  })

  it('requires server verification for hosted tokens and rechecks after token changes across awaits', async () => {
    let token = 'hosted-token-a'
    let revision = 1
    let finishRemote
    const remote = vi.fn(() => new Promise(resolve => { finishRemote = resolve }))
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token }),
      getRevision: () => revision,
      verifyLocalToken: () => null,
      verifyRemoteToken: remote,
    })

    const pending = authorizer.authorize('hosted-a')
    token = 'hosted-token-b'
    revision += 1
    finishRemote({ scope: 'hosted-a' })
    await expect(pending).resolves.toBeNull()
  })

  it('bridges a transient offline period only within the bounded cached-hosted grant window', async () => {
    let now = 10_000
    let online = true
    const verifyRemoteToken = vi.fn(async () => {
      if (!online) throw Object.assign(new Error('network down'), { code: 'recording_auth_network_unavailable' })
      return { scope: 'hosted-a' }
    })
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token: 'hosted-token-a' }),
      verifyLocalToken: () => null,
      verifyRemoteToken,
      now: () => now,
      remoteCacheMs: 100,
      offlineGraceMs: 300,
    })

    const first = await authorizer.authorize('hosted-a')
    expect(first).toMatchObject({ scope: 'hosted-a', kind: 'hosted' })
    online = false
    now += 101
    const offlineLease = await authorizer.authorize('hosted-a')
    expect(offlineLease).toMatchObject({ scope: 'hosted-a', kind: 'hosted' })
    await expect(offlineLease.isCurrent()).resolves.toBe(true)
    expect(verifyRemoteToken).toHaveBeenCalledTimes(3)

    now += 200
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
    expect(verifyRemoteToken).toHaveBeenCalledTimes(4)
  })

  it('caps offline authorization at the expiry of the exact remotely verified JWT', async () => {
    let now = 10_000
    const expiringToken = `e30.${Buffer.from(JSON.stringify({ exp: 11 })).toString('base64url')}.signature`
    const verifyRemoteToken = vi.fn(async () => ({ scope: 'hosted-a' }))
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token: expiringToken }),
      verifyLocalToken: () => null,
      verifyRemoteToken,
      now: () => now,
      remoteCacheMs: 100,
      offlineGraceMs: 60_000,
    })

    expect(await authorizer.authorize('hosted-a')).toMatchObject({ scope: 'hosted-a' })
    verifyRemoteToken.mockRejectedValue(Object.assign(new Error('network down'), { code: 'recording_auth_network_unavailable' }))
    now = 10_999
    expect(await authorizer.authorize('hosted-a')).toMatchObject({ scope: 'hosted-a' })
    now = 11_000
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
  })

  it('does not fall back to offline identity after the trusted account endpoint rejects the token', async () => {
    let now = 10_000
    let response = { scope: 'hosted-a' }
    const verifyRemoteToken = vi.fn(async () => response)
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token: 'hosted-token-a' }),
      verifyLocalToken: () => null,
      verifyRemoteToken,
      now: () => now,
      remoteCacheMs: 100,
      offlineGraceMs: 300,
    })

    expect(await authorizer.authorize('hosted-a')).toMatchObject({ scope: 'hosted-a' })
    now += 101
    response = null
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
    response = Object.assign(new Error('network down'), { code: 'recording_auth_network_unavailable' })
    verifyRemoteToken.mockImplementation(async () => { throw response })
    now += 1
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
  })

  it('expires hosted authorization cache and consults the trusted account endpoint again', async () => {
    let now = 10_000
    let verified = true
    const verifyRemoteToken = vi.fn(async () => verified ? { scope: 'hosted-a' } : null)
    const authorizer = createRecordingAuthorizer({
      readSnapshot: () => ({ token: 'hosted-token-a' }),
      verifyLocalToken: () => null,
      verifyRemoteToken,
      now: () => now,
      remoteCacheMs: 100,
    })

    expect(await authorizer.authorize('hosted-a')).toMatchObject({ scope: 'hosted-a' })
    expect(await authorizer.authorize('hosted-a')).toMatchObject({ scope: 'hosted-a' })
    expect(verifyRemoteToken).toHaveBeenCalledOnce()
    now += 101
    verified = false
    await expect(authorizer.authorize('hosted-a')).resolves.toBeNull()
    expect(verifyRemoteToken).toHaveBeenCalledTimes(2)
  })
})
