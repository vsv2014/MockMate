import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { requireAuth } from '../middleware/auth.js'
import {
  claimReferral, getCreditStatus, getGrowthSummary, getReferralDashboard,
  recordGrowthEvent, validatePromotion,
} from '../commercialService.js'
import { parseCreditPacks } from '../commercial.js'

const router = Router()
const discoveryLimiter = rateLimit({
  windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many discovery events. Please try again shortly.' },
})
const accountLimiter = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many account events. Please try again shortly.' },
})

function failure(res, error, fallback = 'Could not complete that request.') {
  const status = Number(error?.status) || (error?.code === 'REFERRAL_NOT_FOUND' ? 404 : 400)
  return res.status(status).json({ error: status >= 500 ? fallback : error.message, code: error?.code })
}

router.get('/referrals', requireAuth, async (req, res) => {
  try { res.json({ referral: await getReferralDashboard(req.userId) }) }
  catch (error) { failure(res, error, 'Could not load your referral dashboard.') }
})

router.post('/referrals/claim', requireAuth, accountLimiter, async (req, res) => {
  try {
    const result = await claimReferral(req.userId, req.body || {})
    res.json({ ok: true, alreadyClaimed: result.alreadyClaimed, code: result.claim.data?.code })
  } catch (error) { failure(res, error) }
})

router.post('/promotions/validate', requireAuth, accountLimiter, async (req, res) => {
  try { res.json(await validatePromotion(req.body?.code)) }
  catch (error) { failure(res, error, 'Could not validate that promotion.') }
})

router.get('/credits', requireAuth, async (req, res) => {
  try {
    const [credits, stripePacks, razorpayPacks] = await Promise.all([
      getCreditStatus(req.userId), Promise.resolve(parseCreditPacks(process.env, 'stripe')),
      Promise.resolve(parseCreditPacks(process.env, 'razorpay')),
    ])
    res.json({
      credits,
      packs: [
        ...stripePacks.map(pack => ({ ...pack, provider: 'stripe' })),
        ...razorpayPacks.map(pack => ({ ...pack, provider: 'razorpay' })),
      ],
    })
  } catch (error) { failure(res, error, 'Could not load your credit balance.') }
})

router.get('/growth', requireAuth, async (req, res) => {
  try { res.json({ growth: await getGrowthSummary(req.userId) }) }
  catch (error) { failure(res, error, 'Could not load your growth summary.') }
})

// Anonymous discovery is deliberately separate from account events. The server
// stores a keyed session hash and allowlisted source fields, never IP/UA/URL.
router.post('/growth/discovery', discoveryLimiter, async (req, res) => {
  try {
    const result = await recordGrowthEvent({
      event: 'discovery_source', sessionId: req.body?.sessionId,
      eventId: req.body?.eventId, attribution: req.body?.attribution || req.body || {},
    })
    res.status(201).json({ ok: true, recorded: result.created })
  } catch (error) { failure(res, error, 'Could not record discovery.') }
})

router.post('/growth/events', requireAuth, accountLimiter, async (req, res) => {
  try {
    const result = await recordGrowthEvent({
      userId: req.userId, event: req.body?.event, sessionId: req.body?.sessionId,
      eventId: req.body?.eventId, attribution: req.body?.attribution || req.body || {},
    })
    res.status(201).json({ ok: true, recorded: result.created })
  } catch (error) { failure(res, error, 'Could not record that event.') }
})

export default router
