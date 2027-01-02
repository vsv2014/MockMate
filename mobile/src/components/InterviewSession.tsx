import React, { useCallback, useEffect, useRef, useState } from 'react'
import { COMMON_HR_QUESTIONS } from '../../../shared/commonQuestions.js'
import { Alert, AppState, ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder, useAudioRecorderState } from 'expo-audio'
import { ApiError, api, type PracticeReport, type SyncedSession, type TranscriptTurn, type User } from '../api'
import { sessionSyncStore } from '../domain/sessionSyncAdapter'
import { LOCAL_RECORDING_LIMITS, type LocalRecording, type LocalRecordingPurpose } from '../domain/localRecordings'
import { discardTemporaryRecording, localRecordingStore } from '../domain/localRecordingAdapter'
import { isGuidedPracticeMode, sttLanguage, type SessionDraft } from '../domain/session'
import { isOfflineApiError } from '../../../shared/transport/errors.js'
import { buildNextFocus } from '../../../shared/contracts/nextFocus.js'
import { theme as T } from '../theme'

type PendingRecording = { uri: string; durationSeconds: number; purpose: LocalRecordingPurpose }
type RecordingStopReason = 'manual' | 'background' | 'interruption' | 'duration-limit'

export function InterviewSession({ session, draft, user, onEnd }: {
  session: SyncedSession
  draft: SessionDraft
  user: User
  onEnd: (updated: SyncedSession, queued?: boolean) => void
}) {
  // Solo and Mock both use guided question/answer practice. Live and Coding
  // retain the answer-assist path; merely adding Solo to the mode union would
  // otherwise silently route it to the wrong recorder and composer behavior.
  const mockMode = isGuidedPracticeMode(draft.mode)
  const [turns, setTurns] = useState<TranscriptTurn[]>(() => session.transcript || [])
  const turnsRef = useRef<TranscriptTurn[]>(session.transcript || [])
  const [input, setInput] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, directory: 'cache' })
  const recorderState = useAudioRecorderState(recorder)
  const player = useAudioPlayer(null, { preferredForwardBufferDuration: 1 })
  const playerState = useAudioPlayerStatus(player)
  const [transcribing, setTranscribing] = useState(false)
  const [savingRecording, setSavingRecording] = useState(false)
  const [localClip, setLocalClip] = useState<LocalRecording | null>(null)
  const [unsavedRecording, setUnsavedRecording] = useState<PendingRecording | null>(null)
  const unsavedRecordingRef = useRef<PendingRecording | null>(null)
  const savingRecordingRef = useRef(false)
  const persistPendingRef = useRef<((pending: PendingRecording, reason: RecordingStopReason, notify?: boolean) => Promise<void>) | null>(null)
  const [transcribedClipId, setTranscribedClipId] = useState<string | null>(null)
  const [playingClipId, setPlayingClipId] = useState<string | null>(null)
  const [recordingNotice, setRecordingNotice] = useState('')
  const started = useRef(false)
  const mockQuestionStarted = useRef(false)
  const recordingPurpose = useRef<LocalRecordingPurpose>(mockMode ? 'answer' : 'question')
  const finalizingRecording = useRef(false)
  const mounted = useRef(true)
  const stopAndSaveRef = useRef<((reason: 'manual' | 'background' | 'interruption' | 'duration-limit', notify?: boolean) => Promise<void>) | null>(null)
  const interviewLanguage = user.language || 'English'

  useEffect(() => {
    mounted.current = true
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active' && (started.current || recorder.isRecording)) {
        // Never leave an active microphone running behind another app or a locked screen.
        void stopAndSaveRef.current?.('background')
      }
    })
    return () => {
      subscription.remove()
      mounted.current = false
      if (started.current || recorder.isRecording) void stopAndSaveRef.current?.('background', false)
      else if (unsavedRecordingRef.current) void persistPendingRef.current?.(unsavedRecordingRef.current, 'background', false)
      try { player.pause() } catch {}
    }
  }, [player, recorder])

  const setTranscript = (next: TranscriptTurn[]) => { turnsRef.current = next; setTurns(next) }

  useEffect(() => {
    // Transcript turns change only after a committed question/answer, not on
    // each keystroke. Keep a private, bounded snapshot for process recovery.
    void sessionSyncStore.cacheDraft(user.id, {
      session: { ...session, transcript: turns },
      draft,
      transcript: turns,
      updatedAt: new Date().toISOString(),
    }).catch(() => {
      if (mounted.current) setError('This device could not save the offline practice draft. Keep this screen open and retry before ending.')
    })
  }, [session, draft, turns, user.id])

  const profile = {
    name: user.name,
    targetRole: draft.role,
    targetCompany: draft.company,
    customPrompt: draft.customInstructions,
    language: interviewLanguage,
  }

  const persistPendingRecording = useCallback(async (pending: PendingRecording, reason: RecordingStopReason, notify = true) => {
    if (savingRecordingRef.current) return
    savingRecordingRef.current = true
    if (notify && mounted.current) setSavingRecording(true)
    try {
      const saved = await localRecordingStore.save({
        ownerId: user.id,
        sessionId: session._id,
        purpose: pending.purpose,
        sourceUri: pending.uri,
        durationSeconds: pending.durationSeconds,
      })
      await discardTemporaryRecording(pending.uri).catch(() => {})
      unsavedRecordingRef.current = null
      if (notify && mounted.current) {
        setUnsavedRecording(null)
        setLocalClip(saved)
        setTranscribedClipId(null)
        setPlayingClipId(null)
        setRecordingNotice(reason === 'background'
          ? 'Recording stopped when MockMate left the foreground. It is saved on this device and was not uploaded.'
          : reason === 'duration-limit'
            ? `The ${LOCAL_RECORDING_LIMITS.maxClipDurationSeconds}-second limit was reached. The clip is saved locally and was not uploaded.`
            : reason === 'interruption'
              ? 'Recording stopped after an audio interruption. The clip is saved locally and was not uploaded.'
              : 'Recording saved on this device. It has not been uploaded.')
      }
    } catch (cause) {
      if (notify && mounted.current) {
        setUnsavedRecording(pending)
        setError(cause instanceof Error ? cause.message : 'Could not save the recording on this device. Retry before leaving this session.')
      }
    } finally {
      savingRecordingRef.current = false
      if (notify && mounted.current) setSavingRecording(false)
    }
  }, [session._id, user.id])
  persistPendingRef.current = persistPendingRecording

  const stopAndSaveRecording = useCallback(async (reason: RecordingStopReason, notify = true) => {
    if (finalizingRecording.current || (!started.current && !recorder.isRecording)) return
    finalizingRecording.current = true
    started.current = false
    try {
      try { if (recorder.isRecording) await recorder.stop() } catch { /* still inspect the native recorder URI */ }
      try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false }) } catch {}
      const status = recorder.getStatus()
      const uri = recorder.uri || status.url
      if (!uri) throw new Error('The microphone did not produce a recoverable file. You can continue by typing.')
      const durationSeconds = Math.max(1, Math.min(LOCAL_RECORDING_LIMITS.maxClipDurationSeconds, Math.ceil(Math.max(Number(status.durationMillis) || 0, Number(recorderState.durationMillis) || 0) / 1000)))
      const pending: PendingRecording = { uri, durationSeconds, purpose: recordingPurpose.current }
      unsavedRecordingRef.current = pending
      if (notify && mounted.current) setUnsavedRecording(pending)
      await persistPendingRecording(pending, reason, notify)
    } catch (cause) {
      if (notify && mounted.current) setError(cause instanceof Error ? cause.message : 'Could not finish the recording. You can continue by typing.')
    } finally {
      finalizingRecording.current = false
    }
  }, [persistPendingRecording, recorder, recorderState.durationMillis])
  stopAndSaveRef.current = stopAndSaveRecording

  useEffect(() => {
    if (recorderState.isRecording || !started.current) return
    const durationMs = Math.max(recorderState.durationMillis || 0, recorder.getStatus().durationMillis || 0)
    const reason: RecordingStopReason = durationMs >= LOCAL_RECORDING_LIMITS.maxClipDurationSeconds * 1000 - 1000
      ? 'duration-limit'
      : 'interruption'
    void stopAndSaveRecording(reason)
  }, [recorder, recorderState.durationMillis, recorderState.isRecording, stopAndSaveRecording])

  const contextFor = async (query: string) => {
    if (!draft.selectedDocumentIds.length) return ''
    // Selected evidence is a product promise. Do not silently answer ungrounded when
    // retrieval fails; surface the failure and let the user retry or deselect documents.
    return (await api.documentContext(query, draft.selectedDocumentIds)).context
  }

  const nextQuestion = async (current: TranscriptTurn[]) => {
    setBusy(true); setError('')
    try {
      const query = [...current].reverse().find(turn => turn.role === 'interviewer')?.text || `${draft.company} ${draft.role} ${draft.objective}`
      const extraContext = await contextFor(query)
      // The canonical interviewer-turn config lives in shared/contracts/nextFocus.js
      // so mobile and desktop ask for the same interviewer behaviour on one account.
      const config = buildNextFocus({
        targetRole: draft.role,
        targetCompany: draft.company,
        objective: draft.objective,
        interviewType: draft.interviewType,
        voiceStyle: draft.voiceStyle,
        yearsExp: draft.yearsExp,
        hasResume: !!draft.resume,
        hasJobDescription: !!draft.jobDescription,
        followupDepth: draft.followupDepth,
        relentless: draft.relentless,
        difficulty: draft.difficulty,
        domainLabel: draft.role || 'General practice',
        roundLabel: draft.mode === 'solo' ? 'Mobile solo' : 'Mobile mock',
      })
      const { turn } = await api.nextInterviewTurn({
        config,
        transcript: current,
        profile,
        language: interviewLanguage,
        ...(extraContext ? { extraContext } : {}),
      })
      const next = [...current, { role: 'interviewer' as const, text: turn.say, kind: turn.kind || 'question', ts: Date.now() }]
      setTranscript(next)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the next question.')
      return false
    } finally { setBusy(false) }
  }

  useEffect(() => {
    if (mockMode && !mockQuestionStarted.current) {
      mockQuestionStarted.current = true
      const current = turnsRef.current
      const last = current[current.length - 1]
      // A recovered draft already owns its transcript. Continue only when it
      // needs a question; never replace it with a new first-question response.
      if (!current.length || last?.role === 'candidate') void nextQuestion(current)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const submitMockAnswer = async () => {
    const text = input.trim()
    if (!text || busy || transcribing || savingRecording || unsavedRecording || recorderState.isRecording || started.current) return
    const previous = turnsRef.current
    setInput('')
    const next = [...previous, { role: 'candidate' as const, text, kind: 'answer' as const, ts: Date.now() }]
    setTranscript(next)
    const ok = await nextQuestion(next)
    if (!ok) {
      setTranscript(previous)
      setInput(text)
    }
  }

  const generateAnswer = async () => {
    const text = question.trim()
    if (!text || busy || transcribing || savingRecording || unsavedRecording || recorderState.isRecording || started.current) return
    setBusy(true); setError(''); setAnswer('')
    try {
      const extraContext = await contextFor(text)
      const { hint } = await api.hint({
        question: text,
        profile,
        conversationHistory: turnsRef.current.slice(-8),
        language: interviewLanguage,
        style: draft.responseStyle,
        autoSkip: false,
        ...(extraContext ? { extraContext } : {}),
      })
      const response = hint.fullAnswer || hint.sampleAnswer || hint.opener || (hint.keyPoints || []).join('\n')
      if (!response) throw new Error('No answer was returned. Try rephrasing the question.')
      setAnswer(response)
      setTranscript([...turnsRef.current,
        { role: 'interviewer', text, kind: 'question', ts: Date.now() },
        { role: 'assistant', text: response, kind: 'answer', ts: Date.now() },
      ])
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not generate an answer.') }
    finally { setBusy(false) }
  }

  const toggleRecording = async () => {
    if (busy || transcribing || savingRecording || unsavedRecording) return
    setError('')
    setRecordingNotice('')
    if (recorderState.isRecording || started.current) {
      await stopAndSaveRecording('manual')
      return
    }
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (!permission.granted) throw new Error('Microphone permission was denied. You can continue by typing.')
      try { player.pause() } catch {}
      setPlayingClipId(null)
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: false })
      await recorder.prepareToRecordAsync()
      recordingPurpose.current = mockMode ? 'answer' : 'question'
      started.current = true
      recorder.record({ forDuration: LOCAL_RECORDING_LIMITS.maxClipDurationSeconds })
    } catch (cause) {
      started.current = false
      setError(cause instanceof Error ? cause.message : 'Could not use the microphone. You can continue by typing.')
    }
  }

  const transcribeLocalClip = async () => {
    if (!localClip || transcribedClipId === localClip.id || busy || transcribing || savingRecording || recorderState.isRecording) return
    setTranscribing(true); setError(''); setRecordingNotice('')
    try {
      const result = await api.transcribe({ uri: localClip.uri, name: 'mockmate-recording.m4a', mimeType: 'audio/mp4' }, sttLanguage(interviewLanguage))
      if (result.fallback === 'typed-input') throw new Error('Voice transcription is temporarily unavailable. Your local clip is still available; type instead or retry later.')
      if (!result.transcript) throw new Error('No speech was detected. Your local clip is still available; try again or type instead.')
      if (mockMode) setInput(result.transcript)
      else setQuestion(result.transcript)
      setTranscribedClipId(localClip.id)
      setRecordingNotice('Transcription returned. The original clip remains on this device until you delete it or it expires.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not transcribe the local clip. It remains on this device.')
    } finally { setTranscribing(false) }
  }

  const playLocalClip = async () => {
    if (!localClip) return
    try {
      if (playingClipId === localClip.id && playerState.playing) {
        player.pause()
        setPlayingClipId(null)
        return
      }
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false })
      player.replace(localClip.uri)
      player.play()
      setPlayingClipId(localClip.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not play the local recording.')
    }
  }

  const deleteLocalClip = () => {
    if (!localClip) return
    Alert.alert('Delete this local recording?', 'This removes the audio from this device. It does not delete any text already entered into the session.', [
      { text: 'Keep recording', style: 'cancel' },
      { text: 'Delete recording', style: 'destructive', onPress: async () => {
        try {
          player.pause()
          await localRecordingStore.delete(user.id, localClip.id)
          setLocalClip(null); setTranscribedClipId(null); setPlayingClipId(null); setRecordingNotice('')
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not delete the local recording.') }
      } },
    ])
  }

  const retrySavingRecording = async () => {
    if (!unsavedRecording || savingRecording) return
    setError('')
    await persistPendingRecording(unsavedRecording, 'manual')
  }

  const discardUnsavedRecording = () => {
    if (!unsavedRecording) return
    Alert.alert('Discard this unsaved clip?', 'The temporary on-device audio file will be deleted. It has not been uploaded.', [
      { text: 'Keep clip', style: 'cancel' },
      { text: 'Discard clip', style: 'destructive', onPress: async () => {
        try {
          await discardTemporaryRecording(unsavedRecording.uri)
          unsavedRecordingRef.current = null
          setUnsavedRecording(null)
          setRecordingNotice('The temporary clip was deleted. No audio was uploaded.')
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not discard the temporary clip.') }
      } },
    ])
  }

  const end = async () => {
    if (busy || transcribing || savingRecording || recorderState.isRecording || started.current || unsavedRecording) {
      setError(unsavedRecording ? 'Retry saving or discard the temporary clip before ending this session.' : recorderState.isRecording ? 'Stop the recording before ending this session.' : 'Wait for the current operation to finish before ending.')
      return
    }
    setBusy(true); setError('')
    try {
      let saved: SyncedSession
      let queued = false
      try {
        saved = (await api.updateSession(session._id, turnsRef.current, session.revision ?? 0)).session
      } catch (cause) {
        const revisionConflict = cause instanceof ApiError
          && (cause.status === 409 || cause.code === 'revision_conflict')
        if (!revisionConflict && !isOfflineApiError(cause)) throw cause
        // A connectivity failure or revision conflict is not a hosted save.
        // Persist the complete transcript locally first; History owns the
        // explicit retry/conflict review. A missing legacy revision is safely
        // treated as revision zero rather than sent as an unconditional write.
        await sessionSyncStore.enqueue(user.id, {
          sessionId: session._id,
          expectedRevision: session.revision ?? 0,
          transcript: turnsRef.current,
          session: { ...session, transcript: turnsRef.current },
        })
        saved = { ...session, transcript: turnsRef.current }
        queued = true
      }
      if (!queued && mockMode && turnsRef.current.some(turn => turn.role === 'candidate')) {
        // The transcript is already saved; evaluation failure must not trap the user.
        let report: PracticeReport | null = null
        try {
          const result = await api.evaluate({
            config: { domainLabel: draft.role || 'General practice', roundLabel: 'Mobile practice' },
            transcript: turnsRef.current,
            profile,
          })
          if (!Number.isFinite(result.report?.overallScore)) throw new Error('No score returned.')
          report = result.report
        } catch (cause) {
          Alert.alert('Saved without a score', cause instanceof Error ? cause.message : 'Scoring is unavailable.')
        }
        if (report) {
          const score = {
            overallScore: report.overallScore!,
            summary: String(report.summary || '').slice(0, 2000),
            improvements: (Array.isArray(report.improvements) ? report.improvements : []).slice(0, 3).map(item => String(item).slice(0, 500)),
          }
          try {
            saved = (await api.saveScore(session._id, score, saved.revision ?? 0)).session
          } catch (scoreCause) {
            const scoreConflict = scoreCause instanceof ApiError
              && (scoreCause.status === 409 || scoreCause.code === 'revision_conflict')
            if (!scoreConflict && !isOfflineApiError(scoreCause)) {
              Alert.alert('Saved without a score', scoreCause instanceof Error ? scoreCause.message : 'Scoring is unavailable.')
            } else {
              // Do not catch a local queue/storage failure here: the outer End
              // handler must keep this screen open rather than lose the score.
              await sessionSyncStore.enqueue(user.id, {
                sessionId: session._id,
                expectedRevision: saved.revision ?? 0,
                score,
                session: saved,
              })
              saved = { ...saved, score }
              queued = true
            }
          }
        }
      }
      if (!queued) await sessionSyncStore.clearDraft(user.id, session._id).catch(() => {})
      onEnd(saved, queued)
    }
    catch (cause) {
      // A 409 means another device changed this session. Retrying here cannot succeed, so say what to do.
      const conflict = cause instanceof Error && /changed on another device/i.test(cause.message)
      setError(conflict ? 'This session changed on another device, so it was not saved. Leave this screen and reopen it from History to continue.' : cause instanceof Error ? cause.message : 'Could not save this session.')
    }
    finally { setBusy(false) }
  }

  const lastTurn = turns[turns.length - 1]
  const currentQuestion = lastTurn?.role === 'interviewer' ? lastTurn.text : ''
  const sessionBusy = busy || transcribing || savingRecording || recorderState.isRecording || started.current || Boolean(unsavedRecording)

  return <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={styles.topbar}><View style={styles.topTitle}><Text style={styles.eyebrow}>{mockMode ? 'VOICE PRACTICE · TEXT BETA' : 'ANSWER ASSIST · TEXT BETA'}</Text><Text style={styles.title}>{session.title}</Text></View><Pressable accessibilityRole="button" onPress={end} disabled={sessionBusy}><Text style={[styles.end, sessionBusy && styles.disabled]}>End</Text></Pressable></View>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.recordingDisclosure} accessibilityRole="text">
        <Text style={styles.recordingDisclosureTitle}>Microphone is off until you tap Record</Text>
        <Text style={styles.muted}>Stopped clips are saved in this account’s OS-sandboxed app storage for up to {LOCAL_RECORDING_LIMITS.retentionDays} days (MockMate adds no file-level encryption; maximum {LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount} clips / {Math.round(LOCAL_RECORDING_LIMITS.maxStorageBytesPerAccount / (1024 * 1024))} MB). The oldest clips may be removed at the limit. MockMate does not upload/sync audio unless you tap “Transcribe · upload audio”; OS-level device backups may include app data depending on your settings. Leaving the app stops capture.</Text>
      </View>
      {recorderState.isRecording && <Text accessibilityLiveRegion="polite" style={styles.recordingLive}>● MICROPHONE RECORDING · {Math.floor(recorderState.durationMillis / 1000)} / {LOCAL_RECORDING_LIMITS.maxClipDurationSeconds} sec</Text>}
      {mockMode ? <>
        <View style={styles.questionCard}>
          <Text style={styles.label}>INTERVIEWER</Text>
          {currentQuestion ? <Text style={styles.question}>{currentQuestion}</Text> : (
            <>
              <Text style={styles.muted}>{busy ? 'Preparing your next question…' : 'No active question.'}</Text>
              {turns.length === 0 && !busy && (
                <Pressable accessibilityRole="button" disabled={sessionBusy} onPress={() => void nextQuestion(turnsRef.current)} style={[styles.button, sessionBusy && styles.disabled]}>
                  <Text style={styles.buttonText}>Retry first question</Text>
                </Pressable>
              )}
            </>
          )}
        </View>
        {!turns.some(turn => turn.role === 'candidate') && !sessionBusy && <View style={{ gap: 8 }}>
          <Text style={styles.muted}>Or answer a common HR question:</Text>
          {COMMON_HR_QUESTIONS.map(text => <Pressable key={text} accessibilityRole="button" style={styles.localAction}
            onPress={() => { setError(''); setTranscript([{ role: 'interviewer', text, kind: 'question', ts: Date.now() }]) }}>
            <Text style={styles.localActionText}>{text}</Text>
          </Pressable>)}
        </View>}
        <Text style={styles.muted}>When you end practice, your transcript is sent for AI scoring and counts toward your plan.</Text>
        {turns.filter(turn => turn.role === 'candidate').length > 0 && <Text style={styles.progress}>{turns.filter(turn => turn.role === 'candidate').length} answers completed</Text>}
      </> : <>
        <Text style={styles.intro}>Record or type the exact question you heard. MockMate applies this attempt’s playbook and only the documents you selected.</Text>
        <VoiceButton recording={recorderState.isRecording || started.current} recordingSeconds={Math.floor(recorderState.durationMillis / 1000)} busy={transcribing || busy || savingRecording || Boolean(unsavedRecording)} onPress={toggleRecording} />
        <TextInput accessibilityLabel="Interview question" value={question} onChangeText={setQuestion} placeholder="What did the interviewer ask?" placeholderTextColor={T.subtle} multiline textAlignVertical="top" style={[styles.input, styles.questionInput]} />
        <Pressable accessibilityRole="button" onPress={generateAnswer} disabled={!question.trim() || sessionBusy} style={[styles.button, (!question.trim() || sessionBusy) && styles.disabled]}><Text style={styles.buttonText}>Generate answer</Text></Pressable>
        {!!answer && <View style={styles.answerCard}><Text style={styles.label}>SUGGESTED ANSWER</Text><Text selectable style={styles.answer}>{answer}</Text></View>}
      </>}
      {localClip && <View style={styles.localRecordingCard}>
        <Text style={styles.label}>LOCAL AUDIO · NOT UPLOADED</Text>
        <Text style={styles.recordingMeta}>{localClip.purpose === 'answer' ? 'Practice answer' : 'Interview question'} · {localClip.durationSeconds}s · {Math.ceil(localClip.bytes / 1024)} KB</Text>
        <Text style={styles.muted}>Saved on this device. It stays account-scoped here until you delete it or it expires.</Text>
        <View style={styles.localActions}>
          <Pressable accessibilityRole="button" onPress={playLocalClip} style={styles.localAction}><Text style={styles.localActionText}>{playingClipId === localClip.id && playerState.playing ? 'Pause playback' : 'Play local clip'}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={transcribeLocalClip} disabled={sessionBusy || transcribedClipId === localClip.id} style={[styles.localAction, (sessionBusy || transcribedClipId === localClip.id) && styles.disabled]}><Text style={styles.localActionText}>{transcribedClipId === localClip.id ? 'Transcribed' : 'Transcribe · upload audio'}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={deleteLocalClip} disabled={sessionBusy} style={[styles.localAction, sessionBusy && styles.disabled]}><Text style={styles.localActionDanger}>Delete local clip</Text></Pressable>
        </View>
      </View>}
      {unsavedRecording && <View style={styles.errorCard}>
        <Text style={styles.error}>This temporary clip has not been added to your local library or uploaded. Retry saving it, or explicitly discard it before leaving this session.</Text>
        <View style={styles.localActions}>
          <Pressable accessibilityRole="button" onPress={retrySavingRecording} disabled={savingRecording} style={[styles.localAction, savingRecording && styles.disabled]}><Text style={styles.localActionText}>{savingRecording ? 'Saving…' : 'Retry local save'}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={discardUnsavedRecording} disabled={savingRecording} style={[styles.localAction, savingRecording && styles.disabled]}><Text style={styles.localActionDanger}>Discard temporary clip</Text></Pressable>
        </View>
      </View>}
      {!!recordingNotice && <View style={styles.recordingNotice}><Text style={styles.recordingNoticeText}>{recordingNotice}</Text></View>}
      {!!error && <View style={styles.errorCard}><Text style={styles.error}>{error}</Text></View>}
      {(busy || transcribing || savingRecording) && <ActivityIndicator color={T.accent} />}
    </ScrollView>
    {mockMode && <View style={styles.composer}><VoiceButton compact recording={recorderState.isRecording || started.current} recordingSeconds={Math.floor(recorderState.durationMillis / 1000)} busy={transcribing || busy || savingRecording || Boolean(unsavedRecording)} onPress={toggleRecording} /><TextInput accessibilityLabel="Your answer" value={input} onChangeText={setInput} placeholder="Answer in your own words…" placeholderTextColor={T.subtle} multiline style={styles.composerInput} /><Pressable accessibilityRole="button" onPress={submitMockAnswer} disabled={!input.trim() || sessionBusy || !currentQuestion} style={[styles.send, (!input.trim() || sessionBusy || !currentQuestion) && styles.disabled]}><Text style={styles.sendText}>Continue</Text></Pressable></View>}
  </KeyboardAvoidingView>
}

