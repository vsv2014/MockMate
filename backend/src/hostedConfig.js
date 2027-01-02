import { isEnabledEnvValue } from '../../shared/envFlags.js'
import { configuredPrices } from './checkoutPlans.js'

const LLM_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']
const MANAGED_KEYS = [...LLM_KEYS, 'DEEPGRAM_API_KEY', 'VISION_API_KEY', 'TAVILY_API_KEY', 'SERPER_API_KEY']
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export function envFlag(name) {
  return isEnabledEnvValue(process.env[name])
}

export function isPublicBind(host = process.env.HOST) {
  return Boolean(host && !LOOPBACK_HOSTS.has(host))
}

export function parseCorsOrigins(raw = process.env.CORS_ORIGIN || '') {
  return raw.split(',').map(value => value.trim()).filter(Boolean)
}

function requireSecret(name, errors, minLength = 24) {
  const value = String(process.env[name] || '').trim()
  if (!value) errors.push(`${name} is required for hosted mode.`)
  else if (value.length < minLength) errors.push(`${name} must be at least ${minLength} characters.`)
}
function requireIfGroupConfigured(names, errors, label) {
  const configured = names.some(name => String(process.env[name] || '').trim())
  if (!configured) return
  for (const name of names) if (!String(process.env[name] || '').trim()) errors.push(`${name} is required when ${label} is configured.`)
}

export function validateHostedConfig() {
  const hosted = envFlag('MOCKMATE_HOSTED') || isPublicBind()
  if (!hosted) return { hosted: false, corsOrigins: parseCorsOrigins(), errors: [] }

  const errors = []
  const profile = String(process.env.MOCKMATE_HOSTED_PROFILE || 'managed').trim().toLowerCase()
  if (!['managed', 'byok'].includes(profile)) errors.push('MOCKMATE_HOSTED_PROFILE must be managed or byok.')
  const managed = profile !== 'byok'
  requireSecret('JWT_SECRET', errors, 32)

  const mongoUri = String(process.env.MONGO_URI || '').trim()
  if (!/^mongodb(\+srv)?:\/\//i.test(mongoUri)) errors.push('MONGO_URI must be a MongoDB connection URI in hosted mode.')

  const corsOrigins = parseCorsOrigins()
  if (!corsOrigins.length) errors.push('CORS_ORIGIN must contain at least one explicit production/staging origin in hosted mode.')
  for (const origin of corsOrigins) {
    try {
      const url = new URL(origin)
      if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) errors.push(`CORS_ORIGIN must use HTTPS outside loopback: ${origin}`)
      if (url.username || url.password) errors.push(`CORS_ORIGIN must not contain credentials: ${origin}`)
      if (url.pathname !== '/' || url.search || url.hash) errors.push(`CORS_ORIGIN must be an origin only, without path/query/hash: ${origin}`)
    } catch { errors.push(`CORS_ORIGIN contains an invalid URL: ${origin}`) }
  }

  if (managed) {
    const hasLlmProvider = LLM_KEYS.some(name => String(process.env[name] || '').trim())
    if (!hasLlmProvider) errors.push('At least one server-side LLM provider key is required for hosted Managed AI.')
    if (!String(process.env.DEEPGRAM_API_KEY || '').trim()) errors.push('DEEPGRAM_API_KEY is required for hosted mobile transcription.')
  } else {
    // Explicitly refuse accidental platform credentials even if someone adds
    // them to the host later. Managed routes are also gated before metering.
    for (const name of MANAGED_KEYS) {
      if (String(process.env[name] || '').trim()) errors.push(`${name} must be unset in hosted BYOK mode.`)
    }
  }

  // Optional integrations may remain fully absent in a free/private beta. Once any
  // member of a group is configured, require a coherent set so readiness never says
  // healthy for a half-wired billing/OAuth flow.
  const stripeFields = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BILLING_SUCCESS_URL', 'BILLING_CANCEL_URL']
  const stripePriceConfigured = Object.keys(process.env).some(name =>
    /^STRIPE_PRICE_ID(?:_|$)/.test(name) && String(process.env[name] || '').trim())
  if (stripePriceConfigured || stripeFields.some(name => String(process.env[name] || '').trim())) {
    for (const name of stripeFields) if (!String(process.env[name] || '').trim()) errors.push(`${name} is required when Stripe billing is configured.`)
    if (!configuredPrices('stripe', process.env).length) errors.push('A uniquely configured Stripe subscription price is required when Stripe billing is configured.')
  }
  requireIfGroupConfigured(
    ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'DESKTOP_REDIRECT'],
    errors,
    'Google OAuth',
  )

  const resetEnabled = envFlag('PASSWORD_RESET_ENABLED') || Boolean(String(process.env.RESEND_API_KEY || '').trim())
  if (resetEnabled) {
    if (!String(process.env.RESEND_API_KEY || '').trim()) errors.push('RESEND_API_KEY is required when password reset is enabled in hosted mode.')
    const resetBase = String(process.env.RESET_URL_BASE || '').trim()
    if (!resetBase) errors.push('RESET_URL_BASE is required when password reset is enabled in hosted mode.')
    else {
      try {
        const url = new URL(resetBase)
        if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) errors.push('RESET_URL_BASE must use HTTPS outside loopback.')
      } catch { errors.push('RESET_URL_BASE must be a valid URL.') }
    }
  }

  // Email-verification signup returns NO token until verified; the client shows a
  // "check your email" state. That flow is only launchable when the verification
  // link base AND real email delivery are both configured — otherwise hosted
  // signups would create users nobody can ever sign in as (round-5 review P1).
  if (envFlag('REQUIRE_EMAIL_VERIFICATION')) {
    if (!String(process.env.RESEND_API_KEY || '').trim()) {
      errors.push('RESEND_API_KEY is required when REQUIRE_EMAIL_VERIFICATION is enabled in hosted mode (verification emails must actually be delivered).')
    }
    const verifyBase = String(process.env.VERIFY_URL_BASE || '').trim()
    if (!verifyBase) errors.push('VERIFY_URL_BASE is required when REQUIRE_EMAIL_VERIFICATION is enabled in hosted mode.')
    else {
      try {
        const url = new URL(verifyBase)
        if (url.protocol !== 'https:' && !LOOPBACK_HOSTS.has(url.hostname)) errors.push('VERIFY_URL_BASE must use HTTPS outside loopback.')
      } catch { errors.push('VERIFY_URL_BASE must be a valid URL.') }
    }
  }

  return { hosted: true, managed, corsOrigins, errors }
}

export function assertHostedConfig() {
  const result = validateHostedConfig()
  if (result.errors.length) {
    const error = new Error(`Invalid hosted configuration:\n- ${result.errors.join('\n- ')}`)
    error.code = 'INVALID_HOSTED_CONFIG'
    throw error
  }
  return result
}

// Mount under /api before route registration. Allow only read-only metadata
// and the existing non-LLM public job-description adapter; new endpoints
// default to disabled until reviewed. Blocked requests authenticate first
// and never reach provider construction or quota reservation.
export function hostedByokApiGate(requireAuth) {
  return (req, res, next) => {
    if ((req.method === 'GET' || req.method === 'HEAD') && ['/providers', '/arch'].includes(req.path)) return next()
    if (req.method === 'POST' && req.path === '/public-job-description') return next()
    return requireAuth(req, res, () => managedAiDisabled(req, res))
  }
}

export function managedAiDisabled(_req, res) {
  return res.status(503).json({
    code: 'managed_ai_disabled',
    error: 'Managed AI is disabled on this deployment. Use your own provider keys in the local app.',
  })
}
