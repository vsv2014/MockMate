export const COMPANION_CODE_ALPHABET: string
export const COMPANION_ID_PREFIX: string
export const COMPANION_LIMITS: Readonly<Record<string, number>>
export const COMPANION_STATUSES: readonly ('waiting' | 'thinking' | 'ready' | 'failed')[]

export type CompanionStatus = 'waiting' | 'thinking' | 'ready' | 'failed'
export type CompanionHint = {
  opener: string
  keyPoints: string[]
  watchOut: string
  fullAnswer: string
  confidence: string
  incomplete: boolean
}
export type CompanionSnapshot = {
  questionId: string
  question: string
  status: CompanionStatus
  hint: CompanionHint | null
}

export function normalizeCompanionCode(value?: unknown): string
export function isValidCompanionCode(value?: unknown): boolean
export function formatCompanionCode(value?: unknown, options?: { validate?: boolean }): string
export function isValidCompanionId(value: unknown): boolean
export function companionStorageKey(ownerId: string): string
export function normalizeCompanionHint(source: unknown, options?: { answer?: string; allowSampleAnswer?: boolean }): CompanionHint | null
export function buildCompanionSnapshot(input?: {
  question?: string
  questionId?: string
  status?: string
  hint?: unknown
  answer?: string
}): CompanionSnapshot | null
export function sanitizeCompanionSnapshot(body?: unknown, now?: Date): { error: string } | { value: CompanionSnapshot & { updatedAt: Date } }
export function normalizeReceivedCompanionSnapshot(value: unknown): (Omit<CompanionSnapshot, 'status'> & { status: CompanionStatus; updatedAt: string }) | null
