import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGenerationManager } from '../shared/generationManager.js'
import { createInterviewState } from '../shared/interviewState.js'
import { ensureCodingCodeBlock, glanceLayers, stripHintMeta } from '../shared/hintLayers.js'
import { createLiveSessionController } from './live/LiveSessionController.js'
import { formatLiveError } from './live/hintTransport.js'
import { createSpeculativeHint } from './live/speculativeHint.js'
import { createDiagnosticRequestId, diagnostic } from './lib/diagnostics.js'
import { createRendererExecutionTrace, executionErrorFields } from './lib/rendererExecutionTrace.js'
import { normalizeCaptureText } from '../shared/transcriptBuffer.js'
import { apiFetch } from './lib/apiClient.js'

vi.mock('./lib/apiClient.js', () => ({ apiFetch: vi.fn() }))
vi.mock('./lib/diagnostics.js', async importOriginal => ({ ...await importOriginal(), diagnostic: vi.fn() }))

const liveSource = readFileSync(new URL('./LiveCompanion.jsx', import.meta.url), 'utf8')
const start = liveSource.indexOf('  async function generateHint(')
const end = liveSource.indexOf('  // Durable commit handler', start)
const handler = liveSource.slice(start, end)
const commitMarker = liveSource.slice(liveSource.indexOf('  function markHintContentCommitted('), start)
const text = 'How do you check an API is healthy?'
const answer = 'Check the status code and response latency.'
const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

function liveHarness() {
  const state = createInterviewState()
  const gen = createGenerationManager()
  const ref = current => ({ current })
  const noop = () => {}
  let transcript = []
  let feedWrites = 0
  const animationFrames = new Set()
  let accountScope = 'original-account'
  const deps = {
    interviewStateRef: ref(state), genManagerRef: ref(gen), sessionActiveRef: ref(true),
    sessionIdRef: ref('live-run'), liveHintTraceRef: ref(null), activeAccountScope: () => accountScope,
    lastHintText: ref(''), hintInFlight: ref(false), hintIncompleteRef: ref(false), activeGenerationRef: ref(null),
    recentScreenRef: ref(null), activeQuestionIdRef: ref(null), lastClassificationRef: ref(null),
    lockTimerRef: ref(null), postMetaTimerRef: ref(null), programmaticScrollTimerRef: ref(null), streamTimer: ref(null),
    profileRef: ref({}), metricsRef: ref(null), pendingManualQ: ref(null), autoExpandedCodeRef: ref(new Set()),
    ragSpec: ref({}), speculativeHintRef: ref(null), newQuestionId: () => 'question-id',
    ensureCodingCodeBlock, glanceLayers, stripHintMeta, formatLiveError, createLiveSessionController,
    createDiagnosticRequestId, createRendererExecutionTrace, executionErrorFields, normalizeCaptureText,
    requestAnimationFrame: run => { animationFrames.add(run); return run },
    cancelAnimationFrame: run => { animationFrames.delete(run) },
    setTranscript: update => { transcript = update(transcript); feedWrites++ },
    setLiveCaptureText: noop, setCaptureStatus: noop, setHint: noop, setExpandedAnswers: noop,
    setScreenAttachHint: noop, setManualQ: noop, setHintLoading: noop, setStreaming: noop,
    setBuyTimePhrase: noop, setError: noop, thinkingLabel: () => 'Thinking',
    resolveContextSources: () => ({ allowed: [] }), planHintTurn: () => ({
      classification: { questionType: 'technical', isFollowUp: false }, relevance: { attach: false }, selectedScreen: null,
    }),
    composeHintBody: ({ qText }) => ({ question: qText }), cancelSpeculativeRag: noop, shouldRetrieveDocs: () => false,
    LIVE_HINT_OVERALL_TIMEOUT_MS: 40_000, LIVE_HINT_STALL_TIMEOUT_MS: 12_000,
  }
  // Keep React and capture out of the harness while running the real event handler,
  // generation state, transport controller, and HTTP/SSE response parser together.
  const handlers = new Function(...Object.keys(deps), `${commitMarker}\n${handler}\nreturn { generateHint, markHintContentCommitted }`)(...Object.values(deps))
  return { ...handlers, state, gen, feed: () => transcript, feedWrites: () => feedWrites,
    pendingFrames: () => animationFrames.size, speculativeHintRef: deps.speculativeHintRef,
    setAccountScope: next => { accountScope = next } }
}

beforeEach(() => {
  vi.mocked(apiFetch).mockReset()
  diagnostic.mockClear()
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})
afterEach(() => vi.useRealTimers())

