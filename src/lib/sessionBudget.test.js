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
})
