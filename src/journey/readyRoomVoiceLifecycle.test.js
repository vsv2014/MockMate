import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushQueuedPcm, SPEECH_MODELS } from '../lib/deepgramTransport.js'

const readSource = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n')
const readyRoom = readSource(new URL('./JourneyScreens.jsx', import.meta.url))
const deepgramHook = readSource(new URL('../useDeepgram.js', import.meta.url))
const systemAudioHook = readSource(new URL('../useSystemAudio.js', import.meta.url))
const finishSource = readyRoom.split('const finishVoiceTest = ')[1].split('\n\n  const stopVoiceTest')[0]
const finalSource = readyRoom.split('const onVoiceFinal = useCallback(')[1].split(', [])')[0]
const startSource = readyRoom.split('const startVoiceTest = ')[1].split('\n\n  const finishVoiceTest')[0]
const selectSource = readyRoom.split('const selectAudioSource = ')[1].split('\n\n  const startVoiceTest')[0]
const deviceChangeSource = readyRoom.split('const changed = ')[1].split('\n    devices.addEventListener')[0]

function microphoneTest() {
  const voice = { finalizeForReadinessTest: vi.fn(() => true), stop: vi.fn() }
  const deps = {
    systemVoice: { finalizeForReadinessTest: vi.fn() },
    audioSourceRef: { current: 'microphone' }, voiceTestSource: { current: 'microphone' },
    voiceRef: { current: voice }, voiceAttempt: { current: 1 }, voiceCancelled: { current: false },
    voiceStopTimer: { current: null }, voiceResultTimer: { current: null },
    voiceHasFinal: { current: false }, voiceFailure: { current: false },
    setVoiceTest: vi.fn(), setVoiceTranscript: vi.fn(), trackProductEvent: vi.fn(),
  }
  const finish = new Function(...Object.keys(deps), `return ${finishSource}`)(...Object.values(deps))
  const onFinal = new Function(...Object.keys(deps), `return ${finalSource}`)(...Object.values(deps))
  return { ...deps, voice, finish, onFinal }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('Ready Room microphone finalization', () => {
  it('requests a final and accepts the transcript before closing an active microphone test', () => {
    const h = microphoneTest()
    h.finish(1)
    h.finish(1)

    expect(h.voice.finalizeForReadinessTest).toHaveBeenCalledTimes(1)
    expect(h.voice.stop).not.toHaveBeenCalled()
    expect(h.setVoiceTest).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'finishing' }))
    h.onFinal('MockMate voice check')
    vi.runAllTimers()

    expect(h.voice.stop).toHaveBeenCalledTimes(1)
    expect(h.setVoiceTranscript).toHaveBeenCalledWith('MockMate voice check')
    expect(h.setVoiceTest).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'passed' }))
  })

  it('closes the microphone connection if the final never arrives within the drain budget', () => {
    const h = microphoneTest()
    h.finish(1)
    vi.advanceTimersByTime(2499)
    expect(h.voice.stop).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(h.voice.stop).toHaveBeenCalledTimes(1)
    expect(h.setVoiceTest).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'failed' }))
  })

  it('stops microphone input after sending Finalize while leaving the socket readable', () => {
    const source = deepgramHook.split('const finalizeForReadinessTest = useCallback(')[1].split(', [])')[0]
    const socket = { readyState: 1, send: vi.fn(), close: vi.fn() }
    const track = { stop: vi.fn() }
    const deps = {
      activeSocketRef: { current: socket }, ws: { current: socket },
      userStop: { current: false }, stream: { current: { getTracks: () => [track] } },
    }
    const finalize = new Function(...Object.keys(deps), `return ${source}`)(...Object.values(deps))

    expect(finalize()).toBe(true)
    expect(socket.send).toHaveBeenCalledExactlyOnceWith('{"type":"Finalize"}')
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(deps.userStop.current).toBe(true)
    expect(socket.close).not.toHaveBeenCalled()
    expect(finalize()).toBe(false)
    expect(socket.send).toHaveBeenCalledTimes(1)
  })
})

