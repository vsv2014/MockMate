export function hasValidEvaluationScore(report) {
  const score = report?.overallScore
  return Number.isFinite(score) && score >= 0 && score <= 100
}

// This rule requires the complete stored row, including its captured transcript.
export function isSavedEvaluationEligible(row) {
  return row?.mode === 'live' && row.score == null && row.captureStatus === 'captured'
    && ['pending', 'failed', 'cancelled'].includes(row.evaluationStatus)
    && Array.isArray(row.transcript)
    && row.transcript.some(turn => turn?.role === 'candidate' && String(turn.text || '').trim())
}

export function matchesExpectedTranscript(transcript, expectedTranscript) {
  return !expectedTranscript || JSON.stringify(transcript) === JSON.stringify(expectedTranscript)
}

export function withScoredEvaluation(row, report) {
  return {
    ...row, evaluationStatus: 'scored', report, score: report.overallScore,
    verdict: report.verdict || null, note: undefined,
  }
}
