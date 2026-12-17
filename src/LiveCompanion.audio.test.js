import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSystemAudio } from './useSystemAudio.js'

const effects = vi.hoisted(() => [])
vi.mock('react', () => ({
  useRef: current => ({ current }),
  useState: value => [value, vi.fn()],
  useCallback: callback => callback,
  useEffect: effect => effects.push(effect),
}))

const liveSource = readFileSync(new URL('./LiveCompanion.jsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const callbackSource = name => liveSource.match(new RegExp(
  `^  async function ${name}\\(\\) \\{[\\s\\S]*?^  \\}`, 'm',
))[0]

function liveAudioHarness() {
  let resolveSources
  const sources = new Promise(resolve => { resolveSources = resolve })
  const deps = {
    window: { electronAPI: { platform: 'win32', getAudioSources: vi.fn(() => sources) } },
    liveSourceId: 'microphone', setError: vi.fn(), setSwitchingAudio: vi.fn(), setLiveSourceId: vi.fn(),
    switchingAudioRef: { current: false },
    candidateAudio: { stop: vi.fn() }, audioOpts: () => ({}), finalizeOffOnceRef: { current: false },
    audio: { stop: vi.fn(), restart: vi.fn(), setFinalizeOnPause: vi.fn() },
    closeCaptureJournalRef: { current: null }, localRecordingControlRef: { current: null },
    phoneCompanionRef: { current: null }, setPhoneCompanion: vi.fn(), companionRequest: vi.fn(async () => ({})),
    sessionActiveRef: { current: true }, metricsRef: { current: null }, usage: {},
    onSessionEnd: vi.fn(), speculativeHintRef: { current: null }, genManagerRef: { current: null },
    stopSpeaking: vi.fn(), postMetaTimerRef: { current: null }, interviewStateRef: { current: null },
    transcript: [], mergeTurns: turns => turns, onCaptured: vi.fn(), onEnd: vi.fn(),
    sessionIdRef: { current: 'live-test' },
  }
  // Run the real event handlers with deferred desktop discovery and no native capture.
  const handlers = new Function(...Object.keys(deps), `
    ${callbackSource('switchAudioSource')}
    ${callbackSource('endSession')}
    return { switchAudioSource, endSession }
  `)(...Object.values(deps))
  return { ...deps, ...handlers, resolveSources: () => resolveSources([{ name: 'Entire display', id: 'screen:test' }]) }
}

describe('Live audio source switching', () => {
  it('keeps audio stopped when End finishes before desktop discovery', async () => {
    const live = liveAudioHarness()
    const switching = live.switchAudioSource()
    await live.endSession()
    expect(live.audio.stop).toHaveBeenCalledOnce()
    expect(live.setSwitchingAudio).toHaveBeenLastCalledWith(false)
    live.resolveSources()
    await switching
    expect(live.audio.restart).not.toHaveBeenCalled()
    expect(live.setLiveSourceId).not.toHaveBeenCalled()
  })

  it('keeps the Live session open when local recording finalization needs retry', async () => {
    const live = liveAudioHarness()
    const recorder = { isRecording: vi.fn(() => true), stop: vi.fn(async () => ({ ok: false, code: 'recording_finalize_failed' })) }
    live.localRecordingControlRef.current = recorder

    await live.endSession()

    expect(recorder.stop).toHaveBeenCalledOnce()
    expect(live.audio.stop).not.toHaveBeenCalled()
    expect(live.onSessionEnd).not.toHaveBeenCalled()
    expect(live.onEnd).not.toHaveBeenCalled()
  })

  it('coalesces overlapping clicks and switches the active session once', async () => {
    const live = liveAudioHarness()
    const first = live.switchAudioSource()
    const second = live.switchAudioSource()
    live.resolveSources()
    await Promise.all([first, second])
    expect(live.window.electronAPI.getAudioSources).toHaveBeenCalledOnce()
    expect(live.audio.restart).toHaveBeenCalledExactlyOnceWith('screen:test', {})
    expect(live.setSwitchingAudio).toHaveBeenLastCalledWith(false)
  })
})

