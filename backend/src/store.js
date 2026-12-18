// Storage layer — one small data API, two interchangeable backends.
// mongoose is imported dynamically so file-mode boot stays zero-infra.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { hostedPreferences } from '../../shared/preferences/index.js'

const useMongo = () => Boolean(String(process.env.MONGO_URI || '').trim())

export function currentPeriod() {
  const d = new Date()
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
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

function makeFileBackend() {
  const dir = process.env.MOCKMATE_DATA_DIR || path.join(process.cwd(), '.data')
  const file = path.join(dir, 'auth-db.json')
  let db = { users: [], usage: [], sttTickets: [] }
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
      db = { users: [], usage: [], sttTickets: [] }
    }
    if (!db.users) db.users = []
    if (!db.usage) db.usage = []
    if (!db.sttTickets) db.sttTickets = []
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
    async deleteUser(id) {
      const usersBefore = db.users; const usageBefore = db.usage; const ticketsBefore = db.sttTickets
      const nextUsers = db.users.filter(u => String(u.id) !== String(id))
      if (nextUsers.length === db.users.length) return false
      db.users = nextUsers
      db.usage = db.usage.filter(r => String(r.userId) !== String(id))
      db.sttTickets = db.sttTickets.filter(r => String(r.userId) !== String(id))
      try { await persist(); return true } catch (error) { db.users = usersBefore; db.usage = usageBefore; db.sttTickets = ticketsBefore; throw error }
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
    'createUser', 'updateUser', 'consumeVerifyToken', 'resetPassword', 'deleteUser',
    'addUsage', 'reserveLlmUsage', 'releaseLlmUsage', 'reserveSttUsage', 'releaseSttUsage',
    'issueSttTicket', 'consumeSttTicket',
  ]) {
    const operation = backend[method]
    backend[method] = (...args) => mutate(() => operation.apply(backend, args))
  }
  return backend
}

async function makeMongoBackend() {
  const mongoose = (await import('mongoose')).default
  const userSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true }, passwordHash: { type: String },
    googleId: { type: String, index: true }, name: { type: String, default: '' }, plan: { type: String, default: 'free' },
    currentRole: { type: String, default: '' }, targetRole: { type: String, default: '' }, yearsExp: { type: String, default: '' },
    language: { type: String, default: 'English' }, resume: { type: String, default: '' }, preferences: { type: Object, default: {} },
    stripeCustomerId: { type: String, default: null }, planExpiry: { type: Date, default: null },
    emailVerified: { type: Boolean, default: false },
    verifyTokenHash: { type: String, default: null, index: true }, verifyTokenExp: { type: Number, default: null },
    resetTokenHash: { type: String, default: null, index: true }, resetTokenExp: { type: Number, default: null },
    tokenVersion: { type: Number, default: 0 }, lastLogin: { type: Date },
  }, { timestamps: true })
  const usageSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, period: { type: String, required: true },
    llmCalls: { type: Number, default: 0 }, sttSeconds: { type: Number, default: 0 },
  }, { timestamps: true })
  usageSchema.index({ userId: 1, period: 1 }, { unique: true })
  const sttTicketSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    expiresAt: { type: Date, required: true },
  }, { timestamps: true })
  sttTicketSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  const User = mongoose.models.User || mongoose.model('User', userSchema)
  const Usage = mongoose.models.Usage || mongoose.model('Usage', usageSchema)
  const SttTicket = mongoose.models.SttTicket || mongoose.model('SttTicket', sttTicketSchema)
  const lean = u => (u ? { ...u.toObject(), id: String(u._id) } : null)
  return {
    async init() { mongoose.set('strictQuery', true); await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 }); console.log('[store] mongo connected:', mongoose.connection.name) },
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
    async deleteUser(id, { session } = {}) {
      const [result] = await Promise.all([
        User.deleteOne({ _id: id }, { session }),
        Usage.deleteMany({ userId: id }, { session }),
        SttTicket.deleteMany({ userId: id }, { session }),
      ])
      return result.deletedCount === 1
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
