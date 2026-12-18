import { describe, expect, it } from 'vitest'
import {
  DAY_MS,
  DESKTOP_RETENTION_CHOICES_DAYS,
  DESKTOP_RETENTION_DAYS,
  DESKTOP_RETENTION_MS,
  DESKTOP_RETENTION_SWEEP_INTERVAL_MS,
  MOBILE_MAX_FUTURE_SKEW_MS,
  MOBILE_RECORDING_LIMITS,
  defaultDesktopRetentionPolicy,
  desktopRetentionExpiresAt,
  desktopRetentionForRecord,
  existingDesktopRetention,
  isDesktopRecordingExpired,
  isMobileRecordingExpired,
  isValidDesktopManifestRetention,
  normalizeDesktopRetentionPolicy,
} from './recording.js'

describe('desktop local recording retention policy', () => {
  it('owns the existing default, choices, and sweep cadence', () => {
    expect(defaultDesktopRetentionPolicy()).toEqual({ mode: 'days', days: 30 })
    expect(DESKTOP_RETENTION_DAYS).toBe(30)
    expect(DESKTOP_RETENTION_CHOICES_DAYS).toEqual([7, 30, 90])
    expect(DESKTOP_RETENTION_MS).toBe(30 * DAY_MS)
    expect(DESKTOP_RETENTION_SWEEP_INTERVAL_MS).toBe(6 * 60 * 60 * 1000)
    expect(normalizeDesktopRetentionPolicy({ mode: 'days', days: '90' }))
      .toEqual({ mode: 'days', days: 90 })
    expect(normalizeDesktopRetentionPolicy({ mode: 'keep-until-deleted' }))
      .toEqual({ mode: 'keep-until-deleted', days: null })
    expect(() => normalizeDesktopRetentionPolicy({ mode: 'days', days: 31 }))
      .toThrowError(expect.objectContaining({ code: 'recording_retention_policy_invalid' }))
  })

  it('anchors each new record and preserves explicit legacy adoption sources', () => {
    const anchorAt = '2026-12-01T00:00:00.000Z'
    expect(desktopRetentionForRecord({ mode: 'days', days: 7 }, anchorAt)).toEqual({
      mode: 'days', days: 7, anchorAt, source: 'account-setting',
    })
    expect(desktopRetentionForRecord({ mode: 'keep-until-deleted' }, anchorAt, 'explicit-legacy-adoption')).toEqual({
      mode: 'keep-until-deleted', days: null, anchorAt: null, source: 'explicit-legacy-adoption',
    })
    expect(existingDesktopRetention({ mode: 'days', days: '30', anchorAt }, 'existing-policy'))
      .toEqual({ mode: 'days', days: 30, anchorAt, source: 'existing-policy' })
    expect(existingDesktopRetention({ mode: 'days', days: 30, anchorAt: 'invalid' })).toBeNull()
  })

  it('keeps schema-v3 manifest validation strict and expires at the exact anchor boundary', () => {
    const anchorAt = '2026-12-01T00:00:00.000Z'
    const anchor = Date.parse(anchorAt)
    const policy = { mode: 'days', days: 30, anchorAt }
    expect(isValidDesktopManifestRetention(policy)).toBe(true)
    expect(isValidDesktopManifestRetention({ ...policy, days: '30' })).toBe(false)
    expect(isValidDesktopManifestRetention({ mode: 'keep-until-deleted', days: null })).toBe(true)
    expect(isValidDesktopManifestRetention({ mode: 'keep-until-deleted', days: 30 })).toBe(false)
    expect(isValidDesktopManifestRetention({ mode: 'legacy-protected' })).toBe(true)
    expect(desktopRetentionExpiresAt(policy)).toBe('2026-12-31T00:00:00.000Z')
    expect(isDesktopRecordingExpired(policy, anchor + 30 * DAY_MS - 1)).toBe(false)
    expect(isDesktopRecordingExpired(policy, anchor + 30 * DAY_MS)).toBe(true)
    expect(isDesktopRecordingExpired({ mode: 'legacy-protected' }, anchor + 300 * DAY_MS)).toBe(false)
    expect(isDesktopRecordingExpired({ mode: 'keep-until-deleted', days: null }, anchor + 300 * DAY_MS)).toBe(false)
    expect(isDesktopRecordingExpired({ ...policy, days: 31 }, anchor + 300 * DAY_MS)).toBe(false)
  })
})

describe('mobile practice-clip retention policy', () => {
  it('retains the existing fixed limits rather than adopting desktop choices', () => {
    expect(MOBILE_RECORDING_LIMITS).toEqual({
      maxClipDurationSeconds: 120,
      maxClipBytes: 5 * 1024 * 1024,
      maxRecordingsPerAccount: 20,
      maxStorageBytesPerAccount: 100 * 1024 * 1024,
      retentionDays: 30,
    })
    const now = Date.parse('2026-12-18T00:00:00.000Z')
    expect(isMobileRecordingExpired(now - 30 * DAY_MS + 1, now)).toBe(false)
    expect(isMobileRecordingExpired(now - 30 * DAY_MS, now)).toBe(true)
    expect(isMobileRecordingExpired(now + MOBILE_MAX_FUTURE_SKEW_MS, now)).toBe(false)
    expect(isMobileRecordingExpired(now + MOBILE_MAX_FUTURE_SKEW_MS + 1, now)).toBe(true)
  })
})
