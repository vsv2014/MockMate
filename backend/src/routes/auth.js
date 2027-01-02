import { envFlag, isPublicBind } from '../hostedConfig.js'
import { appendQueryParameter, makeAuthEmailLink } from '../authLinks.js'
import { billingCapabilities } from '../billingConfig.js'
import { Router } from 'express'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { rateLimit } from 'express-rate-limit'
import { store, toSafeUser, currentPeriod } from '../store.js'
import { effectivePlan, limitFor } from '../plans.js'
import { signToken, requireAuth } from '../middleware/auth.js'
import { sendResetEmail, sendVerificationEmail } from '../mailer.js'
import { claimReferral } from '../commercialService.js'
import { logEvent } from '../../../api/_lib/traceContext.js'
import { cancelResponse, readBoundedJSON } from '../../../shared/transport/httpCore.js'

const router = Router()
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RESET_TTL_MS = 30 * 60 * 1000
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000
const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000
// Stay strictly below the audit's 60-second single-use-code bound.
const GOOGLE_EXCHANGE_TTL_MS = 55 * 1000
// Longest time a session may live without a fresh password or Google sign-in. Refresh cannot extend past it.
const ABSOLUTE_SESSION_SECONDS = Number(process.env.SESSION_ABSOLUTE_SECONDS) > 0 ? Number(process.env.SESSION_ABSOLUTE_SECONDS) : 30 * 24 * 3600
const PASSWORD_MAX_BYTES = 72
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex')
const requireEmailVerification = () => envFlag('REQUIRE_EMAIL_VERIFICATION')
const passwordError = password => {
  if (!password || password.length < 8) return 'Password must be at least 8 characters'
  if (Buffer.byteLength(String(password), 'utf8') > PASSWORD_MAX_BYTES) return 'Password is too long. Use 72 UTF-8 bytes or fewer.'
  return null
}

function authLink(kind, token) {
  const verify = kind === 'verify'
  const configured = verify
    ? process.env.VERIFY_URL_BASE || process.env.RESET_URL_BASE
    : process.env.RESET_URL_BASE
  const hosted = envFlag('MOCKMATE_HOSTED') || isPublicBind()
  const production = hosted || process.env.NODE_ENV === 'production'
  if (!configured && production) {
    throw Object.assign(new Error(`${kind} email link base is not configured`), { code: 'AUTH_LINK_NOT_CONFIGURED' })
  }
  const fallback = verify ? 'http://localhost:5174/verify.html' : 'http://localhost:5174/reset.html'
  return makeAuthEmailLink(configured || fallback, verify ? 'verify_token' : 'token', token, {
    requireHttps: production,
    allowLoopbackHttp: !production,
  })
}

function limiter(limit, message) {
  return rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, message: { error: message } })
}
const signupLimiter = limiter(10, 'Too many signup attempts. Please wait a few minutes and try again.')
const loginLimiter = limiter(30, 'Too many sign-in attempts. Please wait a few minutes and try again.')
const recoveryLimiter = limiter(8, 'Too many password recovery attempts. Please wait before trying again.')

router.post('/signup', signupLimiter, async (req, res) => {
  try {
    const { email, password, name, referralCode } = req.body || {}
    if (!EMAIL_RE.test(email || '')) return res.status(400).json({ error: 'Please enter a valid email address' })
    const pError = passwordError(password)
    if (pError) return res.status(400).json({ error: pError })
    const exists = await store().findUserByEmail(email)
    if (exists) return res.status(409).json({ error: 'An account with this email already exists' })
    const passwordHash = await bcrypt.hash(password, 12)
    const verifyRequired = requireEmailVerification()
    const rawVerify = crypto.randomBytes(32).toString('hex')
    // Resolve the link before creating the account. A missing production base
    // must not leave a new user unable to verify because of a localhost fallback.
    const verifyLink = verifyRequired ? authLink('verify', rawVerify) : null
    const user = await store().createUser({
      email,
      passwordHash,
      name: name || '',
      emailVerified: !verifyRequired,
      verifyTokenHash: verifyRequired ? sha256(rawVerify) : null,
      verifyTokenExp: verifyRequired ? Date.now() + VERIFY_TTL_MS : null,
      lastLogin: new Date().toISOString(),
    })
    // Referral discovery is best-effort and must never prevent account creation.
    // A subsequent authenticated claim can reconcile a missed discovery event.
    if (referralCode) await claimReferral(user.id, { referralCode }).catch(error => {
      logEvent('warn', 'signup', 'referral_attribution_not_claimed', { reason: String(error.code || error.name || 'unknown').slice(0, 100) })
    })
    if (verifyRequired) {
      // Never swallow delivery failures: with REQUIRE_EMAIL_VERIFICATION on, an undelivered
      // email means this user is locked out until they resend — make that loud in the logs.
      const delivery = await sendVerificationEmail(user.email, verifyLink)
        .catch((e) => { console.error('[signup] verification email send threw:', e?.message); return { delivered: 'failed' } })
      if (delivery?.delivered !== 'email' && delivery?.delivered !== 'console') {
        console.error(`[signup] verification email NOT delivered (${delivery?.delivered || 'unknown'}) for user ${user.id}; account cannot verify until delivery is restored`)
      }
      // emailDelivery is additive: the client may surface a "we could not send it" notice.
      // Safe to expose here (the creator already knows the account exists); deliberately NOT
      // added to /resend-verification, which must stay enumeration-proof.
      return res.status(201).json({ verificationRequired: true, user: toSafeUser(user), emailDelivery: delivery?.delivered || 'failed' })
    }
    res.status(201).json({ token: signToken(user.id, user.tokenVersion || 0), user: toSafeUser(user) })
  } catch (error) {
    if (error?.status === 409 || error?.code === 11000 || error?.code === 'USER_EXISTS') return res.status(409).json({ error: 'An account with this email already exists' })
    if (error?.code === 'AUTH_LINK_NOT_CONFIGURED' || error?.code === 'AUTH_LINK_INVALID') {
      return res.status(503).json({ error: 'Email verification is not configured on this server. Please contact the deployment owner.' })
    }
    res.status(500).json({ error: 'Could not create your account. Please try again.' })
  }
})

