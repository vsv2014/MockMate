// Shared request classifier for server-owned staged-grading metering.
// Keep dispatch and quota estimation aligned: only /api/evaluate can invoke the
// rehearsal stages, and clarification takes precedence over comparison.
export function rehearsalOperation(body, path) {
  if (path !== '/api/evaluate') return null
  if (body?.config?.rehearsalClarification !== undefined) return 'clarification'
  if (body?.config?.rehearsal !== undefined) return 'comparison'
  return null
}

export function hasStagedGradingRequest(body) {
  return rehearsalOperation(body, '/api/evaluate') !== null
}
