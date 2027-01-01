import { describe, it, expect } from 'vitest'
import {
  buildNextFocus,
  buildFocusString,
  isGuidedNextFocusMode,
  FOLLOW_UP_DEPTHS,
  FOLLOW_UP_DEPTH_DEFAULT,
  MAX_FOCUS_LENGTH,
} from './nextFocus.js'
import { normalizeSessionDraft } from './session.js'

describe('next focus contract', () => {
  it('builds the canonical focus string in a stable order', () => {
    const focus = buildFocusString({
      interviewType: 'technical',
      targetCompany: 'Acme',
      voiceStyle: 'friendly',
      yearsExp: 6,
      hasJobDescription: true,
      hasResume: true,
      objective: 'Distributed systems',
    })
    expect(focus).toBe('technical interview — for Acme — interviewer tone: friendly — seniority: 6 — ground questions in the pasted job description — ground questions in the candidate resume projects — candidate focus: Distributed systems')
  })

  it('drops empty segments instead of emitting stray separators', () => {
    const focus = buildFocusString({ interviewType: 'coding', targetCompany: '', voiceStyle: '' })
    expect(focus).toBe('coding interview')
    expect(focus).not.toMatch(/—\s*—/)
  })

  it('clamps the focus string to the documented ceiling', () => {
    const focus = buildFocusString({ objective: 'x'.repeat(5000) })
    expect(focus.length).toBeLessThanOrEqual(MAX_FOCUS_LENGTH)
  })

  it('produces the same config for the same input on every platform', () => {
    const input = {
      targetRole: 'Backend Engineer',
      targetCompany: 'Acme',
      objective: 'Payments',
      followupDepth: 'deep',
      relentless: true,
    }
    const a = buildNextFocus(input)
    const b = buildNextFocus({ ...input })
    expect(a).toEqual(b)
    expect(a.domainLabel).toBe('Backend Engineer')
    expect(a.roundLabel).toBe('Interview')
    expect(a.followupDepth).toBe('deep')
    expect(a.relentless).toBe(true)
    expect(a.difficulty).toBe('deep')
  })

  it('falls back to the documented default follow-up depth', () => {
    expect(buildNextFocus({}).followupDepth).toBe(FOLLOW_UP_DEPTH_DEFAULT)
    expect(buildNextFocus({ followupDepth: 'nonsense' }).followupDepth).toBe(FOLLOW_UP_DEPTH_DEFAULT)
    expect(buildNextFocus({ followupDepth: 'light' }).followupDepth).toBe('light')
    for (const d of FOLLOW_UP_DEPTHS) expect(buildNextFocus({ followupDepth: d }).followupDepth).toBe(d)
  })

  it('always returns a non-empty domain label', () => {
    expect(buildNextFocus({}).domainLabel).toBe('General')
    expect(buildNextFocus({ domainLabel: '   ' }).domainLabel).toBe('General')
  })

  it('keeps optional fields out of the config when absent', () => {
    const config = buildNextFocus({})
    expect('voiceStyle' in config).toBe(false)
    expect('kitId' in config).toBe(false)
    expect('runId' in config).toBe(false)
    expect('interviewType' in config).toBe(false)
  })

  it('carries kit and run identifiers when supplied', () => {
    const config = buildNextFocus({ kitId: 'kit_1', runId: 'run_1' })
    expect(config.kitId).toBe('kit_1')
    expect(config.runId).toBe('run_1')
  })

  it('recognises the guided practice modes', () => {
    expect(isGuidedNextFocusMode('solo')).toBe(true)
    expect(isGuidedNextFocusMode('mock')).toBe(true)
    expect(isGuidedNextFocusMode('live')).toBe(false)
    expect(isGuidedNextFocusMode('coding')).toBe(false)
  })
})

describe('session draft carries the interviewer shaping fields', () => {
  it('normalises and defaults every shaping field', () => {
    const draft = normalizeSessionDraft({ mode: 'solo', role: 'Engineer' })
    expect(draft.interviewType).toBe('')
    expect(draft.voiceStyle).toBe('')
    expect(draft.followupDepth).toBe('normal')
    expect(draft.relentless).toBe(false)
    expect(draft.difficulty).toBe('')
    expect(draft.yearsExp).toBe('')
  })

  it('rejects an invalid follow-up depth but keeps a valid one', () => {
    expect(normalizeSessionDraft({ followupDepth: 'turbo' }).followupDepth).toBe('normal')
    expect(normalizeSessionDraft({ followupDepth: 'light' }).followupDepth).toBe('light')
  })

  it('rejects an invalid interview type but keeps a valid one', () => {
    expect(normalizeSessionDraft({ interviewType: 'moonwalk' }).interviewType).toBe('')
    expect(normalizeSessionDraft({ interviewType: 'system-design' }).interviewType).toBe('system-design')
  })

  it('carries the résumé and job description through to the next-focus build', () => {
    const draft = normalizeSessionDraft({
      role: 'Engineer',
      objective: 'Payments',
      resume: 'Built a payments service.',
      jobDescription: 'Senior payments role.',
    })
    const config = buildNextFocus({
      targetRole: draft.role,
      objective: draft.objective,
      hasResume: !!draft.resume,
      hasJobDescription: !!draft.jobDescription,
    })
    expect(config.focus).toContain('ground questions in the candidate resume projects')
    expect(config.focus).toContain('ground questions in the pasted job description')
    expect(config.focus).toContain('candidate focus: Payments')
  })

  it('treats relentless as strictly boolean', () => {
    expect(normalizeSessionDraft({ relentless: 'yes' }).relentless).toBe(false)
    expect(normalizeSessionDraft({ relentless: true }).relentless).toBe(true)
  })
})
