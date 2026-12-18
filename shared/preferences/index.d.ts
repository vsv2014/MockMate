export const DEVICE_ONLY_PREFERENCE_KEYS: readonly string[]
export const HOSTED_PREFERENCE_KEYS: readonly ['mobilePlaybook', 'mobileResponseStyle']
export const HOSTED_PREFERENCE_LIMITS: Readonly<{ mobilePlaybook: number; encodedPreferences: number }>
export const PREFERENCE_DEFAULTS: Readonly<Record<string, string | number>>
export const PREFERENCE_STORAGE_KEYS: Readonly<Record<string, string>>
export const RESPONSE_STYLE_VALUES: readonly ('concise' | 'balanced' | 'detailed')[]

export class PreferenceError extends Error {
  code: string
  fields: string[]
  conflicts: string[]
}

export function isPreferenceRecord(value: unknown): value is Record<string, unknown>
export function isDeviceOnlyPreference(key: string): boolean
export function partitionPreferences(input: Record<string, unknown>): {
  account: Record<string, unknown>
  deviceOnly: Record<string, unknown>
}
export function mergePreferences<T extends Record<string, unknown>>(
  existing: T | null | undefined,
  patch: Partial<T>,
  options?: { strategy?: 'patch' | 'replace' | 'optimistic'; base?: T | null },
): T
export function normalizeHostedPreferencePatch(input: Record<string, unknown>): {
  mobilePlaybook?: string
  mobileResponseStyle?: 'concise' | 'balanced' | 'detailed'
}
export function hostedPreferences(input: unknown): {
  mobilePlaybook?: string
  mobileResponseStyle?: 'concise' | 'balanced' | 'detailed'
}
export function mergeAccountPreferences(
  existing: unknown,
  patch: Record<string, unknown>,
  options?: { strategy?: 'patch' | 'replace' | 'optimistic'; base?: unknown },
): ReturnType<typeof hostedPreferences>
export function normalizeAnswerStyle(value: unknown): 'concise' | 'balanced' | 'detailed'
export function normalizeScreenshotSpeed(value: unknown): 'fast' | 'quality'
export function normalizeAutoSkip(value: unknown): 'on' | 'off'
export function normalizeDocThreshold(value: unknown): number
