import { describe, expect, it } from 'vitest'
import { makePolicyReviewEvidence, makeReplayInput, makeReplayReport, readReplayInput, readReplayReport, replayMatchesTrace } from './operationsReplay.js'

const failedRequest = { route: '/api/analyze-screen', status: 'failed', requestId: 'scr_12345_abcde', mode: 'byok',
  httpStatus: 429, code: 'VISION_RATE_LIMITED', retryAfterMs: 137_000 }
const result = { commit: 'a'.repeat(40), worktree: 'clean', policyDigest: 'b'.repeat(16), policySource: 'candidate', outcome: 'passed' }
const preview = { changed: true, currentDigest: 'c'.repeat(16), proposedDigest: result.policyDigest }

describe('operations replay exchange', () => {
  it('exports only allowlisted fields and requires the supported typed failure', () => {
    const input = makeReplayInput({ ...failedRequest, sessionId: 'private_session', stages: [{ answer: 'private content' }] })
    expect(input.trace).toEqual({ requestId: 'scr_12345_abcde', mode: 'byok', httpStatus: 429, code: 'VISION_RATE_LIMITED', retryAfterMs: 137_000 })
    expect(readReplayInput({ ...input, trace: { ...input.trace, accountScope: 'private_scope' } })).toEqual(input)
    expect(makeReplayInput({ ...failedRequest, status: 'completed' })).toBeNull()
    expect(makeReplayInput({ ...failedRequest, code: 'upstream_custom_text' })).toBeNull()
    expect(makeReplayInput({ ...failedRequest, requestId: 'sk-not-an-opaque-id' })).toBeNull()
    expect(() => readReplayInput({ ...input, fixtureVersion: 99 })).toThrow(/Unsupported/)
  })

  it('binds only a passing replay for the exact trace and proposed policy', () => {
    const input = makeReplayInput(failedRequest)
    const report = makeReplayReport({ input, result, baseline: { ...result, outcome: 'failed' } })
    expect(readReplayReport({ ...report, generatedAnswer: 'private output' })).toEqual(report)
    expect(replayMatchesTrace(report, input)).toBe(true)
    expect(replayMatchesTrace(report, makeReplayInput({ ...failedRequest, requestId: 'scr_12345_bcdef' }))).toBe(false)
    expect(replayMatchesTrace(report, makeReplayInput({ ...failedRequest, retryAfterMs: 4000 }))).toBe(false)
    expect(makePolicyReviewEvidence(preview, report)).toMatchObject({ replay: report, proposedDigest: preview.proposedDigest })
    expect(makePolicyReviewEvidence({ ...preview, proposedDigest: 'd'.repeat(16) }, report)).toBeNull()
    expect(makePolicyReviewEvidence(preview, makeReplayReport({ input, result: { ...result, outcome: 'failed' } }))).toBeNull()
    expect(makePolicyReviewEvidence(preview, makeReplayReport({ result }))).toBeNull()
  })
})
