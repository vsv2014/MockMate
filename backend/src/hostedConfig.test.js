// Round-5 review P1: hosted email-verification signup returns NO token until the
// email is verified. That flow must not be launchable unless the verification link
// base AND real email delivery are configured — validateHostedConfig enforces this.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import { API_ROUTE_CONTRACT } from '../../api/_lib/apiRoutes.js'
import { isHostedDeploy } from '../../api/_lib/core.js'
import { envFlag, validateHostedConfig, hostedByokApiGate, managedAiDisabled } from './hostedConfig.js'

describe('hosted and email verification flag parsing', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['1', true], [' TRUE ', true], ['yEs', true], ['\tOn\n', true],
    [undefined, false], ['', false], ['0', false], ['false', false], ['enabled', false],
  ])('handles %j consistently and reads the current environment', (value, enabled) => {
    vi.stubEnv('MOCKMATE_HOSTED', enabled ? '0' : '1')
    vi.stubEnv('REQUIRE_EMAIL_VERIFICATION', enabled ? '0' : '1')
    expect(isHostedDeploy({ MOCKMATE_HOSTED: value })).toBe(enabled)

    vi.stubEnv('MOCKMATE_HOSTED', value)
    vi.stubEnv('REQUIRE_EMAIL_VERIFICATION', value)
    expect(isHostedDeploy()).toBe(enabled)
    expect(envFlag('MOCKMATE_HOSTED')).toBe(enabled)
    expect(envFlag('REQUIRE_EMAIL_VERIFICATION')).toBe(enabled)
  })
})

const KEYS = [
  'MOCKMATE_HOSTED', 'MOCKMATE_HOSTED_PROFILE', 'HOST', 'JWT_SECRET', 'MONGO_URI', 'CORS_ORIGIN',
  'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'LLM_API_KEY',
  'OPENROUTER_API_KEY', 'VISION_API_KEY', 'TAVILY_API_KEY', 'SERPER_API_KEY', 'DEEPGRAM_API_KEY', 'REQUIRE_EMAIL_VERIFICATION', 'RESEND_API_KEY', 'VERIFY_URL_BASE',
  'PASSWORD_RESET_ENABLED', 'RESET_URL_BASE', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_ID', 'STRIPE_PRICE_ID_STUDENT_INR_MONTH', 'BILLING_SUCCESS_URL', 'BILLING_CANCEL_URL', 'GOOGLE_CLIENT_ID',
]

function setValidHosted() {
  process.env.MOCKMATE_HOSTED = '1'
  process.env.JWT_SECRET = 'x'.repeat(40)
  process.env.MONGO_URI = 'mongodb://localhost/mockmate'
  process.env.CORS_ORIGIN = 'https://app.example.com'
  process.env.OPENAI_API_KEY = 'sk-test'
  process.env.DEEPGRAM_API_KEY = 'dg-test'
}