describe('Phone Companion disclosure copy', () => {
  it('states the hosted-account pairing and the exact relay/local-recording boundary before code creation', () => {
    expect(liveSource).toContain('pair the phone signed in to the same hosted MockMate account')
    expect(liveSource).toContain('relays only the current question and allowlisted hint text over HTTPS')
    expect(liveSource).toContain('no raw audio, recording media, full transcript, résumé, profile, or screen capture')
    expect(liveSource).toContain('Recording files stay on this computer and are not sent through the phone relay')
    expect(liveSource).toContain('two-hour TTL is the safety net')
  })
})

describe('Live generation terminal state', () => {
  it('coalesces a burst of SSE chunks and commits the entire answer before the next frame', async () => {
    const chunks = ['Start with the contract.', ...Array.from({ length: 20 }, (_, i) => ` Then verify check ${i + 1}.`)]
    apiFetch.mockResolvedValueOnce(new Response(frame('meta', { type: 'technical' }) +
      chunks.map(chunk => frame('token', chunk)).join('') + frame('done', {})))
    const live = liveHarness()
    await live.generateHint(text)
    expect(live.feed()[0].hint.fullAnswer).toBe(chunks.join(''))
    expect(live.feedWrites()).toBe(4)
    expect(live.pendingFrames()).toBe(0)
  })

  it('renders a successful JSON compatibility fallback on the same question row', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ hint: { fullAnswer: answer, confidence: 'general' } }))
    const live = liveHarness()
    await live.generateHint(text)

    expect(live.state.getSnapshot().lastAnswer?.text).toBe(answer)
    expect(live.feed()[0]).toMatchObject({ questionId: 'question-id', answer, hint: { fullAnswer: answer, incomplete: false } })
    expect(vi.mocked(apiFetch).mock.calls.map(([path]) => path)).toEqual(['/api/hint-stream', '/api/hint'])
    const requestId = apiFetch.mock.calls[0][1].diagnosticRequestId
    expect(live.feed()[0].hintStreamRequestId).toBeNull()
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('live', 'hint_failed', expect.objectContaining({
      requestId, reason: 'stream_unavailable', status: 404,
    }), 'warn', { accountScope: 'original-account' })
  })

  it('puts a retryable hint on the question row after an SSE error before any tokens', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(frame('error', { error: 'Service unavailable.' })))
    const live = liveHarness()
    await live.generateHint(text)

    expect(live.state.getQuestion('question-id').status).toBe('failed')
    expect(live.feed()[0]).toMatchObject({ answer: 'Answer unavailable — tap Retry', hint: { incomplete: true, failed: true } })
    expect(apiFetch).toHaveBeenCalledOnce()
  })

  it('labels a partial answer and keeps it when the response body errors', async () => {
    let sent = false
    const trailing = ' Capture the result in your logs.'
    const body = new ReadableStream({
      pull(controller) {
        if (sent) { controller.error(new TypeError('Connection reset')); return }
        sent = true
        controller.enqueue(new TextEncoder().encode(frame('meta', { type: 'technical' }) + frame('token', answer) + frame('token', trailing)))
      },
    })
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(body))
    const live = liveHarness()
    await live.generateHint(text)

    expect(live.feed()[0]).toMatchObject({ answer: expect.stringContaining(answer + trailing), hint: { fullAnswer: answer + trailing, incomplete: true } })
    expect(live.pendingFrames()).toBe(0)
    expect(apiFetch).toHaveBeenCalledOnce()
  })

  it('offers Retry without a second request if a completed stream contains only duplicate metadata', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(
      frame('meta', { type: 'technical' }) + frame('token', 'META: {"type":"technical","confidence":"general"}') + frame('done', {}),
    )).mockResolvedValueOnce(Response.json({ hint: { fullAnswer: answer } }))
    const live = liveHarness()
    await live.generateHint(text)

    expect(vi.mocked(apiFetch).mock.calls.map(([path]) => path)).toEqual(['/api/hint-stream'])
    expect(live.feed()[0]).toMatchObject({ answer: 'Answer unavailable — tap Retry', hint: { incomplete: true, failed: true } })
  })

  it.each([
    ['failed', frame('error', { error: 'Service unavailable.' })],
    ['cancelled', frame('skip', {})],
  ])('commits the successful answer for an explicitly retried %s question', async (status, firstResponse) => {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(firstResponse))
      .mockResolvedValueOnce(new Response(frame('meta', { type: 'technical' }) + frame('token', answer) + frame('done', {})))
    const live = liveHarness()
    await live.generateHint(text)
    expect(live.state.getQuestion('question-id').status).toBe(status)
    await live.generateHint(text, { force: true, manual: true, questionId: 'question-id' })

    expect(live.state.getQuestion('question-id').status).toBe('answered')
    expect(live.state.getSnapshot().lastAnswer?.text).toBe(answer)
    expect(live.state.getLlmHistory({ includeLastAnswer: true }).at(-1)).toMatchObject({ role: 'assistant', text: expect.stringContaining(answer) })
    expect(live.feed()).toHaveLength(1)
    expect(apiFetch).toHaveBeenCalledTimes(2)
  })

  it('replaces a previous incomplete answer only with the explicitly retried generation', async () => {
    const live = liveHarness()
    const questionId = live.state.beginQuestion(text, null, { questionId: 'question-id' }).id
    live.state.setQuestionGeneration(questionId, 'old-generation')
    live.state.commitAnswer({ questionId, generationId: 'old-generation', text: 'Partial old answer', incomplete: true })
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(frame('token', answer) + frame('done', {})))
    await live.generateHint(text, { force: true, manual: true, questionId })

    const saved = live.state.getSnapshot().lastAnswer
    expect(saved).toMatchObject({ text: answer, incomplete: false })
    expect(saved.generationId).not.toBe('old-generation')
    expect(live.state.commitAnswer({ questionId, generationId: 'old-generation', text: 'Stale result' })).toBeNull()
  })
})

