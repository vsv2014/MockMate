import { Router } from 'express'
import mongoose from 'mongoose'
import { store, toSafeUser, storeMode } from '../store.js'
import { partnerStore, partnerStoreReady } from '../partnerStore.js'
import { revokePartnerOwner } from '../partners/partnerOwners.js'
import { requireAuth } from '../middleware/auth.js'
import { cancelUserSubscriptions } from './billing.js'
import { cancelRazorpaySubscriptionsForUser } from './razorpay.js'
import {
  HOSTED_PREFERENCE_LIMITS,
  PreferenceError,
  mergeAccountPreferences,
} from '../../../shared/preferences/index.js'

const router = Router()
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : null

router.get('/', requireAuth, async (req, res) => {
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(404).json({ error: 'Account not found' })
    res.json({ user: toSafeUser(user) })
  } catch (error) {
    console.error('[me/get] failed:', error.message)
    res.status(503).json({ error: 'Could not load your profile. Please try again.' })
  }
})

router.patch('/', requireAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const update = {}
    const limits = { name: 160, currentRole: 200, targetRole: 200, yearsExp: 40, language: 80, resume: 300_000 }
    for (const [key, max] of Object.entries(limits)) {
      if (!(key in body)) continue
      if (typeof body[key] !== 'string') return res.status(400).json({ error: `${key} must be text.` })
      update[key] = text(body[key], max)
    }
    if ('preferences' in body) {
      if (!body.preferences || typeof body.preferences !== 'object' || Array.isArray(body.preferences)) return res.status(400).json({ error: 'preferences must be an object.' })
      const existing = await store().findUserById(req.userId)
      if (!existing) return res.status(404).json({ error: 'Account not found' })
      let mergedPreferences
      try {
        mergedPreferences = mergeAccountPreferences(existing.preferences, body.preferences)
      } catch (error) {
        if (error instanceof PreferenceError) return res.status(400).json({ error: error.message })
        throw error
      }
      const encoded = JSON.stringify(mergedPreferences)
      if (!encoded || encoded.length > HOSTED_PREFERENCE_LIMITS.encodedPreferences) {
        return res.status(400).json({ error: 'preferences are too large.' })
      }
      update.preferences = mergedPreferences
    }
    const user = await store().updateUser(req.userId, update)
    if (!user) return res.status(404).json({ error: 'Account not found' })
    res.json({ user: toSafeUser(user) })
  } catch (error) {
    console.error('[me/patch] failed:', error.message)
    res.status(500).json({ error: 'Could not update your profile. Please try again.' })
  }
})

router.delete('/', requireAuth, async (req, res) => {
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(404).json({ error: 'Account not found' })
    // Revoke tokens first. If a later step fails, the client must not keep a working
    // token for a half-deleted account. The user can sign in again and retry deletion.
    await store().revokeUserTokens(req.userId)
    // Stop all billing before any data is removed. Each step fails closed: an error
    // aborts deletion, so the account is never removed while a gateway can still charge it.
    await cancelUserSubscriptions(user)
    await cancelRazorpaySubscriptionsForUser(req.userId)
    // Fence partner pilots first (synchronous), then purge durable partner
    // rows (entitlements, spend reservations, AgentCall practices, practice
    // records, connector credentials, institutional enrollments). A purge
    // failure aborts deletion rather than orphaning credential/spend rows.
    revokePartnerOwner(req.userId)
    if (partnerStoreReady()) await partnerStore().purgeUser(req.userId)

    if (storeMode() === 'mongo') {
      const [{ Session }, { Document }, { LiveCompanion }] = await Promise.all([
        import('../models/Session.js'), import('../models/Document.js'), import('../models/LiveCompanion.js'),
      ])
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          // MongoDB sessions do not support parallel transaction operations.
          // Await each mutation before issuing the next on this session.
          await Session.deleteMany({ user: req.userId }).session(session)
          await Document.deleteMany({ user: req.userId }).session(session)
          await LiveCompanion.deleteMany({ owner: req.userId }).session(session)
          const deleted = await store().deleteUser(req.userId, { session })
          if (!deleted) throw Object.assign(new Error('Account not found'), { status: 404 })
        })
      } finally { await session.endSession() }
    } else {
      const deleted = await store().deleteUser(req.userId)
      if (!deleted) return res.status(404).json({ error: 'Account not found' })
    }
    res.json({ ok: true })
  } catch (error) {
    console.error('[me/delete] failed:', error.message)
    res.status(error?.status || 500).json({ error: error?.status === 404 ? 'Account not found' : 'Could not delete the account safely. Please try again.' })
  }
})

export default router
