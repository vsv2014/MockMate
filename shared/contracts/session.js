// Canonical synced-session rules. Platform adapters preserve their existing
// result shapes while owning no second copy of these limits or validation rules.

export const SESSION_MODES = Object.freeze(['live', 'solo', 'mock', 'coding'])
export const SESSION_SOURCES = Object.freeze(['desktop', 'mobile', 'web'])
export const RESPONSE_STYLES = Object.freeze(['concise', 'balanced', 'detailed'])
export const TRANSCRIPT_ROLES = Object.freeze(['interviewer', 'candidate', 'assistant'])
export const TRANSCRIPT_KINDS = Object.freeze(['question', 'followup', 'answer'])
/** Interviewer follow-up pressure. Shared so desktop and mobile offer the same control. */
export const FOLLOW_UP_DEPTHS = Object.freeze(['light', 'normal', 'deep'])
/** Interview formats the interviewer can run. */
export const INTERVIEW_TYPES = Object.freeze(['behavioral', 'technical', 'coding', 'system-design', 'mixed'])

export const SESSION_LIMITS = Object.freeze({
  title: 160,
  company: 160,
  role: 160,
  objective: 1000,
  customInstructions: 8000,
  notes: 8000,
  selectedDocumentIds: 50,
  transcriptTurns: 200,
  transcriptText: 8000,
  transcriptAnswer: 12000,
  scoreJson: 32_000,
  resume: 40_000,
  jobDescription: 40_000,
})
export const PLAYBOOK_LIMIT = SESSION_LIMITS.customInstructions

const clean = value => typeof value === 'string' ? value.trim() : ''
const includes = (values, value) => values.includes(value)

export function normalizeSelectedDocumentIds(input) {
  return [...new Set((Array.isArray(input) ? input : [])
    .map(clean).filter(Boolean).slice(0, SESSION_LIMITS.selectedDocumentIds))]
}

export function normalizeTranscript(input) {
  if (!Array.isArray(input)) return []
  return input.slice(0, SESSION_LIMITS.transcriptTurns).flatMap(turn => {
    if (!TRANSCRIPT_ROLES.includes(turn?.role)) return []
    const normalized = {
      role: turn.role,
      text: clean(turn?.text).slice(0, SESSION_LIMITS.transcriptText),
      answer: clean(turn?.answer).slice(0, SESSION_LIMITS.transcriptAnswer) || undefined,
      isQuestion: typeof turn?.isQuestion === 'boolean' ? turn.isQuestion : undefined,
      kind: TRANSCRIPT_KINDS.includes(turn?.kind) ? turn.kind : undefined,
      ts: Number.isFinite(turn?.ts) ? turn.ts : undefined,
    }
    return normalized.text || normalized.answer ? [normalized] : []
  })
}

/** Mobile's editable draft shape. Invalid/missing modes default to Mock. */
export function normalizeSessionDraft(input = {}) {
  const mode = includes(SESSION_MODES, input?.mode) ? input.mode : 'mock'
  const yearsExp = input?.yearsExp
  return {
    mode,
    company: clean(input?.company).slice(0, SESSION_LIMITS.company),
    role: clean(input?.role).slice(0, SESSION_LIMITS.role),
    objective: clean(input?.objective).slice(0, SESSION_LIMITS.objective),
    customInstructions: clean(input?.customInstructions).slice(0, PLAYBOOK_LIMIT),
    responseStyle: includes(RESPONSE_STYLES, input?.responseStyle) ? input.responseStyle : 'concise',
    selectedDocumentIds: normalizeSelectedDocumentIds(input?.selectedDocumentIds),
    // Interviewer shaping. These are advisory: an invalid value falls back to
    // the documented default rather than failing the draft.
    interviewType: includes(INTERVIEW_TYPES, input?.interviewType) ? input.interviewType : '',
    voiceStyle: clean(input?.voiceStyle).slice(0, 120),
    followupDepth: includes(FOLLOW_UP_DEPTHS, input?.followupDepth) ? input.followupDepth : 'normal',
    relentless: input?.relentless === true,
    difficulty: clean(input?.difficulty).slice(0, 40),
    yearsExp: yearsExp === undefined || yearsExp === null ? '' : clean(String(yearsExp)).slice(0, 40),
    resume: clean(input?.resume).slice(0, SESSION_LIMITS.resume),
    jobDescription: clean(input?.jobDescription).slice(0, SESSION_LIMITS.jobDescription),
  }
}

/** Hosted persistence shape. An invalid/missing mode remains invalid. */
export function normalizeSessionPayload(input = {}) {
  const mode = includes(SESSION_MODES, input?.mode) ? input.mode : ''
  const score = input?.score && typeof input.score === 'object' && !Array.isArray(input.score) ? input.score : null
  return {
    mode,
    title: clean(input?.title).slice(0, SESSION_LIMITS.title),
    company: clean(input?.company).slice(0, SESSION_LIMITS.company),
    role: clean(input?.role).slice(0, SESSION_LIMITS.role),
    objective: clean(input?.objective).slice(0, SESSION_LIMITS.objective),
    customInstructions: clean(input?.customInstructions).slice(0, SESSION_LIMITS.customInstructions),
    responseStyle: includes(RESPONSE_STYLES, input?.responseStyle) ? input.responseStyle : 'concise',
    selectedDocumentIds: normalizeSelectedDocumentIds(input?.selectedDocumentIds),
    source: includes(SESSION_SOURCES, input?.source) ? input.source : 'desktop',
    transcript: normalizeTranscript(input?.transcript),
    notes: clean(input?.notes).slice(0, SESSION_LIMITS.notes),
    score,
  }
}

function scoreExceeded(value) {
  if (!value.score) return false
  try { return JSON.stringify(value.score).length > SESSION_LIMITS.scoreJson }
  catch { return true }
}

function validationFor(value) {
  const errors = {}
  if (!value.mode) errors.mode = 'Choose a supported session mode.'
  // Solo can start with an objective alone; every assisted/mock mode needs a role.
  if (value.mode && value.mode !== 'solo' && !value.role) {
    errors.role = 'Add the role you are preparing for.'
  }
  if (value.mode === 'live' && !value.company) {
    errors.company = 'Add a company for a live session.'
  }
  if (scoreExceeded(value)) errors.score = 'Session score data is too large.'
  const field = ['mode', 'role', 'company', 'score'].find(key => errors[key]) || ''
  return { error: field ? errors[field] : '', field, errors, valid: !field }
}

/**
 * Additive mobile result: existing draft/errors/valid consumers keep working;
 * error/field/value make the same contract usable by hosted adapters.
 */
export function validateSessionDraft(input = {}) {
  const draft = normalizeSessionDraft(input)
  return { draft, value: draft, ...validationFor(draft) }
}

/** Hosted result retains value/error and adds field/errors/valid. */
export function validateSessionPayload(input = {}) {
  const value = normalizeSessionPayload(input)
  return { value, ...validationFor(value) }
}

export function isGuidedPracticeMode(mode) {
  return mode === 'mock' || mode === 'solo'
}

export function sessionTitle(input = {}) {
  const company = clean(input?.company)
  const role = clean(input?.role)
  const rawMode = clean(input?.mode) || 'mock'
  if (company && role) return `${company} · ${role}`
  if (role || company) return role || company
  return `${rawMode[0]?.toUpperCase() || 'M'}${rawMode.slice(1)} practice`
}
