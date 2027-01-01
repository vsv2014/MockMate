// Free-tier session budget guard for Live mode.
//
// Free provider tiers cap tokens per MINUTE (and requests per day), so a
// 1-hour session that starts on strong tiers can die mid-session with
// "API limit exceeded". The Live client tracks answers + tokens already
// seen (the usage gauge) and, once a session passes these budgets, steps
// requests down to the fast tier with concise answers for the rest of the
// session — visible via the budget-saver notice next to the gauge.
//
// Thresholds are provider-agnostic on purpose: real limits differ per
// provider/model/project and change without notice (Dec 2026 docs: free
// Gemini Flash ~20 requests/day, Flash-Lite ~500/day, Groq 100/day and
// 8k tokens/minute — limits are per project, so extra keys from the same
// project do not add quota). These defaults size for a ~1-hour session
// (roughly 30–45 answers): spend the tightest daily caps on strong
// answers only for the first part, then sustainable frugality. Actual
// 429/quota exhaustion is handled reactively by the server-side frugal
// retry (api/_lib/interview.js); this guard keeps requests small so that
// retry rarely has to fire at all. A pinned provider/model is never
// switched by the strategy step-down (the server honors pins); only
// answer length is trimmed.
export const SESSION_TOKEN_BUDGET = 60_000
export const SESSION_ANSWER_BUDGET = 15
// Real-headroom floor: when the provider itself reports remaining tokens in
// the current window (x-ratelimit-remaining-tokens, captured server-side in
// core.js and forwarded on usage events), engage the saver once that drops
// below this floor — two or three typical answers' worth. Deliberately small:
// token windows are usually per-minute and reset, so only a nearly-empty
// window should stick the saver on for the rest of the session.
export const SESSION_QUOTA_TOKEN_FLOOR = 2_000

export function budgetSaverEngaged(
  { tokens = 0, answers = 0, quotaRemainingTokens = null } = {},
  { tokenBudget = SESSION_TOKEN_BUDGET, answerBudget = SESSION_ANSWER_BUDGET, quotaTokenFloor = SESSION_QUOTA_TOKEN_FLOOR } = {},
) {
  const t = Number.isFinite(tokens) ? tokens : 0
  const a = Number.isFinite(answers) ? answers : 0
  const q = Number.isFinite(quotaRemainingTokens) ? quotaRemainingTokens : null
  return t >= tokenBudget || a >= answerBudget || (q !== null && q < quotaTokenFloor)
}
