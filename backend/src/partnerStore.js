// Durable partner-pilot storage: SproutsData spend ledger, AgentCall practice
// ledger, institutional pilot snapshots, submitted practice records and
// per-account connector credentials (Reactive Resume). Two interchangeable
// backends mirror backend/src/store.js: atomic JSON-file mutations locally,
// single-document conditional updates in Mongo. No provider content is stored
// here beyond ids, states, bounded counters and the owner's own practice
// record / connector secret (encrypted by the connector module).
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/
const PRACTICE_RE = /^[a-zA-Z0-9_-]{12,100}$/
const CALL_RE = /^call-[A-Za-z0-9-]{1,100}$/
const MAX_DISPATCH_APPROVALS = 500

const str = (value, { max = 200, re = ID_RE } = {}) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || !re.test(value)) {
    throw new Error('Invalid partner store identifier.')
  }
  return value
}
const units = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid partner spend units.')
  return value
}
const now = () => Date.now()

function normalizeEntitlement(input = {}) {
  const provider = str(input.provider)
  const userId = str(input.userId)
  const maxUnits = input.maxUnits === undefined ? null : units(input.maxUnits)
  const budgetUnits = input.budgetUnits === undefined || input.budgetUnits === null
    ? null : units(input.budgetUnits)
  return {
    provider, userId,
    rightsApproved: input.rightsApproved === true,
    authorized: input.authorized === true,
    maxUnits: maxUnits && maxUnits > 0 ? maxUnits : null,
    budgetUnits,
  }
}

function entitlementAllows(grant, unitsWanted) {
  if (!grant?.rightsApproved || !grant?.authorized) return false
  if (!Number.isSafeInteger(grant.maxUnits) || grant.maxUnits <= 0) return false
  return unitsWanted === undefined || unitsWanted <= grant.maxUnits
}

const committedUnits = row => {
  if (row.state === 'settled') return Number(row.settledUnits ?? 0)
  // An uncertain row whose provider-reported charge exceeded the quote
  // commits the observed amount, matching the Mongo budget counter below.
  if (row.state === 'uncertain' && Number.isSafeInteger(row.observedUnits)
      && row.observedUnits > Number(row.units || 0)) return Number(row.observedUnits)
  return Number(row.units ?? 0)
}

