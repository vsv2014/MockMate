import mongoose from 'mongoose'
import {
  RESPONSE_STYLES,
  SESSION_LIMITS,
  SESSION_MODES,
  SESSION_SOURCES,
  TRANSCRIPT_KINDS,
  TRANSCRIPT_ROLES,
} from '../../../shared/contracts/session.js'

const transcriptTurnSchema = new mongoose.Schema({
  role: { type: String, enum: TRANSCRIPT_ROLES, required: true },
  text: { type: String, default: '', maxlength: SESSION_LIMITS.transcriptText },
  answer: { type: String, default: '', maxlength: SESSION_LIMITS.transcriptAnswer },
  isQuestion: { type: Boolean },
  kind: { type: String, enum: TRANSCRIPT_KINDS },
  ts: { type: Number },
}, { _id: false })

export const MAX_HOSTED_SESSIONS = 500

const sessionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  mode: { type: String, enum: SESSION_MODES, default: 'live' },
  title: { type: String, default: '', trim: true, maxlength: SESSION_LIMITS.title },
  company: { type: String, default: '', trim: true, maxlength: SESSION_LIMITS.company },
  role: { type: String, default: '', trim: true, maxlength: SESSION_LIMITS.role },
  objective: { type: String, default: '', trim: true, maxlength: SESSION_LIMITS.objective },
  customInstructions: { type: String, default: '', trim: true, maxlength: SESSION_LIMITS.customInstructions },
  responseStyle: { type: String, enum: RESPONSE_STYLES, default: 'concise' },
  selectedDocumentIds: { type: [String], default: [], validate: v => Array.isArray(v) && v.length <= SESSION_LIMITS.selectedDocumentIds },
  source: { type: String, enum: SESSION_SOURCES, default: 'desktop' },
  transcript: { type: [transcriptTurnSchema], default: [], validate: v => Array.isArray(v) && v.length <= SESSION_LIMITS.transcriptTurns },
  notes: { type: String, default: '', maxlength: SESSION_LIMITS.notes },
  score: { type: mongoose.Schema.Types.Mixed, default: null },
  revision: { type: Number, default: 0, min: 0 },
  // Unique numeric slots make the hosted history cap atomic across replicas.
  // Legacy rows without a numeric slot count toward the same 500-row budget.
  slot: { type: Number, min: 0, max: MAX_HOSTED_SESSIONS - 1 },
}, { timestamps: true })

sessionSchema.index({ user: 1, createdAt: -1, _id: -1 })
sessionSchema.index({ user: 1, slot: 1 }, {
  unique: true,
  // Do not index legacy/missing/null slots as one shared unique value.
  partialFilterExpression: { slot: { $type: 'number' } },
})

export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema)
