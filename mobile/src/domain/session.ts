import {
  SESSION_MODES as SHARED_SESSION_MODES,
  RESPONSE_STYLES as SHARED_RESPONSE_STYLES,
  PLAYBOOK_LIMIT as SHARED_PLAYBOOK_LIMIT,
  normalizeSessionDraft as normalizeSharedSessionDraft,
  validateSessionDraft as validateSharedSessionDraft,
  sessionTitle as sharedSessionTitle,
  isGuidedPracticeMode,
  type SessionMode,
  type ResponseStyle,
  type SessionDraft,
} from '../../../shared/contracts/session.js'
import {
  normalizeCompanionCode as normalizeSharedCompanionCode,
  isValidCompanionCode as isSharedCompanionCodeValid,
} from '../../../shared/contracts/companion.js'
import { mergePreferences as mergeSharedPreferences } from '../../../shared/preferences/index.js'

export const SESSION_MODES = SHARED_SESSION_MODES
export const RESPONSE_STYLES = SHARED_RESPONSE_STYLES
export const PLAYBOOK_LIMIT = SHARED_PLAYBOOK_LIMIT
export type { SessionMode, ResponseStyle, SessionDraft }
export { isGuidedPracticeMode }

export const STARTER_PLAYBOOK = `Answer the exact current question first.
Use natural first-person spoken English.
Keep factual answers short; explain trade-offs only when useful or requested.
Use my selected documents as evidence and never invent experience, ownership, metrics or tools.
If the question is materially unclear, ask one short clarification.
If the interviewer interrupts or corrects the question, stop and adapt.`

export function normalizeSessionDraft(input: Partial<SessionDraft> = {}): SessionDraft {
  return normalizeSharedSessionDraft(input)
}

export function validateSessionDraft(input: Partial<SessionDraft> = {}) {
  const result = validateSharedSessionDraft(input)
  // Preserve the established mobile helper shape exactly: draft/errors/valid.
  return {
    draft: result.draft,
    errors: result.errors as Partial<Record<'role' | 'company', string>>,
    valid: result.valid,
  }
}

export function sessionTitle(input: { mode?: string; company?: string; role?: string } = {}) {
  return sharedSessionTitle(input)
}

export function normalizePairCode(value = '') {
  const trimmed = String(value || '').trim()
  const mockMatch = trimmed.match(/mock-[a-f0-9]{8,64}/i)
  if (mockMatch) return mockMatch[0].toLowerCase().slice(0, 69)
  return trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

export function isValidPairCode(value = '') {
  const code = normalizePairCode(value)
  if (/^mock-[a-f0-9]{32,64}$/i.test(code)) return true
  return code.length >= 6 && code.length <= 8
}

// Editable mobile field: canonicalize only. Hosted ingress separately rejects
// invalid codes; validation remains explicit at the point of use.
export function normalizeCompanionCode(value = '') {
  return normalizeSharedCompanionCode(value)
}
export function isValidCompanionCode(value = '') {
  return isSharedCompanionCodeValid(value)
}

export function duoInviteUrl(code = '', baseUrl = 'https://app.mockmate.ai') {
  const cleanBase = String(baseUrl || 'https://app.mockmate.ai').trim().replace(/\/$/, '')
  const cleanCode = normalizePairCode(code)
  if (!cleanCode) return `${cleanBase}/duo`
  const param = /^mock-/i.test(cleanCode) ? 'room' : 'duo'
  return `${cleanBase}/?${param}=${encodeURIComponent(cleanCode)}`
}

export function sttLanguage(value?: string) {
  const raw = String(value || 'English').trim()
  if (/^[a-z]{2}(?:-[A-Z]{2})?$/.test(raw)) return raw
  const map: Record<string, string> = {
    english: 'en', hinglish: 'multi', hindi: 'hi', telugu: 'te', tamil: 'ta', kannada: 'kn',
    malayalam: 'ml', marathi: 'mr', bengali: 'bn', spanish: 'es', french: 'fr', german: 'de',
  }
  return map[raw.toLowerCase()] || 'en'
}

/** Local/optimistic merge helper; hosted writes use the backend allowlist. */
export function mergePreferences<T extends Record<string, unknown>>(existing: T | undefined | null, patch: Partial<T>): T {
  return mergeSharedPreferences(existing, patch)
}
