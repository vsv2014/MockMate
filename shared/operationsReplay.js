// Versioned, content-free exchange format shared by desktop Operations and the local CLI.
export const SCREEN_RATE_REPLAY = Object.freeze({
  id: 'screenshot_retry_after', version: 1, route: '/api/analyze-screen',
  provider: 'custom_vision', model: 'operations-replay-vision-v1',
})
export const MAX_REPLAY_FILE_BYTES = 16 * 1024
const TRACE_FORMAT = 'mockmate-operations-replay-input-v1'
const REPORT_FORMAT = 'mockmate-operations-replay-result-v1'
const ID = /^scr_[a-z0-9]{1,16}_[a-z0-9]{1,8}$/
const COMMIT = /^[a-f0-9]{40,64}$/
const DIGEST = /^[a-f0-9]{16}$/
const DAY_MS = 86_400_000

function rateLimitTrace(trace) {
  if (typeof trace?.requestId !== 'string' || !ID.test(trace.requestId) ||
      trace.httpStatus !== 429 || trace.code !== 'VISION_RATE_LIMITED' ||
      !['byok', 'managed'].includes(trace.mode)) return null
  const { requestId, mode, httpStatus, code, retryAfterMs } = trace
  return { requestId, mode, httpStatus, code, retryAfterMs: Number.isSafeInteger(retryAfterMs) &&
    retryAfterMs > 0 && retryAfterMs <= DAY_MS ? retryAfterMs : null }
}

export function makeReplayInput(request) {
  if (request?.route !== SCREEN_RATE_REPLAY.route || request.status !== 'failed') return null
  const trace = rateLimitTrace(request)
  if (!trace) return null
  return { format: TRACE_FORMAT, caseId: SCREEN_RATE_REPLAY.id, fixtureVersion: SCREEN_RATE_REPLAY.version, trace }
}

export function readReplayInput(value) {
  const trace = rateLimitTrace(value?.trace)
  if (value?.format !== TRACE_FORMAT || value.caseId !== SCREEN_RATE_REPLAY.id ||
      value.fixtureVersion !== SCREEN_RATE_REPLAY.version || !trace) throw new Error('Unsupported screenshot replay trace')
  return { format: TRACE_FORMAT, caseId: SCREEN_RATE_REPLAY.id, fixtureVersion: SCREEN_RATE_REPLAY.version, trace }
}

function runResult(value) {
  if (!DIGEST.test(value?.policyDigest || '') || !['passed', 'failed'].includes(value.outcome) ||
      !['bundled', 'candidate'].includes(value.policySource) ||
      !['clean', 'dirty', 'unknown'].includes(value.worktree) ||
      (value.commit !== null && !COMMIT.test(value.commit || '')) || (value.worktree !== 'unknown' && !value.commit)) {
    throw new Error('Invalid replay result')
  }
  const { commit, worktree, policyDigest, policySource, outcome } = value
  return { commit, worktree, policyDigest, policySource, outcome }
}

export function makeReplayReport({ input = null, result, baseline = null }) {
  return { format: REPORT_FORMAT, fixture: SCREEN_RATE_REPLAY, input: input && readReplayInput(input),
    result: runResult(result), baseline: baseline && runResult(baseline) }
}

export function readReplayReport(value) {
  const fixture = value?.fixture
  if (value?.format !== REPORT_FORMAT || fixture?.id !== SCREEN_RATE_REPLAY.id ||
      fixture.version !== SCREEN_RATE_REPLAY.version || fixture.route !== SCREEN_RATE_REPLAY.route ||
      fixture.provider !== SCREEN_RATE_REPLAY.provider || fixture.model !== SCREEN_RATE_REPLAY.model) {
    throw new Error('Unsupported screenshot replay result')
  }
  return makeReplayReport(value)
}

export function replayMatchesTrace(report, input) {
  return Boolean(report?.input && input && JSON.stringify(report.input) === JSON.stringify(input))
}

// Review evidence annotates an operator-approved workflow. It has no authorization role.
export function makePolicyReviewEvidence(preview, report) {
  if (!preview?.changed || !report?.input || report.result.outcome !== 'passed' ||
      report.result.policySource !== 'candidate' || report.result.policyDigest !== preview.proposedDigest ||
      !DIGEST.test(preview.currentDigest || '') || preview.currentDigest === preview.proposedDigest) return null
  return { format: 'mockmate-operations-policy-review-v1',
    currentDigest: preview.currentDigest, proposedDigest: preview.proposedDigest,
    replay: readReplayReport(report) }
}

export function readPolicyReviewEvidence(value) {
  if (value?.format !== 'mockmate-operations-policy-review-v1') throw new Error('Unsupported policy review evidence')
  const evidence = makePolicyReviewEvidence({ ...value, changed: true }, readReplayReport(value.replay))
  if (!evidence) throw new Error('Review evidence needs a passing replay for the proposed policy')
  return evidence
}
