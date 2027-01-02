import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PLAN_LIMITS, effectivePlan, estimateLlmUnits, limitFor, normalizePlan, userAllows } from './plans.js'
import { PLANS } from '../../shared/commercial/catalog.js'

describe('plan limits derive from the commercial catalog', () => {
  it('has exactly one definition of every allowance', () => {
    for (const [planId, plan] of Object.entries(PLANS)) {
      expect(PLAN_LIMITS[planId]).toEqual({
        llmCalls: plan.allowances.llmCalls,
        sttSeconds: plan.allowances.sttSeconds,
        maxInputChars: plan.allowances.maxInputChars,
      })
    }
  })

  it('keeps free exactly as it was so no existing user loses anything', () => {
    expect(PLAN_LIMITS.free).toEqual({ llmCalls: 40, sttSeconds: 1800, maxInputChars: 80000 })
  })

  it('gives BYOK zero managed units instead of a silent managed grant', () => {
    expect(limitFor('byok')).toMatchObject({ llmCalls: 0, sttSeconds: 0 })
  })

  it('fails closed to free for unknown plans', () => {
    expect(limitFor('platinum')).toEqual(PLAN_LIMITS.free)
    expect(normalizePlan('platinum')).toBe('free')
    expect(normalizePlan('')).toBe('free')
    expect(normalizePlan(undefined)).toBe('free')
  })
})

describe('effective plan resolution', () => {
  it('maps the legacy max tier forward to pro', () => {
    expect(effectivePlan({ plan: 'max' })).toBe('pro')
    expect(limitFor('max')).toEqual(PLAN_LIMITS.pro)
  })

  it('normalizes case and whitespace from stored values', () => {
    expect(effectivePlan({ plan: '  STUDENT ' })).toBe('student')
  })

  it('expires paid access at planExpiry without needing a cron job', () => {
    const past = new Date(Date.now() - 1000).toISOString()
    const future = new Date(Date.now() + 86400000).toISOString()
    expect(effectivePlan({ plan: 'student', planExpiry: past })).toBe('free')
    expect(effectivePlan({ plan: 'student', planExpiry: future })).toBe('student')
    expect(effectivePlan({ plan: 'student', planExpiry: new Date(Date.now()).toISOString() })).toBe('free')
  })

  it('treats a missing user as free rather than throwing', () => {
    expect(effectivePlan(null)).toBe('free')
    expect(effectivePlan(undefined)).toBe('free')
  })
})

describe('server-side entitlement checks', () => {
  let previousEnv
  beforeEach(() => { previousEnv = { ...process.env } })
  afterEach(() => { process.env = previousEnv })

  it('reflects the effective (not stored) plan', () => {
    const expired = { plan: 'pro', planExpiry: new Date(Date.now() - 1000).toISOString() }
    expect(userAllows({ plan: 'pro' }, 'advancedWorkflows')).toBe(true)
    expect(userAllows(expired, 'advancedWorkflows')).toBe(false)
  })

  it('denies unknown features instead of defaulting to allowed', () => {
    expect(userAllows({ plan: 'pro' }, 'madeUpFeature')).toBe(false)
  })
})

describe('unit estimation is unchanged by the catalog split', () => {
  it('still prices a small request at one unit and caps a large one at five', () => {
    expect(estimateLlmUnits({ text: 'hello' }, '/api/hint')).toBe(1)
    expect(estimateLlmUnits({ text: 'x'.repeat(120000) }, '/api/hint')).toBe(5)
  })
})