function VoiceButton({ recording, busy, onPress, compact = false, recordingSeconds = 0 }: { recording: boolean; busy: boolean; onPress: () => void; compact?: boolean; recordingSeconds?: number }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={recording ? 'Stop microphone recording' : 'Record with microphone'} accessibilityState={{ busy, selected: recording }} disabled={busy} onPress={onPress} style={[styles.voice, compact && styles.voiceCompact, recording && styles.voiceRecording, busy && styles.disabled]}>
    {busy ? <ActivityIndicator color={T.accent} /> : <Text style={styles.voiceText}>{recording ? `■ Stop · ${recordingSeconds}s` : '● Record'}</Text>}
  </Pressable>
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: T.bg }, topbar: { flexDirection: 'row', alignItems: 'center', borderBottomColor: T.border, borderBottomWidth: 1, paddingHorizontal: 18, paddingVertical: 14 }, topTitle: { flex: 1, gap: 3 }, eyebrow: { color: T.accent, fontSize: 10, letterSpacing: 1.4, fontWeight: '800' }, title: { color: T.text, fontSize: 17, fontWeight: '800' }, end: { color: T.danger, padding: 10, fontWeight: '800' },
  content: { padding: 20, paddingBottom: 120, gap: 16 }, recordingDisclosure: { backgroundColor: 'rgba(20,184,166,0.07)', borderColor: 'rgba(20,184,166,0.25)', borderWidth: 1, borderRadius: T.controlRadius, padding: 14, gap: 7 }, recordingDisclosureTitle: { color: T.text, fontWeight: '800' }, recordingLive: { color: '#FDA4AF', fontSize: 12, fontWeight: '900', letterSpacing: 0.8 }, recordingNotice: { backgroundColor: 'rgba(20,184,166,0.08)', borderColor: 'rgba(20,184,166,0.28)', borderWidth: 1, borderRadius: T.controlRadius, padding: 12 }, recordingNoticeText: { color: T.accent, lineHeight: 20 }, localRecordingCard: { backgroundColor: T.surface, borderColor: 'rgba(20,184,166,0.35)', borderWidth: 1, borderRadius: T.radius, padding: 15, gap: 10 }, recordingMeta: { color: T.text, fontWeight: '700' }, localActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, localAction: { minHeight: 40, borderColor: T.accent, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, alignItems: 'center', justifyContent: 'center' }, localActionText: { color: T.accent, fontWeight: '800', fontSize: 12 }, localActionDanger: { color: T.danger, fontWeight: '800', fontSize: 12 }, questionCard: { backgroundColor: T.surface, borderColor: 'rgba(20,184,166,0.28)', borderWidth: 1, borderRadius: T.radius, padding: 20, gap: 10 }, label: { color: T.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 }, question: { color: T.text, fontSize: 21, lineHeight: 30, fontWeight: '700' }, muted: { color: T.muted, lineHeight: 20 }, progress: { color: T.subtle, textAlign: 'center' }, intro: { color: T.muted, lineHeight: 21 },
  input: { color: T.text, backgroundColor: T.surface, borderColor: T.borderStrong, borderWidth: 1, borderRadius: T.controlRadius, paddingHorizontal: 15, paddingVertical: 14, fontSize: 16 }, questionInput: { minHeight: 110 }, button: { minHeight: 52, backgroundColor: T.accent, borderRadius: T.controlRadius, alignItems: 'center', justifyContent: 'center' }, buttonText: { color: '#041311', fontWeight: '800' }, disabled: { opacity: 0.4 }, answerCard: { backgroundColor: 'rgba(20,184,166,0.07)', borderColor: 'rgba(20,184,166,0.28)', borderWidth: 1, borderRadius: T.radius, padding: 18, gap: 10 }, answer: { color: T.text, fontSize: 16, lineHeight: 24 }, errorCard: { backgroundColor: 'rgba(244,63,94,0.1)', borderColor: 'rgba(244,63,94,0.3)', borderWidth: 1, borderRadius: T.controlRadius, padding: 13 }, error: { color: '#FDA4AF' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, borderTopColor: T.border, borderTopWidth: 1, backgroundColor: T.surface, padding: 12 }, composerInput: { flex: 1, maxHeight: 110, color: T.text, backgroundColor: T.elevated, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 11 }, send: { backgroundColor: T.accent, borderRadius: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' }, sendText: { color: '#041311', fontWeight: '800' },
  voice: { minHeight: 48, borderColor: T.accent, borderWidth: 1, borderRadius: T.controlRadius, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 15 }, voiceCompact: { minHeight: 44, alignSelf: 'flex-end' }, voiceRecording: { borderColor: T.danger, backgroundColor: 'rgba(244,63,94,0.12)' }, voiceText: { color: T.accent, fontWeight: '800' },
})
