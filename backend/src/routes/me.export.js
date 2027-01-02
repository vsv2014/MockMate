/**
 * Account data export — the privacy "access" operation.
 *
 * `GET /me/export` returns a manifest plus the profile section; the bulk
 * sections are paginated so a single response can never grow to the size of a
 * whole account. Callers page with `before` (`createdAt` + row ID cursors) until
 * `nextBefore` is null. Companion and commercial sections use the same paging
 * contract so equal timestamps and concurrent inserts cannot skip rows.
 *
 * Scope is the honest part: this covers only what the hosted store holds.
 * `localOnly` names the device-side stores that a complete export must merge
 * from the client (see `docs/ARCHITECTURE.md` §2 and the January 2, 2027 audit section U).
 */
import { Router } from 'express'
import { store, storeMode, toSafeUser } from '../store.js'
import { requireAuth } from '../middleware/auth.js'
import {
  CURSOR_SORT, CURSOR_SORT_BY_ID, cursorBeforeQuery, decodeCursor, encodeCursor,
} from '../../../shared/pagination.js'

const router = Router()

export const EXPORT_VERSION = 1
const SESSION_PAGE = 100
const DOCUMENT_PAGE = 20
const COMMERCIAL_PAGE = 100
const COMPANION_ROWS = 50
const USAGE_PERIODS = 24

// Names the client uses to merge its own copies. Keep in step with the storage map.
export const LOCAL_ONLY_SECTIONS = Object.freeze([
  'sessionHistory.desktopWeb', 'savedJobs', 'liveCheckpoints', 'soloDrafts',
  'interviewKits', 'documents.localIndex', 'careerDraft', 'byokProviderKeys', 'localRecordings',
])

const noStore = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() }

const cursorBefore = req => {
  if (req.query.before === undefined) return null
  return decodeCursor(req.query.before)
}

const pageLimit = (req, max) => {
  const requested = Number(req.query.limit)
  if (!Number.isFinite(requested)) return max
  return Math.min(max, Math.max(1, Math.floor(requested)))
}

const invalidCursor = res => res.status(400).json({
  error: 'The export cursor is invalid. Restart the export from the beginning.',
  code: 'invalid_export_cursor',
})

const nextCursor = (rows, limit, idField = '_id') => rows.length === limit
  ? encodeCursor(rows[rows.length - 1], idField) : null

const hostedUnavailable = res => res.status(503).json({
  error: 'Hosted content is stored only when this deployment runs on MongoDB.', code: 'export_store_unavailable',
})

const hostedModels = async () => {
  const [{ Session }, { Document }, { LiveCompanion }] = await Promise.all([
    import('../models/Session.js'), import('../models/Document.js'), import('../models/LiveCompanion.js'),
  ])
  return { Session, Document, LiveCompanion }
}

const publicSession = row => ({
  id: String(row._id), mode: row.mode, title: row.title, company: row.company, role: row.role,
  objective: row.objective, customInstructions: row.customInstructions, responseStyle: row.responseStyle,
  source: row.source, transcript: row.transcript || [], notes: row.notes, score: row.score ?? null,
  revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt,
})

router.get('/export', noStore, requireAuth, async (req, res) => {
  try {
    const user = await store().findUserById(req.userId)
    if (!user) return res.status(404).json({ error: 'Account not found' })
    const hosted = storeMode() === 'mongo'
    const counts = {}
    if (hosted) {
      const { Session, Document, LiveCompanion } = await hostedModels()
      const [sessions, documents, companion] = await Promise.all([
        Session.countDocuments({ user: req.userId }),
        Document.countDocuments({ user: req.userId }),
        LiveCompanion.countDocuments({ owner: req.userId }),
      ])
      Object.assign(counts, { sessions, documents, companion })
    }
    res.json({
      version: EXPORT_VERSION,
      generatedAt: new Date().toISOString(),
      store: storeMode(),
      hosted,
      profile: { ...toSafeUser(user), resume: user.resume || '' },
      counts,
      sections: [
        { name: 'sessions', path: '/me/export/sessions', page: SESSION_PAGE, count: counts.sessions },
        { name: 'documents', path: '/me/export/documents', page: DOCUMENT_PAGE, count: counts.documents },
        { name: 'companion', path: '/me/export/companion', page: COMPANION_ROWS, count: counts.companion },
        { name: 'commercial', path: '/me/export/commercial', page: COMMERCIAL_PAGE },
        { name: 'usage', path: '/me/export/usage', page: USAGE_PERIODS },
      ].map(section => (hosted ? section : { ...section, available: false })),
      localOnly: LOCAL_ONLY_SECTIONS,
      retentionNote: 'No automatic expiry applies to hosted sessions, documents or profile fields; they are kept until you delete them or delete the account.',
    })
  } catch (error) {
    console.error('[me/export] failed:', error.message)
    res.status(503).json({ error: 'Could not prepare your export. Please try again.' })
  }
})

