const MAX_QUESTION_LENGTH = 2000
const MAX_ANSWER_LENGTH = 8000
const MAX_KEY_POINTS = 8
const VALID_STATUSES = new Set(['waiting', 'thinking', 'ready', 'failed'])

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/**
 * The desktop-to-phone contract is deliberately an allowlist: one current question
 * and its hint only. Never pass audio, transcript history, profile, RAG context,
 * résumé, or screen captures to the companion relay.
 */
export function buildCompanionSnapshot({ question, questionId, status, hint, answer } = {}) {
  const cleanQuestion = text(question, MAX_QUESTION_LENGTH)
  if (!cleanQuestion) return null
  const safeStatus = VALID_STATUSES.has(status) ? status : 'waiting'
  const source = hint && typeof hint === 'object' && !Array.isArray(hint) ? hint : null
  let safeHint = null

  if (source) {
    const keyPoints = Array.isArray(source.keyPoints)
      ? source.keyPoints.filter(value => typeof value === 'string').map(value => text(value, 500)).filter(Boolean).slice(0, MAX_KEY_POINTS)
      : []
    const fullAnswer = text(answer || source.fullAnswer || source.sampleAnswer, MAX_ANSWER_LENGTH)
    const candidate = {
      opener: text(source.opener, 1200),
      keyPoints,
      watchOut: text(source.watchOut, 600),
      fullAnswer,
      confidence: text(source.confidence, 80),
      incomplete: source.incomplete === true,
    }
    if (candidate.opener || candidate.keyPoints.length || candidate.watchOut || candidate.fullAnswer) safeHint = candidate
  }

  return {
    questionId: text(questionId, 120),
    question: cleanQuestion,
    status: safeStatus,
    hint: safeHint,
  }
}

export function formatCompanionCode(code) {
  const value = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return value.match(/.{1,4}/g)?.join('-') || ''
}
