import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { activeAccountScope } from '../lib/accountScope'

const MAX_PENDING_BYTES = 64 * 1024 * 1024
const CHUNK_INTERVAL_MS = 5000
const RECORDING_MIME_TYPES = [
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm',
]

export const RECORDING_CONSENT_STATEMENT_VERSION = 1
export const RECORDING_PARTICIPANT_NOTICE = 'MockMate does not send recording notifications to participants or the meeting service. Its indicator appears in your MockMate app; other platform or OS indicators may vary. Tell everyone before recording, get their agreement, and follow interview rules and applicable law.'
export const RECORDING_CONSENT_CONFIRMATION = 'As the local user, I confirm that everyone on the call has been told and has agreed to recording, and the interview rules and applicable law allow it.'
export const RECORDING_CONSENT_ATTESTATION_NOTICE = 'This confirmation and its timestamp are saved with the recording as your assertion only. MockMate does not verify participant agreement; this is not proof or a verifiable consent receipt.'
export const RECORDING_ACTIVE_DISCLOSURE = 'The REC indicator appears in your MockMate app. MockMate sends no recording notification to participants or the meeting service; platform/OS indicators may vary. Stop if anyone withdraws consent.'
export const RECORDING_STORAGE_DISCLOSURE = 'The recorder has no media upload path; app-managed recording media and manifests stay on this device and are encrypted at rest with AES-256-GCM. The encryption key is wrapped by OS secure storage; recording is blocked if secure storage is unavailable. When the encrypted store can be read, app-managed recordings are automatically deleted after 30 days. If the key is unavailable, files are left untouched and Delete all local recordings remains available. MP4 exports saved elsewhere are not deleted when you delete a managed source.'

function formatDuration(seconds = 0) {
  const value = Math.max(0, Number(seconds) || 0)
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = value % 60
  return h ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function humanRecordingError(code) {
  const messages = {
    insufficient_disk_space: 'Not enough free disk space to safely start or continue this recording.',
    disk_space_unavailable: 'MockMate could not verify free disk space. Recording was stopped safely.',
    disk_full: 'The disk filled up. The last committed recording chunks were kept as an interrupted recording.',
    recording_source_not_found: 'That screen or window is no longer available. Choose a current capture source.',
    recording_capture_not_authorized: 'Windows did not grant the selected screen/window capture. Recheck the source and try again.',
    recording_capture_cancelled: 'Screen/window selection was cancelled. Choose a source and try again.',
    recording_media_write_failed: 'A recording chunk could not be written. Previously committed chunks were preserved.',
    recording_media_integrity_error: 'The local recording file changed unexpectedly. Recording stopped to protect saved data.',
    recording_chunk_too_large: 'A recording chunk exceeded the local write limit. Recording stopped safely.',
    recording_windows_p0_only: 'Local session recording is currently supported on Windows only.',
    recording_consent_required: 'Confirm as the local user that everyone was told, all participants agreed, and recording is permitted. MockMate sends no participant notification.',
    recording_secure_storage_unavailable: 'OS secure storage is unavailable. MockMate will not start a recording without encrypted local storage.',
    recording_encryption_key_missing: 'The encryption key for saved recordings is missing. Existing files were left unchanged; use Delete all local recordings to remove them.',
    recording_encryption_key_unavailable: 'MockMate could not unlock the key for saved recordings. Existing files were left unchanged; use Delete all local recordings to remove them.',
    recording_legacy_cleanup_failed: 'An older unencrypted recording could not be safely migrated. No new recording can start until the local storage issue is resolved.',
    ffmpeg_unavailable: 'This build does not include the MP4 export encoder.',
    mp4_export_failed: 'MP4 export failed. Your original local recording was not changed.',
    mp4_export_invalid: 'The encoder did not produce a valid MP4. The source recording remains available.',
    recording_source_ended: 'The selected screen or window ended. The recoverable recording was saved locally.',
    microphone_track_ended: 'The microphone disconnected. The recoverable recording was saved locally.',
    system_audio_unavailable: 'Windows did not provide system/interviewer audio. No video-only recording was started.',
    microphone_unavailable: 'Microphone access is required so your responses are included in the recording.',
    webcam_unavailable: 'Camera access failed. Turn off the optional webcam setting or check Windows camera permission.',
    recording_start_failed: 'Recording could not start. Check capture permissions, device availability, and free disk space.',
    recording_write_failed: 'A media chunk could not be committed. The recoverable recording was saved locally.',
    recording_finalize_failed: 'The recording is preserved locally, but finalizing its file failed. Retry saving before ending the session.',
    recording_backpressure: 'Disk writing fell behind capture. Recording stopped before its in-memory queue grew without bound.',
  }
  return messages[code] || 'The recording could not continue. Previously committed media is preserved locally when available.'
}

function getRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const type of RECORDING_MIME_TYPES) {
    try { if (MediaRecorder.isTypeSupported(type)) return type } catch {}
  }
  return ''
}