router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {}
    const user = await store().findUserByEmail(email)
    if (!user || !user.passwordHash) return res.status(401).json({ error: 'Incorrect email or password' })
    const ok = await bcrypt.compare(password || '', user.passwordHash)
    if (!ok) return res.status(401).json({ error: 'Incorrect email or password' })
    if (requireEmailVerification() && !user.emailVerified && !user.googleId) {
      return res.status(403).json({ error: 'Please verify your email address before signing in.', code: 'email_unverified' })
    }
    const updated = await store().updateUser(user.id, { lastLogin: new Date().toISOString() })
    res.json({ token: signToken(user.id, user.tokenVersion || 0), user: toSafeUser(updated || user) })
  } catch { res.status(500).json({ error: 'Something went wrong. Please try again.' }) }
})

router.post('/verify-email', recoveryLimiter, async (req, res) => {
  try {
    const { token } = req.body || {}
    if (!token) return res.status(400).json({ error: 'This verification link is invalid or has expired.' })
    const updated = await store().consumeVerifyToken(sha256(token))
    if (!updated) return res.status(400).json({ error: 'This verification link is invalid or has expired.' })
    res.json({ ok: true, token: signToken(updated.id, updated.tokenVersion || 0), user: toSafeUser(updated) })
  } catch { res.status(500).json({ error: 'Could not verify your email. Please try again.' }) }
})

router.post('/resend-verification', recoveryLimiter, async (req, res) => {
  try {
    const { email } = req.body || {}
    const user = email ? await store().findUserByEmail(email) : null
    if (user && !user.emailVerified) {
      const rawVerify = crypto.randomBytes(32).toString('hex')
      const link = authLink('verify', rawVerify)
      const previous = { verifyTokenHash: user.verifyTokenHash || null, verifyTokenExp: user.verifyTokenExp || null }
      await store().updateUser(user.id, { verifyTokenHash: sha256(rawVerify), verifyTokenExp: Date.now() + VERIFY_TTL_MS })
      let delivery
      try { delivery = await sendVerificationEmail(user.email, link) }
      catch (e) {
        console.error('[resend-verification] send threw:', e?.message)
        delivery = { delivered: 'failed' }
      }
      if (delivery?.delivered !== 'email' && delivery?.delivered !== 'console') {
        console.error(`[resend-verification] verification email NOT delivered (${delivery?.delivered || 'unknown'}) for user ${user.id}`)
        // Do not invalidate a usable link when the replacement could not be
        // delivered. If even the old token cannot be restored, clear the new
        // credential rather than leaving an unannounced valid link.
        try { await store().updateUser(user.id, previous) } catch (restoreError) {
          console.error('[resend-verification] could not restore previous token:', restoreError?.message)
          try { await store().updateUser(user.id, { verifyTokenHash: null, verifyTokenExp: null }) } catch (clearError) {
            console.error('[resend-verification] could not invalidate undelivered token:', clearError?.message)
          }
        }
      }
    }
    res.json({ ok: true })
  } catch (error) {
    // The uniform ok:true response is enumeration-proofing and must not
    // change — but the failure (e.g. datastore down) must never be silent.
    logEvent('error', 'auth', 'resend_verification_failed', { message: String(error?.message || error).slice(0, 300) })
    res.json({ ok: true })
  }
})

