import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestServer } from '../test-utils/createTestServer.js'

let user = null
const storeMock = {
  findUserByEmail: async email => user?.email === String(email || '').toLowerCase() ? user : null,
  findUserById: async id => String(user?.id) === String(id) ? user : null,
  createUser: async data => {
    user = { id: 'user-links', tokenVersion: 0, ...data }
    return user
  },
  updateUser: async (id, patch) => {
    if (String(user?.id) !== String(id)) return null
    Object.assign(user, patch)
    return user
  },
}
vi.mock('../store.js', () => ({
  store: () => storeMock,
  toSafeUser: value => ({ id: value.id, email: value.email, name: value.name || '' }),
  currentPeriod: () => '2026-12',
}))
const sendResetEmail = vi.fn()
const sendVerificationEmail = vi.fn()
vi.mock('../mailer.js', () => ({
  sendResetEmail: (...args) => sendResetEmail(...args),
  sendVerificationEmail: (...args) => sendVerificationEmail(...args),
}))
import authRoutes from './auth.js'

const withServer = createTestServer('/auth', authRoutes)
const post = (base, path, body) => fetch(`${base}/auth${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const envKeys = ['NODE_ENV', 'HOST', 'MOCKMATE_HOSTED', 'REQUIRE_EMAIL_VERIFICATION', 'VERIFY_URL_BASE', 'RESET_URL_BASE', 'JWT_SECRET']
let savedEnv

beforeEach(() => {
  savedEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]))
  user = null
  sendResetEmail.mockReset()
  sendVerificationEmail.mockReset()
  for (const key of envKeys) delete process.env[key]
  process.env.JWT_SECRET = 'auth-link-test-secret'.repeat(4)
  process.env.NODE_ENV = 'test'
})
afterEach(() => {
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
})

describe('auth email link configuration and delivery', () => {
  it('fails before creating a signup when production has no verification base', async () => {
    process.env.NODE_ENV = 'production'
    process.env.MOCKMATE_HOSTED = '1'
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    await withServer(async base => {
      const response = await post(base, '/signup', { email: 'new@example.test', password: 'password123' })
      expect(response.status).toBe(503)
      expect(await response.json()).toMatchObject({ error: expect.stringMatching(/not configured/) })
    })
    expect(user).toBeNull()
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  })

  it('rejects a loopback verification link in production', async () => {
    process.env.NODE_ENV = 'production'
    process.env.MOCKMATE_HOSTED = '1'
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    process.env.VERIFY_URL_BASE = 'http://localhost:5174/verify.html'
    await withServer(async base => {
      const response = await post(base, '/signup', { email: 'new@example.test', password: 'password123' })
      expect(response.status).toBe(503)
    })
    expect(user).toBeNull()
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  })

  it('keeps an existing verification URL query when sending the credential', async () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    process.env.VERIFY_URL_BASE = 'https://app.example.test/verify.html?source=email'
    sendVerificationEmail.mockResolvedValue({ delivered: 'email' })
    await withServer(async base => {
      const response = await post(base, '/signup', { email: 'new@example.test', password: 'password123' })
      expect(response.status).toBe(201)
    })
    const link = new URL(sendVerificationEmail.mock.calls[0][1])
    expect(link.searchParams.get('source')).toBe('email')
    expect(link.searchParams.get('verify_token')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('restores the previous reset token when replacement delivery fails', async () => {
    user = {
      id: 'user-links', email: 'reset@example.test', passwordHash: 'hash', emailVerified: true,
      resetTokenHash: 'old-reset-hash', resetTokenExp: Date.now() + 60_000,
    }
    process.env.RESET_URL_BASE = 'https://app.example.test/reset.html?source=email'
    sendResetEmail.mockResolvedValue({ delivered: 'unavailable' })
    await withServer(async base => {
      const response = await post(base, '/forgot-password', { email: user.email })
      expect(response.status).toBe(200)
    })
    expect(user.resetTokenHash).toBe('old-reset-hash')
    expect(new URL(sendResetEmail.mock.calls[0][1]).searchParams.get('source')).toBe('email')
  })

  it('restores the previous verification token when resend delivery fails', async () => {
    user = {
      id: 'user-links', email: 'verify@example.test', emailVerified: false,
      verifyTokenHash: 'old-verify-hash', verifyTokenExp: Date.now() + 60_000,
    }
    process.env.VERIFY_URL_BASE = 'https://app.example.test/verify.html'
    sendVerificationEmail.mockResolvedValue({ delivered: 'failed' })
    await withServer(async base => {
      const response = await post(base, '/resend-verification', { email: user.email })
      expect(response.status).toBe(200)
    })
    expect(user.verifyTokenHash).toBe('old-verify-hash')
  })

  it('invalidates an undelivered replacement if restoring the old token also fails', async () => {
    user = {
      id: 'user-links', email: 'verify@example.test', emailVerified: false,
      verifyTokenHash: 'old-verify-hash', verifyTokenExp: Date.now() + 60_000,
    }
    process.env.VERIFY_URL_BASE = 'https://app.example.test/verify.html'
    sendVerificationEmail.mockResolvedValue({ delivered: 'failed' })
    const updateUser = storeMock.updateUser
    let updates = 0
    storeMock.updateUser = async (...args) => {
      updates += 1
      if (updates === 2) throw new Error('simulated restore failure')
      return updateUser(...args)
    }
    try {
      await withServer(async base => {
        const response = await post(base, '/resend-verification', { email: user.email })
        expect(response.status).toBe(200)
      })
    } finally {
      storeMock.updateUser = updateUser
    }
    expect(user.verifyTokenHash).toBeNull()
    expect(user.verifyTokenExp).toBeNull()
  })
})