describe('validateHostedConfig — email verification guard (round-5 P1)', () => {
  const saved = {}
  beforeEach(() => {
    for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] }
    setValidHosted()
  })
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('accepts a valid hosted config without email verification', () => {
    expect(validateHostedConfig().errors).toEqual([])
  })

  it('accepts a complete catalog-based Stripe configuration without a legacy price', () => {
    Object.assign(process.env, {
      STRIPE_SECRET_KEY: 'sk_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
      STRIPE_PRICE_ID_STUDENT_INR_MONTH: 'price_student',
      BILLING_SUCCESS_URL: 'https://app.example.com/upgraded', BILLING_CANCEL_URL: 'https://app.example.com/account',
    })
    expect(validateHostedConfig().errors).toEqual([])
    delete process.env.STRIPE_WEBHOOK_SECRET
    expect(validateHostedConfig().errors.join(' ')).toContain('STRIPE_WEBHOOK_SECRET')
  })

  it('accepts explicit hosted BYOK without managed provider credentials', () => {
    process.env.MOCKMATE_HOSTED_PROFILE = 'byok'
    delete process.env.OPENAI_API_KEY
    delete process.env.DEEPGRAM_API_KEY
    expect(validateHostedConfig()).toMatchObject({ hosted: true, managed: false, errors: [] })
  })

  it('keeps the default managed requirements and rejects misspelled profiles', () => {
    delete process.env.OPENAI_API_KEY
    delete process.env.DEEPGRAM_API_KEY
    expect(validateHostedConfig().errors).toEqual(expect.arrayContaining([
      expect.stringContaining('LLM provider key'), expect.stringContaining('DEEPGRAM_API_KEY'),
    ]))
    process.env.MOCKMATE_HOSTED_PROFILE = 'byokk'
    expect(validateHostedConfig().errors).toEqual(expect.arrayContaining([expect.stringContaining('MOCKMATE_HOSTED_PROFILE')]))
  })

  it('BYOK still fails closed without durable identity and explicit origins', () => {
    process.env.MOCKMATE_HOSTED_PROFILE = 'byok'
    for (const key of ['OPENAI_API_KEY', 'DEEPGRAM_API_KEY', 'MONGO_URI', 'JWT_SECRET', 'CORS_ORIGIN']) delete process.env[key]
    const { errors } = validateHostedConfig()
    for (const key of ['MONGO_URI', 'JWT_SECRET', 'CORS_ORIGIN']) expect(errors.some(error => error.includes(key))).toBe(true)
  })

  it('rejects managed credentials in BYOK without disclosing values', () => {
    process.env.MOCKMATE_HOSTED_PROFILE = 'byok'
    process.env.VISION_API_KEY = 'private-vision-fixture'
    const { errors } = validateHostedConfig()
    expect(errors.join(' ')).toContain('VISION_API_KEY')
    expect(errors.join(' ')).not.toContain('private-vision-fixture')
  })

  it('requires RESEND_API_KEY and VERIFY_URL_BASE when REQUIRE_EMAIL_VERIFICATION is enabled', () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    const errors = validateHostedConfig().errors
    expect(errors.some(e => e.includes('RESEND_API_KEY'))).toBe(true)
    expect(errors.some(e => e.includes('VERIFY_URL_BASE is required'))).toBe(true)
  })

  it('passes when verification prerequisites are fully configured', () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    process.env.RESEND_API_KEY = 're_12345'
    process.env.VERIFY_URL_BASE = 'https://app.example.com/verify.html'
    // RESEND_API_KEY also enables the password-reset group, which requires its base.
    process.env.RESET_URL_BASE = 'https://app.example.com/reset.html'
    expect(validateHostedConfig().errors).toEqual([])
  })

  it('rejects a non-HTTPS VERIFY_URL_BASE outside loopback', () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = '1'
    process.env.RESEND_API_KEY = 're_12345'
    process.env.VERIFY_URL_BASE = 'http://example.com/verify.html'
    expect(validateHostedConfig().errors.some(e => e.includes('VERIFY_URL_BASE must use HTTPS'))).toBe(true)
  })
})

describe('hosted BYOK route boundary', () => {
  it('blocks every managed API and transcription before downstream work, preserving auth and safe routes', async () => {
    const app = express()
    const auth = (req, res, next) => req.headers.authorization === 'Bearer fixture'
      ? next() : res.status(401).json({ error: 'Missing token' })
    const downstream = vi.fn((_req, res) => res.json({ reached: true }))
    app.use('/api', hostedByokApiGate(auth))
    app.use('/transcribe', auth, managedAiDisabled)
    app.use(auth, downstream)
    const listener = app.listen(0, '127.0.0.1')
    await new Promise(resolve => listener.once('listening', resolve))
    const base = `http://127.0.0.1:${listener.address().port}`
    try {
      for (const { method, path } of API_ROUTE_CONTRACT) {
        const allowed = ['/api/providers', '/api/arch', '/api/public-job-description'].includes(path)
        const res = await fetch(base + path, { method, headers: { authorization: 'Bearer fixture' } })
        expect(res.status, path).toBe(allowed ? 200 : 503)
        expect(await res.json(), path).toMatchObject(allowed ? { reached: true } : { code: 'managed_ai_disabled' })
      }
      expect(downstream).toHaveBeenCalledTimes(3)
      for (const path of ['/api/future-paid-route', '/api/providers/', '/api/INTERVIEW', '/transcribe']) {
        const res = await fetch(base + path, { method: 'POST', headers: { authorization: 'Bearer fixture' } })
        expect(res.status, path).toBe(503)
      }
      expect((await fetch(base + '/api/interview', { method: 'POST' })).status).toBe(401)
      expect((await fetch(base + '/transcribe', { method: 'POST' })).status).toBe(401)
      expect(downstream).toHaveBeenCalledTimes(3)
    } finally {
      listener.closeAllConnections()
      await new Promise(resolve => listener.close(resolve))
    }
  })
})