function stopStream(stream) {
  try { stream?.getTracks?.().forEach(track => track.stop()) } catch {}
}

function fitRect(video, width, height) {
  const sourceWidth = video.videoWidth || width
  const sourceHeight = video.videoHeight || height
  const scale = Math.min(width / sourceWidth, height / sourceHeight)
  const drawWidth = Math.max(1, Math.round(sourceWidth * scale))
  const drawHeight = Math.max(1, Math.round(sourceHeight * scale))
  return { x: Math.round((width - drawWidth) / 2), y: Math.round((height - drawHeight) / 2), width: drawWidth, height: drawHeight }
}

async function waitForVideo(video) {
  await video.play()
  if (video.readyState >= 2 && video.videoWidth > 0) return
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('video_capture_not_ready')), 8000)
    video.addEventListener('loadeddata', () => { clearTimeout(timeout); resolve() }, { once: true })
    video.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('video_capture_not_ready')) }, { once: true })
  })
}

async function createCompositeVideo({ screenStream, cameraStream, width, height }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (!context || typeof canvas.captureStream !== 'function') throw new Error('video_composition_unsupported')

  const screenVideo = document.createElement('video')
  screenVideo.muted = true
  screenVideo.playsInline = true
  screenVideo.autoplay = true
  screenVideo.setAttribute('aria-hidden', 'true')
  screenVideo.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none'
  screenVideo.srcObject = screenStream
  document.body.appendChild(screenVideo)

  let cameraVideo = null
  if (cameraStream) {
    cameraVideo = document.createElement('video')
    cameraVideo.muted = true
    cameraVideo.playsInline = true
    cameraVideo.autoplay = true
    cameraVideo.setAttribute('aria-hidden', 'true')
    cameraVideo.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none'
    cameraVideo.srcObject = cameraStream
    document.body.appendChild(cameraVideo)
  }

  let canvasStream
  let frameRequest = 0
  try {
    await waitForVideo(screenVideo)
    if (cameraVideo) await waitForVideo(cameraVideo)
    canvasStream = canvas.captureStream(30)
    const draw = () => {
      try {
        context.fillStyle = '#08090e'
        context.fillRect(0, 0, width, height)
        const screenRect = fitRect(screenVideo, width, height)
        context.drawImage(screenVideo, screenRect.x, screenRect.y, screenRect.width, screenRect.height)
        if (cameraVideo && cameraVideo.videoWidth > 0 && cameraVideo.videoHeight > 0) {
          const margin = Math.round(width * 0.018)
          const cameraWidth = Math.round(width * 0.23)
          const cameraHeight = Math.min(Math.round(height * 0.36), Math.round(cameraWidth * cameraVideo.videoHeight / cameraVideo.videoWidth))
          const x = width - cameraWidth - margin
          const y = height - cameraHeight - margin
          context.fillStyle = 'rgba(0,0,0,0.82)'
          context.fillRect(x - 3, y - 3, cameraWidth + 6, cameraHeight + 6)
          context.drawImage(cameraVideo, x, y, cameraWidth, cameraHeight)
        }
      } catch {}
      frameRequest = requestAnimationFrame(draw)
    }
    draw()
    return {
      track: canvasStream.getVideoTracks()[0],
      dispose() {
        cancelAnimationFrame(frameRequest)
        stopStream(canvasStream)
        for (const video of [screenVideo, cameraVideo]) {
          try { video?.pause(); video.srcObject = null; video.remove() } catch {}
        }
      },
    }
  } catch (error) {
    stopStream(canvasStream)
    for (const video of [screenVideo, cameraVideo]) {
      try { video?.pause(); video.srcObject = null; video.remove() } catch {}
    }
    throw error
  }
}

function buildCaptureAudio({ displayStream, microphoneStream, AudioContextCtor = window.AudioContext || window.webkitAudioContext }) {
  if (!AudioContextCtor) throw new Error('audio_mix_unsupported')
  const systemTrack = displayStream.getAudioTracks().find(track => track.readyState === 'live')
  const microphoneTrack = microphoneStream.getAudioTracks().find(track => track.readyState === 'live')
  if (!systemTrack) throw Object.assign(new Error('system_audio_unavailable'), { code: 'system_audio_unavailable' })
  if (!microphoneTrack) throw Object.assign(new Error('microphone_unavailable'), { code: 'microphone_unavailable' })
  const context = new AudioContextCtor({ sampleRate: 48000 })
  const destination = context.createMediaStreamDestination()
  const merger = context.createChannelMerger(2)

  const systemSource = context.createMediaStreamSource(new MediaStream([systemTrack]))
  const microphoneSource = context.createMediaStreamSource(new MediaStream([microphoneTrack]))
  const systemGain = context.createGain()
  const microphoneGain = context.createGain()
  systemGain.gain.value = 0.75
  microphoneGain.gain.value = 0.9
  systemSource.connect(systemGain)
  microphoneSource.connect(microphoneGain)
  // Keep interviewer/system audio on the left and the candidate microphone on
  // the right. This is a single stereo track, so both remain in the same file.
  systemGain.connect(merger, 0, 0)
  microphoneGain.connect(merger, 0, 1)
  merger.connect(destination)
  return { context, destination }
}

