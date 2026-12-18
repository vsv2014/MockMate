import { describe, expect, it } from 'vitest'
import {
  isGuidedPracticeMode,
  normalizeSessionDraft,
  normalizeSessionPayload,
  normalizeTranscript,
  PLAYBOOK_LIMIT,
  SESSION_MODES,
  sessionTitle,
  validateSessionDraft,
  validateSessionPayload,
} from './session.js'

describe('canonical session contract', () => {
  it('owns Solo alongside the existing modes without changing hosted defaults', () => {
    expect(SESSION_MODES).toContain('solo')
    expect(validateSessionDraft({ mode: 'solo', objective: 'Practice introduction' })).toMatchObject({
      valid: true, error: '', field: '', draft: { mode: 'solo' },
    })
    expect(validateSessionPayload({ mode: 'solo', source: 'mobile' })).toMatchObject({
      valid: true, error: '', value: { mode: 'solo', source: 'mobile' },
    })
    expect(normalizeSessionPayload({}).mode).toBe('')
    expect(normalizeSessionDraft({}).mode).toBe('mock')
  })

  it('adds field/errors/valid while preserving legacy error and draft/value results', () => {
    const mobile = validateSessionDraft({ mode: 'live', role: ' ' })
    expect(mobile).toMatchObject({
      valid: false,
      error: 'Add the role you are preparing for.',
      field: 'role',
      errors: {
        role: 'Add the role you are preparing for.',
        company: 'Add a company for a live session.',
      },
    })
    expect(mobile.draft).toBe(mobile.value)

    const hosted = validateSessionPayload({ mode: 'live', role: 'SWE', source: 'mobile' })
    expect(hosted).toMatchObject({
      valid: false,
      error: 'Add a company for a live session.',
      field: 'company',
      errors: { company: 'Add a company for a live session.' },
      value: { mode: 'live', source: 'mobile' },
    })
  })

  it('bounds every user-authored draft field and de-duplicates document IDs', () => {
    const draft = normalizeSessionDraft({
      mode: 'mock',
      company: 'c'.repeat(200),
      role: 'r'.repeat(200),
      objective: 'o'.repeat(1200),
      customInstructions: 'x'.repeat(PLAYBOOK_LIMIT + 20),
      selectedDocumentIds: ['resume', 'resume', ' jd ', '', 12],
    })
    expect(draft.company).toHaveLength(160)
    expect(draft.role).toHaveLength(160)
    expect(draft.objective).toHaveLength(1000)
    expect(draft.customInstructions).toHaveLength(PLAYBOOK_LIMIT)
    expect(draft.selectedDocumentIds).toEqual(['resume', 'jd'])
  })

  it('retains the hosted transcript allowlist and bounds', () => {
    const transcript = normalizeTranscript([
      { role: 'interviewer', text: ' Question ', secret: 'drop me' },
      { role: 'candidate', text: 'x'.repeat(9000) },
      { role: 'system', text: 'must not persist' },
    ])
    expect(transcript).toHaveLength(2)
    expect(transcript[0]).toEqual({
      role: 'interviewer', text: 'Question', answer: undefined,
      isQuestion: undefined, kind: undefined, ts: undefined,
    })
    expect(transcript[1].text).toHaveLength(8000)
  })

  it('keeps history titles and guided-practice routing useful for Solo', () => {
    expect(isGuidedPracticeMode('solo')).toBe(true)
    expect(isGuidedPracticeMode('live')).toBe(false)
    expect(sessionTitle({ mode: 'solo' })).toBe('Solo practice')
    expect(sessionTitle({ mode: 'solo', role: 'SWE' })).toBe('SWE')
  })
})
