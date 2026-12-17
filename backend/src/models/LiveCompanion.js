import mongoose from 'mongoose'

const hintSchema = new mongoose.Schema({
  opener: { type: String, default: '', maxlength: 1200 },
  keyPoints: { type: [String], default: [], validate: value => Array.isArray(value) && value.length <= 8 },
  watchOut: { type: String, default: '', maxlength: 600 },
  fullAnswer: { type: String, default: '', maxlength: 8000 },
  confidence: { type: String, default: '' },
  incomplete: { type: Boolean, default: false },
}, { _id: false })

const snapshotSchema = new mongoose.Schema({
  questionId: { type: String, default: '', maxlength: 120 },
  question: { type: String, required: true, maxlength: 2000 },
  status: { type: String, enum: ['waiting', 'thinking', 'ready', 'failed'], required: true },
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
liveCompanionSchema.index({ owner: 1, createdAt: -1 })

export const LiveCompanion = mongoose.models.LiveCompanion || mongoose.model('LiveCompanion', liveCompanionSchema)
