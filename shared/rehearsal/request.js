// Shared request classifier for server-owned staged-grading metering.
// Keep dispatch and quota estimation aligned: only /api/evaluate can invoke the
// rehearsal stages, and clarification takes precedence over comparison.
// Match Express default case-insensitive routing and optional trailing slash.
export function canonicalLlmPath(path) {
  return String(path || '').toLowerCase().replace(/\/$/, '')
}

export function rehearsalOperation(body, path) {
  if (canonicalLlmPath(path) !== '/api/evaluate') return null
  if (body?.config?.rehearsalClarification !== undefined) return 'clarification'
  if (body?.config?.rehearsal !== undefined) return 'comparison'
  return null
}

export function hasStagedGradingRequest(body) {
  return rehearsalOperation(body, '/api/evaluate') !== null
}
