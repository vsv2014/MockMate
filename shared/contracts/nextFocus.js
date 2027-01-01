// Canonical "next focus" contract — the interviewer-turn request shape.
//
// Desktop (src/Solo.jsx), Duo (src/Duo.jsx), Live (src/LiveCompanion.jsx) and
// mobile (mobile/src/components/InterviewSession.tsx) all ask the backend for the
// next interviewer turn. Each platform used to assemble that request itself,
// which let the platforms drift: mobile sent only `focus: draft.objective` while
// desktop sent a rich focus string plus follow-up depth, challenge mode,
// interview type and voice style. The interviewer therefore behaved differently
// on the same account.
//
// This module owns the canonical shape. Platform code builds a `NextFocusInput`
// and calls `buildNextFocus`; the result is the exact `config` object sent to
// `/api/interview`. No platform keeps a second copy of the fields or their
// defaults.

/** Follow-up pressure. Mirrors the desktop Solo control. */
export const FOLLOW_UP_DEPTHS = Object.freeze(['light', 'normal', 'deep'])
export const FOLLOW_UP_DEPTH_DEFAULT = 'normal'

/** Interview formats the interviewer can run. */
export const INTERVIEW_TYPES = Object.freeze([
  'behavioral',
  'technical',
  'coding',
  'system-design',
  'mixed',
])

/** Interviewer tone. Free-form is allowed so a platform can pass its own. */
export const DEFAULT_VOICE_STYLE = 'professional'

/** Hard ceiling on the focus string so it cannot blow up the prompt. */
export const MAX_FOCUS_LENGTH = 600
/** Ceiling on a single focus segment. */
export const MAX_SEGMENT_LENGTH = 200

const clean = value => (typeof value === 'string' ? value.trim() : '')
const clamp = (value, max) => clean(value).slice(0, max)

/**
 * @typedef {object} NextFocusInput
 * @property {string} [targetRole]
 * @property {string} [targetCompany]
 * @property {string} [objective]        Candidate's requested focus for the session.
 * @property {string} [interviewType]    One of INTERVIEW_TYPES.
 * @property {string} [voiceStyle]       Interviewer tone.
 * @property {string|number} [yearsExp]  Seniority hint.
 * @property {boolean} [hasResume]
 * @property {boolean} [hasJobDescription]
 * @property {string} [followupDepth]
 * @property {boolean} [relentless]      Challenge mode.
 * @property {string} [difficulty]
 * @property {string} [domainLabel]
 * @property {string} [roundLabel]
 * @property {string} [kitId]
 * @property {string} [runId]
 */

/**
 * Build the canonical focus string.
 *
 * The segments are ordered so the most load-bearing instruction ("what kind of
 * interview") comes first and the most optional ("ground in the JD") comes last.
 * Empty segments are dropped so the string never contains stray separators.
 *
 * @param {NextFocusInput} input
 * @returns {string}
 */
export function buildFocusString(input = {}) {
  const segments = []
  const type = clean(input.interviewType)
  if (type) segments.push(`${type} interview`)
  const company = clean(input.targetCompany)
  if (company) segments.push(`for ${company}`)
  const voice = clean(input.voiceStyle)
  if (voice) segments.push(`interviewer tone: ${voice}`)
  const years = input.yearsExp
  if (years !== undefined && years !== null && clean(String(years))) {
    segments.push(`seniority: ${clamp(String(years), 40)}`)
  }
  if (input.hasJobDescription) segments.push('ground questions in the pasted job description')
  if (input.hasResume) segments.push('ground questions in the candidate resume projects')
  // The candidate's own objective is the highest-value signal, so it is
  // appended last but never truncated away: earlier segments are clamped first.
  const objective = clamp(input.objective, MAX_SEGMENT_LENGTH)
  if (objective) segments.push(`candidate focus: ${objective}`)
  return segments.join(' — ').slice(0, MAX_FOCUS_LENGTH)
}

/**
 * Build the canonical interviewer-turn request config.
 *
 * @param {NextFocusInput} input
 * @returns {object} the `config` object for `/api/interview`
 */
export function buildNextFocus(input = {}) {
  const depth = FOLLOW_UP_DEPTHS.includes(clean(input.followupDepth))
    ? clean(input.followupDepth)
    : FOLLOW_UP_DEPTH_DEFAULT
  const focus = buildFocusString(input)
  const config = {
    domainLabel: clamp(input.domainLabel || input.targetRole || 'General', 160) || 'General',
    roundLabel: clamp(input.roundLabel || 'Interview', 160) || 'Interview',
    focus,
    followupDepth: depth,
    relentless: input.relentless === true,
  }
  const type = clean(input.interviewType)
  if (type) config.interviewType = type
  // Difficulty mirrors the follow-up depth on desktop; keep it aligned so a
  // platform cannot accidentally ask for deep follow-ups with a light difficulty.
  config.difficulty = clamp(input.difficulty || depth, 40)
  const voice = clean(input.voiceStyle)
  if (voice) config.voiceStyle = clamp(voice, 120)
  const kitId = clean(input.kitId)
  if (kitId) config.kitId = kitId
  const runId = clean(input.runId)
  if (runId) config.runId = runId
  return config
}

/**
 * Whether a platform should treat the mode as a guided practice session that
 * asks its own questions (as opposed to the answer-assist path).
 * @param {string} mode
 */
export function isGuidedNextFocusMode(mode) {
  return mode === 'mock' || mode === 'solo'
}
