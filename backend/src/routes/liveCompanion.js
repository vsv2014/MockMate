import crypto from 'node:crypto'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import mongoose from 'mongoose'
import { LiveCompanion } from '../models/LiveCompanion.js'
import { requireAuth } from '../middleware/auth.js'
import { requireEntitlement } from '../middleware/entitlement.js'
import {
  COMPANION_CODE_ALPHABET,
  formatCompanionCode as formatSharedCompanionCode,
  isValidCompanionCode,
  normalizeCompanionCode as normalizeSharedCompanionCode,
  sanitizeCompanionSnapshot as sanitizeSharedCompanionSnapshot,
} from '../../../shared/contracts/companion.js'

const router = Router()
// Pairing codes and live hint snapshots are sensitive transient data; never let
// browsers, native clients, or intermediary caches retain these responses.
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

const PAIR_CODE_TTL_MS = 10 * 60 * 1000
const COMPANION_TTL_MS = 2 * 60 * 60 * 1000
const CODE_ALPHABET = COMPANION_CODE_ALPHABET

// Polling is intentionally modest (mobile polls every 1.5s only in foreground).
router.use(rateLimit({
  windowMs: 60_000,
  limit: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many phone-companion requests. Please slow down and retry.' },
}))

// Code entry is the only unauthenticated-looking operation in this feature; it is
// still account-authenticated, owner-bound, one-use, short-lived, and IP-rate-limited.
const pairCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many pairing attempts. Wait a few minutes before trying again.' },
})

export function normalizeCompanionCode(value) {
  // Hosted ingress has historically returned an empty string for invalid codes;
  // mobile's editable-field adapter intentionally only canonicalizes text.
  const normalized = normalizeSharedCompanionCode(value)
  return isValidCompanionCode(normalized) ? normalized : ''
}

export function formatCompanionCode(value) {
  return formatSharedCompanionCode(value, { validate: true })
}

export function hashCompanionCode(value, secret = process.env.JWT_SECRET) {
  if (!secret) throw new Error('Companion code hashing requires the account signing secret.')
  const code = normalizeCompanionCode(value)
  if (!code) throw new Error('Invalid companion pairing code.')
  return crypto.createHmac('sha256', secret).update(code).digest('hex')
}

export function makeCompanionCode() {
  return Array.from({ length: 12 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')
}

export function sanitizeCompanionSnapshot(body = {}, now = new Date()) {
  return sanitizeSharedCompanionSnapshot(body, now)
}

// Phone companion is a paid-tier feature in the commercial catalog
// (`phoneCompanion`). The gate is flag-gated and off by default: with
// MOCKMATE_ENFORCE_ENTITLEMENTS unset it is a pass-through, so today's access is
// unchanged and docs/ENTITLEMENTS.md keeps calling this row `client`.
router.post('/pairings', requireAuth, requireEntitlement('phoneCompanion'), async (req, res) => {
  try {
    const code = makeCompanionCode()
    const now = Date.now()
    const codeExpiresAt = new Date(now + PAIR_CODE_TTL_MS)
    const expiresAt = new Date(now + COMPANION_TTL_MS)
    const companion = await LiveCompanion.create({
      owner: req.userId,
      codeHash: hashCompanionCode(code),
      codeExpiresAt,
      status: 'waiting',
      expiresAt,
    })
    res.status(201).json({
      id: String(companion._id),
      code: formatCompanionCode(code),
      codeExpiresAt,
      expiresAt,
    })
  } catch (error) {
    console.error('[live-companion/create] failed:', error?.message || error)
    res.status(503).json({ error: 'Could not create a phone-companion code. Check the hosted MongoDB service and retry.' })
  }
})

router.post('/pair', requireAuth, pairCodeLimiter, async (req, res) => {
  const code = normalizeCompanionCode(req.body?.code)
  if (!code) return res.status(404).json({ error: 'That pairing code is invalid, expired, already used, or belongs to another account.' })

  try {
    const now = new Date()
    const companion = await LiveCompanion.findOneAndUpdate({
      owner: req.userId,
      codeHash: hashCompanionCode(code),
      status: 'waiting',
      codeExpiresAt: { $gt: now },
      expiresAt: { $gt: now },
    }, {
      $set: { status: 'paired', pairedAt: now },
      $unset: { codeHash: 1, codeExpiresAt: 1 },
    }, { new: true, runValidators: true })

    if (!companion) return res.status(404).json({ error: 'That pairing code is invalid, expired, already used, or belongs to another account.' })
    res.json({
      companionId: String(companion._id),
      status: 'paired',
      snapshotRevision: companion.snapshotRevision || 0,
      snapshot: companion.snapshot || null,
      expiresAt: companion.expiresAt,
    })
  } catch (error) {
    console.error('[live-companion/pair] failed:', error?.message || error)
    res.status(503).json({ error: 'Could not pair this phone right now. Please try again.' })
  }
})

router.get('/:id', requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Phone companion is no longer available.' })
  try {
    const now = new Date()
    const companion = await LiveCompanion.findOne({
      _id: req.params.id,
      owner: req.userId,
      expiresAt: { $gt: now },
    })
    if (!companion) return res.status(404).json({ error: 'Phone companion is no longer available.' })
    const status = companion.status === 'waiting' && companion.codeExpiresAt?.getTime?.() <= now.getTime()
      ? 'expired'
      : companion.status
    res.json({
      status,
      codeExpiresAt: companion.codeExpiresAt || null,
      expiresAt: companion.expiresAt,
      snapshotRevision: companion.snapshotRevision || 0,
      snapshot: companion.snapshot || null,
    })
  } catch (error) {
    console.error('[live-companion/read] failed:', error?.message || error)
    res.status(503).json({ error: 'Could not refresh the phone companion. Please retry.' })
  }
})

router.put('/:id/snapshot', requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Phone companion is no longer available.' })
  const now = new Date()
  const normalized = sanitizeCompanionSnapshot(req.body, now)
  if (normalized.error) return res.status(400).json({ error: normalized.error })

  try {
    const companion = await LiveCompanion.findOneAndUpdate({
      _id: req.params.id,
      owner: req.userId,
      status: 'paired',
      expiresAt: { $gt: now },
    }, {
      $set: { snapshot: normalized.value },
      $inc: { snapshotRevision: 1 },
    }, { new: true, runValidators: true })
    if (!companion) return res.status(404).json({ error: 'Phone companion is no longer available.' })
    res.json({ ok: true, snapshotRevision: companion.snapshotRevision })
  } catch (error) {
    console.error('[live-companion/snapshot] failed:', error?.message || error)
    res.status(503).json({ error: 'Could not send the latest hint to the phone. Please retry.' })
  }
})

router.delete('/:id', requireAuth, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Phone companion is no longer available.' })
  try {
    const result = await LiveCompanion.deleteOne({ _id: req.params.id, owner: req.userId })
    if (!result.deletedCount) return res.status(404).json({ error: 'Phone companion is no longer available.' })
    res.json({ ok: true })
  } catch (error) {
    console.error('[live-companion/delete] failed:', error?.message || error)
    res.status(503).json({ error: 'Could not stop the phone companion. Please retry.' })
  }
})

export default router
