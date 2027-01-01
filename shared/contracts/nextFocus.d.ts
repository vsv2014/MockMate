export type FollowUpDepth = 'light' | 'normal' | 'deep'
export type InterviewType =
  | 'behavioral'
  | 'technical'
  | 'coding'
  | 'system-design'
  | 'mixed'

export const FOLLOW_UP_DEPTHS: readonly FollowUpDepth[]
export const FOLLOW_UP_DEPTH_DEFAULT: FollowUpDepth
export const INTERVIEW_TYPES: readonly InterviewType[]
export const DEFAULT_VOICE_STYLE: string
export const MAX_FOCUS_LENGTH: number
export const MAX_SEGMENT_LENGTH: number

export type NextFocusInput = {
  targetRole?: string
  targetCompany?: string
  objective?: string
  interviewType?: string
  voiceStyle?: string
  yearsExp?: string | number
  hasResume?: boolean
  hasJobDescription?: boolean
  followupDepth?: string
  relentless?: boolean
  difficulty?: string
  domainLabel?: string
  roundLabel?: string
  kitId?: string
  runId?: string
}

export type NextFocusConfig = {
  domainLabel: string
  roundLabel: string
  focus: string
  followupDepth: FollowUpDepth
  relentless: boolean
  interviewType?: string
  difficulty: string
  voiceStyle?: string
  kitId?: string
  runId?: string
}

export function buildFocusString(input?: NextFocusInput): string
export function buildNextFocus(input?: NextFocusInput): NextFocusConfig
export function isGuidedNextFocusMode(mode: unknown): boolean