export function LocalRecordingControls({ runId, controlRef, onRecordingState, onError, minimized = false }) {
  const bridge = typeof window !== 'undefined' ? window.electronAPI?.recordings : null
  const scopeRef = useRef(activeAccountScope())
  const [capabilities, setCapabilities] = useState(null)
  const [sources, setSources] = useState([])
  const [loadingSources, setLoadingSources] = useState(false)
  const [selectedSourceId, setSelectedSourceId] = useState('')
  const [quality, setQuality] = useState('720p')
  const [webcam, setWebcam] = useState(false)
  const [consent, setConsent] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [portalTarget, setPortalTarget] = useState(null)
  const [preparingSource, setPreparingSource] = useState(false)
  const [preparedSource, setPreparedSource] = useState('')
  const [status, setStatus] = useState('idle')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [error, setError] = useState('')
  const [summary, setSummary] = useState(null)
  const [cameraPreview, setCameraPreview] = useState(null)
  const cameraPreviewRef = useRef(null)
  const statusRef = useRef(status)
  statusRef.current = status
  const recorderRef = useRef(null)
  const recordingIdRef = useRef(null)
  const streamsRef = useRef([])
  const audioContextRef = useRef(null)
  const compositorRef = useRef(null)
  const queueRef = useRef({ tail: Promise.resolve(), pendingBytes: 0, nextIndex: 0, failureCode: null })
  const stopPromiseRef = useRef(null)
  const startLockRef = useRef(false)
  const startSequenceRef = useRef(0)
  const prepareSequenceRef = useRef(0)
  const sourceRequestRef = useRef(0)
  const stopLatestRef = useRef(null)
  const onStateRef = useRef(onRecordingState)
  const onErrorRef = useRef(onError)
  onStateRef.current = onRecordingState
  onErrorRef.current = onError

  function updateStatus(nextStatus) {
    statusRef.current = nextStatus
    setStatus(nextStatus)
  }

  function publish(nextStatus, nextSummary = summary, nextError = '', active = Boolean(recordingIdRef.current)) {
    updateStatus(nextStatus)
    setSummary(nextSummary)
    setError(nextError)
    if (nextError) onErrorRef.current?.(humanRecordingError(nextError))
    onStateRef.current?.({ status: nextStatus, summary: nextSummary, elapsedSeconds, active })
  }

  useEffect(() => {
    if (!cameraPreviewRef.current || !cameraPreview) return
    cameraPreviewRef.current.srcObject = cameraPreview
    cameraPreviewRef.current.play().catch(() => {})
  }, [cameraPreview])

  useLayoutEffect(() => {
    setPortalTarget(typeof document !== 'undefined' ? document.getElementById('mockmate-overlay') : null)
  }, [minimized, panelOpen])

  useEffect(() => {
    if (status !== 'recording' || !summary?.startedAt) {
      setElapsedSeconds(0)
      return
    }
    const update = () => {
      const started = Date.parse(summary.startedAt)
      const elapsed = Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 1000)) : 0
      setElapsedSeconds(elapsed)
      onStateRef.current?.({ status: 'recording', summary, elapsedSeconds: elapsed, active: true })
    }
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [status, summary])

  const refreshSources = useCallback(async () => {
    if (!bridge) return
    const sequence = ++sourceRequestRef.current
    setLoadingSources(true)
    try {
      const result = await bridge.request({ op: 'status', scope: scopeRef.current })
      if (sequence !== sourceRequestRef.current) return
      if (!result?.ok) throw new Error(result?.code || 'recording_operation_failed')
      setCapabilities(result.value)
      if (!result.value?.supported) {
        setSources([])
        setSelectedSourceId('')
        setPreparedSource('')
        return
      }
      const available = await bridge.request({ op: 'list-sources', scope: scopeRef.current })
      if (sequence !== sourceRequestRef.current) return
      if (!available?.ok) throw new Error(available?.code || 'recording_source_not_found')
      const rows = Array.isArray(available.value) ? available.value : []
      setSources(rows)
      setPreparedSource('')
      setSelectedSourceId(current => rows.some(item => item.id === current)
        ? current : (rows.find(item => item.type === 'screen') || rows[0])?.id || '')
      setError('')
    } catch {
      if (sequence === sourceRequestRef.current) setError('recording_operation_failed')
    } finally {
      if (sequence === sourceRequestRef.current) setLoadingSources(false)
    }
  }, [bridge])

  useEffect(() => {
    void refreshSources()
    return () => { sourceRequestRef.current += 1 }
  }, [refreshSources, runId])

  async function prepare(sourceId = selectedSourceId) {
    if (!bridge || !sourceId) return false
    const sequence = ++prepareSequenceRef.current
    setPreparingSource(true)
    try {
      const result = await bridge.request({
        op: 'prepare', scope: scopeRef.current, runId, sourceId, consent: true,
        consentStatementVersion: RECORDING_CONSENT_STATEMENT_VERSION,
      })
      if (sequence !== prepareSequenceRef.current) return false
      if (!result?.ok) {
        setPreparedSource('')
        setError(result?.code || 'recording_source_not_found')
        return false
      }
      setPreparedSource(sourceId)
      setError('')
      return true
    } catch {
      if (sequence === prepareSequenceRef.current) {
        setPreparedSource('')
        setError('recording_operation_failed')
      }
      return false
    } finally {
      if (sequence === prepareSequenceRef.current) setPreparingSource(false)
    }
  }

  useEffect(() => {
    const canPrepare = panelOpen && consent && capabilities?.supported && selectedSourceId
      && ['idle', 'error', 'complete', 'interrupted'].includes(status)
      && !recordingIdRef.current
    if (!canPrepare) {
      if (bridge && (!panelOpen || !consent) && (preparedSource || preparingSource)) {
        prepareSequenceRef.current += 1
        setPreparedSource('')
        setPreparingSource(false)
        void bridge.request({ op: 'cancel-prepare', scope: scopeRef.current }).catch(() => {})
      }
      return
    }
    if (preparedSource === selectedSourceId) return
    void prepare(selectedSourceId)
    // Prepare only after the consent prompt is explicitly checked and the panel
    // is open. The grant is single-use; main revalidates this exact source at capture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, capabilities?.supported, consent, panelOpen, selectedSourceId, preparedSource, status, runId])

  async function cleanupMedia() {
    try { compositorRef.current?.dispose?.() } catch {}
    compositorRef.current = null
    for (const stream of streamsRef.current) stopStream(stream)
    streamsRef.current = []
    try { await audioContextRef.current?.close?.() } catch {}
    audioContextRef.current = null
    setCameraPreview(null)
  }

  async function stopRecording(failureCode = null) {
    if (stopPromiseRef.current) return stopPromiseRef.current
    const startPending = startLockRef.current || statusRef.current === 'starting'
    if (startPending) startSequenceRef.current += 1
    if (!recordingIdRef.current) {
      await cleanupMedia()
      if (startPending) {
        updateStatus('idle')
        setConsent(false)
        setError('')
        onStateRef.current?.({ status: 'idle', summary: null, elapsedSeconds: 0, active: false })
      }
      return { ok: true, status: 'idle' }
    }
    if (failureCode) queueRef.current.failureCode = queueRef.current.failureCode || failureCode
    const promise = (async () => {
      updateStatus('stopping')
      onStateRef.current?.({ status: 'stopping', summary, elapsedSeconds, active: true })
      const recorder = recorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        await new Promise(resolve => {
          let settled = false
          const finish = () => { if (settled) return; settled = true; resolve() }
          recorder.addEventListener('stop', finish, { once: true })
          try { recorder.stop() } catch { finish() }
          setTimeout(finish, 15000)
        })
      }
      try { await queueRef.current.tail } catch {}
      const finalFailure = failureCode || queueRef.current.failureCode || null
      let saved = null
      try {
        const result = await bridge.request({
          op: 'stop', scope: scopeRef.current, id: recordingIdRef.current,
          ...(finalFailure ? { failureCode: finalFailure } : {}),
        })
        if (!result?.ok) throw Object.assign(new Error(result?.code || 'recording_write_failed'), { code: result?.code })
        saved = result.value
      } catch (stopError) {
        const code = stopError?.code || 'recording_write_failed'
        queueRef.current.failureCode = queueRef.current.failureCode || failureCode || null
        publish('error', summary, code, true)
        setConsent(false)
        await cleanupMedia()
        recorderRef.current = null
        // Keep the id so Stop can retry finalization; the committed chunks remain
        // in the recoverable local store even if manifest publication failed.
        return { ok: false, code }
      }
      const nextStatus = saved.status === 'complete' ? 'complete' : 'interrupted'
      const nextError = saved.failureCode || finalFailure || ''
      recordingIdRef.current = null
      publish(nextStatus, saved, nextError, false)
      setConsent(false)
      await cleanupMedia()
      recorderRef.current = null
      return { ok: true, status: saved.status, recording: saved }
    })()
    stopPromiseRef.current = promise
    try { return await promise } finally { if (stopPromiseRef.current === promise) stopPromiseRef.current = null }
  }
  stopLatestRef.current = stopRecording

  useEffect(() => {
    if (!controlRef) return undefined
    controlRef.current = {
      stop: failureCode => stopLatestRef.current?.(failureCode),
      isRecording: () => Boolean(recordingIdRef.current) || startLockRef.current || ['starting', 'stopping'].includes(statusRef.current),
      togglePanel: () => setPanelOpen(open => !open),
      openPanel: () => setPanelOpen(true),
    }
    return () => {
      if (controlRef.current?.isRecording) controlRef.current = null
    }
  }, [controlRef])

  useEffect(() => () => {
    startSequenceRef.current += 1
    prepareSequenceRef.current += 1
    if (bridge) void bridge.request({ op: 'cancel-prepare', scope: scopeRef.current }).catch(() => {})
    if (recordingIdRef.current) void stopLatestRef.current?.('renderer_unmounted')
    else void cleanupMedia()
  }, [])

  async function startRecording() {
    if (startLockRef.current || ['recording', 'starting', 'stopping'].includes(statusRef.current) || preparingSource || !consent) return
    if (!bridge || !capabilities?.supported) {
      const code = capabilities?.platform && capabilities.platform !== 'win32'
        ? 'recording_windows_p0_only'
        : capabilities?.securityCode || 'recording_secure_storage_unavailable'
      setError(code)
      return
    }
    if (!selectedSourceId || preparedSource !== selectedSourceId) {
      setError('recording_capture_not_authorized')
      return
    }
    startLockRef.current = true
    updateStatus('starting')
    setError('')
    const startSequence = ++startSequenceRef.current
    const ensureStartCurrent = () => {
      if (startSequence !== startSequenceRef.current) throw new Error('recording_start_cancelled')
    }
    onStateRef.current?.({ status: 'starting', summary, elapsedSeconds: 0, active: true })
    let displayStream = null
    let microphoneStream = null
    let cameraStream = null
    let audioContext = null
    let compositor = null
    let recordingId = null
    let startedSummary = null
    try {
      ensureStartCurrent()
      const width = quality === '1080p' ? 1920 : 1280
      const height = quality === '1080p' ? 1080 : 720
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 30 },
          width: { ideal: width },
          height: { ideal: height },
        },
        audio: true,
      })
      streamsRef.current.push(displayStream)
      ensureStartCurrent()
      if (!displayStream.getVideoTracks().some(track => track.readyState === 'live')) throw new Error('recording_source_ended')
      if (!displayStream.getAudioTracks().some(track => track.readyState === 'live')) throw new Error('system_audio_unavailable')

      try {
        microphoneStream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: false,
        })
      } catch { throw new Error('microphone_unavailable') }
      streamsRef.current.push(microphoneStream)
      ensureStartCurrent()
      if (webcam) {
        try {
          cameraStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 } },
          })
        } catch { throw new Error('webcam_unavailable') }
        streamsRef.current.push(cameraStream)
        setCameraPreview(cameraStream)
        ensureStartCurrent()
      }

      const composite = await createCompositeVideo({ screenStream: displayStream, cameraStream, width, height })
      compositor = composite
      ensureStartCurrent()
      compositorRef.current = composite
      const mixed = buildCaptureAudio({ displayStream, microphoneStream })
      audioContext = mixed.context
      audioContextRef.current = audioContext
      await audioContext.resume()
      ensureStartCurrent()
      const recordingStream = new MediaStream([composite.track, ...mixed.destination.stream.getAudioTracks()])
      streamsRef.current.push(recordingStream, mixed.destination.stream)

      const started = await bridge.request({
        op: 'start', scope: scopeRef.current, runId, sourceId: selectedSourceId,
        quality, webcam, consent: true,
        consentStatementVersion: RECORDING_CONSENT_STATEMENT_VERSION,
      })
      if (!started?.ok) throw Object.assign(new Error(started?.code || 'recording_start_failed'), { code: started?.code })
      recordingId = started.value.id
      recordingIdRef.current = recordingId
      startedSummary = started.value
      setSummary(startedSummary)
      queueRef.current = { tail: Promise.resolve(), pendingBytes: 0, nextIndex: 0, failureCode: null }
      ensureStartCurrent()

      const mimeType = getRecorderMimeType()
      const recorder = new MediaRecorder(recordingStream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: quality === '1080p' ? 5_000_000 : 3_000_000,
        audioBitsPerSecond: 192_000,
      })
      recorderRef.current = recorder
      recorder.addEventListener('dataavailable', event => {
        if (!event.data?.size || queueRef.current.failureCode || !recordingIdRef.current) return
        const queue = queueRef.current
        if (queue.pendingBytes + event.data.size > MAX_PENDING_BYTES) {
          queue.failureCode = 'recording_backpressure'
          setError(queue.failureCode)
          void stopLatestRef.current?.(queue.failureCode)
          return
        }
          const nextIndex = queue.nextIndex++
          queue.pendingBytes += event.data.size
          queue.tail = queue.tail.then(async () => {
          if (queue.failureCode) return
          const data = await event.data.arrayBuffer()
          const result = await bridge.request({
            op: 'append-chunk', scope: scopeRef.current, id: recordingId,
            index: nextIndex, data,
          })
          if (!result?.ok) throw Object.assign(new Error(result?.code || 'recording_write_failed'), { code: result?.code })
        }).catch(writeError => {
          queue.failureCode = queue.failureCode || writeError?.code || 'recording_write_failed'
          setError(queue.failureCode)
          void stopLatestRef.current?.(queue.failureCode)
        }).finally(() => { queue.pendingBytes = Math.max(0, queue.pendingBytes - event.data.size) })
      })
      recorder.addEventListener('error', () => {
        queueRef.current.failureCode = 'recording_write_failed'
        setError(queueRef.current.failureCode)
        void stopLatestRef.current?.(queueRef.current.failureCode)
      })
      for (const track of [...displayStream.getTracks(), ...microphoneStream.getTracks(), ...(cameraStream?.getTracks?.() || [])]) {
        track.addEventListener('ended', () => {
          if (!recordingIdRef.current) return
          const code = track.kind === 'audio' && microphoneStream.getAudioTracks().includes(track)
            ? 'microphone_track_ended' : 'recording_source_ended'
          void stopLatestRef.current?.(code)
        }, { once: true })
      }
      recorder.start(CHUNK_INTERVAL_MS)
      updateStatus('recording')
      setPanelOpen(true)
      setPreparedSource('')
      onStateRef.current?.({ status: 'recording', summary: startedSummary, elapsedSeconds: 0, active: true })
    } catch (startError) {
      const code = startError?.code
        || (startError?.name === 'AbortError' ? 'recording_capture_cancelled'
          : startError?.name === 'NotAllowedError' ? 'recording_capture_not_authorized'
            : startError?.message || 'recording_start_failed')
      const cancelled = startSequence !== startSequenceRef.current || code === 'recording_start_cancelled'
      let finalizationError = ''
      if (recordingId) {
        try {
          const stopped = await bridge.request({ op: 'stop', scope: scopeRef.current, id: recordingId, failureCode: code })
          if (!stopped?.ok) finalizationError = stopped?.code || 'recording_write_failed'
          else recordingIdRef.current = null
        } catch (stopError) { finalizationError = stopError?.code || 'recording_write_failed' }
        if (finalizationError) recordingIdRef.current = recordingId
      }
      if (compositor) { try { compositor.dispose() } catch {} }
      if (audioContext) { try { await audioContext.close() } catch {} }
      stopStream(displayStream)
      stopStream(microphoneStream)
      stopStream(cameraStream)
      setCameraPreview(null)
      streamsRef.current = []
      compositorRef.current = null
      audioContextRef.current = null
      recorderRef.current = null
      setConsent(false)
      setPreparedSource('')
      await bridge.request({ op: 'cancel-prepare', scope: scopeRef.current }).catch(() => {})
      if (finalizationError) {
        updateStatus('error')
        setError(finalizationError)
        onErrorRef.current?.(humanRecordingError(finalizationError))
        onStateRef.current?.({ status: 'error', summary: startedSummary, elapsedSeconds: 0, active: true })
      } else if (cancelled) {
        recordingIdRef.current = null
        updateStatus('idle')
        setError('')
        onStateRef.current?.({ status: 'idle', summary: null, elapsedSeconds: 0, active: false })
      } else {
        recordingIdRef.current = null
        const friendly = ['system_audio_unavailable', 'microphone_unavailable', 'webcam_unavailable', 'recording_source_ended'].includes(code)
          ? code : ['insufficient_disk_space', 'disk_space_unavailable', 'ffmpeg_unavailable', 'recording_source_not_found', 'recording_capture_not_authorized', 'recording_capture_cancelled', 'recording_consent_required'].includes(code)
            ? code : 'recording_start_failed'
        updateStatus('error')
        setError(friendly)
        onErrorRef.current?.(humanRecordingError(friendly))
        onStateRef.current?.({ status: 'error', summary: null, elapsedSeconds: 0, active: false })
      }
    } finally {
      startLockRef.current = false
    }
  }

  const isStarting = status === 'starting'
  const isRecording = status === 'recording' || status === 'stopping' || (status === 'error' && Boolean(recordingIdRef.current))
  const sourceForId = sources.find(source => source.id === selectedSourceId)
  const detailText = status === 'complete'
    ? 'Saved locally on this device. No cloud upload was made.'
    : status === 'interrupted'
      ? 'Interrupted recording recovered locally. The saved portion remains available for playback/export.'
      : status === 'error' ? humanRecordingError(error) : ''

  if (minimized) return null
  const panel = (
    <div
      data-mm-hit="1"
      onMouseDown={event => event.stopPropagation()}
      style={{
        position: 'fixed', top: 48, right: 8, zIndex: 10020,
        width: panelOpen ? 'min(360px, calc(100vw - 16px))' : 0,
        pointerEvents: panelOpen ? 'auto' : 'none',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      {panelOpen && (
        <section aria-label="Local session recorder" style={{
          maxHeight: 'min(72vh, 620px)', overflowY: 'auto', padding: 14,
          background: 'rgba(8, 12, 20, 0.98)', color: '#e5e7eb',
          border: `1px solid ${isRecording ? 'rgba(248,113,113,.65)' : 'rgba(148,163,184,.32)'}`,
          borderRadius: 12, boxShadow: '0 12px 36px rgba(0,0,0,.48)', fontSize: 13, lineHeight: 1.45,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <strong style={{ flex: 1, fontSize: 14 }}>Local session recording</strong>
            <button type="button" disabled={isStarting || status === 'stopping'} onClick={() => {
              setPanelOpen(false)
              if (!isRecording) setConsent(false)
            }} aria-label="Close recorder panel"
              style={{ border: 0, background: 'transparent', color: '#aab4c0', cursor: isStarting || status === 'stopping' ? 'not-allowed' : 'pointer', fontSize: 18 }}>×</button>
          </div>

          {isRecording ? (
            <>
              <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#fecaca', fontWeight: 700 }}>
                <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: '#ef4444', boxShadow: '0 0 10px #ef4444' }} />
                {status === 'stopping' ? 'Saving recording…' : status === 'error' ? 'SAVE NEEDS RETRY' : `RECORDING · ${formatDuration(elapsedSeconds)}`}
              </div>
              <div style={{ marginTop: 7, color: '#cbd5e1' }}>
                Screen video and stereo audio are being written in local chunks. Interviewer/system audio is on the left channel; your microphone is on the right.
              </div>
              <p role="note" style={{ margin: '8px 0 0', color: '#fef3c7', fontSize: 11 }}>
                {RECORDING_ACTIVE_DISCLOSURE}
              </p>
              {cameraPreview && <video ref={cameraPreviewRef} muted playsInline style={{ display: 'block', width: 128, height: 72, objectFit: 'cover', marginTop: 8, borderRadius: 6, border: '1px solid #64748b' }} />}
              {error && <div role="alert" style={{ color: '#fca5a5', marginTop: 7 }}>{humanRecordingError(error)}</div>}
              <button type="button" disabled={status === 'stopping'} onClick={() => { void stopRecording() }}
                style={{ marginTop: 12, padding: '8px 12px', borderRadius: 7, border: '1px solid #f87171', background: '#7f1d1d', color: '#fff', fontWeight: 700, cursor: status === 'stopping' ? 'wait' : 'pointer' }}>
                {status === 'error' ? 'Retry saving recording' : 'Stop & save recording'}
              </button>
            </>
          ) : (
            <>
              <p role="note" aria-label="Recording storage and encryption" style={{ margin: '0 0 10px', color: '#cbd5e1' }}>
                Recording may capture private interview content. {RECORDING_STORAGE_DISCLOSURE}
              </p>
              <p role="note" aria-label="Participant notice required" style={{ margin: '0 0 10px', padding: 9, borderRadius: 7, background: 'rgba(180,83,9,.18)', color: '#fde68a', border: '1px solid rgba(251,191,36,.35)' }}>
                <strong>Tell participants before recording.</strong> {RECORDING_PARTICIPANT_NOTICE}
              </p>
              {capabilities?.supported ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'end', gap: 7, marginBottom: 9 }}>
                    <label style={{ display: 'grid', gap: 4, flex: 1, minWidth: 0 }}>
                      Screen or window
                      <select value={selectedSourceId} disabled={isStarting || loadingSources || !sources.length}
                        onChange={event => { setPreparedSource(''); setSelectedSourceId(event.target.value) }}
                        style={{ padding: 7, borderRadius: 6, color: '#e5e7eb', background: '#111827', border: '1px solid #475569' }}>
                        {!sources.length && <option value="">{loadingSources ? 'Searching…' : 'No sources found'}</option>}
                        {sources.map(source => <option value={source.id} key={source.id}>{source.type === 'screen' ? 'Screen' : 'Window'} · {source.name}</option>)}
                      </select>
                    </label>
                    <button type="button" aria-label="Refresh screen and window sources" disabled={loadingSources || isStarting}
                      onClick={() => { void refreshSources() }}
                      style={{ padding: '7px 8px', border: '1px solid #475569', borderRadius: 6, background: '#111827', color: '#e5e7eb', fontSize: 11, cursor: loadingSources || isStarting ? 'wait' : 'pointer' }}>
                      {loadingSources ? 'Refreshing…' : 'Refresh'}
                    </button>
                  </div>
                  {sourceForId?.thumbnail && <img src={sourceForId.thumbnail} alt={`Preview of ${sourceForId.name}`} style={{ display: 'block', width: '100%', maxHeight: 110, objectFit: 'contain', background: '#020617', borderRadius: 6, marginBottom: 8 }} />}
                  <label style={{ display: 'grid', gap: 4, marginBottom: 9 }}>
                    Video quality
                    <select value={quality} disabled={isStarting} onChange={event => setQuality(event.target.value)}
                      style={{ padding: 7, borderRadius: 6, color: '#e5e7eb', background: '#111827', border: '1px solid #475569' }}>
                      <option value="720p">720p · 30 FPS (default)</option>
                      <option value="1080p">1080p · 30 FPS</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '8px 0' }}>
                    <input type="checkbox" checked={webcam} disabled={isStarting} onChange={event => setWebcam(event.target.checked)} />
                    <span>Include webcam picture-in-picture <strong>(off by default)</strong></span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '10px 0', color: '#fef3c7' }}>
                    <input type="checkbox" checked={consent} disabled={isStarting} onChange={event => setConsent(event.target.checked)} />
                    <span>{RECORDING_CONSENT_CONFIRMATION}</span>
                  </label>
                  <p role="note" style={{ margin: '4px 0 8px', color: '#cbd5e1', fontSize: 11 }}>
                    {RECORDING_CONSENT_ATTESTATION_NOTICE}
                  </p>
                  <p style={{ margin: '8px 0', color: '#94a3b8', fontSize: 11 }}>
                    Use headphones to reduce microphone echo. The local capture keeps system audio and your microphone in separate stereo channels. Start only after everyone has agreed.
                  </p>
                  <button type="button" disabled={!consent || !selectedSourceId || preparedSource !== selectedSourceId || isStarting || preparingSource || !sources.length}
                    onClick={() => { void startRecording() }}
                    style={{ padding: '9px 12px', borderRadius: 7, border: '1px solid #f87171', background: consent ? '#991b1b' : '#374151', color: '#fff', fontWeight: 700, cursor: consent && !isStarting ? 'pointer' : 'not-allowed' }}>
                    {isStarting ? 'Requesting capture permissions…' : preparingSource ? 'Preparing selected source…' : 'Start local recording'}
                  </button>
                  {preparedSource === selectedSourceId && !preparingSource && <span role="status" style={{ marginLeft: 8, color: '#86efac', fontSize: 11 }}>Source ready</span>}
                  {consent && selectedSourceId && !preparingSource && preparedSource !== selectedSourceId && <button type="button" onClick={() => { void prepare(selectedSourceId) }}
                    style={{ padding: '6px 8px', border: '1px solid #475569', borderRadius: 6, background: '#111827', color: '#e5e7eb', marginLeft: 8, fontSize: 11, cursor: 'pointer' }}>Retry source setup</button>}
                </>
              ) : capabilities?.supported === false ? (
                <div role="status" style={{ color: '#fcd34d' }}>
                  {capabilities?.platform !== 'win32'
                    ? 'Windows is the first supported P0 platform. macOS/Linux recording is not enabled yet.'
                    : humanRecordingError(capabilities?.securityCode || 'recording_secure_storage_unavailable')}
                </div>
              ) : (
                <div role="status" style={{ color: '#cbd5e1' }}>Checking local capture support…</div>
              )}
              {status === 'error' && <div role="alert" style={{ marginTop: 8, color: '#fca5a5' }}>{detailText}</div>}
              {status === 'complete' || status === 'interrupted' ? <div role="status" style={{ marginTop: 8, color: status === 'complete' ? '#86efac' : '#fcd34d' }}>{detailText}</div> : null}
              {error && status !== 'error' && <div role="alert" style={{ marginTop: 8, color: '#fca5a5' }}>{humanRecordingError(error)}</div>}
            </>
          )}
        </section>
      )}
    </div>
  )
  return portalTarget ? createPortal(panel, portalTarget) : panel
}

export { formatDuration, getRecorderMimeType, buildCaptureAudio, createCompositeVideo, humanRecordingError }
