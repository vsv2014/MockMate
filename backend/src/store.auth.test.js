import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { store } from './store.js'
import { useTemporaryFileStore } from './test-utils/fileStoreFixture.js'

describe('atomic auth and subscription claims', () => {
  let fixture
  let user
  beforeEach(async () => {
    fixture = await useTemporaryFileStore('mockmate-auth-claims-')
    user = await store().createUser({ email: 'claims@example.invalid' })
  })
  afterEach(async () => { await fixture.cleanup() })

  it('consumes a Google exchange code only once across concurrent callers', async () => {
    await store().updateUser(user.id, { googleExchangeCodeHash: 'code-hash', googleExchangeCodeExp: Date.now() + 60_000 })
    const results = await Promise.all([
      store().consumeGoogleExchangeCode('code-hash'),
      store().consumeGoogleExchangeCode('code-hash'),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await store().consumeGoogleExchangeCode('code-hash')).toBeNull()
    expect((await store().findUserById(user.id)).googleExchangeCodeHash).toBeNull()
  })

  it('consumes an expired Google code without returning its account', async () => {
    await store().updateUser(user.id, { googleExchangeCodeHash: 'expired-hash', googleExchangeCodeExp: Date.now() - 1 })
    await expect(store().consumeGoogleExchangeCode('expired-hash')).resolves.toBeNull()
    expect((await store().findUserById(user.id)).googleExchangeCodeHash).toBeNull()
    expect((await store().findUserById(user.id)).googleExchangeCodeExp).toBeNull()
  })

  it('excludes concurrent subscription checkout claims and releases only the owner', async () => {
    const expiresAt = Date.now() + 60_000
    const first = await store().claimSubscriptionCheckout(user.id, { claimId: 'claim-a', expiresAt })
    const competing = await store().claimSubscriptionCheckout(user.id, { claimId: 'claim-b', expiresAt })
    expect(first.claimed).toBe(true)
    expect(competing).toMatchObject({ claimed: false, reason: 'conflict' })
    expect(await store().releaseSubscriptionCheckout(user.id, 'claim-b')).toBe(false)
    expect(await store().releaseSubscriptionCheckout(user.id, 'claim-a')).toBe(true)
    expect((await store().claimSubscriptionCheckout(user.id, { claimId: 'claim-c', expiresAt })).claimed).toBe(true)
  })
})
