import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createScreenContextRecord, previousScreenForContinuation, screenContinuationCandidate, screenFingerprint } from '../shared/screenContext.js'
import { diagnostic } from './lib/diagnostics.js'
import { createRendererExecutionTrace, executionErrorFields } from './lib/rendererExecutionTrace.js'

vi.mock('./lib/diagnostics.js', () => ({ diagnostic: vi.fn() }))

// Exercise the actual async callback without mounting Electron or replacing the
// existing Vitest harness. Its dependencies are the same refs/setters as React.
const appSource = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const callbackSource = appSource.split('const runAnalysis = useCallback(')[1].split('\n  }, [])')[0] + '\n  }'
const captureEffectSource = appSource.split('// Listen for screen captures')[1]
  .split('useEffect(')[1].split(', [runAnalysis])')[0]
const dismissCallbackSource = appSource.split('const dismissScreenAnalysis = useCallback(')[1]
  .split('\n  }, [])')[0] + '\n  }'
const preferredCaptureSource = appSource.split('const capturePreferredScreen = useCallback(')[1]
  .split('\n  }, [captureDisplayId])')[0] + '\n  }'
const continueCaptureSource = appSource.split('const captureAsContinuation = useCallback(')[1]
  .split('\n  }, [capturePreferredScreen])')[0] + '\n  }'
const newCaptureSource = appSource.split('const captureAsNewQuestion = useCallback(')[1]
  .split('\n  }, [capturePreferredScreen])')[0] + '\n  }'
const undoCallbackSource = appSource.split('const undoScreenMerge = useCallback(')[1]
  .split('\n  }, [])')[0] + '\n  }'

function analysisHarness(responses, fingerprint = screenFingerprint) {
  diagnostic.mockClear()
  let accountScope = 'original-account'
  const deps = {
    apiFetch: vi.fn(),
    setScreenAnalyzing: vi.fn(), setScreenAnalysis: vi.fn(), setScreenFlowStatus: vi.fn(),
    analysisAbortRef: { current: null }, analysisGenRef: { current: 0 },
    analysisCacheRef: { current: new Map() }, profileRef: { current: {} },
    screenChainRef: { current: null }, screenUndoRef: { current: null }, lastShotRef: { current: null },
    queuedCaptureCountRef: { current: 0 }, activeScreenCaptureRunRef: { current: 'test-run' },
    activeAccountScope: () => accountScope,
    screenshotStyle: () => 'balanced', diagnostic, trackProductEvent: vi.fn(),
    createRendererExecutionTrace, executionErrorFields,
    createScreenContextRecord, previousScreenForContinuation, screenFingerprint: fingerprint,
  }
  for (const response of responses) deps.apiFetch.mockResolvedValueOnce({
    ok: response.status === 200, status: response.status, json: async () => response.body, headers: response.headers,
  })
  const run = new Function(...Object.keys(deps), `const runAnalysis = ${callbackSource}; return runAnalysis`)(...Object.values(deps))
  return { run, ...deps, setAccountScope: next => { accountScope = next } }
}

function captureHarness(h) {
  let capture
  const unsubscribe = vi.fn()
  const deps = {
    ...h, runAnalysis: h.run, screenContinuationCandidate,
    captureQueueRef: { current: Promise.resolve() }, screenSessionGenRef: { current: 0 },
    captureDisplayId: 'display-1',
    window: { electronAPI: {
      onScreenCaptured: callback => { capture = callback; return unsubscribe },
      setScreenCaptureSession: vi.fn(async () => ({ ok: true })),
      captureScreen: vi.fn(async () => ({ ok: true })),
    } },
  }
  const compile = (source) => new Function(...Object.keys(deps), `return ${source}`)(...Object.values(deps))
  deps.capturePreferredScreen = compile(preferredCaptureSource)
  const install = new Function(...Object.keys(deps), `return (${captureEffectSource})()`)
  const cleanup = install(...Object.values(deps))
  return {
    ...deps, cleanup, unsubscribe, dismiss: compile(dismissCallbackSource), undo: compile(undoCallbackSource),
    captureAsContinuation: compile(continueCaptureSource), captureAsNewQuestion: compile(newCaptureSource),
    capture: (payload) => capture({ runId: deps.activeScreenCaptureRunRef.current, generation: deps.screenSessionGenRef.current, ...payload }),
  }
}

