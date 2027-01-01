import { describe, expect, it } from 'vitest'
import {
  SESSION_TOKEN_BUDGET, SESSION_ANSWER_BUDGET, budgetSaverEngaged,
} from './sessionBudget.js'

describe('free-tier session budget guard', () => {
  it('stays off below both budgets (early-session full quality)', () => {
    expect(budgetSaverEngaged({ tokens: 0, answers: 0 })).toBe(false)
    expect(budgetSaverEngaged({ tokens: SESSION_TOKEN_BUDGET - 1, answers: SESSION_ANSWER_BUDGET - 1 })).toBe(false)
  })

  it('engages at the answer budget (long-session step-down)', () => {
    expect(budgetSaverEngaged({ tokens: 1000, answers: SESSION_ANSWER_BUDGET })).toBe(true)
    expect(budgetSaverEngaged({ tokens: 1000, answers: SESSION_ANSWER_BUDGET + 20 })).toBe(true)
  })

  it('engages at the token budget even with few answers (vision-heavy sessions)', () => {
    expect(budgetSaverEngaged({ tokens: SESSION_TOKEN_BUDGET, answers: 3 })).toBe(true)
  })

  it('tolerates missing or non-finite counters', () => {
    expect(budgetSaverEngaged()).toBe(false)
    expect(budgetSaverEngaged({ tokens: NaN, answers: undefined })).toBe(false)
  })

  it('honours custom limits', () => {
    expect(budgetSaverEngaged({ tokens: 10, answers: 1 }, { tokenBudget: 5, answerBudget: 99 })).toBe(true)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1 }, { tokenBudget: 500, answerBudget: 99 })).toBe(false)
  })

  it('engages when provider-reported token headroom is nearly gone', () => {
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 0 })).toBe(true)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 1_999 })).toBe(true)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 2_000 })).toBe(false)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 50_000 })).toBe(false)
  })

  it('does not engage on a token dip alone when request headroom remains', () => {
    // Per-minute token windows reset within the minute: two long answers can
    // dip tokens under the floor while requests are plentiful — not a saver.
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 1000, quotaRemainingRequests: 5 })).toBe(false)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 1000, quotaRemainingRequests: 1 })).toBe(true)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: 1000, quotaRemainingRequests: 0 })).toBe(true)
  })

  it('ignores absent or non-finite headroom (providers that send no headers)', () => {
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: null })).toBe(false)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: undefined })).toBe(false)
    expect(budgetSaverEngaged({ tokens: 10, answers: 1, quotaRemainingTokens: NaN })).toBe(false)
  })
})
