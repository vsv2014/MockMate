import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const assert = require('node:assert/strict')
const { createConnectorOwnerResolver } = require('./connector-owner.cjs')

function harness({ localSub = 'local-user', identity = { user: { id: 'local-user' } }, snapshots } = {}) {
  const values = snapshots || [{ bytes: Buffer.from('token-bytes'), token: 'token-value' }]
  let reads = 0
  const readSnapshot = vi.fn(() => {
    const value = values[Math.min(reads, values.length - 1)]
    reads += 1
    if (value instanceof Error) throw value
    return value
  })
  const verifyLocal = vi.fn(() => {
    if (localSub instanceof Error) throw localSub
    return localSub
  })
  const fetchIdentity = vi.fn(async () => identity)
  const resolve = createConnectorOwnerResolver({ readSnapshot, verifyLocal, fetchIdentity })
  return { resolve, readSnapshot, verifyLocal, fetchIdentity }
}

describe('connector owner resolver', () => {
  it('accepts a locally verified token re-checked against the account service', async () => {
    const { resolve, fetchIdentity } = harness()
    assert.equal(await resolve(), 'local-user')
    expect(fetchIdentity).toHaveBeenCalledWith('token-value')
  })

  it('rejects when the server identity does not match the local token subject', async () => {
    const { resolve } = harness({ identity: { user: { id: 'other-user' } } })
    await expect(resolve()).rejects.toThrow(/mismatch/)
  })

  it('accepts a hosted-managed token through server-validated identity (the fix)', async () => {
    const { resolve } = harness({
      localSub: new Error('invalid signature'),
      identity: { user: { id: '64f1a2b3c4d5e6f7a8b9c0d1' } },
    })
    assert.equal(await resolve(), '64f1a2b3c4d5e6f7a8b9c0d1')
  })

  it('fails closed when neither local verification nor the server accepts the token', async () => {
    const { resolve } = harness({ localSub: new Error('invalid signature'), identity: null })
    await expect(resolve()).rejects.toThrow(/not active/)
  })

  it('never trusts an unverified or malformed hosted identity', async () => {
    const { resolve } = harness({
      localSub: new Error('invalid signature'),
      identity: { user: { id: '../evil' } },
    })
    await expect(resolve()).rejects.toThrow(/Invalid signed account identity/)
  })

  it('fails closed when the session token changes mid-flight', async () => {
    const { resolve } = harness({
      snapshots: [
        { bytes: Buffer.from('before'), token: 'token-value' },
        { bytes: Buffer.from('after'), token: 'token-value-2' },
      ],
    })
    await expect(resolve()).rejects.toThrow(/session changed/)
  })

  it('turns a missing token file into a sign-in error, not a raw fs error', async () => {
    const { resolve } = harness({ snapshots: [new Error("ENOENT: no such file or directory")] })
    await expect(resolve()).rejects.toThrow(/sign in again/)
    await expect(resolve()).rejects.not.toThrow(/ENOENT/)
  })
})
