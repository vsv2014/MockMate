import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createRecordingAuthorizer } = require('./recording-authorization.cjs')

describe('main-process recording account authorization', () => {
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