router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(404).json({ error: 'Account not found' })
    const plan = effectivePlan(user)
    const usage = await store().getUsage(user.id, currentPeriod())
    const limit = limitFor(plan)
    const credits = typeof store().getCreditBalance === 'function'
      ? {
        llmCalls: await store().getCreditBalance(user.id, 'llm'), sttSeconds: await store().getCreditBalance(user.id, 'stt'),
        frozen: Boolean((await store().getUsage(user.id, 'lifetime'))?.creditFrozen),
      }
      : { llmCalls: 0, sttSeconds: 0, frozen: false }
    const safeUser = { ...toSafeUser(user), plan }
    const billing = billingCapabilities()
    res.json({ user: safeUser, plan, usage: { period: usage.period, llmCalls: usage.llmCalls || 0, sttSeconds: usage.sttSeconds || 0 }, limits: { llmCalls: limit.llmCalls, sttSeconds: limit.sttSeconds }, credits, billing })
  } catch { res.status(500).json({ error: 'Could not load your account.' }) }
})

// Device sign-out is client-token disposal, not global token revocation. Password reset still
// increments tokenVersion and therefore intentionally signs out all existing devices.
// Real sign-out: revokes every token issued to this account (all devices). Client-side
// token disposal alone left a stolen token valid for its full lifetime.
router.post('/logout', requireAuth, async (req, res) => {
  try {
    await store().revokeUserTokens(req.userId)
    res.json({ ok: true })
  } catch { res.status(500).json({ error: 'Could not sign out. Please try again.' }) }
})

router.post('/refresh', requireAuth, async (req, res) => {
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(401).json({ error: 'Your session has expired. Please sign in again.' })
    const issuedAt = Number(req.tokenPayload?.iat)
    const expired = !Number.isFinite(issuedAt) || Date.now() / 1000 - issuedAt > ABSOLUTE_SESSION_SECONDS
    if (expired) return res.status(401).json({ error: 'Your session has expired. Please sign in again.' })
    res.json({ token: signToken(user.id, user.tokenVersion || 0, { issuedAt }) })
  } catch { res.status(500).json({ error: 'Could not refresh session.' }) }
})

router.post('/forgot-password', recoveryLimiter, async (req, res) => {
  try {
    const { email } = req.body || {}
    const user = email ? await store().findUserByEmail(email) : null
    if (user && user.passwordHash) {
      const raw = crypto.randomBytes(32).toString('hex')
      const link = authLink('reset', raw)
      const previous = { resetTokenHash: user.resetTokenHash || null, resetTokenExp: user.resetTokenExp || null }
      await store().updateUser(user.id, { resetTokenHash: sha256(raw), resetTokenExp: Date.now() + RESET_TTL_MS })
      let delivery
      try { delivery = await sendResetEmail(user.email, link) }
      catch (e) {
        console.error('[forgot-password] send threw:', e?.message)
        delivery = { delivered: 'failed' }
      }
      if (delivery?.delivered !== 'email' && delivery?.delivered !== 'console') {
        try { await store().updateUser(user.id, previous) } catch (restoreError) {
          console.error('[forgot-password] could not restore previous token:', restoreError?.message)
          try { await store().updateUser(user.id, { resetTokenHash: null, resetTokenExp: null }) } catch (clearError) {
            console.error('[forgot-password] could not invalidate undelivered token:', clearError?.message)
          }
        }
      }
    }
    res.json({ ok: true })
  } catch (error) {
    logEvent('error', 'auth', 'forgot_password_failed', { message: String(error?.message || error).slice(0, 300) })
    res.json({ ok: true })
  }
})

router.post('/reset-password', recoveryLimiter, async (req, res) => {
  try {
    const { token, password } = req.body || {}
    if (!token) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' })
    const pError = passwordError(password)
    if (pError) return res.status(400).json({ error: pError })
    const tokenHash = sha256(token)
    const user = await store().findUserByResetToken(tokenHash)
    if (!user || !user.resetTokenExp || user.resetTokenExp < Date.now()) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' })
    const passwordHash = await bcrypt.hash(password, 12)
    // The store rechecks the token and increments the version in one atomic
    // operation. A concurrent reset or a newer token must make this request fail
    // instead of issuing a second valid session from the same link.
    const updated = await store().resetPassword(tokenHash, { passwordHash, lastLogin: new Date().toISOString() })
    if (!updated) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' })
    res.json({ ok: true, token: signToken(updated.id, updated.tokenVersion || 0), user: toSafeUser(updated) })
  } catch { res.status(500).json({ error: 'Could not reset your password. Please try again.' }) }
})

async function readGoogleJSON(response) {
  try { return await readBoundedJSON(response, 64 * 1024) }
  catch { return null }
  finally { await cancelResponse(response) }
}

