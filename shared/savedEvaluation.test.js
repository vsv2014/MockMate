import { describe, expect, it } from 'vitest'
import { hasValidEvaluationScore, isSavedEvaluationEligible, matchesExpectedTranscript, withScoredEvaluation } from './savedEvaluation.js'

const transcript = [{ role: 'interviewer', text: 'Question' }, { role: 'candidate', text: 'Practice answer' }]
const saved = { id: 'run', mode: 'live', score: null, captureStatus: 'captured', evaluationStatus: 'failed', transcript }

describe('conditional saved evaluation', () => {
  it('accepts finite numeric scores across the full range', () => {
    for (const overallScore of [0, 74.5, 100]) expect(hasValidEvaluationScore({ overallScore })).toBe(true)
    for (const overallScore of [null, undefined, false, '74', NaN, Infinity, -1, 101]) {
      expect(hasValidEvaluationScore({ overallScore })).toBe(false)
    }
  })

  it('requires a captured, unscored Live row with candidate speech and a retryable status', () => {
    for (const evaluationStatus of ['pending', 'failed', 'cancelled']) {
      expect(isSavedEvaluationEligible({ ...saved, evaluationStatus })).toBe(true)
    }
    for (const changes of [
      { mode: 'solo' }, { score: 0 }, { captureStatus: 'interrupted' }, { evaluationStatus: 'scored' },
      { transcript: undefined }, { transcript: [transcript[0], { role: 'candidate', text: '  ' }] },
    ]) {
      expect(isSavedEvaluationEligible({ ...saved, ...changes })).toBe(false)
    }
  })

  it('requires the same stored transcript when one is supplied', () => {
    expect(matchesExpectedTranscript(transcript)).toBe(true)
    expect(matchesExpectedTranscript(transcript, structuredClone(transcript))).toBe(true)
    expect(matchesExpectedTranscript(transcript, [transcript[1], transcript[0]])).toBe(false)
    expect(matchesExpectedTranscript(transcript, [transcript[0], { ...transcript[1], text: 'Revised answer' }])).toBe(false)
  })

  it('projects a scored report without changing captured content or metadata', () => {
    const row = { ...saved, ts: 170, setup: { source: 'live' }, note: 'evaluate_error', verdict: 'Previous failure' }
    const report = { overallScore: 74.5 }
    expect(withScoredEvaluation(row, report)).toStrictEqual({
      ...row, evaluationStatus: 'scored', report, score: 74.5, verdict: null, note: undefined,
    })
    expect(row.evaluationStatus).toBe('failed')
    expect(row.note).toBe('evaluate_error')
  })
})
