import { describe, expect, it } from 'vitest'
import {
  RECORDING_ACTIVE_DISCLOSURE,
  RECORDING_CONSENT_CONFIRMATION,
  RECORDING_PARTICIPANT_NOTICE,
  RECORDING_STORAGE_DISCLOSURE,
} from './LocalRecordingControls.jsx'

describe('local recording participant disclosure', () => {
  it('clearly says MockMate does not send recording notifications to participants', () => {
    expect(RECORDING_PARTICIPANT_NOTICE).toMatch(/does not send recording notifications to participants/i)
    expect(RECORDING_PARTICIPANT_NOTICE).toMatch(/indicator appears in your MockMate app/i)
    expect(RECORDING_PARTICIPANT_NOTICE).toMatch(/platform or OS indicators may vary/i)
  })

  it('requires the operator to attest everyone agreed before enabling recording', () => {
    expect(RECORDING_CONSENT_CONFIRMATION).toMatch(/Everyone on the call has been told and has agreed/i)
    expect(RECORDING_CONSENT_CONFIRMATION).toMatch(/applicable law allow/i)
  })

  it('keeps the local-only disclosure visible while recording is active', () => {
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/REC indicator appears in your MockMate app/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/MockMate sends no recording notification to participants/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/platform\/OS indicators may vary/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/withdraws consent/i)
  })

  it('discloses local-only storage, lack of app-level at-rest encryption, and export deletion boundary', () => {
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/no media upload path/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/does not encrypt these files at rest/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/not deleted when you delete the source recording/i)
  })
})