// ── File backend ─────────────────────────────────────────────────────────────
export function createPartnerStoreFile(dir) {
  const base = dir || process.env.MOCKMATE_DATA_DIR || path.join(process.cwd(), '.data')
  const file = path.join(base, 'partner-db.json')
  const empty = () => ({
    entitlements: [], reservations: [], agentCalls: [],
    institutionalOrgs: [], practiceRecords: [], connectors: [],
  })
  let db = empty()
  let chain = Promise.resolve()

  function load() {
    fs.mkdirSync(base, { recursive: true })
    if (!fs.existsSync(file)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object') db = { ...empty(), ...parsed }
    } catch (error) {
      const backup = `${file}.corrupt.${Date.now()}`
      try { fs.copyFileSync(file, backup) } catch {}
      console.error(`[partner-store] load failed; preserved corrupt DB at ${backup}:`, error.message)
      db = empty()
    }
    for (const key of Object.keys(db)) if (!Array.isArray(db[key])) db[key] = []
  }
  function persist() {
    fs.mkdirSync(base, { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
    fs.renameSync(tmp, file)
  }
  function mutate(operation) {
    const run = chain.then(async () => {
      const before = structuredClone(db)
      try { return await operation() }
      catch (error) { db = before; throw error }
    })
    chain = run.catch(() => {})
    return run
  }
  load()

  const grantOf = userId => db.entitlements.find(row =>
    row.provider === 'sproutsdata' && row.userId === String(userId)) || null
  const reservationOf = id => db.reservations.find(row => row.id === id) || null
  const practiceOf = practiceId => db.agentCalls.find(row => row.practiceId === practiceId) || null

  const backend = {
    async init() {},
    async isReady() { return true },
    async close() { await chain },

    // SproutsData entitlement + spend ledger
    async upsertPartnerEntitlement(input) {
      const grant = normalizeEntitlement(input)
      const index = db.entitlements.findIndex(row => row.provider === grant.provider && row.userId === grant.userId)
      const saved = { ...grant, updatedAt: now() }
      if (index >= 0) db.entitlements[index] = saved
      else db.entitlements.push(saved)
      await persist()
      return { ...saved }
    },
    async getPartnerEntitlement(provider, userId) {
      str(provider); str(userId)
      const row = db.entitlements.find(item => item.provider === provider && item.userId === String(userId))
      return row ? { ...row } : null
    },
    async reservePartnerSpend(input = {}) {
      const userId = str(input.userId); const provider = str(input.provider, { max: 40 })
      const operation = str(input.operation, { max: 40 }); const wanted = units(input.units)
      const grant = grantOf(userId)
      if (provider !== 'sproutsdata' || !entitlementAllows(grant, wanted)) return null
      if (Number.isSafeInteger(grant.budgetUnits)) {
        const spent = db.reservations
          .filter(row => row.userId === userId && row.provider === provider && row.state !== 'void')
          .reduce((sum, row) => sum + committedUnits(row), 0)
        if (spent + wanted > grant.budgetUnits) return null
      }
      const row = {
        id: crypto.randomUUID(), userId, provider, operation, units: wanted,
        state: 'reserved', settledUnits: null, observedUnits: null,
        createdAt: now(), updatedAt: now(),
      }
      db.reservations.push(row)
      await persist()
      return row.id
    },
    async dispatchPartnerSpend(input = {}) {
      const row = reservationOf(str(input.reservationId, { max: 100 }))
      if (!row || row.userId !== String(input.userId) || row.provider !== input.provider
        || row.operation !== input.operation || row.state !== 'reserved') return false
      row.state = 'dispatched'; row.updatedAt = now()
      await persist()
      return true
    },
    async settlePartnerSpend(input = {}) {
      const row = reservationOf(str(input.reservationId, { max: 100 }))
      const settled = units(input.units)
      if (!row || row.userId !== String(input.userId) || row.provider !== input.provider
        || row.operation !== input.operation) return false
      if (row.state === 'settled') return Number(row.settledUnits) === settled
      if (!['reserved', 'dispatched'].includes(row.state)) return false
      row.state = 'settled'; row.settledUnits = settled; row.updatedAt = now()
      await persist()
      return true
    },
    async markPartnerSpendUncertain(input = {}) {
      const row = reservationOf(str(input.reservationId, { max: 100 }))
      if (!row || row.userId !== String(input.userId) || row.provider !== input.provider
        || row.operation !== input.operation) return false
      if (row.state === 'uncertain') return true
      if (!['reserved', 'dispatched'].includes(row.state)) return false
      row.state = 'uncertain'
      if (input.observedUnits !== undefined) row.observedUnits = units(input.observedUnits)
      row.updatedAt = now()
      await persist()
      return true
    },
    async getPartnerSpend(reservationId) {
      const row = reservationOf(str(reservationId, { max: 100 }))
      return row ? { ...row } : null
    },

    // AgentCall practice lifecycle ledger
    async reserveAgentCallPractice(input = {}) {
      const ownerId = str(input.ownerId); const practiceId = str(input.practiceId, { re: PRACTICE_RE })
      if (practiceOf(practiceId)) return false
      if (db.agentCalls.some(row => row.ownerId === ownerId && row.state !== 'ended')) return false
      db.agentCalls.push({
        ownerId, practiceId, state: 'reserved', callId: null,
        maxDurationMs: Number(input.maxDurationMs) || 900_000,
        dispatchApprovals: [], createdAt: now(), updatedAt: now(),
      })
      await persist()
      return true
    },
    async markAgentCallDispatched(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      if (!row || row.ownerId !== String(input.ownerId) || row.state !== 'reserved') return false
      row.state = 'dispatching'; row.updatedAt = now()
      await persist()
      return true
    },
    async releaseAgentCallUndispatched(input = {}) {
      const index = db.agentCalls.findIndex(row => row.practiceId === input.practiceId
        && row.ownerId === String(input.ownerId) && row.state === 'reserved')
      if (index < 0) return false
      db.agentCalls.splice(index, 1)
      await persist()
      return true
    },
    async recordAgentCallProviderCall(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      const callId = str(input.callId, { re: CALL_RE, max: 120 })
      if (!row || row.ownerId !== String(input.ownerId) || row.state !== 'dispatching') return false
      row.state = 'active'; row.callId = callId; row.updatedAt = now()
      await persist()
      return true
    },
    async getAgentCallPractice(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      if (!row || row.ownerId !== String(input.ownerId)) return null
      return { ...row, dispatchApprovals: [...(row.dispatchApprovals || [])] }
    },
    async listAgentCallPractices(ownerId) {
      str(ownerId)
      return db.agentCalls.filter(row => row.ownerId === String(ownerId))
        .map(row => ({ ...row, dispatchApprovals: [...(row.dispatchApprovals || [])] }))
    },
    // Cross-owner listing for the hosted restart sweep only; never exposed
    // through a route (routes stay keyed by the verified JWT owner).
    async listActiveAgentCallPractices() {
      return db.agentCalls.filter(row => row.state === 'active')
        .map(row => ({ ...row, dispatchApprovals: [...(row.dispatchApprovals || [])] }))
    },
    async claimAgentCallEnd(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      if (!row || row.ownerId !== String(input.ownerId) || row.state !== 'active'
        || row.callId !== input.callId) return false
      row.state = 'ending'; row.updatedAt = now()
      await persist()
      return true
    },
    async recordAgentCallProviderEnd(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      if (!row || row.ownerId !== String(input.ownerId) || row.state !== 'ending'
        || row.callId !== input.callId) return false
      row.state = 'ended'; row.updatedAt = now()
      await persist()
      return true
    },
    async markAgentCallReconciliation(input = {}) {
      const row = practiceOf(str(input.practiceId, { re: PRACTICE_RE }))
      if (!row || row.ownerId !== String(input.ownerId) || row.state === 'ended') return false
      if (input.callId !== undefined && CALL_RE.test(input.callId || '')) row.callId = input.callId
      row.state = 'reconciliation'; row.updatedAt = now()
      await persist()
      return true
    },
    async authorizeAgentCallDispatch(input = {}) {
      const row = db.agentCalls.find(item => item.callId === input.callId)
      if (!row || row.ownerId !== String(input.ownerId) || row.state !== 'active') return false
      if (typeof input.operation !== 'string' || !/^[a-z.]{3,40}$/.test(input.operation)) return false
      if (!Array.isArray(row.dispatchApprovals)) row.dispatchApprovals = []
      if (row.dispatchApprovals.length >= MAX_DISPATCH_APPROVALS) return false
      row.dispatchApprovals.push({
        operation: input.operation,
        speechChars: Number.isSafeInteger(input.speechChars) ? input.speechChars : null,
        at: now(),
      })
      row.updatedAt = now()
      await persist()
      return true
    },

    // Institutional org snapshots + submitted practice records
    async listInstitutionalOrgs() {
      return db.institutionalOrgs.map(row => structuredClone(row.state))
    },
    async putInstitutionalOrg(state) {
      const tenantId = str(state?.tenantId)
      const snapshot = structuredClone(state)
      const index = db.institutionalOrgs.findIndex(row => row.state?.tenantId === tenantId)
      const saved = { state: snapshot, updatedAt: now() }
      if (index >= 0) db.institutionalOrgs[index] = saved
      else db.institutionalOrgs.push(saved)
      await persist()
      return structuredClone(snapshot)
    },
    async putPracticeRecord(userId, record) {
      str(userId)
      const rehearsalId = str(record?.id, { re: /^rehearsal_[a-zA-Z0-9_-]{1,100}$/, max: 120 })
      const index = db.practiceRecords.findIndex(row => row.userId === String(userId) && row.rehearsalId === rehearsalId)
      const saved = { userId: String(userId), rehearsalId, record: structuredClone(record), updatedAt: now() }
      if (index >= 0) db.practiceRecords[index] = saved
      else db.practiceRecords.push(saved)
      await persist()
      return structuredClone(record)
    },
    async getPracticeRecord(userId, rehearsalId) {
      str(userId); str(rehearsalId, { re: /^rehearsal_[a-zA-Z0-9_-]{1,100}$/, max: 120 })
      const row = db.practiceRecords.find(item => item.userId === String(userId) && item.rehearsalId === rehearsalId)
      return row ? { ownerId: row.userId, record: structuredClone(row.record) } : null
    },

    // Per-account connector credentials (ciphertext only; see reactiveResume.js)
    async getAccountConnector(userId, provider) {
      str(userId); str(provider, { max: 60 })
      const row = db.connectors.find(item => item.userId === String(userId) && item.provider === provider)
      return row ? { ...row } : null
    },
    async putAccountConnector(input = {}) {
      const userId = str(input.userId); const provider = str(input.provider, { max: 60 })
      if (typeof input.encryptedKey !== 'string' || !input.encryptedKey || input.encryptedKey.length > 4096) {
        throw new Error('Invalid connector credential.')
      }
      if (typeof input.origin !== 'string' || input.origin.length > 300) throw new Error('Invalid connector origin.')
      const saved = {
        userId, provider, origin: input.origin, encryptedKey: input.encryptedKey,
        connectedAt: input.connectedAt || new Date(now()).toISOString(),
      }
      const index = db.connectors.findIndex(row => row.userId === userId && row.provider === provider)
      if (index >= 0) db.connectors[index] = saved
      else db.connectors.push(saved)
      await persist()
      return { ...saved }
    },
    async deleteAccountConnector(userId, provider) {
      const before = db.connectors.length
      db.connectors = db.connectors.filter(row => !(row.userId === String(userId) && row.provider === provider))
      if (db.connectors.length === before) return false
      await persist()
      return true
    },

    async purgeUser(userId) {
      str(userId)
      const id = String(userId)
      db.entitlements = db.entitlements.filter(row => row.userId !== id)
      db.reservations = db.reservations.filter(row => row.userId !== id)
      db.agentCalls = db.agentCalls.filter(row => row.ownerId !== id)
      db.practiceRecords = db.practiceRecords.filter(row => row.userId !== id)
      db.connectors = db.connectors.filter(row => row.userId !== id)
      for (const org of db.institutionalOrgs) {
        const state = org.state
        if (!state) continue
        if (Array.isArray(state.adminIds)) state.adminIds = state.adminIds.filter(admin => admin !== id)
        for (const cohort of state.cohorts || []) {
          if (Array.isArray(cohort.enrollments)) {
            cohort.enrollments = cohort.enrollments.filter(row => row.accountId !== id)
          }
        }
      }
      await persist()
      return true
    },
  }

  const mutators = [
    'upsertPartnerEntitlement', 'reservePartnerSpend', 'dispatchPartnerSpend',
    'settlePartnerSpend', 'markPartnerSpendUncertain',
    'reserveAgentCallPractice', 'markAgentCallDispatched', 'releaseAgentCallUndispatched',
    'recordAgentCallProviderCall', 'claimAgentCallEnd', 'recordAgentCallProviderEnd',
    'markAgentCallReconciliation', 'authorizeAgentCallDispatch',
    'putInstitutionalOrg', 'putPracticeRecord', 'putAccountConnector',
    'deleteAccountConnector', 'purgeUser',
  ]
  for (const method of mutators) {
    const operation = backend[method]
    backend[method] = (...args) => mutate(() => operation(...args))
  }
  return backend
}

// ── Mongo backend ────────────────────────────────────────────────────────────
export async function createPartnerStoreMongo() {
  const mongoose = (await import('mongoose')).default

  const entitlementSchema = new mongoose.Schema({
    provider: { type: String, required: true }, userId: { type: String, required: true, index: true },
    rightsApproved: { type: Boolean, default: false }, authorized: { type: Boolean, default: false },
    maxUnits: { type: Number, default: null }, budgetUnits: { type: Number, default: null },
  }, { timestamps: true })
  entitlementSchema.index({ provider: 1, userId: 1 }, { unique: true })

  // Atomic lifetime-budget counter: reserve increments it in the same
  // conditional update that checks the cap, so concurrent processes cannot
  // both pass a read-then-create check and overshoot the budget.
  const budgetCounterSchema = new mongoose.Schema({
    provider: { type: String, required: true }, userId: { type: String, required: true },
    committedUnits: { type: Number, required: true, default: 0 },
  }, { timestamps: true })
  budgetCounterSchema.index({ provider: 1, userId: 1 }, { unique: true })

  const reservationSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true }, provider: { type: String, required: true },
    operation: { type: String, required: true }, units: { type: Number, required: true },
    state: { type: String, enum: ['reserved', 'dispatched', 'settled', 'uncertain'], required: true },
    settledUnits: { type: Number, default: null }, observedUnits: { type: Number, default: null },
  }, { timestamps: true })

  const dispatchApprovalSchema = new mongoose.Schema({
    operation: { type: String, required: true }, speechChars: { type: Number, default: null },
    at: { type: Number, required: true },
  }, { _id: false })
  const agentCallSchema = new mongoose.Schema({
    practiceId: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true, index: true },
    state: { type: String, enum: ['reserved', 'dispatching', 'active', 'ending', 'ended', 'reconciliation'], required: true },
    callId: { type: String, default: null }, maxDurationMs: { type: Number, default: 900_000 },
    dispatchApprovals: { type: [dispatchApprovalSchema], default: [] },
  }, { timestamps: true })
  agentCallSchema.index({ ownerId: 1, state: 1 })
  // One-active-practice-per-owner mutex: a unique slot document claimed in
  // reserveAgentCallPractice makes the cap atomic across processes (a
  // check-then-create on the practice collection alone would race).
  const agentCallSlotSchema = new mongoose.Schema({
    ownerId: { type: String, required: true, unique: true },
    practiceId: { type: String, required: true },
  }, { timestamps: true })

  const orgSchema = new mongoose.Schema({}, { strict: false, timestamps: true })
  const practiceRecordSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true },
    rehearsalId: { type: String, required: true },
    record: { type: mongoose.Schema.Types.Mixed, required: true },
  }, { timestamps: true })
  practiceRecordSchema.index({ userId: 1, rehearsalId: 1 }, { unique: true })

  const connectorSchema = new mongoose.Schema({
    userId: { type: String, required: true }, provider: { type: String, required: true },
    origin: { type: String, required: true }, encryptedKey: { type: String, required: true },
    connectedAt: { type: String, required: true },
  }, { timestamps: true })
  connectorSchema.index({ userId: 1, provider: 1 }, { unique: true })

  const Entitlement = mongoose.models.PartnerEntitlement || mongoose.model('PartnerEntitlement', entitlementSchema)
  const BudgetCounter = mongoose.models.PartnerBudgetCounter || mongoose.model('PartnerBudgetCounter', budgetCounterSchema)
  const Reservation = mongoose.models.PartnerReservation || mongoose.model('PartnerReservation', reservationSchema)
  const AgentCall = mongoose.models.PartnerAgentCall || mongoose.model('PartnerAgentCall', agentCallSchema)
  const AgentCallSlot = mongoose.models.PartnerAgentCallSlot || mongoose.model('PartnerAgentCallSlot', agentCallSlotSchema)
  const Org = mongoose.models.PartnerInstitutionalOrg || mongoose.model('PartnerInstitutionalOrg', orgSchema, 'partner_institutional_orgs')
  const PracticeRecord = mongoose.models.PartnerPracticeRecord || mongoose.model('PartnerPracticeRecord', practiceRecordSchema)
  const Connector = mongoose.models.PartnerAccountConnector || mongoose.model('PartnerAccountConnector', connectorSchema)

  const lean = doc => doc ? (typeof doc.toObject === 'function' ? doc.toObject() : doc) : null
  // Adjust a budget counter by delta (negative = release). Decrements floor
  // at zero so legacy reservations predating the counter cannot drive it
  // negative and over-admit later reserves.
  async function bumpBudgetCounter(Model, provider, userId, delta) {
    if (!delta) return
    try {
      await Model.updateOne({ provider, userId }, { $setOnInsert: { committedUnits: 0 } }, { upsert: true })
    } catch (error) { if (error?.code !== 11000) throw error }
    if (delta > 0) {
      await Model.updateOne({ provider, userId }, { $inc: { committedUnits: delta } })
      return
    }
    const released = await Model.updateOne(
      { provider, userId, committedUnits: { $gte: -delta } },
      { $inc: { committedUnits: delta } },
    )
    if (!released.modifiedCount) {
      await Model.updateOne(
        { provider, userId, committedUnits: { $lt: -delta } },
        { $set: { committedUnits: 0 } },
      )
    }
  }
  const spendFilter = input => ({
    _id: str(input.reservationId, { max: 100 }), userId: String(input.userId),
    provider: input.provider, operation: input.operation,
  })

  return {
    async init() {},
    async isReady() { return mongoose.connection.readyState === 1 },
    async close() {},

    async upsertPartnerEntitlement(input) {
      const grant = normalizeEntitlement(input)
      const saved = await Entitlement.findOneAndUpdate(
        { provider: grant.provider, userId: grant.userId },
        { $set: grant }, { upsert: true, returnDocument: 'after' },
      )
      return lean(saved)
    },
    async getPartnerEntitlement(provider, userId) {
      str(provider); str(userId)
      return lean(await Entitlement.findOne({ provider, userId: String(userId) }).lean())
    },
    async reservePartnerSpend(input = {}) {
      const userId = str(input.userId); const provider = str(input.provider, { max: 40 })
      const operation = str(input.operation, { max: 40 }); const wanted = units(input.units)
      if (provider !== 'sproutsdata') return null
      const grant = lean(await Entitlement.findOne({ provider, userId }).lean())
      if (!entitlementAllows(grant, wanted)) return null
      const hasBudget = Number.isSafeInteger(grant.budgetUnits)
      if (hasBudget) {
        // Ensure the counter exists, then claim budget in one conditional
        // update. A pre-existing ledger without a counter seeds it from
        // reservation history exactly once (committedUnits 0 → spent+wanted);
        // the conditional increment still serializes concurrent claims.
        try {
          await BudgetCounter.updateOne(
            { provider, userId },
            { $setOnInsert: { committedUnits: 0 } }, { upsert: true },
          )
        } catch (error) { if (error?.code !== 11000) throw error }
        const claimed = await BudgetCounter.findOneAndUpdate(
          { provider, userId, committedUnits: { $lte: grant.budgetUnits - wanted } },
          { $inc: { committedUnits: wanted } }, { returnDocument: 'after' },
        )
        if (!claimed) {
          const counter = lean(await BudgetCounter.findOne({ provider, userId }).lean())
          if (Number(counter?.committedUnits) !== 0) return null
          const rows = await Reservation.find({ userId, provider })
            .select('state units settledUnits observedUnits').lean()
          const spent = rows.reduce((sum, row) => sum + committedUnits(row), 0)
          if (spent + wanted > grant.budgetUnits) return null
          const seeded = await BudgetCounter.findOneAndUpdate(
            { provider, userId, committedUnits: 0 },
            { $set: { committedUnits: spent + wanted } }, { returnDocument: 'after' },
          )
          if (!seeded) return null
        }
      }
      try {
        const row = await Reservation.create({
          userId, provider, operation, units: wanted, state: 'reserved',
        })
        return String(row._id)
      } catch (error) {
        if (hasBudget) await bumpBudgetCounter(BudgetCounter, provider, userId, -wanted)
        throw error
      }
    },
    async dispatchPartnerSpend(input = {}) {
      const updated = await Reservation.findOneAndUpdate(
        { ...spendFilter(input), state: 'reserved' },
        { $set: { state: 'dispatched' } }, { returnDocument: 'after' },
      )
      return !!updated
    },
    async settlePartnerSpend(input = {}) {
      const settled = units(input.units)
      const updated = await Reservation.findOneAndUpdate(
        { ...spendFilter(input), state: { $in: ['reserved', 'dispatched'] } },
        { $set: { state: 'settled', settledUnits: settled } }, { returnDocument: 'after' },
      )
      if (updated) {
        // Release the unspent part of the quote claim (actual < quoted).
        const granted = Number(updated.units || 0)
        if (settled < granted) {
          await bumpBudgetCounter(BudgetCounter, String(updated.provider), String(updated.userId), settled - granted)
        }
        return true
      }
      const current = lean(await Reservation.findOne(spendFilter(input)).lean())
      return current?.state === 'settled' && Number(current.settledUnits) === settled
    },
    async markPartnerSpendUncertain(input = {}) {
      const filter = spendFilter(input)
      const observed = input.observedUnits !== undefined ? units(input.observedUnits) : undefined
      const updated = await Reservation.findOneAndUpdate(
        { ...filter, state: { $in: ['reserved', 'dispatched'] } },
        { $set: {
          state: 'uncertain',
          ...(observed !== undefined ? { observedUnits: observed } : {}),
        } }, { returnDocument: 'after' },
      )
      if (updated) {
        // Provider-reported charge above the quote commits the excess too.
        const granted = Number(updated.units || 0)
        if (observed !== undefined && observed > granted) {
          await bumpBudgetCounter(BudgetCounter, String(updated.provider), String(updated.userId), observed - granted)
        }
        return true
      }
      const current = lean(await Reservation.findOne(filter).lean())
      return current?.state === 'uncertain'
    },
    async getPartnerSpend(reservationId) {
      const row = lean(await Reservation.findById(str(reservationId, { max: 100 })).lean().catch(() => null))
      return row ? { ...row, id: String(row._id) } : null
    },

    async reserveAgentCallPractice(input = {}) {
      const ownerId = str(input.ownerId); const practiceId = str(input.practiceId, { re: PRACTICE_RE })
      // Claim the per-owner slot first (unique index = the atomic mutex).
      // A slot whose practice row is missing is an orphan from a crash
      // between the two writes; reclaim it once and retry.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await AgentCallSlot.create({ ownerId, practiceId })
          break
        } catch (error) {
          if (error?.code !== 11000) throw error
          if (attempt === 1) return false
          const slot = lean(await AgentCallSlot.findOne({ ownerId }).lean())
          const practice = slot
            ? lean(await AgentCall.findOne({ practiceId: slot.practiceId }).lean())
            : null
          if (practice) return false
          await AgentCallSlot.deleteOne({ ownerId, practiceId: slot?.practiceId })
        }
      }
      try {
        await AgentCall.create({
          ownerId, practiceId, state: 'reserved', maxDurationMs: Number(input.maxDurationMs) || 900_000,
        })
        return true
      } catch (error) {
        await AgentCallSlot.deleteOne({ ownerId, practiceId }).catch(() => {})
        if (error?.code === 11000) return false
        throw error
      }
    },
    async markAgentCallDispatched(input = {}) {
      const updated = await AgentCall.findOneAndUpdate(
        { practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId), state: 'reserved' },
        { $set: { state: 'dispatching' } }, { returnDocument: 'after' },
      )
      return !!updated
    },
    async releaseAgentCallUndispatched(input = {}) {
      const result = await AgentCall.deleteOne({
        practiceId: input.practiceId, ownerId: String(input.ownerId), state: 'reserved',
      })
      if (result.deletedCount === 1) {
        await AgentCallSlot.deleteOne({ ownerId: String(input.ownerId), practiceId: input.practiceId })
      }
      return result.deletedCount === 1
    },
    async recordAgentCallProviderCall(input = {}) {
      const callId = str(input.callId, { re: CALL_RE, max: 120 })
      const updated = await AgentCall.findOneAndUpdate(
        { practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId), state: 'dispatching' },
        { $set: { state: 'active', callId } }, { returnDocument: 'after' },
      )
      return !!updated
    },
    async getAgentCallPractice(input = {}) {
      const row = lean(await AgentCall.findOne({
        practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId),
      }).lean())
      return row
    },
    async listAgentCallPractices(ownerId) {
      str(ownerId)
      const rows = await AgentCall.find({ ownerId: String(ownerId) }).sort({ createdAt: -1 }).lean()
      return rows.map(row => ({ ...row }))
    },
    async listActiveAgentCallPractices() {
      const rows = await AgentCall.find({ state: 'active' }).sort({ createdAt: -1 }).lean()
      return rows.map(row => ({ ...row }))
    },
    async claimAgentCallEnd(input = {}) {
      const updated = await AgentCall.findOneAndUpdate(
        { practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId), state: 'active', callId: input.callId },
        { $set: { state: 'ending' } }, { returnDocument: 'after' },
      )
      return !!updated
    },
    async recordAgentCallProviderEnd(input = {}) {
      const updated = await AgentCall.findOneAndUpdate(
        { practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId), state: 'ending', callId: input.callId },
        { $set: { state: 'ended' } }, { returnDocument: 'after' },
      )
      if (updated) {
        await AgentCallSlot.deleteOne({ ownerId: String(input.ownerId), practiceId: input.practiceId })
      }
      return !!updated
    },
    async markAgentCallReconciliation(input = {}) {
      const patch = { state: 'reconciliation' }
      if (input.callId !== undefined && CALL_RE.test(input.callId || '')) patch.callId = input.callId
      const updated = await AgentCall.findOneAndUpdate(
        { practiceId: str(input.practiceId, { re: PRACTICE_RE }), ownerId: String(input.ownerId), state: { $ne: 'ended' } },
        { $set: patch }, { returnDocument: 'after' },
      )
      return !!updated
    },
    async authorizeAgentCallDispatch(input = {}) {
      if (typeof input.operation !== 'string' || !/^[a-z.]{3,40}$/.test(input.operation)) return false
      const updated = await AgentCall.findOneAndUpdate(
        { callId: input.callId, ownerId: String(input.ownerId), state: 'active', 'dispatchApprovals.499': { $exists: false } },
        { $push: { dispatchApprovals: {
          operation: input.operation,
          speechChars: Number.isSafeInteger(input.speechChars) ? input.speechChars : null,
          at: now(),
        } } }, { returnDocument: 'after' },
      )
      return !!updated
    },

    async listInstitutionalOrgs() {
      const rows = await Org.find({}).lean()
      return rows.map(row => row.state).filter(Boolean)
    },
    async putInstitutionalOrg(state) {
      const tenantId = str(state?.tenantId)
      await Org.updateOne({ _id: tenantId }, { $set: { state: structuredClone(state) } }, { upsert: true })
      return structuredClone(state)
    },
    async putPracticeRecord(userId, record) {
      str(userId)
      const rehearsalId = str(record?.id, { re: /^rehearsal_[a-zA-Z0-9_-]{1,100}$/, max: 120 })
      await PracticeRecord.findOneAndUpdate(
        { userId: String(userId), rehearsalId },
        { $set: { record: structuredClone(record) } }, { upsert: true, returnDocument: 'after' },
      )
      return structuredClone(record)
    },
    async getPracticeRecord(userId, rehearsalId) {
      str(userId); str(rehearsalId, { re: /^rehearsal_[a-zA-Z0-9_-]{1,100}$/, max: 120 })
      const row = lean(await PracticeRecord.findOne({ userId: String(userId), rehearsalId }).lean())
      return row ? { ownerId: row.userId, record: row.record } : null
    },

    async getAccountConnector(userId, provider) {
      str(userId); str(provider, { max: 60 })
      return lean(await Connector.findOne({ userId: String(userId), provider }).lean())
    },
    async putAccountConnector(input = {}) {
      const userId = str(input.userId); const provider = str(input.provider, { max: 60 })
      if (typeof input.encryptedKey !== 'string' || !input.encryptedKey || input.encryptedKey.length > 4096) {
        throw new Error('Invalid connector credential.')
      }
      if (typeof input.origin !== 'string' || input.origin.length > 300) throw new Error('Invalid connector origin.')
      const saved = await Connector.findOneAndUpdate(
        { userId, provider },
        { $set: {
          origin: input.origin, encryptedKey: input.encryptedKey,
          connectedAt: input.connectedAt || new Date().toISOString(),
        } }, { upsert: true, returnDocument: 'after' },
      )
      return lean(saved)
    },
    async deleteAccountConnector(userId, provider) {
      const result = await Connector.deleteOne({ userId: String(userId), provider })
      return result.deletedCount === 1
    },

    async purgeUser(userId) {
      str(userId)
      const id = String(userId)
      await Promise.all([
        Entitlement.deleteMany({ userId: id }),
        BudgetCounter.deleteMany({ userId: id }),
        Reservation.deleteMany({ userId: id }),
        AgentCall.deleteMany({ ownerId: id }),
        AgentCallSlot.deleteMany({ ownerId: id }),
        PracticeRecord.deleteMany({ userId: id }),
        Connector.deleteMany({ userId: id }),
      ])
      // Org snapshots are tenant documents: strip this account's enrollments
      // and admin roles in place so other members' state is untouched.
      const orgs = await Org.find({}).lean()
      for (const org of orgs) {
        const state = org.state
        if (!state) continue
        let changed = false
        if (Array.isArray(state.adminIds) && state.adminIds.includes(id)) {
          state.adminIds = state.adminIds.filter(admin => admin !== id)
          changed = true
        }
        for (const cohort of state.cohorts || []) {
          if (Array.isArray(cohort.enrollments)) {
            const next = cohort.enrollments.filter(row => row.accountId !== id)
            if (next.length !== cohort.enrollments.length) { cohort.enrollments = next; changed = true }
          }
        }
        if (changed) await Org.updateOne({ _id: org._id }, { $set: { state } })
      }
      return true
    },
  }
}

// ── Singleton wiring ─────────────────────────────────────────────────────────
let singleton = null
let singletonMode = null

export async function initPartnerStore() {
  if (singleton) return singleton
  const mongo = Boolean(String(process.env.MONGO_URI || '').trim())
  singleton = mongo ? await createPartnerStoreMongo() : createPartnerStoreFile()
  singletonMode = mongo ? 'mongo' : 'file'
  await singleton.init()
  return singleton
}

export function partnerStore() {
  if (!singleton) throw new Error('partner store not initialized — call initPartnerStore() first')
  return singleton
}

export function partnerStoreReady() { return Boolean(singleton) }
export function partnerStoreMode() { return singletonMode }
export async function closePartnerStore() {
  if (singleton?.close) await singleton.close()
  singleton = null
  singletonMode = null
}
// Test seam: inject a backend (usually a temp-dir file store) without env.
export function setPartnerStoreForTests(backend) {
  singleton = backend
  singletonMode = backend ? 'file' : null
}
