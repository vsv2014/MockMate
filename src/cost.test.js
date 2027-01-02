import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { estimateCost, PRICING } from './cost.js'
import { MODEL_LIFECYCLE } from '../shared/modelRegistry.js'

describe('estimateCost', () => {
  it('prices current text models using approximate $/1M input and output tokens', () => {
    expect(estimateCost('gpt-6-luna', 1e6, 1e6)).toBeCloseTo(0.1 + 0.5, 5)
    expect(estimateCost('gpt-6-sol', 1e6, 1e6)).toBeCloseTo(2 + 10, 5)
    expect(estimateCost('gpt-6-astra', 1e6, 1e6)).toBeCloseTo(10 + 50, 5)
    // Gemini 3.6/3.8 Flash list price from 2027-01-01 (intro pricing ended).
    expect(estimateCost('gemini-3.8-flash', 1e6, 1e6)).toBeCloseTo(1.5 + 7.5, 5)
    expect(estimateCost('gemini-3.6-flash', 1e6, 1e6)).toBeCloseTo(1.5 + 7.5, 5)
    expect(estimateCost('gemini-3.6-flash', 1e6, 0)).toBeCloseTo(1.5, 5)
    expect(estimateCost('claude-opus-5', 1e6, 0)).toBeCloseTo(5, 5)
    expect(estimateCost('claude-fable-5', 1e6, 1e6)).toBeCloseTo(60, 5)
  })
  it('charges the post-intro Gemini Flash rate in force from 2027-01-01', () => {
    // Google's introductory $0.75/$3.75 ran through 2026-12-31; standard paid-tier
    // pricing for both models doubled to $1.50/$7.50 on 2027-01-01, with thinking
    // tokens billed as output. The gauge must not keep understating by 2x.
    for (const model of ['gemini-3.8-flash', 'gemini-3.6-flash']) {
      expect(estimateCost(model, 1e6, 0)).toBeCloseTo(1.5, 5)
      expect(estimateCost(model, 0, 1e6)).toBeCloseTo(7.5, 5)
    }
    // Flash-Lite kept its rate, so the two rows must stay distinct.
    expect(estimateCost('gemini-3.5-flash-lite', 1e6, 1e6)).toBeCloseTo(0.3 + 2.5, 5)
  })

  it('falls back to a conservative default for unknown models', () => {
    expect(estimateCost('some-new-model', 1e6, 1e6)).toBeCloseTo(1 + 3, 5)
  })
  it('is zero for zero tokens', () => expect(estimateCost('gpt-6-sol', 0, 0)).toBe(0))
  it('carries a dated verification note for the Gemini rows', () => {
    const src = readFileSync(new URL('./cost.js', import.meta.url), 'utf8')
    expect(src).toMatch(/Gemini 3\.6 Flash and 3\.8 Flash[\s\S]{0,400}Verified 2027-01-01/)
    expect(src).toContain('ai.google.dev/gemini-api/docs/pricing')
  })
  it('no specific pricing row references a model the registry marks retired', () => {
    const retiredIds = Object.values(MODEL_LIFECYCLE).flatMap(family =>
      Object.entries(family).filter(([, e]) => e.status === 'retired').map(([id]) => id))
    expect(retiredIds.length).toBeGreaterThan(0)
    // Rows with a top-level "|" are deliberate catch-all fallbacks (e.g.
    // /claude-opus-5|opus/); specific rows must never price a retired model.
    const specificRows = PRICING.filter(([re]) => !re.source.replace(/\(\?:[^()]*\)/g, '').includes('|'))
    expect(specificRows.length).toBeGreaterThan(0)
    for (const [re] of specificRows) {
      for (const id of retiredIds) expect(re.test(id), `${re} matches retired model ${id}`).toBe(false)
    }
  })
})