describe('screenshot analysis busy retry', () => {
  it('retries once with continuation context and preserves the undo screenshot', async () => {
    vi.useFakeTimers()
    try {
      const prior = createScreenContextRecord({ analysis: { contentType: 'coding', detectedText: 'Part one' } })
      const previousShot = { base64: 'YQ==', mime: 'image/png' }
      const h = analysisHarness([
        { status: 503, body: { error: 'Screen analysis is busy right now' } },
        { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Part one and two', isContinuation: true } } },
      ], async () => 'fixture-fingerprint')
      const pending = h.run({ base64: 'Yg==', mime: 'image/png', previousScreenRecord: prior, previousShot, continuationMode: 'continue' }, 'JavaScript')
      await vi.advanceTimersByTimeAsync(1600)
      await pending
      expect(h.apiFetch).toHaveBeenCalledTimes(2)
      const firstId = h.apiFetch.mock.calls[0][1].diagnosticRequestId
      const secondId = h.apiFetch.mock.calls[1][1].diagnosticRequestId
      expect(secondId).not.toBe(firstId)
      expect(diagnostic).toHaveBeenCalledWith('screen', 'analysis_failed', expect.objectContaining({
        requestId: firstId, sessionId: 'test-run', reason: 'retry_scheduled', status: 503,
      }), 'warn', { accountScope: 'original-account' })
      expect(diagnostic).toHaveBeenCalledWith('screen', 'analysis_completed', expect.objectContaining({
        requestId: secondId, sessionId: 'test-run', status: 200,
      }), 'info', { accountScope: 'original-account' })
      const secondBody = JSON.parse(h.apiFetch.mock.calls[1][1].body)
      expect(secondBody.previousScreen.screenContextId).toBe(prior.screenContextId)
      expect(secondBody.continuationMode).toBe('continue')
      expect(h.screenChainRef.current.error).toBeFalsy()
      expect(h.screenUndoRef.current).toEqual({ record: prior, shot: previousShot })
      expect(h.setScreenAnalyzing).toHaveBeenLastCalledWith(false)
    } finally { vi.useRealTimers() }
  })
})

describe('screenshot diagnostics', () => {
  it('uses one request ID for renderer analysis, the API trace, and vision metadata', async () => {
    const response = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Test fixture' } } }
    const h = analysisHarness([response])
    await h.run({ base64: 'Yg==', mime: 'image/png' })

    const [, , { requestId, sessionId }] = h.diagnostic.mock.calls.find(([component, event]) => component === 'screen' && event === 'analysis_started')
    const [[path, request]] = h.apiFetch.mock.calls
    expect(path).toBe('/api/analyze-screen')
    expect(requestId).toMatch(/^scr_/)
    expect(sessionId).toBe('test-run')
    expect(request.diagnosticRequestId).toBe(requestId)
    expect(JSON.parse(request.body).requestId).toBe(requestId)
  })

  it.each([
    [429, { code: 'VISION_RATE_LIMITED', error: 'fixture private error', retryAfterMs: 89_000 }, 'rate_limited', 'VISION_RATE_LIMITED', 90_000],
    [502, { code: 'fixture-private-code', error: 'fixture private error' }, 'api_error', undefined, undefined],
    [200, { analysis: {} }, 'invalid_response', undefined, undefined],
  ])('records safe and exact failure metadata for screenshot HTTP %s', async (status, body, reason, code, retryAfterMs) => {
    const headers = status === 429 ? new Headers({ 'Retry-After': '90' }) : undefined
    const h = analysisHarness([{ status, body, headers }])
    await h.run({ base64: 'Yg==', mime: 'image/png' })

    const requestId = h.apiFetch.mock.calls[0][1].diagnosticRequestId
    const terminal = diagnostic.mock.calls.filter(([, event]) => event !== 'analysis_started')
    expect(terminal).toEqual([['screen', 'analysis_failed', expect.objectContaining({
      requestId, sessionId: 'test-run', reason, status,
    }), 'error', { accountScope: 'original-account' }]])
    expect(terminal[0][2].code).toBe(code)
    expect(terminal[0][2].retryAfterMs).toBe(retryAfterMs)
    expect(JSON.stringify(terminal)).not.toContain('fixture private error')
    expect(JSON.stringify(terminal)).not.toContain('fixture-private-code')
  })

  it('settles cancellation for the original request and account even after a late response', async () => {
    const pendingResponse = Promise.withResolvers()
    const apiCall = Promise.withResolvers()
    const h = analysisHarness([])
    h.apiFetch.mockImplementation((_, request) => {
      apiCall.resolve(request.diagnosticRequestId)
      return pendingResponse.promise
    })
    const pending = h.run({ base64: 'Yg==', mime: 'image/png' })
    const requestId = await apiCall.promise
    h.setAccountScope('next-account')
    h.activeScreenCaptureRunRef.current = 'different-run'
    h.analysisAbortRef.current.abort()
    pendingResponse.resolve(Response.json({ analysis: { contentType: 'coding', detectedText: 'Late fixture' } }))
    await pending

    expect(h.setScreenAnalysis).toHaveBeenCalledExactlyOnceWith(null)
    expect(diagnostic.mock.calls.filter(([, event]) => event !== 'analysis_started')).toEqual([
      ['screen', 'analysis_cancelled', expect.objectContaining({ requestId, sessionId: 'test-run', reason: 'aborted' }),
        'info', { accountScope: 'original-account' }],
    ])
  })
})

describe('screenshot analysis cache', () => {
  it('reanalyzes a changed screenshot and reuses an exact repeat', async () => {
    const h = analysisHarness([
      { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Explain the loop' } } },
      { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Estimate its complexity' } } },
    ])
    const screen = Buffer.alloc(300, 240)
    const capture = () => ({ base64: screen.toString('base64'), mime: 'image/png', continuationMode: 'new' })
    const first = capture()
    await h.run(first)
    screen.fill(80, 60, 66)
    const second = capture()
    await h.run(second)
    await h.run(second)

    expect(h.apiFetch).toHaveBeenCalledTimes(2)
    expect(h.apiFetch.mock.calls.map(([, options]) => JSON.parse(options.body).imageBase64)).toEqual([first.base64, second.base64])
    expect(h.screenChainRef.current.analysis.detectedText).toBe('Estimate its complexity')
    expect(h.screenChainRef.current.status).toBe('analyzed_cached')
  })

  it('still analyzes screenshots when Web Crypto is unavailable', async () => {
    vi.stubGlobal('crypto', undefined)
    try {
      const response = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Explain the loop' } } }
      const h = analysisHarness([response, response])
      const shot = { base64: 'Yg==', mime: 'image/png', continuationMode: 'new' }
      await h.run(shot)
      await h.run(shot)

      expect(h.apiFetch).toHaveBeenCalledTimes(2)
      expect(h.analysisCacheRef.current.size).toBe(0)
      expect(h.screenChainRef.current.analysis.detectedText).toBe('Explain the loop')
    } finally { vi.unstubAllGlobals() }
  })

  it('does not start vision when analysis is cancelled while computing the fingerprint', async () => {
    let resolveFingerprint
    const h = analysisHarness([], () => new Promise(resolve => { resolveFingerprint = resolve }))
    const pending = h.run({ base64: 'Yg==', mime: 'image/png' })

    h.analysisAbortRef.current.abort()
    resolveFingerprint('fixture-fingerprint')
    await pending

    expect(h.apiFetch).not.toHaveBeenCalled()
    expect(h.setScreenAnalysis).not.toHaveBeenCalled()
    expect(h.analysisCacheRef.current.size).toBe(0)
  })
})

describe('screenshot capture retention', () => {
  it('does not carry a cancelled Continue request into the next shortcut capture', async () => {
    const response = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'A different question' } } }
    const h = captureHarness(analysisHarness([response]))
    const cancelled = Promise.withResolvers()
    const captureScreen = h.window.electronAPI.captureScreen
    captureScreen.mockReturnValueOnce(cancelled.promise)

    h.captureAsContinuation()
    cancelled.resolve({ ok: false, error: 'capture_cancelled' })
    await cancelled.promise
    h.capture({ base64: 'YQ==', mime: 'image/png', continuationMode: 'auto' })
    await h.captureQueueRef.current

    expect(JSON.parse(h.apiFetch.mock.calls[0][1].body).continuationMode).toBe('auto')
    expect(captureScreen).toHaveBeenCalledWith(expect.objectContaining({ continuationMode: 'continue' }))
  })

  it('uses the immutable mode on each result when native button captures finish out of order', async () => {
    const result = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'A question' } } }
    const h = captureHarness(analysisHarness([result, result]))

    h.captureAsContinuation()
    h.captureAsNewQuestion()
    h.capture({ base64: 'Yg==', mime: 'image/png', continuationMode: 'new' })
    h.capture({ base64: 'YQ==', mime: 'image/png', continuationMode: 'continue' })
    await h.captureQueueRef.current

    expect(h.apiFetch.mock.calls.map(([, request]) => JSON.parse(request.body).continuationMode)).toEqual(['new', 'continue'])
    expect(h.window.electronAPI.captureScreen.mock.calls.map(([request]) => request.continuationMode)).toEqual(['continue', 'new'])
  })

  it('restores the successful source capture after undoing a merge that followed an analysis failure', async () => {
    const original = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'First capture' } } }
    const h = captureHarness(analysisHarness([
      original,
      { status: 400, body: { error: 'Screen analysis failed' } },
      { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Merged answer', isContinuation: true } } },
      original,
    ]))
    const captures = ['YQ==', 'Yg==', 'Yw==']
    for (const [index, base64] of captures.entries()) {
      h.capture({ base64, mime: 'image/png', displayId: 'display-1', continuationMode: index === 0 ? 'new' : 'continue' })
      await h.captureQueueRef.current
    }
    expect(h.screenChainRef.current.analysis.detectedText).toBe('Merged answer')

    h.undo()
    expect(h.screenChainRef.current.analysis.detectedText).toBe('First capture')
    await h.run(h.lastShotRef.current, 'Python')
    const reanalysis = JSON.parse(h.apiFetch.mock.calls.at(-1)[1].body)
    expect(reanalysis).toMatchObject({ imageBase64: captures[0], language: 'Python' })
  })

  it('retains only the current raw capture and one undo snapshot after repeated continuations', async () => {
    const h = captureHarness(analysisHarness([1, 2, 3, 4].map(number => ({
      status: 200,
      body: { analysis: { contentType: 'coding', detectedText: `Part ${number}`, isContinuation: number > 1 } },
    }))))

    const captures = ['YQ==', 'Yg==', 'Yw==', 'ZA==']
    for (const [index, base64] of captures.entries()) {
      h.capture({ base64, mime: 'image/png', displayId: 'display-1', continuationMode: index === 0 ? 'new' : 'continue' })
      await h.captureQueueRef.current
    }

    const retained = new Set()
    const visited = new Set()
    for (const root of [h.lastShotRef.current, h.screenUndoRef.current?.shot]) {
      for (let shot = root; shot && !visited.has(shot); shot = shot.previousShot) {
        visited.add(shot)
        retained.add(shot.base64)
      }
    }
    expect(h.apiFetch).toHaveBeenCalledTimes(4)
    expect(h.lastShotRef.current?.base64).toBe(captures[3])
    expect(h.screenUndoRef.current?.shot?.base64).toBe(captures[2])
    expect([...retained].sort()).toEqual(captures.slice(-2).sort())
  })

  it('clears cached analyses and retained captures when dismissed', async () => {
    const response = { status: 200, body: { analysis: { contentType: 'coding', detectedText: 'Explain the loop' } } }
    const h = captureHarness(analysisHarness([response, response]))
    const shot = { base64: 'Yg==', mime: 'image/png', displayId: 'display-1', continuationMode: 'new' }
    h.capture(shot)
    await h.captureQueueRef.current
    expect(h.analysisCacheRef.current.size).toBe(1)

    h.dismiss()
    expect(h.analysisCacheRef.current.size).toBe(0)
    expect(h.lastShotRef.current).toBeNull()
    expect(h.screenUndoRef.current).toBeNull()

    h.capture(shot)
    await h.captureQueueRef.current
    expect(h.apiFetch).toHaveBeenCalledTimes(2)
  })

  it('does not analyze late native captures after dismissal, session replacement, or exit', async () => {
    const h = captureHarness(analysisHarness([]))
    const lateCapture = { base64: 'YQ==', mime: 'image/png', runId: 'test-run', generation: 0 }
    h.dismiss()
    expect(h.window.electronAPI.setScreenCaptureSession).toHaveBeenCalledWith({
      action: 'invalidate', runId: 'test-run', generation: 1,
    })
    h.setScreenAnalysis.mockClear()
    h.capture(lateCapture)
    h.activeScreenCaptureRunRef.current = 'another-run'
    h.capture({ ...lateCapture, generation: 1 })
    h.activeScreenCaptureRunRef.current = null
    h.capture({ ...lateCapture, runId: null, generation: 1 })
    await h.captureQueueRef.current

    expect(h.apiFetch).not.toHaveBeenCalled()
    expect(h.setScreenAnalysis).not.toHaveBeenCalled()
  })

  it('aborts pending vision and discards queued captures when the listener is cleaned up', async () => {
    const h = captureHarness(analysisHarness([]))
    let finishRequest
    const firstRequest = new Promise(started => {
      h.apiFetch.mockImplementationOnce((path, { signal }) => {
        started(signal)
        return new Promise(resolve => { finishRequest = resolve })
      })
    })
    h.capture({ base64: 'YQ==', mime: 'image/png' })
    const signal = await firstRequest
    h.capture({ base64: 'Yg==', mime: 'image/png' })
    const pendingQueue = h.captureQueueRef.current
    h.setScreenAnalysis.mockClear()

    h.cleanup()
    const abortedOnCleanup = signal.aborted
    finishRequest({ ok: true, json: async () => ({ analysis: { detectedText: 'Stale answer' } }) })
    await pendingQueue

    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    expect(h.apiFetch).toHaveBeenCalledTimes(1)
    expect(abortedOnCleanup).toBe(true)
    expect(h.setScreenAnalysis).not.toHaveBeenCalled()
    expect(h.analysisCacheRef.current.size).toBe(0)
  })
})
