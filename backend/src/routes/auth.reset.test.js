import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'

const rawResetToken = 'reset-token-fixture'
const resetTokenHash = createHash('sha256').update(rawResetToken).digest('hex')
const rawVerifyToken = 'verify-token-fixture'
const verifyTokenHash = createHash('sha256').update(rawVerifyToken).digest('hex')
const state = {
  user: null,
  lookupGate: null,
  updateGate: null,
  lookupCount: 0,
  updateCount: 0,
}

function waitForPair(gateName, countName) {
  state[countName] += 1
  if (state[countName] === 2) state[gateName]?.resolve()
  return state[gateName]?.promise
}

const storeMock = {
  findUserByResetToken: vi.fn(async hash => {
    if (hash !== resetTokenHash || !state.user) return null
    // Hold both old lookups open until both requests have read the same token.
    await waitForPair('lookupGate', 'lookupCount')
    return { ...state.user }
  }),
  findUserByVerifyToken: vi.fn(async hash => {
    if (hash !== verifyTokenHash || !state.user) return null
    await waitForPair('lookupGate', 'lookupCount')
    return { ...state.user }
  }),
  updateUser: vi.fn(async (id, patch) => {
    if (id !== state.user?.id) return null
    // Deterministically reproduce the old read/overwrite race.
    await waitForPair('updateGate', 'updateCount')
    Object.assign(state.user, patch)
    return { ...state.user }
  }),
  // The fixed store operations are atomic in both production backends. Keeping
  // fixture methods here lets the same regressions exercise old and new code.
  resetPassword: vi.fn(async (hash, patch) => {
    const user = state.user
    if (!user || user.resetTokenHash !== hash
      || !user.resetTokenExp || user.resetTokenExp <= Date.now()) return null
    const updated = {
      ...user,
      ...patch,
      resetTokenHash: null,
      resetTokenExp: null,
      tokenVersion: (user.tokenVersion || 0) + 1,
    }
    state.user = updated
    return { ...updated }
  }),
  consumeVerifyToken: vi.fn(async hash => {
    const user = state.user
    if (!user || user.verifyTokenHash !== hash
      || !user.verifyTokenExp || user.verifyTokenExp <= Date.now()) return null
    const updated = {
      ...user,
      emailVerified: true,
      verifyTokenHash: null,
      verifyTokenExp: null,
      lastLogin: new Date().toISOString(),
    }
    state.user = updated
    return { ...updated }
  }),
}

vi.mock('../store.js', () => ({
  store: () => storeMock,
  toSafeUser: user => ({ id: user.id, email: user.email, name: user.name || '' }),
  currentPeriod: () => '2026-12',
}))
vi.mock('../mailer.js', () => ({
  sendResetEmail: vi.fn(async () => ({ delivered: 'email' })),
  sendVerificationEmail: vi.fn(async () => ({ delivered: 'email' })),
}))

import authRoutes from './auth.js'

const withServer = createTestServer('/auth', authRoutes)
const oldSecret = process.env.JWT_SECRET
const postAuth = (base, path, body) => fetch(`${base}/auth${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

beforeEach(() => {
  state.user = {
    id: 'user-a',
    email: 'user@example.test',
    name: 'User',
    passwordHash: 'old-password-hash',
    resetTokenHash,
    resetTokenExp: Date.now() + 60_000,
    verifyTokenHash,
    verifyTokenExp: Date.now() + 60_000,
    emailVerified: false,
    tokenVersion: 0,
  }
  state.lookupGate = Promise.withResolvers()
  state.updateGate = Promise.withResolvers()
  state.lookupCount = 0
  state.updateCount = 0
  process.env.JWT_SECRET = 'reset-race-test-secret'.repeat(4)
})

afterEach(() => {
  if (oldSecret === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = oldSecret
  vi.clearAllMocks()
})

describe('POST /auth/reset-password', () => {
  it('consumes a reset token atomically when two requests race', async () => {
    await withServer(async base => {
      const reset = password => postAuth(base, '/reset-password', { token: rawResetToken, password })
      const responses = await Promise.all([
        reset('first-password-123'),
        reset('second-password-123'),
      ])
      const bodies = await Promise.all(responses.map(response => response.json()))

      expect(responses.map(response => response.status).sort()).toEqual([200, 400])
      expect(bodies.filter(body => body.token)).toHaveLength(1)
      expect(state.user.resetTokenHash).toBeNull()
      expect(state.user.tokenVersion).toBe(1)

      const replay = await reset('replay-password-123')
      expect(replay.status).toBe(400)
    })
  })
})

describe('POST /auth/verify-email', () => {
  it('consumes a verification token atomically when two requests race', async () => {
    await withServer(async base => {
      const verify = () => postAuth(base, '/verify-email', { token: rawVerifyToken })
      const responses = await Promise.all([verify(), verify()])
      const bodies = await Promise.all(responses.map(response => response.json()))

      expect(responses.map(response => response.status).sort()).toEqual([200, 400])
      expect(bodies.filter(body => body.token)).toHaveLength(1)
      expect(state.user.verifyTokenHash).toBeNull()
      expect(state.user.emailVerified).toBe(true)

      const replay = await verify()
      expect(replay.status).toBe(400)
    })
  })
})
