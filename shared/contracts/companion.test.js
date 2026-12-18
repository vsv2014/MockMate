import { describe, expect, it } from 'vitest'
import {
  buildCompanionSnapshot,
  companionStorageKey,
  formatCompanionCode,
  isValidCompanionCode,
  isValidCompanionId,
  normalizeCompanionCode,
  normalizeReceivedCompanionSnapshot,
  sanitizeCompanionSnapshot,
} from './companion.js'

describe('canonical companion contract', () => {
  it('shares one bounded hint allowlist between desktop and hosted ingress', () => {
    const input = {
      questionId: 'q-1', question: ' Q '.repeat(1100), status: 'ready',
      hint: {
        opener: 'o'.repeat(1300),
        keyPoints: [' first ', 42, ...Array.from({ length: 10 }, (_, i) => `point ${i}`)],
        watchOut: 'w'.repeat(700), fullAnswer: 'a'.repeat(8200), confidence: 'c'.repeat(100),
        resume: 'never relay', profile: { name: 'never relay' },
      },
      transcript: ['never relay'], audio: 'never relay',
    }
    const desktop = buildCompanionSnapshot(input)
    const hosted = sanitizeCompanionSnapshot(input, new Date('2026-12-18T00:00:00Z')).value
    for (const snapshot of [desktop, hosted]) {
      expect(snapshot.question).toHaveLength(2000)
      expect(snapshot.hint.opener).toHaveLength(1200)
      expect(snapshot.hint.keyPoints).toHaveLength(8)
      expect(snapshot.hint.keyPoints[0]).toBe('first')
      expect(snapshot.hint.watchOut).toHaveLength(600)
      expect(snapshot.hint.fullAnswer).toHaveLength(8000)
      expect(snapshot.hint.confidence).toHaveLength(80)
      expect(snapshot).not.toHaveProperty('transcript')
      expect(snapshot).not.toHaveProperty('audio')
      expect(snapshot.hint).not.toHaveProperty('resume')
      expect(snapshot.hint).not.toHaveProperty('profile')
    }
  })

  it('preserves strict hosted required fields and desktop status fallback', () => {
    expect(buildCompanionSnapshot({ question: 'Q', status: 'invalid' }).status).toBe('waiting')
    expect(sanitizeCompanionSnapshot({ question: 'Q', status: 'invalid' }).error).toBe('Snapshot status is invalid.')
    expect(sanitizeCompanionSnapshot({ status: 'ready' }).error).toBe('A current question is required.')
    expect(buildCompanionSnapshot({ question: ' ' })).toBeNull()
  })

  it('normalizes received native snapshots before rendering', () => {
    const snapshot = normalizeReceivedCompanionSnapshot({
      questionId: 'q', question: ' Q ', status: 'ready', updatedAt: '2026-12-18T00:00:00Z',
      hint: { fullAnswer: 'a'.repeat(9000), sampleAnswer: 'not accepted', extra: 'drop' },
    })
    expect(snapshot.hint.fullAnswer).toHaveLength(8000)
    expect(snapshot.hint).not.toHaveProperty('extra')
    expect(normalizeReceivedCompanionSnapshot({ question: 'Q', status: 'unknown' })).toBeNull()
  })

  it('owns pairing-code and opaque-ID validation plus account-scoped storage keys', () => {
    expect(normalizeCompanionCode(' abcd-efgh-jk23 ')).toBe('ABCDEFGHJK23')
    expect(isValidCompanionCode('ABCD-EFGH-JK23')).toBe(true)
    expect(isValidCompanionCode('ABCD-EFGH-JK20')).toBe(false)
    expect(formatCompanionCode('abcdefghjk23', { validate: true })).toBe('ABCD-EFGH-JK23')
    expect(formatCompanionCode('ABCD-0000-JK23', { validate: true })).toBe('')
    expect(isValidCompanionId('64f000000000000000000010')).toBe(true)
    expect(isValidCompanionId('not-an-id')).toBe(false)
    expect(companionStorageKey('account/a')).toBe('mockmate.phone-companion.id.account%2Fa')
    expect(() => companionStorageKey('')).toThrow('valid account')
  })
})