router.get('/export/sessions', noStore, requireAuth, async (req, res) => {
  if (storeMode() !== 'mongo') return hostedUnavailable(res)
  try {
    const { Session } = await hostedModels()
    let before
    try { before = cursorBefore(req) } catch { return invalidCursor(res) }
    const query = { user: req.userId }
    if (before) Object.assign(query, cursorBeforeQuery(before))
    const limit = pageLimit(req, SESSION_PAGE)
    const rows = await Session.find(query).sort(CURSOR_SORT).limit(limit).lean()
    res.json({
      sessions: rows.map(publicSession),
      nextBefore: nextCursor(rows, limit),
    })
  } catch (error) {
    console.error('[me/export/sessions] failed:', error.message)
    res.status(503).json({ error: 'Could not export your sessions. Please try again.' })
  }
})

router.get('/export/documents', noStore, requireAuth, async (req, res) => {
  if (storeMode() !== 'mongo') return hostedUnavailable(res)
  try {
    const { Document } = await hostedModels()
    let before
    try { before = cursorBefore(req) } catch { return invalidCursor(res) }
    const query = { user: req.userId }
    if (before) Object.assign(query, cursorBeforeQuery(before))
    const limit = pageLimit(req, DOCUMENT_PAGE)
    const rows = await Document.find(query).sort(CURSOR_SORT).limit(limit).lean()
    res.json({
      documents: rows.map(row => ({
        id: String(row._id), name: row.name, type: row.type, chars: row.chars,
        text: row.text || '', createdAt: row.createdAt, updatedAt: row.updatedAt,
      })),
      nextBefore: nextCursor(rows, limit),
    })
  } catch (error) {
    console.error('[me/export/documents] failed:', error.message)
    res.status(503).json({ error: 'Could not export your documents. Please try again.' })
  }
})

router.get('/export/companion', noStore, requireAuth, async (req, res) => {
  if (storeMode() !== 'mongo') return hostedUnavailable(res)
  try {
    const { LiveCompanion } = await hostedModels()
    let before
    try { before = cursorBefore(req) } catch { return invalidCursor(res) }
    const query = { owner: req.userId }
    if (before) Object.assign(query, cursorBeforeQuery(before))
    const limit = pageLimit(req, COMPANION_ROWS)
    // codeHash carries select:false, so it is never part of the result document.
    const rows = await LiveCompanion.find(query).sort(CURSOR_SORT).limit(limit).lean()
    res.json({
      companion: rows.map(row => ({
        id: String(row._id), status: row.status, pairedAt: row.pairedAt,
        snapshotRevision: row.snapshotRevision, snapshot: row.snapshot ?? null,
        expiresAt: row.expiresAt, createdAt: row.createdAt,
      })),
      nextBefore: nextCursor(rows, limit),
    })
  } catch (error) {
    console.error('[me/export/companion] failed:', error.message)
    res.status(503).json({ error: 'Could not export your companion sessions. Please try again.' })
  }
})

router.get('/export/commercial', noStore, requireAuth, async (req, res) => {
  try {
    let before
    try { before = cursorBefore(req) } catch { return invalidCursor(res) }
    const limit = pageLimit(req, COMMERCIAL_PAGE)
    const rows = await store().listCommercialRecords({
      userId: String(req.userId), limit, ...(before ? { before } : {}),
    })
    res.json({
      commercial: rows.map(row => ({ id: row.id, kind: row.kind, data: row.data, createdAt: row.createdAt })),
      nextBefore: nextCursor(rows, limit, 'id'),
    })
  } catch (error) {
    console.error('[me/export/commercial] failed:', error.message)
    res.status(503).json({ error: 'Could not export your account records. Please try again.' })
  }
})

router.get('/export/usage', noStore, requireAuth, async (req, res) => {
  try {
    const periods = [...new Set(String(req.query.periods || '').split(',').map(v => v.trim())
      .filter(value => /^\d{4}-\d{2}$/.test(value)).slice(0, USAGE_PERIODS))]
    const wanted = periods.length ? periods : recentPeriods(USAGE_PERIODS)
    const usage = await Promise.all(wanted.map(async period => {
      const row = await store().getUsage(String(req.userId), period)
      return { period, llmCalls: row?.llmCalls || 0, sttSeconds: row?.sttSeconds || 0 }
    }))
    res.json({ usage })
  } catch (error) {
    console.error('[me/export/usage] failed:', error.message)
    res.status(503).json({ error: 'Could not export your usage. Please try again.' })
  }
})

function recentPeriods(count) {
  const out = []
  const now = new Date()
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

export default router
