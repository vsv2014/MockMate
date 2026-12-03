import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { analyze } from '../shared/delivery.js'
import { createGeneration, hasEnoughAnswerLength } from './lib/sessionGen.js'

const source = readFileSync(new URL('./Solo.jsx', import.meta.url), 'utf8')
function soloHandler(name) {
  return source.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^  \\}`, 'm'))[0]
}

const question = { role: 'interviewer', text: 'How did you test the service?' }
const candidate = {
  role: 'candidate',
  text: 'I tested the service with a deterministic integration fixture.',
  meta: { spoken: true, wpm: 127, words: 10 },
}
const followUp = { role: 'interviewer', text: 'What did the fixture verify?', kind: 'followup', grounding: null }
const response = {
  ok: true, json: async () => ({ turn: { say: followUp.text, kind: followUp.kind } }),
}
const flush = () => new Promise(resolve => setImmediate(resolve))

function soloHarness() {
  const deps = {
    activeAccountScope: () => 'test', ownerScope: 'test', sessionActiveRef: { current: true }, phaseRef: { current: 'live' },
    turnGen: { current: createGeneration('test') }, retryTranscriptRef: { current: null },
    thinkingRef: { current: false }, ttsBusy: { current: false }, submitLockRef: { current: false }, startLockRef: { current: false },
    transcriptRef: { current: [] }, answerRef: { current: '' }, answerSpokenRef: { current: false }, answerStart: { current: null },
    analyze, hasEnoughAnswerLength, cancelAutoSubmit: vi.fn(),
    setThinking: vi.fn(), setError: vi.fn(), setTranscript: vi.fn(), setAnswer: vi.fn(), setCurrentQuestion: vi.fn(), beginTts: vi.fn(),
    profile: {}, interviewConfigRef: { current: null }, retrieveContext: vi.fn(async () => ''),
    currentSelectedDocIds: () => [], kitScoped: false, config: {}, effProvider: '', lastKind: { current: 'question' },
    apiFetch: vi.fn().mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: 'Synthetic service unavailable' }) }),
  }
  // Exercise the renderer's handlers with the real generation guard and no network or microphone.
  const handlers = new Function(...Object.keys(deps), `
    ${['isActivePractice', 'requestTurn', 'submit', 'retryTurn'].map(soloHandler).join('\n')}
    return { requestTurn, retryTurn, submit }
  `)(...Object.values(deps))
  return {
    ...deps, ...handlers,
    sent: () => deps.apiFetch.mock.calls.map(([, options]) => JSON.parse(options.body).transcript),
  }
}

describe('Solo interviewer request retry', () => {
  it('resends the failed candidate turn and clears the composer on success', async () => {
    const solo = soloHarness()
    solo.apiFetch.mockResolvedValueOnce(response)
    await solo.requestTurn([question, candidate])
    expect(solo.transcriptRef.current).toEqual([question])
    expect(solo.answerRef.current).toBe(candidate.text)

    solo.retryTurn()
    await flush()

    expect(solo.sent()).toEqual([[question, candidate], [question, candidate]])
    expect(solo.transcriptRef.current).toEqual([question, candidate, followUp])
    expect(solo.answerRef.current).toBe('')
  })

  it('allows one opening retry without adding a candidate turn', async () => {
    const solo = soloHarness()
    const pending = Promise.withResolvers()
    solo.apiFetch.mockReturnValue(pending.promise)
    await solo.requestTurn([])
    solo.retryTurn()
    await flush()
    solo.retryTurn()
    await flush()
    expect(solo.sent()).toEqual([[], []])
    pending.resolve(response)
    await flush()
    expect(solo.transcriptRef.current).toEqual([followUp])
  })

  it('rolls back again when a retried candidate request fails', async () => {
    const solo = soloHarness()
    solo.apiFetch.mockRejectedValueOnce(new Error('Synthetic retry failure'))
    await solo.requestTurn([question, candidate])
    solo.retryTurn()
    await flush()

    expect(solo.sent()).toEqual([[question, candidate], [question, candidate]])
    expect(solo.transcriptRef.current).toEqual([question])
    expect(solo.answerRef.current).toBe(candidate.text)
    expect(solo.answerSpokenRef.current).toBe(true)
  })

  it('keeps an edited answer in the composer until Continue is used', async () => {
    const solo = soloHarness()
    solo.apiFetch.mockResolvedValueOnce(response)
    await solo.requestTurn([question, candidate])
    const edited = 'I tested permissions and payload validation.'
    solo.answerRef.current = edited

    solo.retryTurn()
    await flush()
    expect(solo.sent()).toEqual([[question, candidate]])
    expect(solo.answerRef.current).toBe(edited)

    await solo.submit()
    expect(solo.sent()[1][1]).toMatchObject({ role: 'candidate', text: edited })
    expect(solo.answerRef.current).toBe('')
  })

  it('leaves a cancelled retry response out of the transcript', async () => {
    const solo = soloHarness()
    const pending = Promise.withResolvers()
    solo.apiFetch.mockReturnValue(pending.promise)
    await solo.requestTurn([question, candidate])
    solo.retryTurn()
    await flush()
    expect(solo.sent()).toEqual([[question, candidate], [question, candidate]])

    solo.sessionActiveRef.current = false
    solo.turnGen.current.bump()
    pending.resolve(response)
    await flush()
    expect(solo.transcriptRef.current).toEqual([question, candidate])
    expect(solo.beginTts).not.toHaveBeenCalled()
  })
})

describe('replacing a Solo practice question', () => {
  function questionHarness(draft) {
    const deps = {
      practiceQ: '  How would you roll back the canary?  ', busyUi: false,
      window: { confirm: vi.fn() }, answerRef: { current: draft }, answerSpokenRef: { current: true },
      answerStart: { current: 200 }, endConfirmRef: { current: false }, retryTranscriptRef: { current: null },
      cancelAutoSubmit: vi.fn(), setPracticeQ: vi.fn(), setAnswer: vi.fn(), setTranscript: vi.fn(),
      setError: vi.fn(), setEndingEmpty: vi.fn(),
    }
    const submit = new Function(...Object.keys(deps), `return (${soloHandler('applyPracticeQuestion')})`)(...Object.values(deps))
    return { ...deps, submit: () => submit({ preventDefault: vi.fn() }) }
  }

  it('keeps the answer and transcript when the candidate cancels replacement', () => {
    const solo = questionHarness(candidate.text)
    solo.window.confirm.mockReturnValue(false)
    solo.submit()

    expect(solo.window.confirm).toHaveBeenCalledOnce()
    expect(solo.setAnswer).not.toHaveBeenCalled()
    expect(solo.setPracticeQ).not.toHaveBeenCalled()
    expect(solo.setTranscript).not.toHaveBeenCalled()
    expect(solo.answerRef.current).toBe(candidate.text)
  })

  it.each([['accepting a draft discard', candidate.text, 1], ['with an empty answer', '', 0]])(
    'replaces the question %s and starts fresh answer metadata', (_case, draft, confirmations) => {
      const solo = questionHarness(draft)
      solo.window.confirm.mockReturnValue(true)
      solo.submit()

      expect(solo.window.confirm).toHaveBeenCalledTimes(confirmations)
      expect(solo.setTranscript.mock.calls[0][0]([question])).toMatchObject([
        question, { role: 'interviewer', text: 'How would you roll back the canary?' },
      ])
      expect(solo.answerRef.current).toBe('')
      expect(solo.answerSpokenRef.current).toBe(false)
      expect(solo.answerStart.current).toBe(null)
    },
  )
})
