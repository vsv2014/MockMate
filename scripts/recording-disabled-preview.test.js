import { describe, expect, it } from 'vitest'
import { configureRecordingDisabledPreview, verifyPackagedRecordingDisabledPreview, verifyRecordingControlsExcluded } from './recording-disabled-preview.mjs'

const pkg = {
  personalPreviewBuild: true,
  managedApiBase: '',
  build: {
    appId: 'com.mockmate.personal.preview', publish: null,
    win: { forceCodeSigning: false, verifyUpdateCodeSignature: true },
    files: ['node_modules/**/*'],
    asarUnpack: ['node_modules/ffmpeg-static/LICENSE', 'node_modules/ffmpeg-static/ffmpeg*', 'other/*'],
  },
}
const lock = { packages: { '': { dependencies: {} } } }

describe('recording-disabled preview distribution boundary', () => {
  it('requires explicit removal of the dependency before configuring and does not modify the original', () => {
    const configured = configureRecordingDisabledPreview(pkg, lock)
    expect(configured.recordingCaptureDisabled).toBe(true)
    expect(configured.build.asarUnpack).toEqual(['other/*'])
    expect(configured.build.files).toContain('!**/ffmpeg.exe')
    expect(pkg.recordingCaptureDisabled).toBeUndefined()
    expect(() => configureRecordingDisabledPreview({ ...pkg, dependencies: { 'ffmpeg-static': '5.3.0' } }, lock)).toThrow(/Remove ffmpeg-static/)
    expect(() => configureRecordingDisabledPreview(pkg, { packages: { ...lock.packages, 'node_modules/example/node_modules/ffmpeg-static': {} } })).toThrow(/FFmpeg remains/)
    expect(() => configureRecordingDisabledPreview({ ...pkg, personalPreviewBuild: false }, lock)).toThrow(/isolated unsigned/)
  })
  it('checks that the compiled renderer has no new recording controls', () => {
    expect(() => verifyRecordingControlsExcluded(['const preview=true'])).not.toThrow()
    expect(() => verifyRecordingControlsExcluded([])).toThrow(/assets are missing/)
    expect(() => verifyRecordingControlsExcluded(['Open local session recorder'])).toThrow(/controls remain/)
    expect(() => verifyRecordingControlsExcluded(['Start local recording'])).toThrow(/controls remain/)
  })
  it('rejects external binary in asar or unpacked tree and allows unrelated Chromium ffmpeg library', () => {
    const packageJson = { personalPreviewBuild: true, recordingCaptureDisabled: true, managedApiBase: '' }
    const clean = { packageJson, archiveEntries: ['/electron/main.cjs'], unpackedEntries: ['ffmpeg.dll'] }
    expect(() => verifyPackagedRecordingDisabledPreview(clean)).not.toThrow()
    for (const entry of ['\\node_modules\\ffmpeg-static\\LICENSE', '/node_modules/ffmpeg-static', 'resources/any/FFMPEG.EXE']) {
      expect(() => verifyPackagedRecordingDisabledPreview({ ...clean, archiveEntries: [entry] })).toThrow(/Unexpected external FFmpeg/)
      expect(() => verifyPackagedRecordingDisabledPreview({ ...clean, unpackedEntries: [entry] })).toThrow(/Unexpected external FFmpeg/)
    }
    expect(() => verifyPackagedRecordingDisabledPreview({ ...clean, packageJson: { ...packageJson, recordingCaptureDisabled: false } })).toThrow(/marker missing/)
  })
})
