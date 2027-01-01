export type SessionMode = 'live' | 'solo' | 'mock' | 'coding'
export type SessionSource = 'desktop' | 'mobile' | 'web'
export type ResponseStyle = 'concise' | 'balanced' | 'detailed'
export type FollowUpDepth = 'light' | 'normal' | 'deep'
export type InterviewType =
  | 'behavioral'
  | 'technical'
  | 'coding'
  | 'system-design'
  | 'mixed'

export const SESSION_MODES: readonly SessionMode[]
export const SESSION_SOURCES: readonly SessionSource[]
export const RESPONSE_STYLES: readonly ResponseStyle[]
export const TRANSCRIPT_ROLES: readonly ('interviewer' | 'candidate' | 'assistant')[]
export const TRANSCRIPT_KINDS: readonly ('question' | 'followup' | 'answer')[]
export const FOLLOW_UP_DEPTHS: readonly FollowUpDepth[]
export const INTERVIEW_TYPES: readonly InterviewType[]
export const PLAYBOOK_LIMIT: number
export const SESSION_LIMITS: Readonly<Record<string, number>>

export type SessionDraft = {
  mode: SessionMode
  company: string
  role: string
  objective: string
  customInstructions: string
  responseStyle: ResponseStyle
  selectedDocumentIds: string[]
  interviewType: InterviewType | ''
  voiceStyle: string
  followupDepth: FollowUpDepth
  relentless: boolean
  difficulty: string
  yearsExp: string
  resume: string
  jobDescription: string
}

export type SessionPayload = Omit<SessionDraft, 'mode'> & {
  mode: SessionMode | ''
  title: string
  source: SessionSource
  transcript: unknown[]
  notes: string
  score: Record<string, unknown> | null
}

export type SessionValidation = {
  valid: boolean
  error: string
  field: string
  errors: Partial<Record<'mode' | 'role' | 'company' | 'score', string>>
}

export function normalizeSelectedDocumentIds(input: unknown): string[]
export function normalizeTranscript(input: unknown): Record<string, unknown>[]
export function normalizeSessionDraft(input?: Partial<SessionDraft>): SessionDraft
export function normalizeSessionPayload(input?: Record<string, unknown>): SessionPayload
export function validateSessionDraft(input?: Partial<SessionDraft>): SessionValidation & { draft: SessionDraft; value: SessionDraft }
export function validateSessionPayload(input?: Record<string, unknown>): SessionValidation & { value: SessionPayload }
export function isGuidedPracticeMode(mode: unknown): mode is 'mock' | 'solo'
export function sessionTitle(input?: { mode?: string; company?: string; role?: string }): string
