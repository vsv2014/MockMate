export const DAY_MS: number
export const DESKTOP_RETENTION_DAYS: number
export const DESKTOP_RETENTION_MS: number
export const DESKTOP_RETENTION_SWEEP_INTERVAL_MS: number
export const DESKTOP_RETENTION_CHOICES_DAYS: readonly [7, 30, 90]

export const MOBILE_RECORDING_LIMITS: Readonly<{
  maxClipDurationSeconds: number
  maxClipBytes: number
  maxRecordingsPerAccount: number
  maxStorageBytesPerAccount: number
  retentionDays: number
}>
export const MOBILE_MAX_FUTURE_SKEW_MS: number

export type DesktopRetentionPolicy = {
  mode: 'days' | 'keep-until-deleted'
  days: number | null
}
export type DesktopRecordRetention = DesktopRetentionPolicy & {
  anchorAt: string | null
  source: string
}

export function normalizeDesktopRetentionPolicy(policy: unknown): DesktopRetentionPolicy
export function defaultDesktopRetentionPolicy(): DesktopRetentionPolicy
export function desktopRetentionForRecord(policy: unknown, anchorAt: string, source?: string): DesktopRecordRetention
export function existingDesktopRetention(policy: unknown, source?: string): DesktopRecordRetention | null
export function isValidDesktopManifestRetention(policy: unknown): boolean
export function desktopRetentionExpiryMs(policy: unknown): number | null
export function desktopRetentionExpiresAt(policy: unknown): string | null
export function isDesktopRecordingExpired(policy: unknown, now: number): boolean
export function isMobileRecordingExpired(createdAtMs: number, now: number, options?: {
  retentionDays?: number
  maxFutureSkewMs?: number
}): boolean
