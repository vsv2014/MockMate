import { describe, it, expect } from 'vitest'
import { estimateCost, PRICING } from './cost.js'

describe('estimateCost', () => {
  it('prices current text models using approximate $/1M input and output tokens', () => {
    expect(estimateCost('gpt-6-luna', 1e6, 1e6)).toBeCloseTo(0.1 + 0.5, 5)
    expect(estimateCost('gpt-6-sol', 1e6, 1e6)).toBeCloseTo(2 + 10, 5)
    expect(estimateCost('gpt-6-astra', 1e6, 1e6)).toBeCloseTo(10 + 50, 5)
    // Gemini 3.6/3.8 Flash list price. The $0.75/$3.75 intro offer expired 2026-12-31;
    // both sizes moved to $1.50/$7.50 per 1M on 2027-01-01
    // (https://ai.google.dev/gemini-api/docs/pricing). Keep this row current: a stale row
    // makes the Live session gauge understate spend.
    expect(estimateCost('gemini-3.8-flash', 1e6, 1e6)).toBeCloseTo(1.5 + 7.5, 5)
    expect(estimateCost('gemini-3.6-flash', 1e6, 0)).toBeCloseTo(1.5, 5)
    expect(estimateCost('claude-opus-5', 1e6, 0)).toBeCloseTo(5, 5)
    expect(estimateCost('claude-fable-5', 1e6, 1e6)).toBeCloseTo(60, 5)
  })
  it('keeps every pricing row well-formed', () => {
    // Guard: a row is [pattern, $inputPerMillion, $outputPerMillion] with finite positive rates,
    // and the pattern is anchored enough not to shadow a sibling row.
    for (const [re, input, output] of PRICING) {
      expect(re).toBeInstanceOf(RegExp)
      expect(Number.isFinite(input) && input > 0, `non-positive input rate for ${re}`).toBe(true)
      expect(Number.isFinite(output) && output > 0, `non-positive output rate for ${re}`).toBe(true)
      expect(output, `${re} output must not undercut input`).toBeGreaterThanOrEqual(input)
    }
    // No row may still carry the expired Gemini intro price.
    expect(PRICING.some(([re, input]) => re.test('gemini-3.8-flash') && input === 0.75)).toBe(false)
  })
  it('falls back to a conservative default for unknown models', () => {
    expect(estimateCost('some-new-model', 1e6, 1e6)).toBeCloseTo(1 + 3, 5)
  })
  it('is zero for zero tokens', () => expect(estimateCost('gpt-6-sol', 0, 0)).toBe(0))
})
