import express from 'express'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import authRoutes from './auth.js'
import commercialRoutes from './commercial.js'
import { ensureReferralProfile } from '../commercialService.js'
import { signToken } from '../middleware/auth.js'
import { store } from '../store.js'
import { useTemporaryFileStore } from '../test-utils/fileStoreFixture.js'

describe('commercial HTTP integration', () => {
  let fixture
  let previousEnv
  let server
  let base
  beforeEach(async () => {
    previousEnv = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-commercial-http-')
    process.env.JWT_SECRET = 'commercial-integration-test-secret-with-enough-length'
    process.env.REQUIRE_EMAIL_VERIFICATION = '0'
    process.env.GROWTH_PRIVACY_SALT = 'commercial-integration-growth-salt'
    const app = express()
    app.use(express.json())
    app.use('/auth', authRoutes)
    app.use('/commercial', commercialRoutes)
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}`
  })
  afterEach(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    await fixture.cleanup()
    process.env = previousEnv
  })
  async function request(path, { method = 'GET', body, token } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: response.status, body: await response.json() }
  }

  it('claims a valid referral during signup without making attribution a signup gate', async () => {
    const referrer = await store().createUser({ email: 'http-referrer@example.invalid' })
    const profile = await ensureReferralProfile(referrer.id)
    const response = await request('/auth/signup', { method: 'POST', body: {
      name: 'Referred User', email: 'http-buyer@example.invalid', password: 'password123', referralCode: profile.data.code,
    } })
    expect(response.status).toBe(201)
    const claim = await store().getCommercialRecord(`referral_claim:${response.body.user.id}`)
    expect(claim).toMatchObject({ userId: response.body.user.id, referrerUserId: referrer.id })

    const invalid = await request('/auth/signup', { method: 'POST', body: {
      email: 'http-invalid-ref@example.invalid', password: 'password123', referralCode: 'NOT_A_REAL_CODE',
    } })
    expect(invalid.status).toBe(201)
  })

  it('serves credit, referral, and privacy-safe growth routes with authentication', async () => {
    const user = await store().createUser({ email: 'http-routes@example.invalid' })
    const token = signToken(user.id)
    expect((await request('/commercial/credits')).status).toBe(401)
    const credits = await request('/commercial/credits', { token })
    expect(credits.status).toBe(200)
    expect(credits.body.credits).toMatchObject({ llmCalls: 0, sttSeconds: 0, frozen: false })

    const referral = await request('/commercial/referrals', { token })
    expect(referral.status).toBe(200)
    expect(referral.body.referral.code).toMatch(/^MM/)
    const event = await request('/commercial/growth/events', { method: 'POST', token, body: {
      event: 'activation', sessionId: 'route-session', eventId: 'route-activation-1', attribution: { utm_source: 'github', ip: '192.0.2.1' },
    } })
    expect(event.status).toBe(201)
    const growth = await request('/commercial/growth', { token })
    expect(growth.body.growth.events.activation).toBe(1)
    expect(JSON.stringify(growth.body)).not.toContain('192.0.2.1')

    const discovery = await request('/commercial/growth/discovery', { method: 'POST', body: {
      sessionId: 'anonymous-session', eventId: 'anonymous-discovery-1', attribution: { utm_source: 'newsletter' },
    } })
    expect(discovery.status).toBe(201)
  })
})
