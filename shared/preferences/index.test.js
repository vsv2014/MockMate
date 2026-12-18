import { describe, expect, it } from 'vitest'
import {
  hostedPreferences,
  mergeAccountPreferences,
  mergePreferences,
  normalizeHostedPreferencePatch,
  normalizeAnswerStyle,
  normalizeAutoSkip,
  normalizeDocThreshold,
  normalizeScreenshotSpeed,
  partitionPreferences,
  PreferenceError,
} from './index.js'

describe('preference ownership', () => {
  it('partitions account-scoped and device-local values explicitly', () => {
    expect(partitionPreferences({ answerStyle: 'detailed', theme: 'dark', sttLanguage: 'en' })).toEqual({
      account: { answerStyle: 'detailed' },
      deviceOnly: { theme: 'dark', sttLanguage: 'en' },
    })
    expect(() => partitionPreferences(JSON.parse('{"__proto__":{"polluted":true}}')))
      .toThrow(PreferenceError)
    expect({}).not.toHaveProperty('polluted')
  })

  it('preserves unspecified account keys under hosted PATCH semantics', () => {
    expect(mergeAccountPreferences(
      { mobilePlaybook: 'old', mobileResponseStyle: 'balanced', theme: 'dark' },
      { mobilePlaybook: ' new rules ' },
    )).toEqual({ mobilePlaybook: 'new rules', mobileResponseStyle: 'balanced' })
  })

  it('rejects rather than synchronizes desktop theme/language at the hosted boundary', () => {
    expect(() => mergeAccountPreferences({}, { theme: 'dark' })).toThrowError(
      expect.objectContaining({ code: 'device_only_preference', fields: ['theme'] }),
    )
    expect(() => mergeAccountPreferences({}, { sttLanguage: 'en' })).toThrowError(
      expect.objectContaining({ code: 'device_only_preference', fields: ['sttLanguage'] }),
    )
  })

  it('validates hosted patches and leniently omits legacy local values on reads', () => {
    expect(normalizeHostedPreferencePatch({ mobileResponseStyle: 'detailed' }))
      .toEqual({ mobileResponseStyle: 'detailed' })
    expect(() => normalizeHostedPreferencePatch({ mobileResponseStyle: 'essay' }))
      .toThrowError(expect.objectContaining({ code: 'preference_value_invalid' }))
    expect(() => normalizeHostedPreferencePatch({ profile: { resume: 'private' } }))
      .toThrowError(expect.objectContaining({ code: 'preferences_invalid_keys' }))
    expect(hostedPreferences({
      mobilePlaybook: ' rules ', mobileResponseStyle: 'balanced',
      theme: 'dark', profile: { resume: 'private' }, unknown: true,
    })).toEqual({ mobilePlaybook: 'rules', mobileResponseStyle: 'balanced' })
  })

  it('supports intentional replacement', () => {
    expect(mergePreferences({ answerStyle: 'concise', autoSkip: 'on' }, { answerStyle: 'detailed' }, {
      strategy: 'replace',
    })).toEqual({ answerStyle: 'detailed' })
  })

  it('detects optimistic conflicts only when the same value changed elsewhere', () => {
    const base = { answerStyle: 'concise', autoSkip: 'on' }
    const current = { answerStyle: 'balanced', autoSkip: 'on' }
    expect(mergePreferences(current, { autoSkip: 'off' }, { strategy: 'optimistic', base }))
      .toEqual({ answerStyle: 'balanced', autoSkip: 'off' })
    expect(() => mergePreferences(current, { answerStyle: 'detailed' }, {
      strategy: 'optimistic', base,
    })).toThrowError(expect.objectContaining({ code: 'preference_conflict', conflicts: ['answerStyle'] }))
    expect(mergePreferences(current, { answerStyle: 'balanced' }, { strategy: 'optimistic', base }))
      .toEqual(current)
  })

  it('clamps and defaults each local preference without changing accepted values', () => {
    expect(normalizeAnswerStyle('detailed')).toBe('detailed')
    expect(normalizeAnswerStyle('essay')).toBe('concise')
    expect(normalizeScreenshotSpeed('fast')).toBe('fast')
    expect(normalizeScreenshotSpeed('quality')).toBe('quality')
    expect(normalizeScreenshotSpeed('turbo')).toBe('quality')
    expect(normalizeAutoSkip('off')).toBe('off')
    expect(normalizeAutoSkip('on')).toBe('on')
    expect(normalizeAutoSkip('sometimes')).toBe('on')
    expect(normalizeDocThreshold(-1)).toBe(0)
    expect(normalizeDocThreshold(2)).toBe(0.6)
    expect(normalizeDocThreshold('0.35')).toBe(0.35)
    expect(normalizeDocThreshold('not-a-number')).toBe(0.2)
  })
})
