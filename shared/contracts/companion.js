// Canonical phone-companion allowlist and pairing-code rules. No audio,
// transcript history, profile, resume, screen capture, or recording media belongs
// in this contract.

export const COMPANION_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const COMPANION_ID_PREFIX = 'mockmate.phone-companion.id'
export const COMPANION_LIMITS = Object.freeze({
  questionId: 120,
  question: 2000,
  opener: 1200,
  keyPoint: 500,
  keyPoints: 8,
  watchOut: 600,
  fullAnswer: 8000,
  confidence: 80,
})
export const COMPANION_STATUSES = Object.freeze(['waiting', 'thinking', 'ready', 'failed'])

const OBJECT_ID = /^[a-f\d]{24}$/i
const COMPANION_CODE = new RegExp(`^[${COMPANION_CODE_ALPHABET}]{12}$`)
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : ''

export function normalizeCompanionCode(value = '') {
  return String(value || '').trim().toUpperCase().replace(/[\s-]/g, '')
}

export function isValidCompanionCode(value = '') {
  return COMPANION_CODE.test(normalizeCompanionCode(value))
}

export function formatCompanionCode(value = '', { validate = false } = {}) {
  const normalized = String(value || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const code = validate ? normalizeCompanionCode(value) : normalized
  if (validate && !isValidCompanionCode(code)) return ''
  return code.match(/.{1,4}/g)?.join('-') || ''
}

export function isValidCompanionId(value) {
  return OBJECT_ID.test(String(value || '').trim())
}

export function companionStorageKey(ownerId) {
  const owner = String(ownerId || '').trim()
  if (!owner || owner.length > 160 || /[\u0000-\u001f]/.test(owner)) {
    throw new Error('A valid account is required to store a phone companion.')
  }
  return `${COMPANION_ID_PREFIX}.${encodeURIComponent(owner)}`
}

export function normalizeCompanionHint(source, { answer = '', allowSampleAnswer = true } = {}) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null
  const keyPoints = Array.isArray(source.keyPoints)
    ? source.keyPoints.filter(value => typeof value === 'string')
      .map(value => text(value, COMPANION_LIMITS.keyPoint)).filter(Boolean)
      .slice(0, COMPANION_LIMITS.keyPoints)
    : []
  const candidate = {
    opener: text(source.opener, COMPANION_LIMITS.opener),
    keyPoints,
    watchOut: text(source.watchOut, COMPANION_LIMITS.watchOut),
    fullAnswer: text(answer || source.fullAnswer || (allowSampleAnswer ? source.sampleAnswer : ''), COMPANION_LIMITS.fullAnswer),
    confidence: text(source.confidence, COMPANION_LIMITS.confidence),
    incomplete: source.incomplete === true,
  }
  return candidate.opener || candidate.keyPoints.length || candidate.watchOut || candidate.fullAnswer
    ? candidate
    : null
}

/** Desktop publisher behavior: invalid status falls back to waiting. */
export function buildCompanionSnapshot({ question, questionId, status, hint, answer } = {}) {
  const cleanQuestion = text(question, COMPANION_LIMITS.question)
  if (!cleanQuestion) return null
  return {
    questionId: text(questionId, COMPANION_LIMITS.questionId),
    question: cleanQuestion,
    status: COMPANION_STATUSES.includes(status) ? status : 'waiting',
    hint: normalizeCompanionHint(hint, { answer }),
  }
}

/** Hosted ingress behavior: malformed required fields are rejected. */
export function sanitizeCompanionSnapshot(body = {}, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Snapshot must be an object.' }
  const question = text(body.question, COMPANION_LIMITS.question)
  const status = String(body.status || '')
  if (!question) return { error: 'A current question is required.' }
  if (!COMPANION_STATUSES.includes(status)) return { error: 'Snapshot status is invalid.' }
  const source = body.hint && typeof body.hint === 'object' && !Array.isArray(body.hint) ? body.hint : null
  // The hosted route historically accepts fullAnswer only from hint, not a
  // top-level answer. Keep that ingress shape while sharing field allowlists.
  const hint = normalizeCompanionHint(source, { allowSampleAnswer: false })
  return {
    value: {
      questionId: text(body.questionId, COMPANION_LIMITS.questionId),
      question,
      status,
      hint,
      updatedAt: now,
    },
  }
}

/** Bound untrusted snapshots received by a native client before rendering. */
export function normalizeReceivedCompanionSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const question = text(value.question, COMPANION_LIMITS.question)
  if (!question || !COMPANION_STATUSES.includes(value.status)) return null
  return {
    questionId: text(value.questionId, COMPANION_LIMITS.questionId),
    question,
    status: value.status,
    hint: normalizeCompanionHint(value.hint, { allowSampleAnswer: false }),
    updatedAt: value.updatedAt instanceof Date ? value.updatedAt.toISOString() : text(value.updatedAt, 80),
  }
}
