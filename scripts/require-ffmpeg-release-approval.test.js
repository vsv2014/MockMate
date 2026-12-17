import { describe, expect, it } from 'vitest'
import { validateFfmpegReleaseApproval } from './require-ffmpeg-release-approval.mjs'

const packageJson = { dependencies: { 'ffmpeg-static': '5.3.0' } }
const lockfile = { packages: { 'node_modules/ffmpeg-static': { version: '5.3.0', license: 'GPL-3.0-or-later' } } }

describe('FFmpeg public-release approval gate', () => {
  it('blocks by default while the GPL distribution review is unresolved', () => {
    expect(() => validateFfmpegReleaseApproval({ packageJson, lockfile, env: {} }))
      .toThrow(/Public distribution is blocked/)
  })

  it('requires legal approval and clean Windows acceptance references', () => {
    expect(() => validateFfmpegReleaseApproval({
      packageJson, lockfile,
      env: {
        MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED: 'true',
        MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE: 'legal-review-2026-12-17',
      },
    })).toThrow(/MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED/)
  })

  it('allows the release step only when both approvals and evidence references are present', () => {
    expect(validateFfmpegReleaseApproval({
      packageJson, lockfile,
      env: {
        MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED: 'true',
        MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE: 'legal-review-2026-12-17',
        MOCKMATE_LOCAL_RECORDING_WINDOWS_ACCEPTED: 'true',
        MOCKMATE_LOCAL_RECORDING_VALIDATION_REFERENCE: 'windows-acceptance-2026-12-17',
      },
    })).toMatchObject({ required: true, version: '5.3.0', license: 'GPL-3.0-or-later' })
  })

  it('fails closed when the package or its license metadata changes', () => {
    expect(() => validateFfmpegReleaseApproval({
      packageJson, lockfile: { packages: { 'node_modules/ffmpeg-static': { version: '5.4.0', license: 'MIT' } } },
      env: { MOCKMATE_FFMPEG_DISTRIBUTION_APPROVED: 'true', MOCKMATE_FFMPEG_LICENSE_REVIEW_REFERENCE: 'review-1' },
    })).toThrow(/Unexpected ffmpeg-static license metadata/)
  })

  it('does not gate public packaging after ffmpeg-static is deliberately removed', () => {
    expect(validateFfmpegReleaseApproval({ packageJson: { dependencies: {} }, lockfile, env: {} }))
      .toEqual({ required: false })
  })
})
