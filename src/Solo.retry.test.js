import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyze } from '../shared/delivery.js'
import { createGeneration, createSessionId, hasEnoughAnswerLength } from './lib/sessionGen.js'

import { approveSelectedSource, previewSelectedSource } from './lib/connectedSources.js'
import { activeAccountScope } from './lib/accountScope.js'
import { buildInterviewConfig } from './lib/interviewConfig.js'
import { getKitSelectedDocIds, getSelectedDocIds, listKitDocs, retrieveContext, setKitDocSelected } from './lib/docs.js'

const { embeddingFetch } = vi.hoisted(() => ({ embeddingFetch: vi.fn() }))
vi.mock('./lib/apiClient', () => ({ apiFetch: embeddingFetch }))

afterEach(() => {
  vi.unstubAllGlobals()
  embeddingFetch.mockReset()
})

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
  }
}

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

function soloHarness(overrides = {}) {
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
  Object.assign(deps, overrides)
  // Exercise the renderer's handlers with the real generation guard and no network or microphone.
  const handlers = new Function(...Object.keys(deps), `
    ${['isActivePractice', 'requestTurn', 'submit', 'retryTurn', 'start'].map(soloHandler).join('\n')}
    return { requestTurn, retryTurn, submit, start }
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

describe('Solo reviewed Kit grounding', () => {
  const reviewedKitCases = [
    { label: 'connected notes', notes: {
      provider: 'github', connectedAccountId: 'fixture-account',
      sourceId: 'example/notes:rollback.md', title: 'Rollback notes',
      text: 'Kubernetes rollback uses release revision history.',
      selectedByUser: true, kitId: 'rollback-kit',
    } },
    { label: 'public job description', notes: {
      provider: 'publicjob', connectedAccountId: null, accountLabel: '',
      sourceId: 'https://boards.greenhouse.io/acme/jobs/4711', title: 'Platform Engineer — Acme',
      text: 'Canonical URL: https://boards.greenhouse.io/acme/jobs/4711\nKubernetes rollback uses release revision history.',
      selectedByUser: true, kitId: 'rollback-kit', revision: 'rev-1',
    } },
  ]
  it.each(reviewedKitCases)('sends only explicitly enabled imported Kit $label when embeddings and connectors are unavailable', async ({ notes }) => {
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('sessionStorage', memoryStorage())
    sessionStorage.setItem('mm-active-account-scope', 'test')
    const connectorRequest = vi.fn().mockRejectedValue(new Error('Connector unavailable'))
    vi.stubGlobal('window', { electronAPI: { connectors: { request: connectorRequest } } })
    embeddingFetch.mockRejectedValue(new Error('Embedding provider unavailable'))
    const kitId = 'rollback-kit'
    const preview = await previewSelectedSource(notes)
    const { record } = await approveSelectedSource(preview, notes, { approved: true })
    expect(await approveSelectedSource(preview, notes, { approved: true })).toMatchObject({
      existing: true, record: { documentId: record.documentId },
    })
    expect(listKitDocs(kitId)).toHaveLength(1)
    const other = { ...notes, kitId: 'other-kit', text: 'Kubernetes rollback uses release revision history. Other Kit only.' }
    const foreign = await approveSelectedSource(await previewSelectedSource(other), other, { approved: true })
    setKitDocSelected(other.kitId, foreign.record.documentId, true)
    expect(getKitSelectedDocIds(other.kitId)).toEqual([foreign.record.documentId])

    const interviewFetch = vi.fn().mockResolvedValue(response)
    const currentSelectedDocIds = new Function('kitScoped', 'kitId', 'getKitSelectedDocIds', 'getSelectedDocIds',
      source.match(/^  function currentSelectedDocIds\(\).*$/m)[0] + '\nreturn currentSelectedDocIds'
    )(true, kitId, getKitSelectedDocIds, getSelectedDocIds)
    // Run the production start handler, including its selection snapshot and opening turn.
    // Stub UI, draft cleanup and background prewarming; retrieval itself remains real.
    const startPractice = async () => {
      const solo = soloHarness({
        currentSelectedDocIds, activeAccountScope, ownerScope: activeAccountScope(), kitId, kitScoped: true,
        kitName: 'Rollback practice', profile: { targetRole: 'Kubernetes rollback release revision history' },
        getKitSelectedDocIds, getSelectedDocIds, retrieveContext, apiFetch: interviewFetch,
        phaseRef: { current: 'setup' }, sessionActiveRef: { current: false },
        canStartSolo: true, noProviders: false, draftScope: 'test',
        clearSoloDraft: vi.fn(), setResumeDraft: vi.fn(), createSessionId, sessionIdRef: { current: null },
        ttsGen: { current: createGeneration('test') }, endConfirmRef: { current: false },
        setEndingEmpty: vi.fn(), setClock: vi.fn(), addDoc: vi.fn(), buildInterviewConfig,
        warmDocs: vi.fn(), setPhase: vi.fn(), startedAt: { current: null }, trackProductEvent: vi.fn(),
      })
      await solo.start()
      expect(solo.phaseRef.current).toBe('live')
      expect(solo.addDoc).not.toHaveBeenCalled()
      expect(solo.warmDocs).toHaveBeenCalledWith(solo.interviewConfigRef.current.selectedDocumentIds, { kitId })
      return solo
    }
    const unselectedPractice = await startPractice()
    expect(unselectedPractice.interviewConfigRef.current.selectedDocumentIds).toEqual([])
    expect(JSON.parse(interviewFetch.mock.calls[0][1].body)).not.toHaveProperty('extraContext')
    expect(embeddingFetch).not.toHaveBeenCalled()

    setKitDocSelected(kitId, record.documentId, true)
    const contextQuestion = { role: 'interviewer', text: 'Kubernetes rollback release revision history' }
    await unselectedPractice.requestTurn([contextQuestion, candidate])
    expect(JSON.parse(interviewFetch.mock.calls[1][1].body)).not.toHaveProperty('extraContext')
    expect(embeddingFetch).not.toHaveBeenCalled()

    const selectedPractice = await startPractice()
    expect(selectedPractice.interviewConfigRef.current.selectedDocumentIds).toEqual([record.documentId])
    expect(selectedPractice.interviewConfigRef.current.kitId).toBe(kitId)
    expect(JSON.parse(interviewFetch.mock.calls[2][1].body).extraContext).toContain(notes.text)
    await selectedPractice.requestTurn([contextQuestion, candidate])
    const [url, options] = interviewFetch.mock.calls[3]
    expect(url).toBe('/api/interview')
    const body = JSON.parse(options.body)
    expect(body.extraContext).toContain(notes.text)
    expect(body.extraContext).not.toContain(other.text)
    expect(embeddingFetch).toHaveBeenCalledTimes(2)
    expect(embeddingFetch.mock.calls.every(([path]) => /embed/.test(path))).toBe(true)
    expect(connectorRequest).not.toHaveBeenCalled()
  })
})

it('starts a common HR question without materials or a model call for the opening turn', async () => {
  vi.stubGlobal('localStorage', memoryStorage())
  const apiFetch = vi.fn()
  const solo = soloHarness({
    currentSelectedDocIds: () => [], activeAccountScope: () => 'test', ownerScope: 'test',
    kitScoped: false, profile: {}, apiFetch, canStartSolo: false, noProviders: false,
    phaseRef: { current: 'setup' }, sessionActiveRef: { current: false }, draftScope: 'test',
    clearSoloDraft: vi.fn(), setResumeDraft: vi.fn(), createSessionId, sessionIdRef: { current: null },
    ttsGen: { current: createGeneration('test') }, endConfirmRef: { current: false },
    setEndingEmpty: vi.fn(), setClock: vi.fn(), addDoc: vi.fn(), buildInterviewConfig,
    warmDocs: vi.fn(), setPhase: vi.fn(), startedAt: { current: null }, trackProductEvent: vi.fn(),
    beginTts: vi.fn(),
  })
  await solo.start('Tell me about yourself.')
  expect(solo.transcriptRef.current).toMatchObject([{ role: 'interviewer', text: 'Tell me about yourself.' }])
  expect(solo.beginTts).toHaveBeenCalledWith('Tell me about yourself.')
  expect(apiFetch).not.toHaveBeenCalled()
})
