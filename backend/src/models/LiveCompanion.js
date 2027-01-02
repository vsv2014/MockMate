import mongoose from 'mongoose'
import { COMPANION_LIMITS, COMPANION_STATUSES } from '../../../shared/contracts/companion.js'

const hintSchema = new mongoose.Schema({
  opener: { type: String, default: '', maxlength: COMPANION_LIMITS.opener },
  keyPoints: { type: [String], default: [], validate: value => Array.isArray(value) && value.length <= COMPANION_LIMITS.keyPoints },
  watchOut: { type: String, default: '', maxlength: COMPANION_LIMITS.watchOut },
  fullAnswer: { type: String, default: '', maxlength: COMPANION_LIMITS.fullAnswer },
  confidence: { type: String, default: '', maxlength: COMPANION_LIMITS.confidence },
  incomplete: { type: Boolean, default: false },
}, { _id: false })

const snapshotSchema = new mongoose.Schema({
  questionId: { type: String, default: '', maxlength: COMPANION_LIMITS.questionId },
  question: { type: String, required: true, maxlength: COMPANION_LIMITS.question },
  status: { type: String, enum: COMPANION_STATUSES, required: true },
  hint: { type: hintSchema, default: null },
  updatedAt: { type: Date, required: true },
}, { _id: false })

const liveCompanionSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // HMAC of a one-time, short-lived pairing code. Never return or log this field.
  codeHash: { type: String, select: false },
  codeExpiresAt: { type: Date },
  status: { type: String, enum: ['waiting', 'paired'], default: 'waiting', required: true },
  pairedAt: { type: Date, default: null },
  snapshotRevision: { type: Number, default: 0, min: 0 },
  // A single latest Q&A hint only; no audio, transcript history, profile, or screen data.
  snapshot: { type: snapshotSchema, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: true })

liveCompanionSchema.index({ codeHash: 1 }, { unique: true, sparse: true })
liveCompanionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
liveCompanionSchema.index({ owner: 1, createdAt: -1, _id: -1 })

export const LiveCompanion = mongoose.models.LiveCompanion || mongoose.model('LiveCompanion', liveCompanionSchema)
