import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import commercialRoutes from './commercial.js'
import { signToken } from '../middleware/auth.js'
import { store } from '../store.js'
import { createTestServer } from '../test-utils/createTestServer.js'
import { useTemporaryFileStore } from '../test-utils/fileStoreFixture.js'

// HTTP-level contract for the pricing surface: the public catalog is anonymous
// and free of internal configuration; entitlements are authenticated and always
// describe the effective plan.
const withCommercial = createTestServer('/commercial', commercialRoutes)

describe('pricing catalog HTTP surface', () => {
  let fixture
  let previousEnv

  beforeEach(async () => {
    previousEnv = { ...process.env }
    fixture = await useTemporaryFileStore('mockmate-pricing-catalog-http-')
    process.env.JWT_SECRET = 'pricing-catalog-surface-secret-long-enough'
    process.env.REQUIRE_EMAIL_VERIFICATION = '0'
    process.env.GROWTH_PRIVACY_SALT = 'pricing-catalog-surface-salt'
  })

  afterEach(async () => {
    await fixture.cleanup()
    process.env = previousEnv
  })

  const request = (path, { token } = {}) => withCommercial(async base => {
    const response = await fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    return { status: response.status, body: await response.json(), headers: response.headers }
  })

  it('serves the three proposed India-first plans anonymously', async () => {
    const { status, body, headers } = await request('/commercial/catalog')
    expect(status).toBe(200)
    expect(headers.get('cache-control')).toContain('max-age=300')
    expect(body.plans.map(plan => plan.id)).toEqual(['free', 'byok', 'student', 'pro'])
    const inr = Object.fromEntries(body.plans.map(plan => [plan.id, plan.price.amountMinor]))
    expect(inr).toMatchObject({ free: 0, byok: 20000, student: 100000, pro: 200000 })
    expect(body.disclosures.checkoutEnabled).toBe(false)
    expect(body.publicAssets.mitSkills).toMatchObject({ count: 9, priceMinor: 0, gated: false })
  })

  it('never leaks provider price IDs, env names or margin internals', async () => {
    const { body } = await request('/commercial/catalog')
    const serialized = JSON.stringify(body)
    expect(serialized).not.toMatch(/priceId|STRIPE_|RAZORPAY_|envKey|referenceCost|contributionMinor/i)
  })

  it('rejects an unsupported currency without falling back to INR', async () => {
    const { status, body } = await request('/commercial/catalog?currency=XYZ')
    expect(status).toBe(400)
    expect(body.code).toBe('CURRENCY_UNSUPPORTED')
  })

  it('requires authentication for account entitlements', async () => {
    const { status } = await request('/commercial/entitlements')
    expect(status).toBe(401)
  })

  it('describes the effective plan, allowances and enforcement per feature', async () => {
    const account = await store().createUser({ email: 'pricing-surface-student@example.invalid' })
    await store().updateUser(account.id, { plan: 'student' })
    const token = signToken(account.id)
    const { status, body } = await request('/commercial/entitlements', { token })
    expect(status).toBe(200)
    expect(body.plan).toBe('student')
    expect(body.allowances).toMatchObject({ llmCalls: 700, sttSeconds: 18000 })
    expect(body.entitlements.phoneCompanion).toMatchObject({ entitled: true, enforced: 'client' })
    expect(body.entitlements.recording.entitled).toBe(false)
    expect(body.entitlements.exports.enforced).toBe('client')
  })

  it('reports free entitlements after a plan expires', async () => {
    const account = await store().createUser({ email: 'pricing-surface-expired@example.invalid' })
    await store().updateUser(account.id, { plan: 'pro', planExpiry: new Date(Date.now() - 60_000) })
    const { body } = await request('/commercial/entitlements', { token: signToken(account.id) })
    expect(body.plan).toBe('free')
    expect(body.storedPlan).toBe('pro')
    expect(body.entitlements.connectors.entitled).toBe(false)
    expect(body.allowances.llmCalls).toBe(40)
  })

  it('keeps BYOK subscribers out of managed AI but inside the platform', async () => {
    const account = await store().createUser({ email: 'pricing-surface-byok@example.invalid' })
    await store().updateUser(account.id, { plan: 'byok' })
    const { body } = await request('/commercial/entitlements', { token: signToken(account.id) })
    expect(body.entitlements.managedAi.entitled).toBe(false)
    expect(body.allowances).toMatchObject({ llmCalls: 0, sttSeconds: 0 })
    expect(body.entitlements.connectors.entitled).toBe(true)
    expect(body.entitlements.duoRoom.entitled).toBe(true)
  })
})
