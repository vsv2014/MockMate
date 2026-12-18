import { describe, it, expect } from 'vitest'
import { createGeneration as canonicalCreateGeneration } from '../../shared/auth/sessionGeneration.js'
import { createGeneration, hasEnoughAnswerLength, createSessionId } from './sessionGen.js'
import { shouldTriggerHint } from '../useSystemAudio.js'

describe('sessionGen compatibility surface', () => {
  it('re-exports the canonical generation owner', () => {
    expect(createGeneration).toBe(canonicalCreateGeneration)
  })

  it('createSessionId is unique-ish', () => {
    const a = createSessionId()
    const b = createSessionId()
    expect(a).not.toBe(b)
    expect(a.startsWith('s_')).toBe(true)
  })
})

describe('hasEnoughAnswerLength (CJK-safe)', () => {
  it('accepts 3+ English words', () => {
    expect(hasEnoughAnswerLength('I built systems')).toBe(true)
  })
  it('rejects tiny English', () => {
    expect(hasEnoughAnswerLength('yes')).toBe(false)
  })
  it('accepts dense CJK without spaces', () => {
    expect(hasEnoughAnswerLength('我在上一家公司负责后端架构')).toBe(true)
  })
})

describe('shouldTriggerHint', () => {
  it('never triggers on candidate speech', () => {
    expect(shouldTriggerHint('Can you repeat the question?', { isCandidate: true })).toBe(false)
  })
  it('allows short follow-ups after a prior question', () => {
    expect(shouldTriggerHint('Why?', { hadPriorQuestion: true })).toBe(true)
  })
  it('blocks short chatter without prior question', () => {
    expect(shouldTriggerHint('Why?', { hadPriorQuestion: false })).toBe(false)
  })
})
