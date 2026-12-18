// Local recording retention rules only. Storage, encryption, secure-key wrapping,
// legacy migration and upload behavior remain in each platform's adapter.

export const DAY_MS = 24 * 60 * 60 * 1000
export const DESKTOP_RETENTION_DAYS = 30
export const DESKTOP_RETENTION_MS = DESKTOP_RETENTION_DAYS * DAY_MS
export const DESKTOP_RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000
export const DESKTOP_RETENTION_CHOICES_DAYS = Object.freeze([7, 30, 90])

export const MOBILE_RECORDING_LIMITS = Object.freeze({
  maxClipDurationSeconds: 120,
  maxClipBytes: 5 * 1024 * 1024,
  maxRecordingsPerAccount: 20,
  maxStorageBytesPerAccount: 100 * 1024 * 1024,
  retentionDays: 30,
})
export const MOBILE_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000

const retentionError = () => Object.assign(new Error('recording_retention_policy_invalid'), {
  code: 'recording_retention_policy_invalid',
})

/** Account-setting input historically accepts numeric strings; manifests do not. */
export function normalizeDesktopRetentionPolicy(policy) {
  if (policy?.mode === 'keep-until-deleted') return { mode: 'keep-until-deleted', days: null }
  if (policy?.mode === 'days' && DESKTOP_RETENTION_CHOICES_DAYS.includes(Number(policy.days))) {
    return { mode: 'days', days: Number(policy.days) }
  }
  throw retentionError()
}

export function defaultDesktopRetentionPolicy() {
  return { mode: 'days', days: DESKTOP_RETENTION_DAYS }
}

/** Snapshot the account choice onto one new record; later setting changes do not rewrite it. */
export function desktopRetentionForRecord(policy, anchorAt, source = 'account-setting') {
  const normalized = normalizeDesktopRetentionPolicy(policy)
  return normalized.mode === 'days'
    ? { mode: 'days', days: normalized.days, anchorAt, source }
    : { mode: 'keep-until-deleted', days: null, anchorAt: null, source }
}

/** Existing-policy migration accepts the same numeric-string compatibility as settings. */
export function existingDesktopRetention(policy, source = 'existing-policy') {
  if (policy?.mode === 'days' && !Number.isFinite(Date.parse(policy.anchorAt))) return null
  if (policy?.mode === 'keep-until-deleted' && policy.days != null) return null
  try {
    return desktopRetentionForRecord(policy, policy?.anchorAt, source)
  } catch {
    return null
  }
}

/** Schema-v3 manifest validation is intentionally stricter about days and anchors. */
export function isValidDesktopManifestRetention(policy) {
  if (!policy || !['days', 'keep-until-deleted', 'legacy-protected'].includes(policy.mode)) return false
  if (policy.mode === 'days') {
    return DESKTOP_RETENTION_CHOICES_DAYS.includes(policy.days)
      && Number.isFinite(Date.parse(policy.anchorAt))
  }
  if (policy.mode === 'keep-until-deleted') return policy.days == null
  return true
}

export function desktopRetentionExpiryMs(policy) {
  if (policy?.mode !== 'days') return null
  const anchor = Date.parse(policy.anchorAt)
  const days = Number(policy.days)
  if (!Number.isFinite(anchor) || !DESKTOP_RETENTION_CHOICES_DAYS.includes(days)) return Number.NaN
  return anchor + days * DAY_MS
}

export function desktopRetentionExpiresAt(policy) {
  const expiry = desktopRetentionExpiryMs(policy)
  return expiry === null ? null : new Date(expiry).toISOString()
}

/** Invalid, legacy-protected, and keep-until-deleted records are never auto-expired. */
export function isDesktopRecordingExpired(policy, now) {
  const expiry = desktopRetentionExpiryMs(policy)
  return expiry !== null && Number.isFinite(expiry) && Number.isFinite(Number(now)) && Number(now) >= expiry
}

/** Mobile practice clips have one fixed retention policy and a bounded future skew. */
export function isMobileRecordingExpired(createdAtMs, now, {
  retentionDays = MOBILE_RECORDING_LIMITS.retentionDays,
  maxFutureSkewMs = MOBILE_MAX_FUTURE_SKEW_MS,
} = {}) {
  const created = Number(createdAtMs)
  const current = Number(now)
  const days = Number(retentionDays)
  const skew = Number(maxFutureSkewMs)
  if (!Number.isFinite(created) || !Number.isFinite(current)
    || !Number.isFinite(days) || days <= 0 || !Number.isFinite(skew) || skew < 0) return true
  return created > current + skew || current - created >= days * DAY_MS
}