it('stops System Audio input and rejects PCM after the readiness Finalize', async () => {
  const socket = { readyState: 1, send: vi.fn(), close: vi.fn() }
  const track = { stop: vi.fn() }
  let sendPCM
  const deps = {
    activeSocketRef: { current: socket }, ws: { current: socket },
    userStop: { current: false }, stream: { current: { getTracks: () => [track] } },
    finalizeSent: { current: false }, degradedAudio: { current: false }, diagnostic: vi.fn(),
    lastPcmFrameAt: { current: 0 }, pcmHealth: { current: null }, captureStalledRef: { current: false },
    ctx: { current: null }, srcNode: { current: null }, proc: { current: null },
    pcmQueue: { current: [] }, pcmQueueBytes: { current: 0 }, pcmDroppedBytes: { current: 0 },
    setCaptureStalled: vi.fn(), samplePcmActivity: () => ({ audible: false, rms: 0 }),
    createDeepgramAudioGraph: async (_input, graph) => { sendPCM = graph.sendPCM },
    enqueueOrSendPcm: frame => socket.send(frame), flushQueuedPcm,
    SPEECH_MODELS,
  }
  const fromHook = name => {
    const source = systemAudioHook.split(`const ${name} = useCallback(`)[1].split(', [])')[0]
    return new Function(...Object.keys(deps), `return ${source}`)(...Object.values(deps))
  }
  await fromHook('buildAudioGraph')(deps.stream.current)
  const sentFrame = new ArrayBuffer(4)
  const bufferedFrame = new ArrayBuffer(3)
  sendPCM(sentFrame)
  deps.pcmQueue.current.push(bufferedFrame)
  deps.pcmQueueBytes.current = bufferedFrame.byteLength

  expect(fromHook('finalizeForReadinessTest')()).toBe(true)
  sendPCM(new ArrayBuffer(2))

  expect(track.stop).toHaveBeenCalledTimes(1)
  expect(socket.send.mock.calls).toEqual([[sentFrame], [bufferedFrame], ['{"type":"Finalize"}']])
  expect(socket.close).not.toHaveBeenCalled()
})

describe('Ready Room voice attempt ownership', () => {
  it.each([
    ['an audio device change', 'microphone'],
    ['selecting System Audio', 'screen:1'],
  ])('ignores an obsolete microphone start after %s', async (_scenario, replacementSource) => {
    const h = microphoneTest()
    let releaseFirst
    let releaseNext
    const firstPermission = new Promise(resolve => { releaseFirst = resolve })
    const nextPermission = new Promise(resolve => { releaseNext = resolve })
    h.voice.start = vi.fn().mockReturnValueOnce(firstPermission).mockReturnValueOnce(nextPermission)
    h.systemVoice.start = vi.fn(() => nextPermission)
    h.systemVoice.stop = vi.fn()
    h.voiceAttempt.current = 0
    const deps = {
      ...h, previewMode: false, STT_LANG: {}, kit: {},
      microphoneVoice: h.voice, setAudioSource: vi.fn(), onVoiceFail: vi.fn(), finishVoiceTest: h.finish,
    }
    const fromSource = (source, audioSource = 'microphone') =>
      new Function(...Object.keys(deps), 'audioSource', `return ${source}`)(...Object.values(deps), audioSource)
    const first = fromSource(startSource)()
    const firstAttempt = h.voiceAttempt.current

    if (replacementSource === 'microphone') fromSource(deviceChangeSource)()
    else fromSource(selectSource)(replacementSource)
    h.voiceRef.current = replacementSource === 'microphone' ? h.voice : h.systemVoice
    const next = fromSource(startSource, replacementSource)()
    const nextAttempt = h.voiceAttempt.current

    releaseFirst()
    await first
    const timersBeforeNextSettles = vi.getTimerCount()
    releaseNext()
    await next

    expect(nextAttempt).not.toBe(firstAttempt)
    expect(timersBeforeNextSettles).toBe(0)
    expect(vi.getTimerCount()).toBe(1)
    expect(deps.onVoiceFail).not.toHaveBeenCalled()
  })
})