function googleConfigReady() {
  return ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'DESKTOP_REDIRECT'].every(key => String(process.env[key] || '').trim())
}
function parseCookie(req, name) {
  const raw = String(req.headers.cookie || '')
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return null
}
function sameValue(a, b) {
  const aa = Buffer.from(String(a || '')); const bb = Buffer.from(String(b || ''))
  return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb)
}

router.get('/google', (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  if (!googleConfigReady()) return res.status(503).json({ error: 'Google sign-in is not configured' })
  const state = crypto.randomBytes(24).toString('base64url')
  res.cookie('mm_google_oauth_state', state, { httpOnly: true, sameSite: 'lax', secure: req.secure || envFlag('MOCKMATE_HOSTED'), maxAge: GOOGLE_STATE_TTL_MS, path: '/auth/google/callback' })
  const params = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: process.env.GOOGLE_REDIRECT_URI, response_type: 'code', scope: 'openid email profile', access_type: 'offline', prompt: 'select_account', state })
  res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params)
})

router.get('/google/callback', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  try {
    if (!googleConfigReady()) return res.status(503).send('Google sign-in is not configured')
    const { code, state } = req.query
    const expectedState = parseCookie(req, 'mm_google_oauth_state')
    res.clearCookie('mm_google_oauth_state', { path: '/auth/google/callback' })
    if (!code || !sameValue(state, expectedState)) return res.status(400).send('Invalid Google sign-in state')

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: process.env.GOOGLE_REDIRECT_URI, grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(10_000),
    })
    const tokenRes = await readGoogleJSON(tokenResponse)
    if (!tokenResponse.ok || !tokenRes?.id_token) return res.status(401).send('Google sign-in failed')

    const infoRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokenRes.id_token), { signal: AbortSignal.timeout(10_000) })
    if (!infoRes.ok) {
      await cancelResponse(infoRes)
      return res.status(401).send('Google token verification failed')
    }
    const profile = await readGoogleJSON(infoRes)
    if (!profile) return res.status(401).send('Google token verification failed')
    if (profile.aud !== process.env.GOOGLE_CLIENT_ID) return res.status(401).send('Google token audience mismatch')
    if (profile.email_verified !== 'true' && profile.email_verified !== true) return res.status(401).send('Google email is not verified')
    if (!profile.email || !profile.sub) return res.status(401).send('Google profile incomplete')

    let user = await store().findUserByGoogleId(profile.sub)
    if (!user) {
      const existing = await store().findUserByEmail(profile.email)
      if (existing?.passwordHash && !existing.googleId) return res.status(409).send('An account already exists for this email. Sign in with your password first.')
      user = existing
    }
    if (!user) user = await store().createUser({ email: profile.email, googleId: profile.sub, name: profile.name || '', lastLogin: new Date().toISOString() })
    else user = await store().updateUser(user.id, { googleId: profile.sub, lastLogin: new Date().toISOString() })
    // The session token never travels in a URL. The client removes this one-time
    // code from the address bar before exchanging it; never cache the redirect.
    res.redirect(appendQueryParameter(process.env.DESKTOP_REDIRECT, 'code', await issueGoogleExchangeCode(user.id)))
  } catch (e) {
    console.error('[auth/google] callback failed:', e?.message || e)
    res.status(500).send('Google sign-in error')
  }
})

export async function issueGoogleExchangeCode(userId) {
  const code = crypto.randomBytes(32).toString('base64url')
  const updated = await store().updateUser(userId, {
    googleExchangeCodeHash: sha256(code), googleExchangeCodeExp: Date.now() + GOOGLE_EXCHANGE_TTL_MS,
  })
  if (!updated) throw new Error('Google sign-in account no longer exists')
  return code
}

// Atomic in the store: the hash is cleared on first presentation, including an
// expired presentation, and concurrent replicas cannot both redeem it.
export async function redeemGoogleExchangeCode(code) {
  const value = String(code || '')
  if (!value || value.length > 256) return null
  const user = await store().consumeGoogleExchangeCode(sha256(value))
  return user?.id ? String(user.id) : null
}

router.post('/google/exchange', loginLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const userId = await redeemGoogleExchangeCode(req.body?.code)
    if (!userId) return res.status(400).json({ error: 'Sign-in code is invalid or has expired. Please sign in again.' })
    const user = await store().findUserById(userId)
    if (!user) return res.status(400).json({ error: 'Sign-in code is invalid or has expired. Please sign in again.' })
    res.json({ token: signToken(user.id, user.tokenVersion || 0), user: toSafeUser(user) })
  } catch { res.status(500).json({ error: 'Could not complete sign-in.' }) }
})

export default router
