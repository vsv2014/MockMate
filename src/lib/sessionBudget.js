// Free-tier session budget guard for Live mode.
//
// Free provider tiers cap tokens per MINUTE (and requests per day), so a
// 1-hour session that starts on strong tiers can die mid-session with
// "API limit exceeded". The Live client tracks answers + tokens already
// seen (the usage gauge) and, once a session passes these budgets, steps
// requests down to the fast tier with concise answers for the rest of the
// session — visible via the budget-saver notice next to the gauge.
//
// Thresholds are provider-agnostic on purpose: real per-minute windows
// differ per provider/tier and change without notice. These defaults size
// for a ~1-hour session (roughly 30–45 answers): full quality for the
// first part, sustainable frugality for the second half. Actual 429/quota
// exhaustion is handled reactively by the server-side frugal retry
// (api/_lib/interview.js); this guard keeps requests small so that retry
// rarely has to fire at all. A pinned provider/model is never switched by
// the strategy step-down (the server honors pins); only answer length is
// trimmed.
export const SESSION_TOKEN_BUDGET = 60_000
export const SESSION_ANSWER_BUDGET = 22

export function budgetSaverEngaged(
  { tokens = 0, answers = 0 } = {},
  { tokenBudget = SESSION_TOKEN_BUDGET, answerBudget = SESSION_ANSWER_BUDGET } = {},
) {
  const t = Number.isFinite(tokens) ? tokens : 0
  const a = Number.isFinite(answers) ? answers : 0
  return t >= tokenBudget || a >= answerBudget
}
