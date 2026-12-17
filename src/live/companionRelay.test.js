import { describe, expect, it } from 'vitest'
import { buildCompanionSnapshot, formatCompanionCode } from './companionRelay.js'

describe('phone companion relay allowlist', () => {
  it('shares only the current question and bounded hint fields', () => {
    const snapshot = buildCompanionSnapshot({
      questionId: 'question-1',
      question: '  How do you handle a production incident?  ',
      status: 'ready',
      answer: 'I would first assess impact, then communicate and mitigate.',
      hint: {
        opener: 'Start with impact and ownership.',
        keyPoints: ['Scope the incident', 'Communicate clearly'],
        watchOut: 'Avoid claiming sole credit.',
        confidence: 'evidence',
        incomplete: false,
        resume: 'must never be relayed',
        profile: { name: 'must never be relayed' },
        conversationHistory: [{ text: 'must never be relayed' }],
        recentScreen: 'must never be relayed',
      },
    })

    expect(snapshot).toEqual({
      questionId: 'question-1',
      question: 'How do you handle a production incident?',
      status: 'ready',
      hint: {
        opener: 'Start with impact and ownership.',
        keyPoints: ['Scope the incident', 'Communicate clearly'],
        watchOut: 'Avoid claiming sole credit.',
        fullAnswer: 'I would first assess impact, then communicate and mitigate.',
        confidence: 'evidence',
        incomplete: false,
      },
    })
  })

  it('bounds long content and removes empty or non-text key points', () => {
    const snapshot = buildCompanionSnapshot({
      question: 'Q'.repeat(2100),
      status: 'thinking',
      hint: { keyPoints: [42, '  keep this  ', ...Array.from({ length: 10 }, (_, i) => `point ${i}`)] },
    })
    expect(snapshot.question).toHaveLength(2000)
    expect(snapshot.status).toBe('thinking')
    expect(snapshot.hint.keyPoints).toHaveLength(8)
    expect(snapshot.hint.keyPoints[0]).toBe('keep this')
    expect(buildCompanionSnapshot({ question: '   ' })).toBeNull()
  })

  it('formats the one-time pairing code for manual entry', () => {
    expect(formatCompanionCode('abcd efgh-jk23')).toBe('ABCD-EFGH-JK23')
    expect(formatCompanionCode('')).toBe('')
  })
})
