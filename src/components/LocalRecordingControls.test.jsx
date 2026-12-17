import { describe, expect, it } from 'vitest'
import {
  RECORDING_ACTIVE_DISCLOSURE,
  RECORDING_CONSENT_ATTESTATION_NOTICE,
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

  it('requires the local user to affirm consent and says the saved attestation is not proof', () => {
    expect(RECORDING_CONSENT_CONFIRMATION).toMatch(/As the local user/i)
    expect(RECORDING_CONSENT_CONFIRMATION).toMatch(/everyone on the call has been told and has agreed/i)
    expect(RECORDING_CONSENT_CONFIRMATION).toMatch(/applicable law allow/i)
    expect(RECORDING_CONSENT_ATTESTATION_NOTICE).toMatch(/saved with the recording as your assertion only/i)
    expect(RECORDING_CONSENT_ATTESTATION_NOTICE).toMatch(/not proof/i)
    expect(RECORDING_CONSENT_ATTESTATION_NOTICE).toMatch(/does not verify participant agreement/i)
  })

  it('keeps the local-only disclosure visible while recording is active', () => {
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/REC indicator appears in your MockMate app/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/MockMate sends no recording notification to participants/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/platform\/OS indicators may vary/i)
    expect(RECORDING_ACTIVE_DISCLOSURE).toMatch(/withdraws consent/i)
  })

  it('discloses encrypted local storage, the 30-day default, and the export deletion boundary', () => {
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/no media upload path/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/encrypted at rest with AES-256-GCM/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/OS secure storage/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/automatically deleted after 30 days/i)
    expect(RECORDING_STORAGE_DISCLOSURE).toMatch(/MP4 exports saved elsewhere are not deleted/i)
  })
})