function journalHarness() {
  let subscriber
  let speechTurns = []
  const live = liveAudioHarness()
  live.interviewStateRef.current = {
    subscribe: receive => {
      subscriber = receive
      return () => { subscriber = null }
    },
    getSnapshot: () => ({ speechTurns }),
  }
  live.onCaptured.mockResolvedValue({ stored: true })
  const deps = {
    ...live, activeAccountScope: () => 'guest', diagnostic: vi.fn(),
    appendCapturedTurns: vi.fn(async () => ({ enabled: true })),
  }
  const effect = liveSource.match(/^  useEffect\(\(\) => \{\n    const scope = activeAccountScope\(\)([\s\S]*?)^  }, \[\]\)/m)[1]
  const cleanup = new Function(...Object.keys(deps), `const scope = activeAccountScope()${effect}`)(...Object.values(deps))
  const emit = turns => {
    speechTurns = turns
    subscriber?.({ speechTurns })
  }
  return { ...deps, cleanup, emit }
}

const drainMicrotasks = () => new Promise(resolve => setImmediate(resolve))
const turn = (text, id = 'question') => ({ id, role: 'interviewer', text })

describe('Live captured speech journal', () => {
  it('coalesces unchanged emissions and writes only the latest pending revision', async () => {
    const journal = journalHarness()
    let acknowledge
    journal.appendCapturedTurns.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
    journal.emit([turn('Original question')])
    await drainMicrotasks()
    journal.emit([turn('Original question')])
    journal.emit([turn('Intermediate revision')])
    journal.emit([turn('Final revision')])
    journal.emit([turn('Final revision')])
    expect(journal.appendCapturedTurns).toHaveBeenCalledOnce()

    acknowledge({ enabled: true })
    await drainMicrotasks()
    expect(journal.appendCapturedTurns.mock.calls.map(([, batch]) => batch)).toEqual([
      [{ ...turn('Original question'), seq: 0 }],
      [{ ...turn('Final revision'), seq: 0 }],
    ])
    journal.cleanup()
  })

  it('retries a failed append once new speech changes the pending snapshot', async () => {
    const journal = journalHarness()
    journal.appendCapturedTurns.mockRejectedValueOnce(new Error('synthetic write failure'))
    journal.emit([turn('Question')])
    await drainMicrotasks()
    journal.emit([turn('Question')])
    await drainMicrotasks()
    expect(journal.appendCapturedTurns).toHaveBeenCalledOnce()

    journal.emit([turn('Question'), turn('Follow-up', 'next')])
    await drainMicrotasks()
    expect(journal.appendCapturedTurns).toHaveBeenCalledTimes(2)
    expect(journal.appendCapturedTurns.mock.lastCall[1]).toEqual([
      { ...turn('Question'), seq: 0 },
      { ...turn('Follow-up', 'next'), seq: 1 },
    ])
    journal.cleanup()
  })

  it('persists every turn in bounded batches when the session stays active', async () => {
    const journal = journalHarness()
    const turns = Array.from({ length: 101 }, (_, index) => turn('Synthetic speech', `turn-${index}`))
    journal.emit(turns)
    await drainMicrotasks()
    const batches = journal.appendCapturedTurns.mock.calls.map(([, batch]) => batch)
    expect(batches.map(batch => batch.length)).toEqual([100, 1])
    expect(batches.flat()).toEqual(turns.map((item, seq) => ({ ...item, seq })))
    journal.cleanup()
  })

  it.each(['End', 'unmount'])('drops deferred append work on %s', async action => {
    const journal = journalHarness()
    let acknowledge
    journal.appendCapturedTurns.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
    const turns = Array.from({ length: 101 }, (_, index) => turn('Synthetic speech', `turn-${index}`))
    journal.emit(turns)
    await drainMicrotasks()
    const latest = [...turns, turn('Later speech', 'later')]
    journal.emit(latest)
    if (action === 'End') {
      await journal.endSession()
      const { conversation } = journal.onCaptured.mock.lastCall[0]
      expect(conversation.map(({ text }) => text)).toEqual(latest.map(({ text }) => text))
    } else {
      journal.cleanup()
    }
    acknowledge({ enabled: true })
    await drainMicrotasks()
    expect(journal.appendCapturedTurns).toHaveBeenCalledOnce()
    expect(journal.appendCapturedTurns.mock.lastCall[1]).toHaveLength(100)
  })
})

describe('system audio pending restart', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    effects.length = 0
  })

  it('invalidates delayed device recovery when the hook unmounts', async () => {
    vi.useFakeTimers()
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [], getAudioTracks: () => [] }))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.stubGlobal('window', {})
    const audio = useSystemAudio()
    const cleanup = effects.map(effect => effect()).filter(Boolean)
    const restarting = audio.restart()
    cleanup.forEach(dispose => dispose())
    await vi.advanceTimersByTimeAsync(200)
    await restarting
    expect(getUserMedia).not.toHaveBeenCalled()
  })
})
