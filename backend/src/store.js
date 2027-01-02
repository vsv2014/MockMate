// Storage layer — one small data API, two interchangeable backends.
// mongoose is imported dynamically so file-mode boot stays zero-infra.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { cursorBeforeQuery, CURSOR_SORT_BY_ID } from '../../shared/pagination.js'
import { hostedPreferences } from '../../shared/preferences/index.js'
import {
  findUsageLease, makeUsageLease, normalizeRefundUnits, normalizeUsageLeaseIdentity,
  normalizeUsageLeaseReservation, sameLeaseReservation, usageLeaseField, usageLeaseResult,
} from './usageLeaseUtils.js'
import {
  normalizeSttStreamAcquisition, normalizeSttStreamHeartbeat, normalizeSttStreamIdentity,
  normalizeSttStreamReconcileOptions, sttStreamSlotFromDocument,
} from './sttStreamUtils.js'

const useMongo = () => Boolean(String(process.env.MONGO_URI || '').trim())

export function currentPeriod() {
  const d = new Date()
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

const FINANCIAL_COMMERCIAL_KINDS = new Set(['revenue', 'commission', 'refund', 'credit_purchase', 'subscription'])
const commercialRecordInvolves = (record, id) => String(record.userId ?? '') === String(id)
  || String(record.referrerUserId ?? '') === String(id)

// Account-deletion carve-out for the commercial ledger, defined once so the
// file and Mongo backends cannot drift. Growth and referral rows are personal
// data and go with the account. Financial reconciliation rows are retained
// pseudonymised until the founder approves the retention/legal policy, and
// never contain email or content.
export function commercialSurvivesDeletion(record, id) {
  return FINANCIAL_COMMERCIAL_KINDS.has(record?.kind) || !commercialRecordInvolves(record, id)
}

export function commercialDeletionFilter(id) {
  return {
    kind: { $nin: [...FINANCIAL_COMMERCIAL_KINDS] },
    $or: [{ userId: String(id) }, { referrerUserId: String(id) }],
  }
}
const COMMERCIAL_DATA_FILTERS = new Set(['paymentIntentId', 'checkoutSessionId', 'providerEventId', 'originalEventId'])
function commercialTime(value) {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime()
  if (!Number.isFinite(time)) throw new Error('Commercial record has an invalid createdAt value')
  return time
}

function commercialFileMatches(item, filter = {}) {
  let cursorMatches = true
  if (filter.before) {
    const time = commercialTime(item.createdAt)
    const cursorTime = commercialTime(filter.before.createdAt)
    cursorMatches = time === cursorTime
      ? String(item.id) < String(filter.before.id)
      : time < cursorTime
  }
  return cursorMatches && Object.entries(filter).every(([key, value]) => {
    // Pagination keys are query options, never match fields.
    if (key === 'limit' || key === 'skip' || key === 'before') return true
    if (key === 'code') return item.data?.code === value
    if (COMMERCIAL_DATA_FILTERS.has(key)) return item.data?.[key] === value
    return String(item[key] ?? '') === String(value ?? '')
  })
}

export function toSafeUser(u) {
  if (!u) return null
  return {
    id: String(u.id || u._id), email: u.email, name: u.name || '', plan: u.plan || 'free',
    emailVerified: Boolean(u.emailVerified ?? Boolean(u.googleId)),
    targetRole: u.targetRole || '', yearsExp: u.yearsExp || '', currentRole: u.currentRole || '',
    language: u.language || 'English', hasResume: !!u.resume,
    preferences: hostedPreferences(u.preferences), createdAt: u.createdAt,
  }
}

function duplicateUserError() {
  const error = new Error('An account with this email already exists')
  error.code = 'USER_EXISTS'; error.status = 409
  return error
}

function sttStreamConflictError() {
  const error = new Error('STT stream ID was already used for a different owner')
  error.code = 'STT_STREAM_CONFLICT'
  return error
}

function makeFileBackend() {
  const dir = process.env.MOCKMATE_DATA_DIR || path.join(process.cwd(), '.data')
  const file = path.join(dir, 'auth-db.json')
  let db = { users: [], usage: [], sttTickets: [], sttStreamSlots: [], commercial: [] }
  let mutationChain = Promise.resolve()
  let activeMutation = null

  function load() {
    fs.mkdirSync(dir, { recursive: true })
    if (!fs.existsSync(file)) return
    try { db = JSON.parse(fs.readFileSync(file, 'utf8')) }
    catch (error) {
      const backup = path.join(dir, `auth-db.corrupt.${Date.now()}.json`)
      try { fs.copyFileSync(file, backup) } catch {}
      console.error(`[store] load failed; preserved corrupt DB at ${backup}:`, error.message)
      db = { users: [], usage: [], sttTickets: [], sttStreamSlots: [], commercial: [] }
    }
    if (!db.users) db.users = []
    if (!db.usage) db.usage = []
    if (!db.sttTickets) db.sttTickets = []
    if (!db.sttStreamSlots) db.sttStreamSlots = []
    if (!db.commercial) db.commercial = []
    // Usage rows predate durable leases. Add the additive array in memory; the
    // next durable mutation persists it without rewriting unrelated user data.
    for (const row of db.usage) if (!Array.isArray(row.leases)) row.leases = []
  }

  function persist() {
    const tmp = file + '.tmp'
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
      fs.renameSync(tmp, file)
    } catch (error) {
      if (activeMutation) activeMutation.writeFailed = true
      console.error('[store] persist failed:', error.message)
      throw error
    }
  }

  // Serialize the complete mutation, including its rollback. The original
  // write-only queue allowed an older failure to restore stale nested state
  // after a later mutation had already succeeded.
  function mutate(operation) {
    const run = mutationChain.then(async () => {
      const before = structuredClone(db)
      const context = { writeFailed: false }
      activeMutation = context
      try {
        const result = await operation()
        if (context.writeFailed) db = before
        return result
      } catch (error) {
        db = before
        throw error
      } finally { activeMutation = null }
    })
    mutationChain = run.catch(() => {})
    return run
  }

  load()

  const backend = {
    async init() {},
    isReady() { return true },
    async close() { await mutationChain },
    async findUserByEmail(email) { const e = (email || '').toLowerCase(); return db.users.find(u => u.email === e) || null },
    async findUserById(id) { return db.users.find(u => String(u.id) === String(id)) || null },
    async findUserByGoogleId(googleId) { return db.users.find(u => u.googleId === googleId) || null },
    async findUserByResetToken(hash) { return db.users.find(u => u.resetTokenHash && u.resetTokenHash === hash) || null },
    async findUserByVerifyToken(hash) { return db.users.find(u => u.verifyTokenHash && u.verifyTokenHash === hash) || null },
    async findUserByStripeCustomerId(cid) { return db.users.find(u => u.stripeCustomerId && u.stripeCustomerId === cid) || null },
    async createUser(doc) {
      const email = (doc.email || '').toLowerCase()
      // mutate() serializes the uniqueness check with every other write.
      if (db.users.some(u => u.email === email)) throw duplicateUserError()
      const now = new Date().toISOString()
      const user = {
        id: crypto.randomUUID(), email, passwordHash: doc.passwordHash || null,
        googleId: doc.googleId || null, name: doc.name || '', plan: 'free', currentRole: doc.currentRole || '',
        targetRole: doc.targetRole || '', yearsExp: doc.yearsExp || '', language: doc.language || 'English',
        resume: doc.resume || '', preferences: doc.preferences || {}, stripeCustomerId: null, planExpiry: null,
        emailVerified: Boolean(doc.emailVerified ?? Boolean(doc.googleId)),
        verifyTokenHash: doc.verifyTokenHash || null, verifyTokenExp: doc.verifyTokenExp || null,
        resetTokenHash: null, resetTokenExp: null, tokenVersion: 0, createdAt: now, lastLogin: doc.lastLogin || null,
        subscriptionCheckout: null, googleExchangeCodeHash: null, googleExchangeCodeExp: null,
      }
      db.users.push(user)
      try { await persist() } catch (error) { db.users = db.users.filter(u => u.id !== user.id); throw error }
      return user
    },
    async updateUser(id, patch) {
      const u = db.users.find(x => String(x.id) === String(id)); if (!u) return null
      const before = { ...u }; Object.assign(u, patch)
      try { await persist(); return u } catch (error) { Object.assign(u, before); throw error }
    },
    async claimSubscriptionCheckout(id, { claimId, expiresAt } = {}) {
      const user = db.users.find(candidate => String(candidate.id) === String(id))
      if (!user) return { claimed: false, reason: 'not_found' }
      const now = Date.now()
      const nextClaim = { claimId: String(claimId || ''), expiresAt: Number(expiresAt) }
      if (!nextClaim.claimId || !Number.isSafeInteger(nextClaim.expiresAt) || nextClaim.expiresAt <= now) {
        throw new Error('Invalid subscription checkout claim')
      }
      const current = user.subscriptionCheckout
      if (current && Number(current.expiresAt) > now && current.claimId !== nextClaim.claimId) {
        return { claimed: false, reason: 'conflict', claim: current }
      }
      const previous = user.subscriptionCheckout
      user.subscriptionCheckout = nextClaim
      try { await persist(); return { claimed: true, user } }
      catch (error) { user.subscriptionCheckout = previous; throw error }
    },
    async releaseSubscriptionCheckout(id, claimId) {
      const user = db.users.find(candidate => String(candidate.id) === String(id))
      if (!user || user.subscriptionCheckout?.claimId !== String(claimId)) return false
      const previous = user.subscriptionCheckout
      user.subscriptionCheckout = null
      try { await persist(); return true }
      catch (error) { user.subscriptionCheckout = previous; throw error }
    },
    async consumeVerifyToken(tokenHash) {
      const u = db.users.find(user => user.verifyTokenHash === tokenHash
        && user.verifyTokenExp && user.verifyTokenExp > Date.now())
      if (!u) return null
      const before = { ...u }
      // Consume synchronously before the first await so concurrent verifications
      // cannot both issue a session from the same link.
      Object.assign(u, {
        emailVerified: true,
        verifyTokenHash: null,
        verifyTokenExp: null,
        lastLogin: new Date().toISOString(),
      })
      try { await persist(); return u } catch (error) { Object.assign(u, before); throw error }
    },
    async consumeGoogleExchangeCode(tokenHash) {
      const user = db.users.find(candidate => candidate.googleExchangeCodeHash === tokenHash)
      if (!user) return null
      const previous = { googleExchangeCodeHash: user.googleExchangeCodeHash, googleExchangeCodeExp: user.googleExchangeCodeExp }
      const expiresAt = Number(user.googleExchangeCodeExp)
      // Clear synchronously inside the serialized mutation before any await, so
      // concurrent presentations cannot both redeem the same code. An expired
      // presentation is consumed too, but never returns an account.
      Object.assign(user, { googleExchangeCodeHash: null, googleExchangeCodeExp: null })
      try {
        await persist()
        return Number.isFinite(expiresAt) && expiresAt > Date.now() ? user : null
      } catch (error) { Object.assign(user, previous); throw error }
    },
    async resetPassword(tokenHash, { passwordHash, lastLogin } = {}) {
      const u = db.users.find(user => user.resetTokenHash === tokenHash
        && user.resetTokenExp && user.resetTokenExp > Date.now())
      if (!u || typeof passwordHash !== 'string' || !passwordHash) return null
      const before = { ...u }
      // Check and consume the token before the first await. Concurrent resets in
      // this process therefore cannot both pass the same token snapshot.
      Object.assign(u, {
        passwordHash, lastLogin: lastLogin || new Date().toISOString(),
        resetTokenHash: null, resetTokenExp: null,
        tokenVersion: (u.tokenVersion || 0) + 1,
      })
      try { await persist(); return u } catch (error) { Object.assign(u, before); throw error }
    },
    async revokeUserTokens(id) {
      // Invalidates every outstanding token for this user (tokenVersion is checked on each request).
      const user = db.users.find(u => String(u.id) === String(id))
      if (!user) return false
      const previous = user.tokenVersion
      user.tokenVersion = (user.tokenVersion || 0) + 1
      try { await persist(); return true } catch (error) { user.tokenVersion = previous; throw error }
    },
    async deleteUser(id) {
      const usersBefore = db.users; const usageBefore = db.usage; const ticketsBefore = db.sttTickets
      const streamSlotsBefore = db.sttStreamSlots; const commercialBefore = db.commercial
      const nextUsers = db.users.filter(u => String(u.id) !== String(id))
      if (nextUsers.length === db.users.length) return false
      db.users = nextUsers
      db.usage = db.usage.filter(r => String(r.userId) !== String(id))
      db.sttTickets = db.sttTickets.filter(r => String(r.userId) !== String(id))
      db.sttStreamSlots = db.sttStreamSlots.filter(r => String(r.userId) !== String(id))
      db.commercial = db.commercial.filter(item => commercialSurvivesDeletion(item, id))
      try { await persist(); return true } catch (error) {
        db.users = usersBefore; db.usage = usageBefore; db.sttTickets = ticketsBefore; db.sttStreamSlots = streamSlotsBefore; db.commercial = commercialBefore
        throw error
      }
    },
    async putCommercialRecord(record) {
      if (!record?.id || !record?.kind || typeof record.data !== 'object') throw new Error('Invalid commercial record')
      const existing = db.commercial.find(item => item.id === record.id)
      if (existing) return { record: existing, created: false }
      if (record.kind === 'referral_profile') {
        const conflict = db.commercial.find(item => item.kind === 'referral_profile'
          && item.data?.code === record.data?.code && String(item.userId) !== String(record.userId))
        if (conflict) throw Object.assign(new Error('Referral code is already in use'), { code: 'REFERRAL_CODE_CONFLICT' })
      }
      const saved = { ...record, createdAt: record.createdAt || new Date().toISOString() }
      db.commercial.push(saved)
      await persist()
      return { record: saved, created: true }
    },
    async updateCommercialRecord(id, patch = {}) {
      const item = db.commercial.find(row => row.id === String(id))
      if (!item) return null
      const before = structuredClone(item)
      const next = { ...item, ...patch, id: item.id, kind: item.kind }
      Object.assign(item, next)
      try { await persist(); return item } catch (error) { Object.assign(item, before); throw error }
    },
    async getCommercialRecord(id) { return db.commercial.find(item => item.id === String(id)) || null },
    async findCommercialRecord(filter = {}) {
      return db.commercial.find(item => commercialFileMatches(item, filter)) || null
    },
    async listCommercialRecords(filter = {}) {
      const limit = Math.max(1, Math.min(1000, Number(filter.limit) || 100))
      const skip = Math.max(0, Number(filter.skip) || 0)
      return db.commercial.filter(item => commercialFileMatches(item, filter))
        .sort((a, b) => commercialTime(b.createdAt) - commercialTime(a.createdAt)
          || (String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0))
        .slice(skip, skip + limit)
    },
    async countCommercialRecords(filter = {}) { return db.commercial.filter(item => commercialFileMatches(item, filter)).length },
    async deleteCommercialRecordsForUser(id) {
      // Growth and referral data are deleted with the account. Financial
      // reconciliation rows are retained pseudonymised until the founder's
      // retention/legal policy is approved; they never contain email/content.
      const before = db.commercial
      db.commercial = before.filter(item => commercialSurvivesDeletion(item, id))
      try { await persist(); return true } catch (error) { db.commercial = before; throw error }
    },
    async applyCreditPurchase(userId, purchase) {
      const purchaseId = String(purchase?.purchaseId || '')
      const llmCalls = Number(purchase?.llmCalls || 0)
      const sttSeconds = Number(purchase?.sttSeconds || 0)
      if (!purchaseId || purchaseId.length > 160 || !Number.isSafeInteger(llmCalls) || !Number.isSafeInteger(sttSeconds)
        || llmCalls < 0 || sttSeconds < 0 || (!llmCalls && !sttSeconds)) throw new Error('Invalid credit purchase')
      const existingRecord = db.commercial.find(item => item.kind === 'credit_purchase' && item.data?.purchaseId === purchaseId)
      if (existingRecord) {
        if (String(existingRecord.userId) !== String(userId)) throw new Error('Credit purchase belongs to another account')
        return { applied: false, reason: 'already_recorded' }
      }
      const existingRow = db.usage.find(row => String(row.userId) === String(userId) && row.period === 'lifetime'
        && (row.creditPurchaseIds || []).includes(purchaseId))
      if (existingRow) return { applied: false, reason: 'already_applied' }
      const crossAccountRow = db.usage.find(row => (row.creditPurchaseIds || []).includes(purchaseId))
      if (crossAccountRow && String(crossAccountRow.userId) !== String(userId)) throw new Error('Credit purchase belongs to another account')
      let row = db.usage.find(item => String(item.userId) === String(userId) && item.period === 'lifetime')
      if (!row) {
        row = { userId: String(userId), period: 'lifetime', llmCalls: 0, sttSeconds: 0,
          creditLlmCalls: 0, creditSttSeconds: 0, creditLlmPurchased: 0, creditSttPurchased: 0, creditPurchaseIds: [] }
        db.usage.push(row)
      }
      row.creditLlmCalls = Number(row.creditLlmCalls || 0)
      row.creditSttSeconds = Number(row.creditSttSeconds || 0)
      row.creditLlmPurchased = Number(row.creditLlmPurchased || 0)
      row.creditSttPurchased = Number(row.creditSttPurchased || 0)
      row.creditPurchaseIds = row.creditPurchaseIds || []
      row.creditFrozen = Boolean(row.creditFrozen)
      row.creditLlmPurchased += llmCalls
      row.creditSttPurchased += sttSeconds
      row.creditPurchaseIds.push(purchaseId)
      await persist()
      return { applied: true, usage: row }
    },
    async reserveCreditUsage(userId, kind, units = 1) {
      const delta = Math.max(1, Math.floor(Number(units) || 0))
      const prefix = kind === 'stt' || kind === 'creditStt' ? 'creditStt' : 'creditLlm'
      const usedField = prefix === 'creditStt' ? 'creditSttSeconds' : 'creditLlmCalls'
      const purchasedField = prefix === 'creditStt' ? 'creditSttPurchased' : 'creditLlmPurchased'
      const row = db.usage.find(item => String(item.userId) === String(userId) && item.period === 'lifetime')
      const used = Number(row?.[usedField] || 0); const purchased = Number(row?.[purchasedField] || 0)
      if (!row || row.creditFrozen || used + delta > purchased) return false
      row[usedField] = used + delta
      await persist()
      return true
    },
    async releaseCreditUsage(userId, kind, units = 1) {
      const delta = Math.max(1, Math.floor(Number(units) || 0))
      const prefix = kind === 'stt' || kind === 'creditStt' ? 'creditStt' : 'creditLlm'
      const field = prefix === 'creditStt' ? 'creditSttSeconds' : 'creditLlmCalls'
      const row = db.usage.find(item => String(item.userId) === String(userId) && item.period === 'lifetime')
      if (!row) return false
      row[field] = Math.max(0, Number(row[field] || 0) - delta)
      await persist()
      return true
    },
    async getCreditBalance(userId, kind) {
      const row = db.usage.find(item => String(item.userId) === String(userId) && item.period === 'lifetime')
      const prefix = kind === 'stt' || kind === 'creditStt' ? 'creditStt' : 'creditLlm'
      const used = Number(row?.[prefix === 'creditStt' ? 'creditSttSeconds' : 'creditLlmCalls'] || 0)
      const purchased = Number(row?.[prefix === 'creditStt' ? 'creditSttPurchased' : 'creditLlmPurchased'] || 0)
      return Math.max(0, purchased - used)
    },
    async freezeCredits(userId) {
      const row = db.usage.find(item => String(item.userId) === String(userId) && item.period === 'lifetime')
      if (!row) return false
      row.creditFrozen = true
      await persist()
      return true
    },
    async getUsage(userId, period) { return db.usage.find(r => String(r.userId) === String(userId) && r.period === period) || { userId: String(userId), period, llmCalls: 0, sttSeconds: 0 } },
    async addUsage(userId, period, { llmCalls = 0, sttSeconds = 0 }) {
      let r = db.usage.find(x => String(x.userId) === String(userId) && x.period === period)
      if (!r) { r = { userId: String(userId), period, llmCalls: 0, sttSeconds: 0 }; db.usage.push(r) }
      const before = { llmCalls: r.llmCalls, sttSeconds: r.sttSeconds }
      r.llmCalls += llmCalls; r.sttSeconds += sttSeconds
      try { await persist(); return r } catch (error) { r.llmCalls = before.llmCalls; r.sttSeconds = before.sttSeconds; throw error }
    },
    async reserveLlmUsage(userId, period, limit, units = 1) {
      const delta = Math.max(1, Number(units) || 1)
      let r = db.usage.find(x => String(x.userId) === String(userId) && x.period === period)
      if (!r) { r = { userId: String(userId), period, llmCalls: 0, sttSeconds: 0 }; db.usage.push(r) }
      if (Number.isFinite(limit) && r.llmCalls + delta > limit) return false
      r.llmCalls += delta
      try { await persist(); return true } catch { r.llmCalls = Math.max(0, r.llmCalls - delta); return false }
    },
    async releaseLlmUsage(userId, period, units = 1) {
      const delta = Math.max(1, Number(units) || 1)
      const r = db.usage.find(x => String(x.userId) === String(userId) && x.period === period)
      if (!r) return true
      r.llmCalls = Math.max(0, r.llmCalls - delta)
      await persist()
      return true
    },
    // STT mirrors the LLM reserve/release pattern (round-6 review): streaming grants
    // must be atomically reserved BEFORE the Deepgram grant is returned, otherwise
    // concurrent requests can all pass a read-only remaining-check and overrun the
    // allowance, and a usage-write failure would hand out an unmetered grant.
    async reserveSttUsage(userId, period, limit, seconds = 0) {
      const delta = Math.max(1, Math.floor(Number(seconds) || 0))
      let r = db.usage.find(x => String(x.userId) === String(userId) && x.period === period)
      if (!r) { r = { userId: String(userId), period, llmCalls: 0, sttSeconds: 0 }; db.usage.push(r) }
      if (Number.isFinite(limit) && r.sttSeconds + delta > limit) return false
      r.sttSeconds += delta
      try { await persist(); return true } catch { r.sttSeconds = Math.max(0, r.sttSeconds - delta); return false }
    },
    async releaseSttUsage(userId, period, seconds = 0) {
      const delta = Math.max(1, Math.floor(Number(seconds) || 0))
      const r = db.usage.find(x => String(x.userId) === String(userId) && x.period === period)
      if (!r) return true
      r.sttSeconds = Math.max(0, r.sttSeconds - delta)
      await persist()
      return true
    },
    // Durable usage leases live in the same Usage document as the counters.
    // Reservation, dispatch, refund request and settlement therefore commit
    // atomically in file mode; Mongo uses the equivalent single-document update.
    async reserveUsageLease(input) {
      const spec = normalizeUsageLeaseReservation(input)
      let row = db.usage.find(item => String(item.userId) === spec.userId && item.period === spec.period)
      const existing = findUsageLease(row, spec.leaseId)
      if (existing) {
        if (!sameLeaseReservation(existing, spec)) {
          const error = new Error('Usage lease ID was already used for a different reservation')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return existing
      }
      if ((spec.kind === 'creditLlm' || spec.kind === 'creditStt') && row?.creditFrozen) return null
      const current = Number(row?.[spec.field] || 0)
      if (Number.isFinite(spec.limit) && current + spec.units > spec.limit) return null
      if (!row) {
        row = { userId: spec.userId, period: spec.period, llmCalls: 0, sttSeconds: 0, leases: [] }
        db.usage.push(row)
      }
      if (!Array.isArray(row.leases)) row.leases = []
      const lease = makeUsageLease(spec)
      row.leases.push(lease)
      row[spec.field] = current + spec.units
      await persist()
      return lease
    },
    async markUsageLeaseDispatched(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const row = db.usage.find(item => String(item.userId) === identity.userId && item.period === identity.period)
      const lease = findUsageLease(row, identity.leaseId)
      if (!lease || lease.ownerId !== identity.ownerId || lease.state !== 'reserved'
          || Number(lease.expiresAt) <= identity.now) return null
      const expiresAt = input.expiresAt === undefined
        ? lease.expiresAt
        : Number(input.expiresAt)
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= identity.now) {
        throw new Error('Invalid dispatched lease expiry')
      }
      lease.state = 'dispatched'
      lease.dispatchedAt = identity.now
      lease.expiresAt = expiresAt
      lease.updatedAt = identity.now
      await persist()
      return lease
    },
    async heartbeatUsageLease(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const ttlMs = Number(input.ttlMs ?? 300_000)
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new Error('Invalid usage lease heartbeat TTL')
      const row = db.usage.find(item => String(item.userId) === identity.userId && item.period === identity.period)
      const lease = findUsageLease(row, identity.leaseId)
      if (!lease || lease.ownerId !== identity.ownerId || lease.state !== 'dispatched'
          || Number(lease.expiresAt) <= identity.now) return null
      const expiresAt = identity.now + ttlMs
      if (expiresAt <= Number(lease.expiresAt)) return lease
      lease.expiresAt = expiresAt
      lease.updatedAt = identity.now
      await persist()
      return lease
    },
    async requestUsageLeaseSettlement(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const row = db.usage.find(item => String(item.userId) === identity.userId && item.period === identity.period)
      const lease = findUsageLease(row, identity.leaseId)
      if (!lease || lease.ownerId !== identity.ownerId) return null
      const refund = normalizeRefundUnits(input.refundUnits, lease.reservedUnits)
      if (lease.providerAttempted && refund !== 0) {
        const error = new Error('Provider-attempted leases cannot be refunded')
        error.code = 'USAGE_LEASE_ACCOUNTING_CONFLICT'
        throw error
      }
      if (lease.state === 'settled') {
        if (Number(lease.refundedUnits ?? lease.refundUnits ?? 0) !== refund) {
          const error = new Error('Usage lease was already settled with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return lease
      }
      if (lease.state === 'closing') {
        if (Number(lease.refundUnits) !== refund) {
          const error = new Error('Usage lease settlement was already requested with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return lease
      }
      if (!['reserved', 'dispatched'].includes(lease.state)) return null
      lease.state = 'closing'
      lease.refundUnits = refund
      lease.settlementRequestedAt = identity.now
      lease.updatedAt = identity.now
      lease.reason = String(input.reason || 'executor_closed').slice(0, 80)
      await persist()
      return lease
    },
    async settleUsageLease(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const row = db.usage.find(item => String(item.userId) === identity.userId && item.period === identity.period)
      const lease = findUsageLease(row, identity.leaseId)
      if (!lease || lease.ownerId !== identity.ownerId) return null
      if (lease.state === 'settled') return usageLeaseResult('already_settled', lease)
      if (lease.state !== 'closing') return null
      const field = usageLeaseField(lease.kind)
      const refund = normalizeRefundUnits(lease.refundUnits, lease.reservedUnits)
      const balance = Number(row[field] || 0)
      if (balance < refund) {
        const error = new Error('Usage lease refund exceeds the durable counter balance')
        error.code = 'USAGE_LEASE_ACCOUNTING_CONFLICT'
        throw error
      }
      row[field] = balance - refund
      lease.state = 'settled'
      lease.refundedUnits = refund
      lease.consumedUnits = Number(lease.reservedUnits) - refund
      lease.settledAt = identity.now
      lease.updatedAt = identity.now
      await persist()
      return usageLeaseResult('settled', lease)
    },
    async reconcileUsageLeases(options = {}) {
      const at = Number(options.now ?? Date.now())
      if (!Number.isSafeInteger(at) || at < 0) throw new Error('Invalid reconciliation time')
      const retryAfterMs = Number(options.retryAfterMs ?? 0)
      const maxCandidates = Number(options.maxCandidates ?? 100)
      if (!Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0
          || !Number.isSafeInteger(maxCandidates) || maxCandidates < 1) throw new Error('Invalid reconciliation options')
      const candidates = []
      for (const row of db.usage) {
        if (options.userId && String(row.userId) !== String(options.userId)) continue
        if (options.period && row.period !== options.period) continue
        for (const lease of row.leases || []) {
          const expired = ['reserved', 'dispatched'].includes(lease.state)
            && Number(lease.expiresAt) <= at
          const closingDue = lease.state === 'closing'
            && Number(lease.settlementRequestedAt) <= at - retryAfterMs
          if (expired || closingDue) candidates.push({ row, lease, expired })
        }
      }
      candidates.sort((a, b) => Number(a.lease.expiresAt || a.lease.settlementRequestedAt)
        - Number(b.lease.expiresAt || b.lease.settlementRequestedAt))
      const selected = candidates.slice(0, maxCandidates)
      const result = { candidates: selected.length, requested: 0, settled: 0, alreadySettled: 0, skipped: 0, errors: 0 }
      for (const candidate of selected) {
        const { row, lease, expired } = candidate
        try {
          let current = lease
          if (expired) {
            current = await backend.requestUsageLeaseSettlement({
              userId: String(row.userId), period: row.period,
              leaseId: lease.leaseId, ownerId: lease.ownerId,
              refundUnits: lease.state === 'reserved' && !lease.providerAttempted ? lease.reservedUnits : 0,
              now: at, reason: lease.state === 'reserved'
                ? (lease.providerAttempted ? 'expired_provider_attempted' : 'expired_undispatched')
                : 'expired_dispatched',
            })
            if (!current) { result.skipped += 1; continue }
            result.requested += 1
          }
          const settled = await backend.settleUsageLease({
            userId: String(row.userId), period: row.period,
            leaseId: lease.leaseId, ownerId: lease.ownerId, now: at,
          })
          if (settled?.status === 'settled') result.settled += 1
          else if (settled?.status === 'already_settled') result.alreadySettled += 1
          else result.skipped += 1
        } catch {
          result.errors += 1
          console.error('[store] usage lease reconciliation failed')
        }
      }
      return result
    },
    async acquireSttStream(input) {
      const spec = normalizeSttStreamAcquisition(input)
      const claims = db.sttStreamSlots
      const isLive = row => Number.isFinite(Number(row.expiresAt)) && Number(row.expiresAt) > spec.now
      const existing = claims.find(row => row.streamId === spec.streamId && isLive(row))
      if (existing) {
        if (String(existing.userId) !== spec.userId || existing.ownerId !== spec.ownerId) {
          const error = new Error('STT stream ID was already used for a different owner')
          error.code = 'STT_STREAM_CONFLICT'
          throw error
        }
        return existing
      }
      // Expired claims do not consume capacity, but reconciliation owns their
      // bounded cleanup. Only an expired claim with the same stream ID is
      // replaced when a new claim is committed.
      const retained = claims.filter(row => row.streamId !== spec.streamId || isLive(row))
      const activeClaims = retained.filter(isLive)
      const userClaims = activeClaims.filter(row => String(row.userId) === spec.userId).length
      if (userClaims >= spec.maxStreams || activeClaims.length >= spec.globalMaxStreams) return null
      const claim = {
        userId: spec.userId, streamId: spec.streamId, ownerId: spec.ownerId,
        expiresAt: spec.expiresAt, acquiredAt: spec.now, updatedAt: spec.now,
      }
      db.sttStreamSlots = [...retained, claim]
      await persist()
      return claim
    },
    async heartbeatSttStream(input) {
      const spec = normalizeSttStreamHeartbeat(input)
      const row = db.sttStreamSlots.find(item => String(item.userId) === spec.userId
        && item.streamId === spec.streamId && item.ownerId === spec.ownerId)
      if (!row) return null
      const expiresAt = Number(row.expiresAt)
      if (!Number.isFinite(expiresAt) || expiresAt <= spec.now) return null
      if (spec.expiresAt <= expiresAt) return row
      row.expiresAt = spec.expiresAt
      row.updatedAt = spec.now
      await persist()
      return row
    },
    async releaseSttStream(input) {
      const spec = normalizeSttStreamIdentity(input)
      const index = db.sttStreamSlots.findIndex(item => String(item.userId) === spec.userId
        && item.streamId === spec.streamId && item.ownerId === spec.ownerId)
      if (index < 0) return false
      db.sttStreamSlots.splice(index, 1)
      await persist()
      return true
    },
    async reconcileSttStreams(options = {}) {
      const spec = normalizeSttStreamReconcileOptions(options)
      const isExpired = row => {
        const expiresAt = Number(row.expiresAt)
        return !Number.isFinite(expiresAt) || expiresAt <= spec.now
      }
      const candidates = db.sttStreamSlots
        .filter(isExpired)
        .sort((a, b) => (Number.isFinite(Number(a.expiresAt)) ? Number(a.expiresAt) : 0)
          - (Number.isFinite(Number(b.expiresAt)) ? Number(b.expiresAt) : 0))
        .slice(0, spec.maxCandidates)
      // Remove exactly the selected rows. Repeated identities in a damaged or
      // legacy registry must not make one bounded cleanup remove extra rows.
      const selected = new Set(candidates)
      db.sttStreamSlots = db.sttStreamSlots.filter(row => !selected.has(row))
      if (candidates.length) await persist()
      return { candidates: candidates.length, released: candidates.length }
    },
    async issueSttTicket(tokenHash, userId, expiresAt) {
      const before = [...db.sttTickets]
      const now = Date.now()
      db.sttTickets = db.sttTickets.filter(row => Number(row.expiresAt) > now && row.tokenHash !== tokenHash)
      db.sttTickets.push({ tokenHash, userId: String(userId), expiresAt: Number(expiresAt) })
      try { await persist(); return true } catch (error) { db.sttTickets = before; throw error }
    },
    async consumeSttTicket(tokenHash, at = Date.now()) {
      const index = db.sttTickets.findIndex(row => row.tokenHash === tokenHash)
      if (index < 0) return null
      const before = [...db.sttTickets]
      const [record] = db.sttTickets.splice(index, 1)
      try { await persist() } catch (error) { db.sttTickets = before; throw error }
      return Number(record.expiresAt) > Number(at) ? record : null
    },
  }

  for (const method of [
    'createUser', 'updateUser', 'claimSubscriptionCheckout', 'releaseSubscriptionCheckout',
    'consumeVerifyToken', 'consumeGoogleExchangeCode', 'resetPassword', 'deleteUser', 'revokeUserTokens',
    'addUsage', 'reserveLlmUsage', 'releaseLlmUsage', 'reserveSttUsage', 'releaseSttUsage',
    'reserveUsageLease', 'markUsageLeaseDispatched', 'heartbeatUsageLease',
    'requestUsageLeaseSettlement', 'settleUsageLease',
    'acquireSttStream', 'heartbeatSttStream', 'releaseSttStream', 'reconcileSttStreams',
    'issueSttTicket', 'consumeSttTicket',
    'putCommercialRecord', 'updateCommercialRecord', 'deleteCommercialRecordsForUser', 'applyCreditPurchase',
    'reserveCreditUsage', 'releaseCreditUsage', 'freezeCredits',
  ]) {
    const operation = backend[method]
    backend[method] = (...args) => mutate(() => operation.apply(backend, args))
  }
  return backend
}

function mongoLeaseArrayFilter(match) {
  return Object.fromEntries(Object.entries(match).map(([key, value]) => [`lease.${key}`, value]))
}

function mongoLeaseSet(changes) {
  return Object.fromEntries(Object.entries(changes).map(([key, value]) => [`leases.$[lease].${key}`, value]))
}

function mongoLeaseFromDocument(document, leaseId) {
  if (!document) return null
  const value = typeof document.toObject === 'function' ? document.toObject() : document
  return findUsageLease(value, leaseId)
}

async function makeMongoBackend() {
  const mongoose = (await import('mongoose')).default
  const userSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true }, passwordHash: { type: String },
    googleId: { type: String, index: true }, name: { type: String, default: '' }, plan: { type: String, default: 'free' },
    currentRole: { type: String, default: '' }, targetRole: { type: String, default: '' }, yearsExp: { type: String, default: '' },
    language: { type: String, default: 'English' }, resume: { type: String, default: '' }, preferences: { type: Object, default: {} },
    stripeCustomerId: { type: String, default: null }, planExpiry: { type: Date, default: null },
    // Internal, non-exported checkout mutex. Null means no active claim.
    subscriptionCheckout: { type: mongoose.Schema.Types.Mixed, default: null },
    googleExchangeCodeHash: { type: String, default: null, index: true },
    googleExchangeCodeExp: { type: Number, default: null },
    emailVerified: { type: Boolean, default: false },
    verifyTokenHash: { type: String, default: null, index: true }, verifyTokenExp: { type: Number, default: null },
    resetTokenHash: { type: String, default: null, index: true }, resetTokenExp: { type: Number, default: null },
    tokenVersion: { type: Number, default: 0 }, lastLogin: { type: Date },
  }, { timestamps: true })
  const usageLeaseSchema = new mongoose.Schema({
    leaseId: { type: String, required: true },
    ownerId: { type: String, required: true },
    kind: { type: String, enum: ['stt', 'llm'], required: true },
    state: { type: String, enum: ['reserved', 'dispatched', 'closing', 'settled'], required: true },
    reservedUnits: { type: Number, required: true },
    refundedUnits: { type: Number, default: 0 },
    consumedUnits: { type: Number, default: 0 },
    expiresAt: { type: Number, required: true },
    createdAt: { type: Number, required: true },
    updatedAt: { type: Number, required: true },
    dispatchedAt: { type: Number, default: null },
    settlementRequestedAt: { type: Number, default: null },
    refundUnits: { type: Number, default: 0 },
    settledAt: { type: Number, default: null },
    reason: { type: String, default: null },
    providerAttempted: { type: Boolean, default: false },
  }, { _id: false })
  const usageSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, period: { type: String, required: true },
    llmCalls: { type: Number, default: 0 }, sttSeconds: { type: Number, default: 0 },
    creditLlmCalls: { type: Number, default: 0 }, creditSttSeconds: { type: Number, default: 0 },
    creditLlmPurchased: { type: Number, default: 0 }, creditSttPurchased: { type: Number, default: 0 },
    creditPurchaseIds: { type: [String], default: [] }, creditFrozen: { type: Boolean, default: false },
    leases: { type: [usageLeaseSchema], default: [] },
  }, { timestamps: true })
  usageSchema.index({ userId: 1, period: 1 }, { unique: true })
  // A lease ID is globally unique even when a caller retries a reservation.
  // The partial predicate excludes pre-lease rows and empty lease arrays, so
  // multiple Usage documents without leases cannot collide on a null key.
  usageSchema.index({ 'leases.leaseId': 1 }, {
    unique: true,
    partialFilterExpression: { 'leases.leaseId': { $type: 'string' } },
    name: 'usage_lease_id_unique',
  })
  // Credit purchase IDs are idempotency keys across account deletion and
  // webhook retries. A multikey unique index prevents cross-account reuse.
  usageSchema.index({ creditPurchaseIds: 1 }, {
    unique: true,
    partialFilterExpression: { creditPurchaseIds: { $type: 'string' } },
    name: 'usage_credit_purchase_id_unique',
  })
  const commercialRecordSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    kind: { type: String, required: true, index: true },
    userId: { type: String, default: null, index: true },
    referrerUserId: { type: String, default: null, index: true },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
  }, { timestamps: true })
  commercialRecordSchema.index({ userId: 1, createdAt: -1, id: -1 }, { name: 'commercial_user_created_id' })
  commercialRecordSchema.index({ kind: 1, 'data.code': 1 }, {
    unique: true,
    partialFilterExpression: { kind: 'referral_profile', 'data.code': { $type: 'string' } },
    name: 'commercial_referral_code_unique',
  })
  const sttStreamClaimSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    streamId: { type: String, required: true },
    ownerId: { type: String, required: true },
    expiresAt: { type: Number, required: true },
    acquiredAt: { type: Number, required: true },
    updatedAt: { type: Number, required: true },
  }, { _id: false })
  const sttStreamRegistrySchema = new mongoose.Schema({
    _id: { type: String, default: 'global' },
    claims: { type: [sttStreamClaimSchema], default: [] },
  }, { collection: 'stt_stream_registry', timestamps: true })
  const sttTicketSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    expiresAt: { type: Date, required: true },
  }, { timestamps: true })
  sttTicketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  const User = mongoose.models.User || mongoose.model('User', userSchema)
  const Usage = mongoose.models.Usage || mongoose.model('Usage', usageSchema)
  const CommercialRecord = mongoose.models.CommercialRecord || mongoose.model('CommercialRecord', commercialRecordSchema)
  const SttTicket = mongoose.models.SttTicket || mongoose.model('SttTicket', sttTicketSchema)
  const SttStreamRegistry = mongoose.models.SttStreamRegistry
    || mongoose.model('SttStreamRegistry', sttStreamRegistrySchema)
  const lean = u => (u ? { ...u.toObject(), id: String(u._id) } : null)
  const commercialLean = record => record ? {
    ...(typeof record.toObject === 'function' ? record.toObject() : record), id: String(record.id),
  } : null
  const commercialMatch = filter => {
    const query = {}
    for (const [key, value] of Object.entries(filter || {})) {
      // Pagination keys are query options, never match fields.
      if (key === 'limit' || key === 'skip' || key === 'before') continue
      if (key === 'code') query['data.code'] = value
      else if (['paymentIntentId', 'checkoutSessionId', 'providerEventId', 'originalEventId'].includes(key)) query[`data.${key}`] = value
      else query[key] = value
    }
    return query
  }
  const streamRegistryId = 'global'
  const streamRegistryCollection = SttStreamRegistry.collection
  // Mongo's clock is authoritative for distributed stream leases. Convert
  // numeric and legacy Date values to epoch milliseconds inside the update,
  // rather than trusting a process's potentially skewed wall clock.
  const mongoStreamMillis = value => ({ $convert: {
    input: value, to: 'long', onError: 0, onNull: 0,
  } })
  const mongoStreamNow = mongoStreamMillis('$$NOW')
  const mongoStreamClaimMillis = (variable, field = 'expiresAt') => mongoStreamMillis(`$$${variable}.${field}`)
  const mongoStreamClaims = { $ifNull: ['$claims', []] }
  const readMongoStreamNow = async () => {
    const hello = await mongoose.connection.db.command({ hello: 1 })
    const localTime = hello?.localTime
    const value = localTime instanceof Date ? localTime.getTime()
      : typeof localTime === 'number' ? localTime : new Date(localTime).getTime()
    if (!Number.isSafeInteger(value) || value < 1) throw new Error('Mongo server clock unavailable')
    return value
  }
  const ensureStreamRegistry = async () => {
    try {
      await SttStreamRegistry.updateOne({ _id: streamRegistryId }, { $setOnInsert: { claims: [] } }, { upsert: true })
    } catch (error) {
      // Another process may create the singleton registry at the same time.
      if (error?.code !== 11000) throw error
    }
  }
  const readStreamRegistry = async () => {
    const document = await SttStreamRegistry.findById(streamRegistryId).lean()
    return document || { _id: streamRegistryId, claims: [] }
  }
  const streamClaim = (registry, streamId) => registry?.claims?.find(row => row.streamId === streamId) || null
  const backend = {
    async init() {
      mongoose.set('strictQuery', true)
      // Without an 'error' listener, a driver connection error event throws
      // (EventEmitter semantics) and kills the process. Log the genuine
      // error and let mongoose reconnect instead.
      mongoose.connection.on('error', error => console.error('[store] mongo connection error:', error.message))
      await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 })
      console.log('[store] mongo connected:', mongoose.connection.name)
    },
    isReady() { return mongoose.connection.readyState === 1 },
    async close() { if (mongoose.connection.readyState !== 0) await mongoose.disconnect() },
    async findUserByEmail(email) { return lean(await User.findOne({ email: (email || '').toLowerCase() })) },
    async findUserById(id) {
      try { return lean(await User.findById(id)) }
      catch (error) {
        // Malformed identities are missing users; an unavailable database is
        // not. Let auth/metering return 503 without clearing valid sessions.
        if (error instanceof mongoose.Error.CastError && error.path === '_id') return null
        throw error
      }
    },
    async findUserByGoogleId(googleId) { return lean(await User.findOne({ googleId })) },
    async findUserByResetToken(hash) { return lean(await User.findOne({ resetTokenHash: hash })) },
    async findUserByVerifyToken(hash) { return lean(await User.findOne({ verifyTokenHash: hash })) },
    async findUserByStripeCustomerId(cid) { return lean(await User.findOne({ stripeCustomerId: cid })) },
    async createUser(doc) {
      try { return lean(await User.create({ ...doc, email: (doc.email || '').toLowerCase() })) }
      catch (error) { if (error?.code === 11000) throw duplicateUserError(); throw error }
    },
    async updateUser(id, patch, { session } = {}) { return lean(await User.findByIdAndUpdate(id, patch, { returnDocument: 'after', session })) },
    async claimSubscriptionCheckout(id, { claimId, expiresAt } = {}) {
      const claim = { claimId: String(claimId || ''), expiresAt: Number(expiresAt) }
      if (!claim.claimId || !Number.isSafeInteger(claim.expiresAt) || claim.expiresAt <= Date.now()) {
        throw new Error('Invalid subscription checkout claim')
      }
      // No upsert: a missing user must never be created by a checkout claim.
      // The second predicate handles the initial null/missing claim. If another
      // replica claims between these operations, the conditional update loses.
      let updated = await User.findOneAndUpdate({
        _id: id,
        $or: [
          { 'subscriptionCheckout.claimId': claim.claimId },
          { 'subscriptionCheckout.expiresAt': { $lte: Date.now() } },
        ],
      }, { $set: { subscriptionCheckout: claim } }, { returnDocument: 'after' })
      if (!updated) {
        updated = await User.findOneAndUpdate({
          _id: id,
          $or: [{ subscriptionCheckout: { $exists: false } }, { subscriptionCheckout: null }],
        }, { $set: { subscriptionCheckout: claim } }, { returnDocument: 'after' })
      }
      if (!updated) {
        let user = null
        try { user = await User.findById(id).lean() } catch (error) {
          if (!(error instanceof mongoose.Error.CastError && error.path === '_id')) throw error
        }
        return { claimed: false, reason: user ? 'conflict' : 'not_found' }
      }
      return { claimed: true, user: lean(updated) }
    },
    async releaseSubscriptionCheckout(id, claimId) {
      const updated = await User.findOneAndUpdate({
        _id: id, 'subscriptionCheckout.claimId': String(claimId),
      }, { $set: { subscriptionCheckout: null } }, { returnDocument: 'after' })
      return Boolean(updated)
    },
    async consumeVerifyToken(tokenHash) {
      const updated = await User.findOneAndUpdate({
        verifyTokenHash: tokenHash,
        verifyTokenExp: { $gt: Date.now() },
      }, {
        $set: {
          emailVerified: true,
          verifyTokenHash: null,
          verifyTokenExp: null,
          lastLogin: new Date(),
        },
      }, { returnDocument: 'after', runValidators: true })
      return lean(updated)
    },
    async consumeGoogleExchangeCode(tokenHash) {
      // Return the pre-consumption document so expiry can be checked without
      // losing it. The hash predicate and clearing write are one Mongo operation;
      // even an expired presentation is consumed and cannot authorize a session.
      const updated = await User.findOneAndUpdate({
        googleExchangeCodeHash: tokenHash,
      }, {
        $set: { googleExchangeCodeHash: null, googleExchangeCodeExp: null },
      }, { returnDocument: 'before' })
      const user = lean(updated)
      if (!user || !Number.isFinite(Number(user.googleExchangeCodeExp))
        || Number(user.googleExchangeCodeExp) <= Date.now()) return null
      return user
    },
    async resetPassword(tokenHash, { passwordHash, lastLogin } = {}) {
      if (typeof passwordHash !== 'string' || !passwordHash) return null
      // The token predicate and version increment are one Mongo operation, so
      // concurrent requests cannot both consume the same reset link.
      const updated = await User.findOneAndUpdate({
        resetTokenHash: tokenHash,
        resetTokenExp: { $gt: Date.now() },
      }, {
        $set: {
          passwordHash,
          lastLogin: lastLogin || new Date(),
          resetTokenHash: null,
          resetTokenExp: null,
        },
        $inc: { tokenVersion: 1 },
      }, { returnDocument: 'after', runValidators: true })
      return lean(updated)
    },
    async revokeUserTokens(id) {
      const result = await User.updateOne({ _id: id }, { $inc: { tokenVersion: 1 } })
      return result.matchedCount === 1
    },
    async deleteUser(id, { session } = {}) {
      // The caller may be inside a multi-document transaction. Parallel
      // operations on the same ClientSession are unsupported by MongoDB.
      const result = await User.deleteOne({ _id: id }, { session })
      await Usage.deleteMany({ userId: id }, { session })
      await SttTicket.deleteMany({ userId: id }, { session })
      // Parity with the file backend: growth and referral rows go with the
      // account. Financial kinds stay (retention/legal policy is the founder's
      // decision) and never carry email or content.
      await CommercialRecord.deleteMany(commercialDeletionFilter(id), { session })
      await SttStreamRegistry.updateOne(
        { _id: streamRegistryId },
        { $pull: { claims: { userId: String(id) } } },
        { session },
      )
      return result.deletedCount === 1
    },
    async putCommercialRecord(record) {
      if (!record?.id || !record?.kind || typeof record.data !== 'object') throw new Error('Invalid commercial record')
      const existing = await CommercialRecord.findOne({ id: record.id }).lean()
      if (existing) return { record: commercialLean(existing), created: false }
      try {
        const saved = await CommercialRecord.create(record)
        return { record: commercialLean(saved), created: true }
      } catch (error) {
        if (error?.code === 11000) {
          const current = await CommercialRecord.findOne({ id: record.id }).lean()
          if (current) return { record: commercialLean(current), created: false }
          if (record.kind === 'referral_profile') throw Object.assign(new Error('Referral code is already in use'), { code: 'REFERRAL_CODE_CONFLICT' })
        }
        throw error
      }
    },
    async updateCommercialRecord(id, patch = {}) {
      const { id: ignoredId, kind: ignoredKind, ...safePatch } = patch
      const updated = await CommercialRecord.findOneAndUpdate(
        { id: String(id) }, { $set: { ...safePatch, id: String(id) } }, { returnDocument: 'after' },
      )
      return commercialLean(updated)
    },
    async getCommercialRecord(id) { return commercialLean(await CommercialRecord.findOne({ id: String(id) }).lean()) },
    async findCommercialRecord(filter = {}) { return commercialLean(await CommercialRecord.findOne(commercialMatch(filter)).lean()) },
    async listCommercialRecords(filter = {}) {
      const limit = Math.max(1, Math.min(1000, Math.floor(Number(filter.limit) || 100)))
      const skip = Math.max(0, Math.floor(Number(filter.skip) || 0))
      const query = commercialMatch(filter)
      if (filter.before) query.$and = [...(query.$and || []), cursorBeforeQuery(filter.before, 'id')]
      const records = await CommercialRecord.find(query).sort(CURSOR_SORT_BY_ID).skip(skip).limit(limit).lean()
      return records.map(commercialLean)
    },
    async countCommercialRecords(filter = {}) { return CommercialRecord.countDocuments(commercialMatch(filter)) },
    async deleteCommercialRecordsForUser(id, { session } = {}) {
      await CommercialRecord.deleteMany(commercialDeletionFilter(id), { session })
      return true
    },
    async applyCreditPurchase(userId, purchase) {
      const purchaseId = String(purchase?.purchaseId || '')
      const llmCalls = Number(purchase?.llmCalls || 0)
      const sttSeconds = Number(purchase?.sttSeconds || 0)
      if (!purchaseId || purchaseId.length > 160 || !Number.isSafeInteger(llmCalls) || !Number.isSafeInteger(sttSeconds)
        || llmCalls < 0 || sttSeconds < 0 || (!llmCalls && !sttSeconds)) throw new Error('Invalid credit purchase')
      const existingRecord = await CommercialRecord.findOne({ kind: 'credit_purchase', 'data.purchaseId': purchaseId }).lean()
      if (existingRecord) {
        if (String(existingRecord.userId) !== String(userId)) throw new Error('Credit purchase belongs to another account')
        return { applied: false, reason: 'already_recorded' }
      }
      const existingRow = await Usage.findOne({ creditPurchaseIds: purchaseId }).lean()
      if (existingRow) {
        if (String(existingRow.userId) !== String(userId)) throw new Error('Credit purchase belongs to another account')
        return { applied: false, reason: 'already_applied' }
      }
      try {
        await Usage.updateOne({ userId, period: 'lifetime' }, { $setOnInsert: {
          llmCalls: 0, sttSeconds: 0, leases: [], creditLlmCalls: 0, creditSttSeconds: 0,
          creditLlmPurchased: 0, creditSttPurchased: 0, creditPurchaseIds: [], creditFrozen: false,
        } }, { upsert: true })
      } catch (error) { if (error?.code !== 11000) throw error }
      try {
        const updated = await Usage.findOneAndUpdate(
          { userId, period: 'lifetime', creditPurchaseIds: { $ne: purchaseId } },
          { $inc: { creditLlmPurchased: llmCalls, creditSttPurchased: sttSeconds }, $push: { creditPurchaseIds: purchaseId } },
          { returnDocument: 'after' },
        )
        if (updated) return { applied: true, usage: lean(updated) }
      } catch (error) {
        if (error?.code !== 11000) throw error
      }
      const current = await Usage.findOne({ userId, period: 'lifetime', creditPurchaseIds: purchaseId }).lean()
      if (current) return { applied: false, reason: 'already_applied' }
      throw new Error('Credit purchase could not be applied exactly once')
    },
    async reserveCreditUsage(userId, kind, units = 1) {
      const delta = Math.max(1, Math.floor(Number(units) || 0))
      const stt = kind === 'stt' || kind === 'creditStt'
      const usedField = stt ? 'creditSttSeconds' : 'creditLlmCalls'
      const purchasedField = stt ? 'creditSttPurchased' : 'creditLlmPurchased'
      const updated = await Usage.findOneAndUpdate({
        userId, period: 'lifetime', creditFrozen: { $ne: true },
        $expr: { $lte: [
          { $add: [{ $ifNull: [`$${usedField}`, 0] }, delta] },
          { $ifNull: [`$${purchasedField}`, 0] },
        ] },
      }, { $inc: { [usedField]: delta } }, { returnDocument: 'after' })
      return Boolean(updated)
    },
    async releaseCreditUsage(userId, kind, units = 1) {
      const delta = Math.max(1, Math.floor(Number(units) || 0))
      const field = kind === 'stt' || kind === 'creditStt' ? 'creditSttSeconds' : 'creditLlmCalls'
      const decremented = await Usage.updateOne(
        { userId, period: 'lifetime', [field]: { $gte: delta } }, { $inc: { [field]: -delta } },
      )
      if (!decremented?.modifiedCount) {
        await Usage.updateOne(
          { userId, period: 'lifetime', [field]: { $gt: 0, $lt: delta } }, { $set: { [field]: 0 } },
        )
      }
      return true
    },
    async getCreditBalance(userId, kind) {
      const row = await Usage.findOne({ userId, period: 'lifetime' }).lean()
      const stt = kind === 'stt' || kind === 'creditStt'
      const used = Number(row?.[stt ? 'creditSttSeconds' : 'creditLlmCalls'] || 0)
      const purchased = Number(row?.[stt ? 'creditSttPurchased' : 'creditLlmPurchased'] || 0)
      return Math.max(0, purchased - used)
    },
    async freezeCredits(userId) {
      const result = await Usage.updateOne({ userId, period: 'lifetime' }, { $set: { creditFrozen: true } })
      return result.modifiedCount > 0 || result.matchedCount > 0
    },
    async getUsage(userId, period) { return (await Usage.findOne({ userId, period })) || { userId: String(userId), period, llmCalls: 0, sttSeconds: 0 } },
    async addUsage(userId, period, { llmCalls = 0, sttSeconds = 0 }) { return await Usage.findOneAndUpdate({ userId, period }, { $inc: { llmCalls, sttSeconds } }, { returnDocument: 'after', upsert: true }) },
    async reserveLlmUsage(userId, period, limit, units = 1) {
      const delta = Math.max(1, Number(units) || 1)
      try { await Usage.updateOne({ userId, period }, { $setOnInsert: { llmCalls: 0, sttSeconds: 0 } }, { upsert: true }) }
      catch (e) { if (e?.code !== 11000) throw e }
      const reserved = await Usage.findOneAndUpdate({ userId, period, llmCalls: { $lte: limit - delta } }, { $inc: { llmCalls: delta } }, { returnDocument: 'after' })
      return !!reserved
    },
    async releaseLlmUsage(userId, period, units = 1) {
      const delta = Math.max(1, Number(units) || 1)
      // Clamped at zero atomically (BR-15 follow-up): full decrement only when
      // there is room, otherwise snap a positive balance below delta to 0 —
      // $gt:0 + $inc could drive the counter negative.
      const decremented = await Usage.updateOne({ userId, period, llmCalls: { $gte: delta } }, { $inc: { llmCalls: -delta } })
      if (!decremented?.modifiedCount) {
        await Usage.updateOne({ userId, period, llmCalls: { $gt: 0, $lt: delta } }, { $set: { llmCalls: 0 } })
      }
      return true
    },
    // Atomic capped reservation (round-6 review): ONE conditional update — the $lte
    // predicate means concurrent grants cannot both pass; exactly one increments.
    async reserveSttUsage(userId, period, limit, seconds = 0) {
      const delta = Math.max(1, Math.floor(Number(seconds) || 0))
      try { await Usage.updateOne({ userId, period }, { $setOnInsert: { llmCalls: 0, sttSeconds: 0 } }, { upsert: true }) }
      catch (e) { if (e?.code !== 11000) throw e }
      const reserved = await Usage.findOneAndUpdate({ userId, period, sttSeconds: { $lte: limit - delta } }, { $inc: { sttSeconds: delta } }, { returnDocument: 'after' })
      return !!reserved
    },
    async releaseSttUsage(userId, period, seconds = 0) {
      const delta = Math.max(1, Math.floor(Number(seconds) || 0))
      // Clamped at zero atomically (parity with the file store): full decrement
      // only when there is room, otherwise snap a positive balance below delta
      // to 0 — the old $gt:0 + $inc could drive sttSeconds negative, which would
      // silently grant free quota.
      const decremented = await Usage.updateOne({ userId, period, sttSeconds: { $gte: delta } }, { $inc: { sttSeconds: -delta } })
      if (!decremented?.modifiedCount) {
        await Usage.updateOne({ userId, period, sttSeconds: { $gt: 0, $lt: delta } }, { $set: { sttSeconds: 0 } })
      }
      return true
    },
    async reserveUsageLease(input) {
      const spec = normalizeUsageLeaseReservation(input)
      try {
        await Usage.updateOne({ userId: spec.userId, period: spec.period }, {
          $setOnInsert: { llmCalls: 0, sttSeconds: 0, leases: [] },
        }, { upsert: true })
      } catch (error) { if (error?.code !== 11000) throw error }

      const existingDocument = await Usage.findOne({
        userId: spec.userId, period: spec.period, 'leases.leaseId': spec.leaseId,
      }).lean()
      const existing = mongoLeaseFromDocument(existingDocument, spec.leaseId)
      if (existing) {
        if (!sameLeaseReservation(existing, spec)) {
          const error = new Error('Usage lease ID was already used for a different reservation')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return existing
      }

      const filter = {
        userId: spec.userId, period: spec.period, 'leases.leaseId': { $ne: spec.leaseId },
      }
      if (spec.kind === 'creditLlm' || spec.kind === 'creditStt') filter.creditFrozen = { $ne: true }
      if (Number.isFinite(spec.limit)) filter[spec.field] = { $lte: spec.limit - spec.units }
      const lease = makeUsageLease(spec)
      try {
        const updated = await Usage.findOneAndUpdate(filter, {
          $inc: { [spec.field]: spec.units },
          $push: { leases: lease },
          $set: { updatedAt: new Date() },
        }, { returnDocument: 'after' })
        const saved = mongoLeaseFromDocument(updated, spec.leaseId)
        if (saved) return saved
      } catch (error) {
        if (error?.code !== 11000) throw error
      }

      // A lost response or a concurrent retry can win the unique lease index.
      // Return the original reservation only when its ownership and units match.
      const after = await Usage.findOne({
        userId: spec.userId, period: spec.period, 'leases.leaseId': spec.leaseId,
      }).lean()
      const retry = mongoLeaseFromDocument(after, spec.leaseId)
      if (retry) {
        if (!sameLeaseReservation(retry, spec)) {
          const error = new Error('Usage lease ID was already used for a different reservation')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return retry
      }
      return null
    },
    async markUsageLeaseDispatched(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const hasExpiry = input.expiresAt !== undefined
      const expiresAt = hasExpiry ? Number(input.expiresAt) : null
      if (hasExpiry && (!Number.isSafeInteger(expiresAt) || expiresAt <= identity.now)) {
        throw new Error('Invalid dispatched lease expiry')
      }
      const match = {
        leaseId: identity.leaseId, ownerId: identity.ownerId,
        state: 'reserved', expiresAt: { $gt: identity.now },
      }
      const updated = await Usage.findOneAndUpdate({
        userId: identity.userId, period: identity.period,
        leases: { $elemMatch: match },
      }, { $set: mongoLeaseSet({
        state: 'dispatched', dispatchedAt: identity.now, updatedAt: identity.now,
        ...(hasExpiry ? { expiresAt } : {}),
      }) }, {
        arrayFilters: [mongoLeaseArrayFilter(match)], returnDocument: 'after',
      })
      return mongoLeaseFromDocument(updated, identity.leaseId)
    },
    async heartbeatUsageLease(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const ttlMs = Number(input.ttlMs ?? 300_000)
      if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new Error('Invalid usage lease heartbeat TTL')
      const expiresAt = identity.now + ttlMs
      const match = {
        leaseId: identity.leaseId, ownerId: identity.ownerId,
        state: 'dispatched', expiresAt: { $gt: identity.now, $lt: expiresAt },
      }
      const updated = await Usage.findOneAndUpdate({
        userId: identity.userId, period: identity.period,
        leases: { $elemMatch: match },
      }, { $set: mongoLeaseSet({
        expiresAt, updatedAt: identity.now,
      }) }, {
        arrayFilters: [mongoLeaseArrayFilter(match)], returnDocument: 'after',
      })
      const saved = mongoLeaseFromDocument(updated, identity.leaseId)
      if (saved) return saved
      // A heartbeat that cannot extend the deadline is a no-op, but it still
      // returns the lease only while that same owned lease remains live.
      const currentDocument = await Usage.findOne({
        userId: identity.userId, period: identity.period,
        leases: { $elemMatch: {
          leaseId: identity.leaseId, ownerId: identity.ownerId,
          state: 'dispatched', expiresAt: { $gt: identity.now },
        } },
      }).lean()
      return mongoLeaseFromDocument(currentDocument, identity.leaseId)
    },
    async requestUsageLeaseSettlement(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const existingDocument = await Usage.findOne({
        userId: identity.userId, period: identity.period, 'leases.leaseId': identity.leaseId,
      }).lean()
      const existing = mongoLeaseFromDocument(existingDocument, identity.leaseId)
      if (!existing || existing.ownerId !== identity.ownerId) return null
      const refund = normalizeRefundUnits(input.refundUnits, existing.reservedUnits)
      if (existing.providerAttempted && refund !== 0) {
        const error = new Error('Provider-attempted leases cannot be refunded')
        error.code = 'USAGE_LEASE_ACCOUNTING_CONFLICT'
        throw error
      }
      if (existing.state === 'settled') {
        if (Number(existing.refundedUnits ?? existing.refundUnits ?? 0) !== refund) {
          const error = new Error('Usage lease was already settled with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return existing
      }
      if (existing.state === 'closing') {
        if (Number(existing.refundUnits) !== refund) {
          const error = new Error('Usage lease settlement was already requested with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return existing
      }
      if (!['reserved', 'dispatched'].includes(existing.state)) return null
      const match = {
        leaseId: identity.leaseId, ownerId: identity.ownerId,
        state: { $in: ['reserved', 'dispatched'] },
      }
      const updated = await Usage.findOneAndUpdate({
        userId: identity.userId, period: identity.period,
        leases: { $elemMatch: match },
      }, { $set: mongoLeaseSet({
        state: 'closing', refundUnits: refund, settlementRequestedAt: identity.now,
        updatedAt: identity.now, reason: String(input.reason || 'executor_closed').slice(0, 80),
      }) }, {
        arrayFilters: [mongoLeaseArrayFilter(match)], returnDocument: 'after',
      })
      const saved = mongoLeaseFromDocument(updated, identity.leaseId)
      if (saved) return saved
      const after = await Usage.findOne({
        userId: identity.userId, period: identity.period, 'leases.leaseId': identity.leaseId,
      }).lean()
      const current = mongoLeaseFromDocument(after, identity.leaseId)
      if (current?.ownerId === identity.ownerId && current.state === 'settled') {
        if (Number(current.refundedUnits ?? current.refundUnits ?? 0) !== refund) {
          const error = new Error('Usage lease was already settled with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return current
      }
      if (current?.ownerId === identity.ownerId && current.state === 'closing') {
        if (Number(current.refundUnits) !== refund) {
          const error = new Error('Usage lease settlement was already requested with a different refund')
          error.code = 'USAGE_LEASE_CONFLICT'
          throw error
        }
        return current
      }
      return null
    },
    async settleUsageLease(input) {
      const identity = normalizeUsageLeaseIdentity(input)
      const existingDocument = await Usage.findOne({
        userId: identity.userId, period: identity.period, 'leases.leaseId': identity.leaseId,
      }).lean()
      const existing = mongoLeaseFromDocument(existingDocument, identity.leaseId)
      if (!existing || existing.ownerId !== identity.ownerId) return null
      if (existing.state === 'settled') return usageLeaseResult('already_settled', existing)
      if (existing.state !== 'closing') return null
      const field = usageLeaseField(existing.kind)
      const refund = normalizeRefundUnits(existing.refundUnits, existing.reservedUnits)
      const match = {
        leaseId: identity.leaseId, ownerId: identity.ownerId,
        state: 'closing', refundUnits: refund,
      }
      const updated = await Usage.findOneAndUpdate({
        userId: identity.userId, period: identity.period,
        [field]: { $gte: refund },
        leases: { $elemMatch: match },
      }, {
        $set: mongoLeaseSet({
          state: 'settled', refundedUnits: refund,
          consumedUnits: Number(existing.reservedUnits) - refund,
          settledAt: identity.now, updatedAt: identity.now,
        }),
        $inc: { [field]: -refund },
      }, {
        arrayFilters: [mongoLeaseArrayFilter(match)], returnDocument: 'after',
      })
      const saved = mongoLeaseFromDocument(updated, identity.leaseId)
      if (saved) return usageLeaseResult('settled', saved)
      const after = await Usage.findOne({
        userId: identity.userId, period: identity.period, 'leases.leaseId': identity.leaseId,
      }).lean()
      const current = mongoLeaseFromDocument(after, identity.leaseId)
      if (current?.state === 'settled' && current.ownerId === identity.ownerId) {
        return usageLeaseResult('already_settled', current)
      }
      if (current?.state === 'closing' && Number(after?.[field] || 0) < refund) {
        const error = new Error('Usage lease refund exceeds the durable counter balance')
        error.code = 'USAGE_LEASE_ACCOUNTING_CONFLICT'
        throw error
      }
      return null
    },
    async reconcileUsageLeases(options = {}) {
      const at = Number(options.now ?? Date.now())
      if (!Number.isSafeInteger(at) || at < 0) throw new Error('Invalid reconciliation time')
      const retryAfterMs = Number(options.retryAfterMs ?? 0)
      const maxCandidates = Number(options.maxCandidates ?? 100)
      if (!Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0
          || !Number.isSafeInteger(maxCandidates) || maxCandidates < 1) throw new Error('Invalid reconciliation options')
      const match = {}
      if (options.userId) {
        // Aggregate pipelines do not apply Mongoose's ObjectId casting.
        match.userId = mongoose.isValidObjectId(options.userId)
          ? new mongoose.Types.ObjectId(options.userId)
          : options.userId
      }
      if (options.period) match.period = options.period
      const rows = await Usage.aggregate([
        { $match: match },
        { $unwind: '$leases' },
        { $match: { $or: [
          {
            'leases.state': { $in: ['reserved', 'dispatched'] },
            'leases.expiresAt': { $lte: at },
          },
          {
            'leases.state': 'closing',
            'leases.settlementRequestedAt': { $lte: at - retryAfterMs },
          },
        ] } },
        { $sort: {
          'leases.expiresAt': 1, 'leases.settlementRequestedAt': 1,
          _id: 1, 'leases.leaseId': 1,
        } },
        { $limit: maxCandidates },
      ]).exec()
      // Cap lease candidates, not Usage documents: several leases can share a
      // row, and limiting rows first would starve the remaining leases.
      const result = { candidates: rows.length, requested: 0, settled: 0, alreadySettled: 0, skipped: 0, errors: 0 }
      for (const row of rows) {
        const lease = row.leases
        const expired = ['reserved', 'dispatched'].includes(lease.state)
          && Number(lease.expiresAt) <= at
        try {
          let current = lease
          if (expired) {
            current = await backend.requestUsageLeaseSettlement({
              userId: String(row.userId), period: row.period,
              leaseId: lease.leaseId, ownerId: lease.ownerId,
              refundUnits: lease.state === 'reserved' && !lease.providerAttempted ? lease.reservedUnits : 0,
              now: at, reason: lease.state === 'reserved'
                ? (lease.providerAttempted ? 'expired_provider_attempted' : 'expired_undispatched')
                : 'expired_dispatched',
            })
            if (!current) { result.skipped += 1; continue }
            result.requested += 1
          }
          const settled = await backend.settleUsageLease({
            userId: String(row.userId), period: row.period,
            leaseId: lease.leaseId, ownerId: lease.ownerId, now: at,
          })
          if (settled?.status === 'settled') result.settled += 1
          else if (settled?.status === 'already_settled') result.alreadySettled += 1
          else result.skipped += 1
        } catch {
          result.errors += 1
          console.error('[store] usage lease reconciliation failed')
        }
      }
      return result
    },
    async acquireSttStream(input) {
      const spec = normalizeSttStreamAcquisition(input)
      await ensureStreamRegistry()
      const now = mongoStreamNow
      const claimExpiry = mongoStreamClaimMillis('claim')
      // Remove only an expired claim with this stream ID. Other expired rows
      // remain for the bounded reconciler and never count toward capacity.
      const withoutExpiredSame = { $filter: {
        input: mongoStreamClaims, as: 'claim',
        cond: { $not: [{ $and: [
          { $eq: ['$$claim.streamId', spec.streamId] },
          { $lte: [claimExpiry, now] },
        ] }] },
      } }
      const activeClaims = { $filter: {
        input: withoutExpiredSame, as: 'claim', cond: { $gt: [claimExpiry, now] },
      } }
      const activeForUser = { $filter: {
        input: activeClaims, as: 'claim', cond: { $eq: ['$$claim.userId', spec.userId] },
      } }
      const activeForStream = { $filter: {
        input: activeClaims, as: 'claim', cond: { $eq: ['$$claim.streamId', spec.streamId] },
      } }
      const canAcquire = { $and: [
        { $eq: [{ $size: activeForStream }, 0] },
        { $lt: [{ $size: activeForUser }, spec.maxStreams] },
        { $lt: [{ $size: activeClaims }, spec.globalMaxStreams] },
      ] }
      const claim = {
        userId: spec.userId, streamId: spec.streamId, ownerId: spec.ownerId,
        expiresAt: { $add: [now, spec.ttlMs] }, acquiredAt: now, updatedAt: now,
      }
      // The singleton document update is the registry mutex. Both caps and
      // expiry are evaluated by Mongo at commit time, so a paused or skewed
      // caller cannot use a stale timestamp to overshoot or revive a claim.
      const updated = await streamRegistryCollection.findOneAndUpdate(
        { _id: streamRegistryId },
        [{ $set: { claims: { $cond: [
          canAcquire, { $concatArrays: [withoutExpiredSame, [claim]] }, withoutExpiredSame,
        ] } } }],
        { returnDocument: 'after' },
      )
      const current = streamClaim(updated, spec.streamId)
      if (!current) return null
      if (String(current.userId) !== spec.userId || current.ownerId !== spec.ownerId) {
        throw sttStreamConflictError()
      }
      return sttStreamSlotFromDocument(current)
    },
    async heartbeatSttStream(input) {
      const spec = normalizeSttStreamHeartbeat(input)
      await ensureStreamRegistry()
      const now = mongoStreamNow
      const claimExpiry = mongoStreamClaimMillis('claim')
      const newExpiry = { $add: [now, spec.ttlMs] }
      const identity = { $and: [
        { $eq: ['$$claim.userId', spec.userId] },
        { $eq: ['$$claim.streamId', spec.streamId] },
        { $eq: ['$$claim.ownerId', spec.ownerId] },
      ] }
      const shouldExtend = { $and: [
        { $gt: [claimExpiry, now] }, { $lt: [claimExpiry, newExpiry] },
      ] }
      // Mark the matching row with the database timestamp even when its
      // expiry is not extended. The returned row is live exactly when its
      // expiry is later than that marker; an expired stale heartbeat cannot
      // revive a claim, even if its network request arrived late.
      const updated = await streamRegistryCollection.findOneAndUpdate(
        { _id: streamRegistryId },
        [{ $set: { claims: { $map: {
          input: mongoStreamClaims, as: 'claim',
          in: { $cond: [
            identity,
            { $mergeObjects: ['$$claim', {
              updatedAt: now,
              expiresAt: { $cond: [shouldExtend, newExpiry, '$$claim.expiresAt'] },
            }] },
            '$$claim',
          ] },
        } } } }],
        { returnDocument: 'after' },
      )
      const current = updated?.claims?.find(row => String(row.userId) === spec.userId
        && row.streamId === spec.streamId && row.ownerId === spec.ownerId)
      if (!current) return null
      const slot = sttStreamSlotFromDocument(current)
      const updatedAt = Number(slot.updatedAt)
      if (!Number.isFinite(Number(slot.expiresAt)) || !Number.isFinite(updatedAt)
          || Number(slot.expiresAt) <= updatedAt) return null
      return slot
    },
    async releaseSttStream(input) {
      const spec = normalizeSttStreamIdentity(input)
      const identity = {
        userId: spec.userId, streamId: spec.streamId, ownerId: spec.ownerId,
      }
      const result = await SttStreamRegistry.updateOne({
        _id: streamRegistryId,
        claims: { $elemMatch: identity },
      }, { $pull: { claims: identity } })
      return result.modifiedCount === 1
    },
    async reconcileSttStreams(options = {}) {
      const spec = normalizeSttStreamReconcileOptions(options)
      await ensureStreamRegistry()
      // Selection uses the Mongo primary's clock. Each conditional update uses
      // $$NOW again at commit time, so a delayed reconciler cannot remove a
      // claim that was heartbeated or reassigned after this candidate read.
      const at = await readMongoStreamNow()
      const registry = await readStreamRegistry()
      const candidates = (registry.claims || [])
        .map(row => sttStreamSlotFromDocument(row))
        .filter(row => !Number.isFinite(Number(row.expiresAt)) || Number(row.expiresAt) <= at)
        .sort((a, b) => (Number.isFinite(Number(a.expiresAt)) ? Number(a.expiresAt) : 0)
          - (Number.isFinite(Number(b.expiresAt)) ? Number(b.expiresAt) : 0))
        .slice(0, spec.maxCandidates)
      let released = 0
      for (const candidate of candidates) {
        const identity = {
          userId: String(candidate.userId), streamId: candidate.streamId, ownerId: candidate.ownerId,
        }
        const claimExpiry = mongoStreamClaimMillis('claim')
        const candidateExpiry = Number(candidate.expiresAt)
        const expiryMatches = Number.isFinite(candidateExpiry)
          ? { $eq: [claimExpiry, candidateExpiry] }
          : { $lte: [claimExpiry, mongoStreamNow] }
        const shouldRemove = { $and: [
          { $eq: ['$$claim.userId', identity.userId] },
          { $eq: ['$$claim.streamId', identity.streamId] },
          { $eq: ['$$claim.ownerId', identity.ownerId] },
          expiryMatches,
          { $lte: [claimExpiry, mongoStreamNow] },
        ] }
        const result = await streamRegistryCollection.updateOne(
          { _id: streamRegistryId },
          [{ $set: { claims: { $filter: {
            input: mongoStreamClaims, as: 'claim', cond: { $not: [shouldRemove] },
          } } } }],
        )
        if (result.modifiedCount === 1) released += 1
      }
      return { candidates: candidates.length, released }
    },
    async issueSttTicket(tokenHash, userId, expiresAt) {
      await SttTicket.create({ tokenHash, userId, expiresAt: new Date(Number(expiresAt)) })
      return true
    },
    async consumeSttTicket(tokenHash, at = Date.now()) {
      const record = await SttTicket.findOneAndDelete({ tokenHash })
      if (!record || record.expiresAt.getTime() <= Number(at)) return null
      return { tokenHash: record.tokenHash, userId: String(record.userId), expiresAt: record.expiresAt.getTime() }
    },
  }
  return backend
}

let backend = null
let backendMode = null
export async function initStore() {
  const mongo = useMongo()
  backend = mongo ? await makeMongoBackend() : makeFileBackend()
  backendMode = mongo ? 'mongo' : 'file'
  await backend.init()
  console.log(`[store] mode: ${backendMode}`)
  return backend
}
export function storeMode() { return backendMode }
export function storeReady() { return Boolean(backend?.isReady?.()) }
export async function closeStore() { if (backend?.close) await backend.close() }
export function store() {
  if (!backend) throw new Error('store not initialized — call initStore() first')
  return backend
}
