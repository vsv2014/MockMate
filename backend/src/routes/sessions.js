import { Router } from 'express'
import mongoose from 'mongoose'
import { Session, MAX_HOSTED_SESSIONS } from '../models/Session.js'
import { Document } from '../models/Document.js'
import { requireAuth } from '../middleware/auth.js'
import { SESSION_LIMITS, normalizeTranscript, validateSessionPayload } from '../sessionDraft.js'
import { CURSOR_SORT, cursorBeforeQuery, decodeCursor, encodeCursor } from '../../../shared/pagination.js'

const router = Router()
const MAX_SESSIONS_PER_USER = MAX_HOSTED_SESSIONS
// Notes are bounded by the shared session limit and are needed by mobile
// History; transcript bodies remain excluded from list responses.
const SUMMARY_FIELDS = 'mode title company role objective responseStyle selectedDocumentIds source score notes revision createdAt updatedAt'

async function validateOwnedDocumentIds(userId, ids) {
  if (!ids?.length) return true
  if (!ids.every(id => mongoose.isValidObjectId(id))) return false
  const count = await Document.countDocuments({ _id: { $in: ids }, user: userId })
  return count === ids.length
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const requestedLimit = Number(req.query.limit)
    const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.floor(requestedLimit))) : 50
    let before = null
    try { if (req.query.before !== undefined) before = decodeCursor(req.query.before) }
    catch { return res.status(400).json({ error: 'Invalid session cursor.', code: 'invalid_session_cursor' }) }
    const query = { user: req.userId }
    if (before) Object.assign(query, cursorBeforeQuery(before))
    const sessions = await Session.find(query).select(SUMMARY_FIELDS).sort(CURSOR_SORT).limit(limit)
    res.json({
      sessions,
      nextBefore: sessions.length === limit ? encodeCursor(sessions[sessions.length - 1]) : null,
    })
  } catch (error) {
    console.error('[sessions/list] failed:', error.message)
    res.status(503).json({ error: 'Could not load sessions. Please try again.' })
  }
})

router.get('/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Session not found.' })
    const session = await Session.findOne({ _id: req.params.id, user: req.userId })
    if (!session) return res.status(404).json({ error: 'Session not found.' })
    res.json({ session })
  } catch (error) {
    console.error('[sessions/get] failed:', error.message)
    res.status(503).json({ error: 'Could not load the session. Please try again.' })
  }
})

function sessionCapError() {
  return Object.assign(new Error(`Session history is limited to ${MAX_SESSIONS_PER_USER} hosted sessions. Delete old sessions before creating another.`), {
    status: 409, code: 'session_limit',
  })
}

async function createSessionWithCap(value, userId) {
  // Legacy rows have no numeric slot. New rows claim one of the 500 unique
  // numeric slots; a duplicate-key race simply retries with the next free slot.
  const legacyCount = await Session.countDocuments({
    user: userId, $or: [{ slot: { $exists: false } }, { slot: null }],
  })
  if (legacyCount >= MAX_SESSIONS_PER_USER) throw sessionCapError()
  for (let round = 0; round < MAX_SESSIONS_PER_USER + 2; round += 1) {
    const used = new Set((await Session.find({ user: userId, slot: { $type: 'number' } })
      .select('slot').lean()).map(row => row.slot))
    if (legacyCount + used.size >= MAX_SESSIONS_PER_USER) throw sessionCapError()
    const slot = Array.from({ length: MAX_SESSIONS_PER_USER }, (_, index) => index)
      .find(index => !used.has(index))
    if (slot == null) throw sessionCapError()
    try { return await Session.create({ user: userId, ...value, slot }) }
    catch (error) {
      if (error?.code === 11000) continue
      throw error
    }
  }
  throw sessionCapError()
}

router.post('/', requireAuth, async (req, res) => {
  try {
    const { value, error } = validateSessionPayload(req.body || {})
    if (error) return res.status(400).json({ error })
    if (!await validateOwnedDocumentIds(req.userId, value.selectedDocumentIds)) {
      return res.status(400).json({ error: 'One or more selected documents are invalid or no longer belong to this account.' })
    }
    const session = await createSessionWithCap(value, req.userId)
    res.status(201).json({ session })
  } catch (error) {
    if (error?.status === 409) return res.status(409).json({ error: error.message, code: error.code })
    console.error('[sessions/create] failed:', error.message)
    res.status(500).json({ error: 'Could not create the session. Please try again.' })
  }
})

router.patch('/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Session not found.' })
    const body = req.body || {}
    // This hosted route is used by offline/two-device clients. Never turn a
    // missing or malformed revision into an unconditional last-write-wins PATCH.
    const expectedRevision = body.expectedRevision
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      return res.status(400).json({
        error: 'expectedRevision must be a non-negative integer.',
        code: 'revision_required',
      })
    }
    const update = {}
    if ('transcript' in body) update.transcript = normalizeTranscript(body.transcript)
    if ('notes' in body) {
      if (typeof body.notes !== 'string') return res.status(400).json({ error: 'notes must be text.' })
      update.notes = body.notes.trim().slice(0, SESSION_LIMITS.notes)
    }
    if ('score' in body) {
      if (body.score !== null && (typeof body.score !== 'object' || Array.isArray(body.score))) return res.status(400).json({ error: 'score must be an object.' })
      if (body.score && JSON.stringify(body.score).length > 32_000) return res.status(400).json({ error: 'score is too large.' })
      update.score = body.score
    }
    if ('selectedDocumentIds' in body) {
      const ids = [...new Set((Array.isArray(body.selectedDocumentIds) ? body.selectedDocumentIds : []).map(String).map(v => v.trim()).filter(Boolean).slice(0, 50))]
      if (!await validateOwnedDocumentIds(req.userId, ids)) return res.status(400).json({ error: 'One or more selected documents are invalid.' })
      update.selectedDocumentIds = ids
    }

    // Rows created before the revision field existed are revision zero. Keep
    // that compatibility inside the same atomic predicate; do not fetch and
    // then write without checking the revision again.
    const revisionFilter = expectedRevision === 0
      ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] }
      : { revision: expectedRevision }
    const filter = { _id: req.params.id, user: req.userId, ...revisionFilter }
    const session = await Session.findOneAndUpdate(filter, { $set: update, $inc: { revision: 1 } }, { new: true, runValidators: true })
    if (!session) {
      if (await Session.exists({ _id: req.params.id, user: req.userId })) {
        return res.status(409).json({ error: 'This session changed on another device. Refresh before saving again.', code: 'revision_conflict' })
      }
      return res.status(404).json({ error: 'Session not found.' })
    }
    res.json({ session })
  } catch (error) {
    console.error('[sessions/update] failed:', error.message)
    res.status(500).json({ error: 'Could not update the session.' })
  }
})

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Session not found.' })
    const result = await Session.deleteOne({ _id: req.params.id, user: req.userId })
    if (!result.deletedCount) return res.status(404).json({ error: 'Session not found.' })
    res.json({ ok: true })
  } catch (error) {
    console.error('[sessions/delete] failed:', error.message)
    res.status(503).json({ error: 'Could not delete the session. Please try again.' })
  }
})

export default router
