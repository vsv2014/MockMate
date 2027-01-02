import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import jwt from 'jsonwebtoken'
import { createTestServer } from '../test-utils/createTestServer.js'

const { storeMock } = vi.hoisted(() => ({
  storeMock: {
    findUserById: vi.fn(),
    revokeUserTokens: vi.fn(),
  },
}))

vi.mock('../store.js', () => ({
  store: () => storeMock,
  toSafeUser: user => ({ id: user.id, email: user.email }),
  currentPeriod: () => '2027-01',
}))
vi.mock('../mailer.js', () => ({ sendResetEmail: vi.fn(), sendVerificationEmail: vi.fn() }))
vi.mock('../commercialService.js', () => ({ claimReferral: vi.fn() }))
// Stand-in for requireAuth: the test supplies the verified payload directly.
vi.mock('../middleware/auth.js', async () => {
  const actual = await vi.importActual('../middleware/auth.js')
  return {
    ...actual,
    requireAuth: (req, res, next) => {
      const raw = req.headers.authorization?.replace(/^Bearer /, '')
      if (!raw) return res.status(401).json({ error: 'unauthorized' })
      req.tokenPayload = jwt.decode(raw)
      req.userId = req.tokenPayload.sub
      next()
    },
  }
})

import router, { issueGoogleExchangeCode, redeemGoogleExchangeCode } from './auth.js'

const userId = '64f000000000000000000001'
const withServer = createTestServer('/auth', router)

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret-for-session-tests'
  delete process.env.JWT_EXPIRES
  storeMock.findUserById.mockReset().mockResolvedValue({ id: userId, email: 'user@example.invalid', tokenVersion: 3 })
  storeMock.revokeUserTokens.mockReset().mockResolvedValue(true)
})
afterEach(() => vi.restoreAllMocks())

const tokenAt = (issuedAt, tv = 3) => jwt.sign({ sub: userId, tv, iat: issuedAt }, process.env.JWT_SECRET, { expiresIn: '7d' })

describe('Google one-time exchange code', () => {
  it('redeems a code exactly once', () => {
    const code = issueGoogleExchangeCode(userId)
    expect(redeemGoogleExchangeCode(code)).toBe(userId)
    expect(redeemGoogleExchangeCode(code)).toBeNull()
  })

  it('rejects an expired code', () => {
    vi.useFakeTimers()
    try {
      const code = issueGoogleExchangeCode(userId)
      vi.advanceTimersByTime(61_000)
      expect(redeemGoogleExchangeCode(code)).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('rejects unknown and empty codes', () => {
    expect(redeemGoogleExchangeCode('not-a-code')).toBeNull()
    expect(redeemGoogleExchangeCode(undefined)).toBeNull()
  })

  it('POST /auth/google/exchange returns a session token once, then 400', async () => {
    const code = issueGoogleExchangeCode(userId)
    await withServer(async base => {
      const first = await fetch(`${base}/auth/google/exchange`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
      })
      expect(first.status).toBe(200)
      const body = await first.json()
      expect(jwt.decode(body.token).sub).toBe(userId)
      const second = await fetch(`${base}/auth/google/exchange`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
      })
      expect(second.status).toBe(400)
    })
  })
})

describe('sign-out and refresh', () => {
  it('POST /auth/logout revokes every token for the account', async () => {
    await withServer(async base => {
      const res = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${tokenAt(Math.floor(Date.now() / 1000))}` } })
      expect(res.status).toBe(200)
      expect(storeMock.revokeUserTokens).toHaveBeenCalledWith(userId)
    })
  })

  it('refresh keeps the original issue time, so the session cannot be extended forever', async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - 3600
    await withServer(async base => {
      const res = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${tokenAt(issuedAt)}` } })
      expect(res.status).toBe(200)
      expect(jwt.decode((await res.json()).token).iat).toBe(issuedAt)
    })
  })

  it('refresh is refused once the absolute session lifetime has passed', async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - (31 * 24 * 3600)
    await withServer(async base => {
      const res = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { Authorization: `Bearer ${tokenAt(issuedAt)}` } })
      expect(res.status).toBe(401)
    })
  })
})