describe('Live renderer execution diagnostics', () => {
  const completed = () => new Response(frame('meta', { type: 'technical' }) + frame('token', answer) + frame('done', {}))
  const trace = (requestId) => ({ requestId, sessionId: 'live-run', turnId: 'question-id', transport: 'sse' })
  const scope = { accountScope: 'original-account' }

  it('records first visible content once after the matching answer commits', async () => {
    apiFetch.mockResolvedValueOnce(completed())
    const live = liveHarness()
    await live.generateHint(text)

    const requestId = apiFetch.mock.calls[0][1].diagnosticRequestId
    expect(requestId).toMatch(/^hint_/)
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('live', 'hint_completed', trace(requestId), 'info', scope)
    const row = live.feed()[0]
    live.markHintContentCommitted(null, row)
    live.markHintContentCommitted({}, { ...row, hintStreamRequestId: 'stale-request' })
    live.markHintContentCommitted({}, { ...row, questionId: 'stale-question' })
    expect(diagnostic).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(24)
    vi.setSystemTime(Date.now() - 86_400_000)
    live.markHintContentCommitted({}, row)
    live.markHintContentCommitted({}, row)
    expect(diagnostic).toHaveBeenCalledTimes(2)
    expect(diagnostic).toHaveBeenLastCalledWith('live', 'hint_first_visible', { ...trace(requestId), durationMs: 24 }, 'info', scope)
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(answer)
  })

  it('uses the originating request and time for an adopted speculative stream', async () => {
    apiFetch.mockResolvedValueOnce(completed())
    const live = liveHarness()
    const early = createSpeculativeHint()
    live.speculativeHintRef.current = early
    const key = normalizeCaptureText(text)
    early.start(early.prepare(key), { key, bodyJson: JSON.stringify({ question: text }) })
    await vi.advanceTimersByTimeAsync(150)
    vi.setSystemTime(Date.now() + 86_400_000)
    await live.generateHint(text)
    live.markHintContentCommitted({}, live.feed()[0])

    expect(apiFetch).toHaveBeenCalledTimes(1)
    const requestId = apiFetch.mock.calls[0][1].diagnosticRequestId
    expect(diagnostic).toHaveBeenLastCalledWith('live', 'hint_first_visible', { ...trace(requestId), durationMs: 150 }, 'info', scope)
  })

  it('keeps the safe error type from an SSE failure after HTTP 200', async () => {
    apiFetch.mockResolvedValueOnce(new Response(frame('error', { code: 'rate_limit', error: 'private error text', retryAfterMs: 1200 })))
    const live = liveHarness()
    await live.generateHint(text)
    const requestId = apiFetch.mock.calls[0][1].diagnosticRequestId

    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('live', 'hint_failed', expect.objectContaining({
      ...trace(requestId), reason: 'stream_error', code: 'rate_limit', retryAfterMs: 1200, partial: false,
    }), 'warn', scope)
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('private error text')
  })

  it('settles the prior account once when a pending stream is cancelled', async () => {
    const provider = Promise.withResolvers()
    const requested = Promise.withResolvers()
    apiFetch.mockImplementationOnce((_, options) => {
      requested.resolve(options.diagnosticRequestId)
      return provider.promise
    })
    const live = liveHarness()
    const running = live.generateHint(text)
    const requestId = await requested.promise
    live.setAccountScope('next-account')
    live.gen.cancelCurrent('session_ended')
    provider.resolve(completed())
    await running

    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('live', 'hint_cancelled', { ...trace(requestId), reason: 'aborted' }, 'info', scope)
    expect(live.feed()[0].hintStreamRequestId).toBeUndefined()
  })
})
