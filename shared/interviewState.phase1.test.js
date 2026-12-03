import { describe, it, expect } from 'vitest'
import { createInterviewState } from './interviewState.js'

describe('InterviewState Phase 1 authorities', () => {
  it('marks unanswered questions superseded when a new question opens', () => {
    const state = createInterviewState({ profile: { targetRole: 'SWE' } })
    const q1 = state.commitQuestion('Design IRCTC.', { questionType: 'system_design', isFollowUp: false, classifierVersion: 't' })
    const q2 = state.commitQuestion('What are your strengths?', { questionType: 'experience', isFollowUp: false, classifierVersion: 't' })
    state.supersedeOpenQuestions(q2.id, 'new_question')
    expect(state.getQuestion(q1.id).status).toBe('superseded')
    expect(state.getQuestion(q2.id).status).toBe('committed')
  })

  it('terminal cancel/fail keep question text visible', () => {
    const state = createInterviewState()
    const q = state.commitQuestion('What are your strengths?', { questionType: 'experience', isFollowUp: false, classifierVersion: 't' })
    state.markQuestionCancelled(q.id, 'skip')
    expect(state.getQuestion(q.id).status).toBe('cancelled')
    expect(state.getUiQuestions().some(u => u.questionId === q.id && u.text.includes('strengths'))).toBe(true)

    const q2 = state.commitQuestion('Why Redis?', { questionType: 'follow_up', isFollowUp: true, classifierVersion: 't' })
    state.markQuestionFailed(q2.id, 'provider')
    expect(state.getQuestion(q2.id).status).toBe('failed')
  })

  it('speechTurns are the history authority (interviewer + candidate)', () => {
    const state = createInterviewState()
    state.commitQuestion('Q1', { questionType: 'experience', isFollowUp: false, classifierVersion: 't' })
    state.recordCandidate('I led payments')
    const hist = state.getLlmHistory({ includeLastAnswer: false })
    expect(hist.map(t => t.role)).toEqual(['interviewer', 'candidate'])
  })

  it('keeps a coding screenshot and its answer available without recording it as speech', () => {
    const state = createInterviewState()
    state.commitQuestion('What did you learn from the outage?', null, { source: 'stt_capture' })
    const screen = state.commitQuestion('Find the bug in the screenshot.', null, { source: 'screen_f7' })
    state.commitAnswer({ questionId: screen.id, generationId: 'screen-answer', text: 'Check the loop boundary.' })
    state.recordCandidate('I would start by checking the logs.')

    expect(state.getUiQuestions()).toContainEqual(expect.objectContaining({ questionId: screen.id, text: screen.text }))
    expect(state.getLlmHistory({ includeLastAnswer: true }).at(-1)).toEqual({
      role: 'assistant',
      text: 'Prior question: Find the bug in the screenshot.\nAI suggestion: Check the loop boundary.',
    })
    expect(state.getSnapshot().speechTurns.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: 'interviewer', text: 'What did you learn from the outage?' },
      { role: 'candidate', text: 'I would start by checking the logs.' },
    ])
  })

  it('records only actual spoken refinements when a screenshot question is updated', () => {
    const state = createInterviewState()
    const screen = state.commitQuestion('Find the bug in the screenshot.', null, { source: 'screen_f7' })
    state.commitQuestion('Revised screenshot text.', null, {
      questionId: screen.id,
      source: 'stt_refinement',
    })
    expect(state.getSnapshot().speechTurns).toEqual([])

    const refinements = ['Write that in Java.', 'Include a test.']
    for (const text of refinements) {
      state.commitQuestion(`${state.getQuestion(screen.id).text}\nInterviewer instruction: ${text}`, null, {
        questionId: screen.id,
        source: 'stt_refinement',
        spokenRefinement: text,
      })
    }
    expect(state.getQuestion(screen.id)).toMatchObject({ source: 'screen_f7', text: expect.stringContaining('Revised screenshot text.') })
    expect(state.getLlmHistory()).toEqual(refinements.map(text => ({ role: 'interviewer', text })))
  })
})


describe('previous answer context', () => {
  it('includes a complete suggestion only when requested, without changing speech history', () => {
    const state = createInterviewState()
    const q = state.commitQuestion('Design RAG', { questionType: 'system_design' })
    const answer = 'retrieval details '.repeat(100)
    state.commitAnswer({ questionId: q.id, generationId: 'g1', text: answer })
    expect(state.getLlmHistory({ includeLastAnswer: true }).at(-1)).toMatchObject({ role: 'assistant', text: expect.stringContaining(answer) })
    expect(state.getLlmHistory().some(t => t.role === 'assistant')).toBe(false)
  })
  it('does not reuse an incomplete answer as a complete suggestion', () => {
    const state = createInterviewState()
    const q = state.commitQuestion('Design RAG', { questionType: 'system_design' })
    state.commitAnswer({ questionId: q.id, generationId: 'g1', text: 'partial', incomplete: true })
    expect(state.getLlmHistory({ includeLastAnswer: true }).some(t => t.role === 'assistant')).toBe(false)
  })
})

describe('pending question history preview (early answer start)', () => {
  it('matches the post-commit history exactly, including the 12-turn window shift and last suggestion', () => {
    const state = createInterviewState()
    for (let i = 0; i < 7; i++) {
      const q = state.commitQuestion(`Question ${i}?`, { questionType: 'technical' })
      state.recordCandidate(`Candidate answer ${i} with enough words`)
      if (i === 6) state.commitAnswer({ questionId: q.id, generationId: `g${i}`, text: `Suggestion ${i}` })
    }
    const next = 'How would you shard the user table?'
    const preview = state.getLlmHistory({ limit: 12, includeLastAnswer: true, pendingInterviewerText: `  ${next}  ` })
    state.commitQuestion(next, { questionType: 'system_design' })
    const committed = state.getLlmHistory({ limit: 12, includeLastAnswer: true })
    expect(JSON.stringify(preview)).toBe(JSON.stringify(committed))
    expect(committed.filter(t => t.role !== 'assistant')).toHaveLength(12)
    expect(committed.at(-2)).toEqual({ role: 'interviewer', text: next })
  })

  it('leaves history untouched when no pending question is given', () => {
    const state = createInterviewState()
    state.commitQuestion('Design RAG', { questionType: 'system_design' })
    expect(state.getLlmHistory({ pendingInterviewerText: '' })).toEqual(state.getLlmHistory())
  })
})
