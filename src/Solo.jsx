import { OPENROUTER_FREE_ROUTE } from '../shared/modelRegistry.js'
import { workspaceTextSize } from './lib/typography.js'
import React, { useState, useRef, useEffect, useMemo, useId } from 'react'
import { apiFetch } from './lib/apiClient'
import { useDeepgram } from './useDeepgram'
import { analyze, liveNudge } from '../shared/delivery.js'
import SoloFeedback from './SoloFeedback'
import { saveSessionAsync as saveSession, saveSoloDraft, loadSoloDraft, clearSoloDraft } from './history'
import { loadProfile, saveProfile as persistProfile } from './lib/profile'
import { fmtClock } from './lib/ui'
import { LANGUAGES, STT_LANG, TTS_LANG } from './lib/languages'
import { workspaceTheme as T } from './auth/tokens'
import { isManaged } from './lib/aiMode'
import { activeAccountScope } from './lib/accountScope'
import { createSessionId, createGeneration, hasEnoughAnswerLength } from './lib/sessionGen'
import { retrieveContext, warmDocs, addDoc, getSelectedDocIds, getKitSelectedDocIds } from './lib/docs'
import { buildInterviewConfig, CUSTOM_INSTRUCTIONS_STORE_MAX, CUSTOM_INSTRUCTIONS_PACK_MAX } from './lib/interviewConfig'
import Documents from './Documents'
import CustomPromptStudio from './components/CustomPromptStudio'
import { extractPdfText } from './pdf'
import { trackProductEvent } from './lib/productIntelligence'
import './solo-layout.css'

function speak(text, on, onDone, lang = 'en-US') {
  // onDone fires when speech finishes (or immediately if TTS is off/unsupported) so the
  // caller can re-open the mic for the user's turn without capturing the interviewer's voice.
  if (!on || !window.speechSynthesis) { onDone?.(); return }
  try {
    window.speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    try { u.lang = lang || 'en-US' } catch {}
    if (onDone) { u.onend = onDone; u.onerror = onDone }
    window.speechSynthesis.speak(u)
  } catch { onDone?.() }
}

function Section({ title, collapsible = false, open, children }) {
  const panel = { background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard }
  const heading = { margin: 0, fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text1 }
  if (collapsible) return (
    <details className="mm-solo-section" style={panel} open={open}>
      <summary style={heading}>{title}</summary>
      <div className="mm-solo-section-content">{children}</div>
    </details>
  )
  return (
    <section className="mm-solo-section" style={panel}>
      <h2 style={heading}>{title}</h2>
      <div className="mm-solo-section-content">{children}</div>
    </section>
  )
}
function Label({ children, htmlFor }) {
  const style = { display: 'block', fontSize: workspaceTextSize(12), color: T.text2, marginBottom: 7 }
  return htmlFor ? <label htmlFor={htmlFor} style={style}>{children}</label> : <div style={style}>{children}</div>
}
function Chips({ label, options, value, onChange }) {
  const labelId = useId()
  return (
    <div>
      <div id={labelId} style={{ fontSize: workspaceTextSize(12), color: T.text2, marginBottom: 7 }}>{label}</div>
      <div role="group" aria-labelledby={labelId} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {options.map(o => {
          const [val, text] = Array.isArray(o) ? o : [o, o]
          const on = value === val
          return (
            <button key={val} type="button" aria-pressed={on} onClick={() => onChange(val)}
              style={{ padding: '8px 14px', borderRadius: 999, cursor: 'pointer', fontFamily: T.font, fontSize: workspaceTextSize(12.5), fontWeight: on ? 600 : 400,
                background: on ? 'rgba(20,184,166,0.18)' : T.surface2, color: on ? T.text1 : T.text2,
                border: `1px solid ${on ? 'rgba(20,184,166,0.5)' : T.border}` }}>{text}</button>
          )
        })}
      </div>
    </div>
  )
}
const COMMON_HR_QUESTIONS = [
  'Tell me about yourself.',
  'Why do you want this role?',
  'Tell me about a project you are proud of.',
  'What is a weakness you are working on?',
  'Tell me about a time you disagreed with a teammate.',
]
const textInput = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', background: T.surface2, border: `1px solid ${T.border}`, borderRadius: T.rCtrl, color: T.text1, fontSize: workspaceTextSize(13), fontFamily: T.font }

// Honest listening indicator — soft pulse when active, static dim when not. No fake dancing bars.
function Waveform({ active }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 34 }}>
      <span style={{
        width: active ? 10 : 8, height: active ? 10 : 8, borderRadius: '50%',
        background: active ? T.accentFrom : 'rgba(255,255,255,0.22)',
        boxShadow: active ? `0 0 0 0 ${T.accentFrom}` : 'none',
        animation: active ? 'mmpulse 1.6s ease-out infinite' : 'none',
      }} />
      <span style={{ fontSize: workspaceTextSize(12), color: active ? T.text2 : T.text3, fontWeight: active ? 600 : 400 }}>
        {active ? '● Listening' : 'Mic idle'}
      </span>
      <style>{`@keyframes mmpulse{0%{box-shadow:0 0 0 0 rgba(20,184,166,0.45)}70%{box-shadow:0 0 0 10px rgba(20,184,166,0)}100%{box-shadow:0 0 0 0 rgba(20,184,166,0)}}`}</style>
    </div>
  )
}

const TIPS_BY_TYPE = {
  Technical: ['State your assumptions first', 'Talk through tradeoffs, not just the answer', 'Give a concrete example'],
  Behavioral: ['Use STAR: Situation, Task, Action, Result', 'Lead with the outcome / impact', 'Keep it to one clear story'],
  'System Design': ['Clarify requirements & scale first', 'Sketch the high-level design, then drill in', 'Call out bottlenecks and tradeoffs'],
  Mixed: ['Structure the answer before you dive in', 'Be specific — numbers and examples land', 'Pause to think; silence is fine'],
}

export default function Solo({ onHome, noProviders, initialProfile, kitId, kitName, draftScope, onProfileChange }) {
  const kitScoped = Boolean(kitId && initialProfile)
  const [ownerScope] = useState(activeAccountScope)
  const [phase, setPhase] = useState('setup')   // setup | live | evaluating | report
  const [profile, setProfile] = useState(() => initialProfile ? { ...initialProfile } : loadProfile())
  const [interviewType, setInterviewType] = useState(() => initialProfile?.interviewType || loadProfile().interviewType || 'Technical')
  const [voiceStyle, setVoiceStyle] = useState(() => initialProfile?.voiceStyle || loadProfile().voiceStyle || 'Professional')
  const soloFormId = useId()
  const resumeFileRef = useRef(null)
  const [followupDepth, setFollowupDepth] = useState('normal')   // Follow-ups: light|normal|deep
  const [pdfMsg, setPdfMsg] = useState('')
  const [relentless, setRelentless] = useState(false)
  const [tts, setTts] = useState(true)
  const [providers, setProviders] = useState([])
  const managed = isManaged()
  const [freeModels, setFreeModels] = useState(false)
  const effProvider = freeModels ? OPENROUTER_FREE_ROUTE : ''
  const [dgAvailable, setDgAvailable] = useState(false)
  const [setupError, setSetupError] = useState('')
  const [resumeDraft, setResumeDraft] = useState(() => loadSoloDraft(draftScope))
  // Voice = Deepgram ONLY. The browser SpeechRecognition API silently fails inside
  // Electron, which is what made the mic "not work". No Deepgram key → type your answers.

  useEffect(() => {
    apiFetch('/api/providers').then(r => r.json()).then(d => {
      const list = d.providers || []
      setProviders(list)
      setDgAvailable(!!d.deepgram)
      setSetupError('')
    }).catch(() => {
      setSetupError('Could not load AI providers — check your connection, then refresh.')
    })
  }, [])
  useEffect(() => { trackProductEvent('solo_setup') }, [])

  const [transcript, setTranscript] = useState([])
  const [answer, setAnswer] = useState('')
  const [practiceQ, setPracticeQ] = useState('')
  const [thinking, setThinking] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [currentQuestion, setCurrentQuestion] = useState(0)
  const [clock, setClock] = useState(0)
  const [micStarting, setMicStarting] = useState(false)
  const [autoSubmitIn, setAutoSubmitIn] = useState(0)
  const [endingEmpty, setEndingEmpty] = useState(false)
  const [ttsPlaying, setTtsPlaying] = useState(false)

  const startedAt = useRef(Date.now())
  const answerStart = useRef(null)
  const conversationRef = useRef(null)
  const transcriptRef = useRef([])
  const voiceRef = useRef(false)
  const answerRef = useRef('')
  const thinkingRef = useRef(false)
  const phaseRef = useRef('setup')
  const silenceTimer = useRef(null)
  const countdownRef = useRef(null)

  // Wave B — generation identity & locks
  const sessionIdRef = useRef(null)
  const interviewConfigRef = useRef(null)
  const sessionActiveRef = useRef(false)
  const turnGen = useRef(createGeneration('turn'))
  const ttsGen = useRef(createGeneration('tts'))
  const startLockRef = useRef(false)
  const submitLockRef = useRef(false)
  const retryTranscriptRef = useRef(null)
  const answerSpokenRef = useRef(false)
  const ttsWatchdogRef = useRef(null)
  const endConfirmRef = useRef(false)
  const ttsBusy = useRef(false)
  const lastKind = useRef('question')
  const ttsEnabledRef = useRef(tts)

  useEffect(() => { transcriptRef.current = transcript }, [transcript])
  useEffect(() => { answerRef.current = answer }, [answer])
  useEffect(() => { thinkingRef.current = thinking }, [thinking])
  useEffect(() => { phaseRef.current = phase }, [phase])
  useEffect(() => { ttsEnabledRef.current = tts }, [tts])

  // Checkpoint active practice locally. This is intentionally separate from completed history:
  // a renderer reload/crash can resume without pretending an interrupted interview was scored.
  function checkpoint(draftTranscript = transcript) {
    if (activeAccountScope() !== ownerScope) return
    saveSoloDraft({
      sessionId: sessionIdRef.current,
      transcript: draftTranscript, answer, practiceQ, currentQuestion,
      elapsedMs: Math.max(0, Date.now() - startedAt.current),
      profile, interviewConfig: interviewConfigRef.current,
      interviewType, voiceStyle, followupDepth, relentless, tts, freeModels,
    }, draftScope)
  }
  useEffect(() => {
    if (phase !== 'live' || !sessionActiveRef.current) return
    const timer = setTimeout(checkpoint, 250)
    return () => clearTimeout(timer)
  }, [phase, transcript, answer, practiceQ, currentQuestion, profile, interviewType, voiceStyle, followupDepth, relentless, tts, freeModels, draftScope])

  // Unmount: invalidate all in-flight work
  useEffect(() => () => {
    sessionActiveRef.current = false
    turnGen.current.bump()
    ttsGen.current.bump()
    try { window.speechSynthesis?.cancel() } catch {}
    clearTimeout(silenceTimer.current)
    clearInterval(countdownRef.current)
    clearTimeout(ttsWatchdogRef.current)
    ttsBusy.current = false
  }, [])

  const silenceMs = 5500

  // Fold the setup choices into the interview config. `focus` is the freeform steer the
  // engine already understands, so type + company + JD/resume cues actually change questions.
  const focusText = [
    `${interviewType} interview`,
    profile.targetCompany ? `for ${profile.targetCompany}` : '',
    voiceStyle ? `interviewer tone: ${voiceStyle}` : '',
    profile.yearsExp ? `seniority: ${profile.yearsExp}` : '',
    profile.jobDescription ? 'ground questions in the pasted job description' : '',
    profile.resume ? 'ground questions in the candidate resume projects' : '',
  ].filter(Boolean).join(' — ')
  const config = { domainLabel: profile.targetRole || 'General', roundLabel: 'Interview', focus: focusText, followupDepth, relentless, interviewType, difficulty: followupDepth, voiceStyle }

  function cancelAutoSubmit() {
    clearTimeout(silenceTimer.current)
    clearInterval(countdownRef.current)
    setAutoSubmitIn(0)
  }

  function scheduleAutoSubmit() {
    clearTimeout(silenceTimer.current)
    clearInterval(countdownRef.current)
    setAutoSubmitIn(0)
    silenceTimer.current = setTimeout(() => {
      if (!voiceRef.current || thinkingRef.current || ttsBusy.current || phaseRef.current !== 'live') return
      if (!answerRef.current.trim()) return
      let n = 3
      setAutoSubmitIn(n)
      countdownRef.current = setInterval(() => {
        n -= 1
        if (n <= 0) {
          clearInterval(countdownRef.current)
          setAutoSubmitIn(0)
          submit()
        } else setAutoSubmitIn(n)
      }, 1000)
    }, Math.max(0, silenceMs - 3000))
  }

  const onFinalText = text => {
    if (!sessionActiveRef.current || phaseRef.current !== 'live') return
    if (ttsBusy.current || thinkingRef.current || submitLockRef.current) return
    answerSpokenRef.current = true
    if (answerStart.current == null) answerStart.current = Date.now()
    setAnswer(a => (a ? a.trim() + ' ' : '') + text)
    if (voiceRef.current) scheduleAutoSubmit()
  }
  const dg = useDeepgram(onFinalText, reason => {
    voiceRef.current = false
    setMicStarting(false)
    setError(`Voice input stopped — ${reason}. You can keep going by typing your answer below.`)
  }, STT_LANG[profile.language] || 'en-US')
  const speech = dg
  const canSpeak = dgAvailable

  useEffect(() => {
    if (!voiceRef.current) return
    if (speech.interim && speech.interim.trim()) {
      cancelAutoSubmit()
    } else if (answerRef.current.trim()) scheduleAutoSubmit()
  }, [speech.interim])

  function resumeMicFor(ttsG) {
    if (!ttsGen.current.isCurrent(ttsG)) return
    if (!sessionActiveRef.current || phaseRef.current !== 'live') return
    if (!voiceRef.current || !canSpeak) return
    try { const r = speech.start(); if (r?.catch) r.catch(() => {}) } catch {}
  }

  function beginTts(text) {
    const g = ttsGen.current.bump()
    ttsBusy.current = true
    setTtsPlaying(true)
    // Do NOT tear down Deepgram/AudioContext here — STT is ignored while ttsBusy.
    // Full stop() after TTS was the Listening-but-silent bug (S29).
    clearTimeout(ttsWatchdogRef.current)
    ttsWatchdogRef.current = setTimeout(() => {
      if (!ttsGen.current.isCurrent(g)) return
      // A watchdog is a failure boundary, not proof that TTS ended. Cancel the utterance before
      // reopening candidate capture so MockMate can never transcribe its own stuck voice.
      try { window.speechSynthesis?.cancel() } catch {}
      ttsBusy.current = false
      setTtsPlaying(false)
      resumeMicFor(g)
    }, 45000)
    speak(text, ttsEnabledRef.current, () => {
      if (!ttsGen.current.isCurrent(g)) return
      clearTimeout(ttsWatchdogRef.current)
      ttsBusy.current = false
      setTtsPlaying(false)
      resumeMicFor(g)
    }, TTS_LANG[profile.language] || 'en-US')
  }

  async function startMic() {
    if (ttsBusy.current) return
    setError(''); setMicStarting(true); voiceRef.current = true
    try { await dg.start() }
    catch (e) { voiceRef.current = false; setMicStarting(false); setError('Could not start voice input. You can still type below — tap Retry voice when ready.') }
  }
  function stopMic() {
    voiceRef.current = false
    cancelAutoSubmit()
    setMicStarting(false)
    speech.stop()
  }
  useEffect(() => { if (speech.active) setMicStarting(false) }, [speech.active])

  useEffect(() => {
    const conversation = conversationRef.current
    if (conversation && conversation.scrollHeight > conversation.clientHeight) {
      conversation.scrollTop = conversation.scrollHeight
    }
  }, [transcript, thinking])
  useEffect(() => {
    if (phase !== 'live') return
    const id = setInterval(() => setClock(Date.now() - startedAt.current), 1000)
    return () => clearInterval(id)
  }, [phase])

  const liveStats = useMemo(
    () => answer.trim() ? analyze(answer + (speech.interim ? ' ' + speech.interim : ''), null) : null,
    [answer, speech.interim]
  )
  const nudge = liveStats ? liveNudge(liveStats, { spoken: !!answerSpokenRef.current }) : null

  function saveProfile(p) {
    setProfile(p)
    if (kitScoped) onProfileChange?.(p)
    else persistProfile(p)
  }
  function patchProfile(patch) { saveProfile({ ...profile, ...patch }) }
  function currentSelectedDocIds() { return kitScoped ? getKitSelectedDocIds(kitId) : getSelectedDocIds() }

  const [selectedDocIds, setSelectedDocIds] = useState(() => currentSelectedDocIds())
  useEffect(() => { setSelectedDocIds(currentSelectedDocIds()) }, [kitId, kitScoped])
  const isDevLocal = Boolean(import.meta.env?.DEV)
    && typeof window !== 'undefined'
    && /^(localhost|127\.0\.0\.1)$/i.test(window.location?.hostname || '')
  const hasContext = !!(
    String(profile.resume || '').trim().length > 40
    || String(profile.jobDescription || '').trim().length > 40
    || selectedDocIds.length > 0
    || (kitScoped && [profile.targetRole, profile.targetCompany, profile.customPrompt].some(value => String(value || '').trim()))
  )
  const canStartSolo = !noProviders && (hasContext || isDevLocal)
  const [materialsInitiallyOpen] = useState(() => !kitScoped || !hasContext)

  function isActivePractice() {
    return sessionActiveRef.current && phaseRef.current === 'live' && activeAccountScope() === ownerScope
  }

  async function requestTurn(current) {
    if (!isActivePractice()) return null
    retryTranscriptRef.current = null
    const request = turnGen.current.start()
    const isCurrent = () => request.isCurrent() && isActivePractice()

    setThinking(true)
    setError('')

    const failTurn = (msg, status) => {
      if (!isCurrent()) return null
      // The shared core adapter already performs bounded provider retry/failover. Never repeat the
      // entire interview request here: doing so multiplies latency/cost and can duplicate turns.
      // Any final failure rolls the candidate turn back so the user explicitly chooses Retry.
      retryTranscriptRef.current = current
      const last = current[current.length - 1]
      if (last?.role === 'candidate') {
        const rolled = current.slice(0, -1)
        setTranscript(rolled)
        transcriptRef.current = rolled
        setAnswer(last.text || '')
        answerRef.current = last.text || ''
        answerSpokenRef.current = !!last.meta?.spoken
        setError((msg || `Service error (${status || '?'})`) + ' — tap Retry turn, or edit and Continue.')
      } else {
        setError(msg || `Service error (${status || '?'})`)
      }
      setThinking(false)
      startLockRef.current = false
      submitLockRef.current = false
      return null
    }

    try {
      const lastAsk = [...current].reverse().find(t => t.role === 'interviewer')?.text
        || [profile.targetRole, profile.targetCompany, 'interview start'].filter(Boolean).join(' ')
      const cfg = interviewConfigRef.current
      const extraContext = await retrieveContext(lastAsk, {
        budgetMs: 1800,
        signal: request.signal,
        docIds: Array.isArray(cfg?.selectedDocumentIds) ? cfg.selectedDocumentIds : currentSelectedDocIds(),
        kitId: cfg?.kitId || (kitScoped ? kitId : null),
      }).catch(() => '')
      if (!isCurrent()) return null

      const res = await apiFetch('/api/interview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        timeoutMs: 60000,
        signal: request.signal,
        body: JSON.stringify({
          config, transcript: current, profile, provider: effProvider,
          language: profile.language || 'English',
          ...(extraContext ? { extraContext } : {}),
        })
      })
      if (!isCurrent()) return null

      let data = {}; try { data = await res.json() } catch { data = {} }
      if (!isCurrent()) return null
      if (!res.ok || data.error || !data.turn?.say) return failTurn(data.error, res.status)

      setThinking(false)
      startLockRef.current = false
      submitLockRef.current = false
      const turn = data.turn
      lastKind.current = turn.kind === 'followup' ? 'followup' : 'question'
      const next = [...current, { role: 'interviewer', text: turn.say, kind: lastKind.current, grounding: turn.grounding || null }]
      setTranscript(next)
      transcriptRef.current = next
      if (turn.questionNumber) setCurrentQuestion(turn.questionNumber)
      beginTts(turn.say)
      return turn
    } catch (e) {
      if (!isCurrent()) return null
      const aborted = e?.name === 'AbortError' || /aborted|AbortError/i.test(e?.message || '')
      return failTurn(
        aborted ? 'Interviewer request timed out — tap Retry turn.' : (e.message || 'Request failed'),
        aborted ? 408 : 0
      )
    } finally {
      request.finish()
    }
  }

  function resumeInterrupted() {
    if (activeAccountScope() !== ownerScope) return
    const draft = resumeDraft
    if (!draft?.transcript?.length) { clearSoloDraft(draftScope); setResumeDraft(null); return }
    if (draft.freeModels && managed) { setSetupError('Switch to your own API keys to resume this OpenRouter Free session.'); return }
    setFreeModels(draft.freeModels === true)
    const restoredProfile = { ...profile, ...(draft.profile || {}) }
    saveProfile(restoredProfile)
    setInterviewType(draft.interviewType || restoredProfile.interviewType || 'Technical')
    setVoiceStyle(draft.voiceStyle || restoredProfile.voiceStyle || 'Professional')
    setFollowupDepth(draft.followupDepth || 'normal')
    setRelentless(!!draft.relentless); setTts(draft.tts !== false)
    sessionIdRef.current = draft.sessionId || createSessionId()
    interviewConfigRef.current = draft.interviewConfig || buildInterviewConfig({ profile: restoredProfile, selectedDocumentIds: currentSelectedDocIds(), source: 'solo' })
    if (kitScoped && !draft.interviewConfig) {
      interviewConfigRef.current.kitId = kitId
      interviewConfigRef.current.kitName = kitName || 'Interview Kit'
    }
    sessionActiveRef.current = true
    startLockRef.current = false; submitLockRef.current = false
    const restored = draft.transcript.slice(-300)
    setTranscript(restored); transcriptRef.current = restored
    setAnswer(draft.answer || ''); answerRef.current = draft.answer || ''
    setPracticeQ(draft.practiceQ || '')
    setCurrentQuestion(Math.max(0, Number(draft.currentQuestion) || 0))
    startedAt.current = Date.now() - Math.max(0, Number(draft.elapsedMs) || 0)
    setClock(Math.max(0, Number(draft.elapsedMs) || 0))
    setError('Recovered your interrupted practice session. Voice is paused until you choose Resume.')
    voiceRef.current = false
    setPhase('live'); phaseRef.current = 'live'
    setResumeDraft(null)
  }

  async function start(openingQuestion = '') {
    if (startLockRef.current || activeAccountScope() !== ownerScope) return
    // A common HR question needs no résumé or job description, only a model for follow-ups and scoring.
    if (openingQuestion ? noProviders : !canStartSolo) {
      setError(noProviders
        ? 'Add an AI key in Settings before starting.'
        : 'Paste a resume or job description so the interviewer can ask practical questions.')
      return
    }
    startLockRef.current = true
    clearSoloDraft(draftScope); setResumeDraft(null)
    sessionIdRef.current = createSessionId()
    sessionActiveRef.current = true
    turnGen.current.bump()
    ttsGen.current.bump()
    endConfirmRef.current = false
    setEndingEmpty(false)
    answerSpokenRef.current = false
    submitLockRef.current = false
    cancelAutoSubmit()
    setError('')
    setTranscript([])
    transcriptRef.current = []
    setAnswer('')
    answerRef.current = ''
    setCurrentQuestion(0)
    setClock(0)

    const resume = String(profile.resume || '').trim()
    const jd = String(profile.jobDescription || '').trim()
    // Shared-profile Solo may mirror pasted materials into the shared local doc library.
    // A Kit session keeps its materials Kit-owned and snapshots them without that side effect.
    if (!kitScoped) {
      if (resume.length > 40) addDoc({ name: 'Resume (pasted)', type: 'resume', text: resume })
      if (jd.length > 40) addDoc({ name: 'Job Description (pasted)', type: 'jd', text: jd })
    }
    interviewConfigRef.current = buildInterviewConfig({
      profile,
      selectedDocumentIds: currentSelectedDocIds(),
      source: 'solo',
    })
    if (kitScoped) {
      interviewConfigRef.current.kitId = kitId
      interviewConfigRef.current.kitName = kitName || 'Interview Kit'
    }
    warmDocs(interviewConfigRef.current.selectedDocumentIds, { kitId: kitScoped ? kitId : null })

    setPhase('live')
    phaseRef.current = 'live'
    startedAt.current = Date.now()
    trackProductEvent('solo_started', { mode: 'solo' })
    if (openingQuestion) {
      const opening = [{ role: 'interviewer', text: openingQuestion, kind: 'question', ts: Date.now() }]
      setTranscript(opening)
      transcriptRef.current = opening
      setCurrentQuestion(1)
      startLockRef.current = false
      beginTts(openingQuestion)
      return
    }
    const result = await requestTurn([])
    if (!result) startLockRef.current = false
  }

  async function submit(retryTranscript = null) {
    cancelAutoSubmit()
    if (startLockRef.current || submitLockRef.current) return
    if (!isActivePractice()) return
    if (thinkingRef.current || ttsBusy.current) return
    const text = answerRef.current.trim()
    if (!text) return
    if (!hasEnoughAnswerLength(text)) {
      setError('Say a bit more (a few sentences) so the interviewer can follow up — then Continue.')
      return
    }
    submitLockRef.current = true
    // Keep STT graph alive; thinking/ttsBusy gates ignore finals until next answer.
    let next = retryTranscript
    if (!next) {
      const durationMs = answerStart.current ? Date.now() - answerStart.current : null
      const meta = { ...analyze(text, durationMs), spoken: !!answerSpokenRef.current }
      next = [...transcriptRef.current, { role: 'candidate', text, meta }]
    }
    setTranscript(next)
    transcriptRef.current = next
    setAnswer('')
    answerRef.current = ''
    answerStart.current = null
    answerSpokenRef.current = false
    setError('')
    await requestTurn(next)
    // requestTurn clears submitLock on success/failure; if superseded, clear here
    if (submitLockRef.current && !thinkingRef.current) submitLockRef.current = false
  }

  function undoLastAnswer() {
    if (thinkingRef.current || ttsBusy.current || ttsPlaying) return
    const cur = transcriptRef.current
    const last = cur[cur.length - 1]
    if (!last || last.role !== 'candidate') return
    turnGen.current.bump() // cancel any in-flight turn
    cancelAutoSubmit()
    const rolled = cur.slice(0, -1)
    setTranscript(rolled)
    transcriptRef.current = rolled
    setAnswer(last.text || '')
    answerRef.current = last.text || ''
    answerSpokenRef.current = !!last.meta?.spoken
    setError('')
    setThinking(false)
    submitLockRef.current = false
  }

  function retryTurn() {
    const retry = retryTranscriptRef.current
    if (!retry || !isActivePractice() || startLockRef.current || submitLockRef.current) return
    if (thinkingRef.current || ttsBusy.current) return
    const last = retry.at(-1)
    if (last?.role === 'candidate') {
      if (last.text === answerRef.current.trim()) return submit(retry)
      return
    }
    startLockRef.current = true
    return requestTurn(retry)
  }

  function repeatQuestion() {
    if (ttsBusy.current) return
    const last = [...transcriptRef.current].reverse().find(t => t.role === 'interviewer')
    if (!last) return
    if (!ttsEnabledRef.current) {
      setError('Interviewer voice is off — enable “speaks aloud” in session options, or read the question above.')
      return
    }
    beginTts(last.text)
  }

  async function end() {
    if (!isActivePractice()) return
    turnGen.current.bump()
    ttsGen.current.bump()
    retryTranscriptRef.current = null
    cancelAutoSubmit()
    clearTimeout(ttsWatchdogRef.current)
    ttsBusy.current = false
    setTtsPlaying(false)
    voiceRef.current = false
    speech.stop()
    try { window.speechSynthesis?.cancel() } catch {}
    setThinking(false)
    submitLockRef.current = false

    const completedTranscript = transcriptRef.current
    const hasAnswers = completedTranscript.some(t => t.role === 'candidate')
    if (!hasAnswers) {
      if (!endConfirmRef.current) {
        endConfirmRef.current = true
        setEndingEmpty(true)
        setError('No answers yet — click End again to leave without a report.')
        return
      }
      sessionActiveRef.current = false
      clearSoloDraft(draftScope)
      onHome()
      return
    }

    endConfirmRef.current = false
    setEndingEmpty(false)
    // Flush the latest transcript before async scoring so unmount can leave a recoverable draft.
    checkpoint(completedTranscript)
    const evaluation = turnGen.current.start()
    const canCommit = () => evaluation.isCurrent() && phaseRef.current === 'evaluating'
      && activeAccountScope() === ownerScope
    setEvaluating(true)
    setPhase('evaluating')
    phaseRef.current = 'evaluating'

    try {
      let rep
      try {
        const res = await apiFetch('/api/evaluate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: evaluation.signal,
          body: JSON.stringify({ config, transcript: completedTranscript, profile, provider: effProvider })
        }).then(r => r.json())
        rep = res.report || { error: res.error || 'Evaluation failed' }
      } catch (e) {
        rep = { error: e.message || 'Evaluation failed' }
      }
      if (!canCommit()) return
      const stored = await saveSession({
        report: rep, transcript: completedTranscript,
        config: { ...config, freeModels, interviewSetup: interviewConfigRef.current }, profile,
      }, { canCommit }).catch(() => null)
      if (!canCommit()) return
      if (!stored) rep = { ...rep, _storageWarning: 'This session could not be saved. Copy the transcript before leaving this screen.' }
      else if (stored.storagePruned) rep = { ...rep, _storageWarning: `Saved this session after removing ${stored.storagePruned} oldest local session${stored.storagePruned === 1 ? '' : 's'} to free space.` }
      if (stored) clearSoloDraft(draftScope)
      setReport(rep)
      setPhase('report')
      phaseRef.current = 'report'
      sessionActiveRef.current = false
      setResumeDraft(null)
      setEvaluating(false)
      trackProductEvent('solo_evaluated', { ok: true })
    } finally {
      evaluation.finish()
    }
  }

  function practiceAgain() {
    if (activeAccountScope() !== ownerScope) return
    try { window.speechSynthesis?.cancel() } catch {}
    clearTimeout(ttsWatchdogRef.current)
    cancelAutoSubmit()
    ttsBusy.current = false
    setTtsPlaying(false)
    voiceRef.current = false
    try { speech.stop() } catch {}
    sessionActiveRef.current = false
    clearSoloDraft(draftScope); setResumeDraft(null)
    sessionIdRef.current = null
    turnGen.current.bump()
    ttsGen.current.bump()
    startLockRef.current = false
    submitLockRef.current = false
    answerSpokenRef.current = false
    endConfirmRef.current = false
    setEndingEmpty(false)
    setAutoSubmitIn(0)
    setThinking(false)
    setReport(null)
    setTranscript([])
    transcriptRef.current = []
    setAnswer('')
    answerRef.current = ''
    setCurrentQuestion(0)
    setClock(0)
    setError('')
    setEvaluating(false)
    setPhase('setup')
    phaseRef.current = 'setup'
  }

  if (phase === 'report') return <SoloFeedback report={report} onAgain={practiceAgain} transcript={transcriptRef.current} allowRetry retryProvider={effProvider} onAgainLabel="Practice again" />

  // ── SETUP ─────────────────────────────────────────────────────────────────────
  if (phase === 'setup') return (
    <div className="mm-solo-setup" style={{ fontFamily: T.font }}>
      <div>
        <h1 style={{ margin: 0, fontSize: workspaceTextSize(28), fontWeight: 600, color: T.text1 }}>Solo practice</h1>
        {kitScoped && <p style={{ margin: '4px 0 0', fontSize: workspaceTextSize(13), color: T.text2 }}>{kitName || 'Interview Kit'}</p>}
      </div>

      {noProviders && (
        <div style={{ background: 'rgba(244,63,94,0.1)', border: '1px solid rgba(244,63,94,0.35)', borderRadius: T.rCtrl, padding: '10px 12px', fontSize: workspaceTextSize(12), color: '#fca5a5' }}>
          ⚠ No AI configured — the interviewer needs a model to run. Add an AI key in <strong>Settings</strong> (or switch to MockMate AI) before starting.
        </div>
      )}
      {setupError && <div role="alert" style={{ fontSize: workspaceTextSize(12), color: '#fca5a5' }}>⚠ {setupError}</div>}
      {resumeDraft?.transcript?.length > 0 && (
        <div style={{ background: 'rgba(20,184,166,0.1)', border: '1px solid rgba(20,184,166,0.35)', borderRadius: T.rCtrl, padding: '10px 12px', fontSize: workspaceTextSize(12), color: T.text2 }}>
          <strong style={{ color: '#5eead4' }}>Interrupted practice found.</strong> {resumeDraft.transcript.length} saved turn{resumeDraft.transcript.length === 1 ? '' : 's'} can be recovered.
          <span className="mm-solo-setup-actions" style={{ marginTop: 8 }}>
            <button onClick={resumeInterrupted} style={{ ...textInput, width: 'auto', padding: '5px 10px', cursor: 'pointer' }}>Resume</button>
            <button onClick={() => { clearSoloDraft(draftScope); setResumeDraft(null) }} style={{ ...textInput, width: 'auto', padding: '5px 10px', cursor: 'pointer' }}>Discard</button>
          </span>
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: workspaceTextSize(12), color: T.danger }}>⚠ {error}</div>}

      <div className="mm-solo-setup-actions">
        <button type="button" onClick={() => start()} disabled={!canStartSolo}
          style={{ minHeight: 44, padding: '0 18px', background: canStartSolo ? T.accent : T.surface2, color: canStartSolo ? T.onAccent : T.text3, border: 'none', borderRadius: T.rCtrl, fontSize: workspaceTextSize(14), fontWeight: 600, cursor: canStartSolo ? 'pointer' : 'default', fontFamily: T.font }}>
          Begin interview
        </button>
        <button type="button" onClick={onHome} style={{ minHeight: 44, padding: '0 16px', background: 'transparent', color: T.text2, border: `1px solid ${T.borderStrong}`, borderRadius: T.rCtrl, fontSize: workspaceTextSize(13), cursor: 'pointer', fontFamily: T.font }}>Back</button>
      </div>
      <div role="status" style={{ fontSize: workspaceTextSize(12), color: T.text2 }}>
        {canSpeak ? 'Type your answers or use the microphone during practice.'
          : managed ? 'Type your answers. Voice is currently unavailable.'
          : 'Type your answers. Add a Deepgram key in Settings to use voice.'}
      </div>

      <details style={{ fontSize: workspaceTextSize(12), color: T.text2 }}>
        <summary>Or start with a common HR question</summary>
        {COMMON_HR_QUESTIONS.map(question => (
          <button key={question} type="button" disabled={noProviders} onClick={() => start(question)}
            style={{ ...textInput, display: 'block', marginTop: 6, textAlign: 'left', cursor: noProviders ? 'default' : 'pointer' }}>
            {question}
          </button>
        ))}
      </details>

      <Section title="Your materials" collapsible open={materialsInitiallyOpen}>
        <div style={{ fontSize: workspaceTextSize(12), color: T.text2, lineHeight: 1.45 }}>
          {kitScoped ? 'Practice uses this Kit’s role, resume, job description, focus notes, and selected materials.' : 'Use a resume, job description, or selected documents to guide the questions.'}
        </div>
        <div>
          <Label htmlFor={`${soloFormId}-resume`}>Resume</Label>
          <textarea id={`${soloFormId}-resume`} rows={4} style={{ ...textInput, resize: 'vertical' }} value={profile.resume || ''} placeholder="Paste your resume text…" onChange={e => patchProfile({ resume: e.target.value })} />
          <div className="mm-solo-setup-actions" style={{ marginTop: 6 }}>
            <button type="button" onClick={() => resumeFileRef.current?.click()} aria-label="Upload resume PDF"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: workspaceTextSize(11), color: '#5eead4', cursor: 'pointer', background: 'rgba(13,148,136,0.12)', border: '1px solid rgba(13,148,136,0.3)', borderRadius: 6, padding: '4px 9px', fontFamily: T.font }}>
              Upload PDF
            </button>
            <input ref={resumeFileRef} type="file" accept="application/pdf,.pdf" aria-label="Choose a resume PDF" style={{ display: 'none' }}
              onChange={async e => {
                const file = e.target.files?.[0]; e.target.value = ''
                if (!file) return
                setPdfMsg('Reading PDF…')
                try {
                  const text = await extractPdfText(file)
                  if (text && text.length > 20) { patchProfile({ resume: text }); setPdfMsg(`Loaded ${text.length.toLocaleString()} characters`) }
                  else setPdfMsg('No text found (scanned image?) — paste instead')
                } catch { setPdfMsg('Could not read that PDF — paste the text instead') }
              }} />
            {pdfMsg && <span role={/No text|Could not|scanned/i.test(pdfMsg) ? 'alert' : 'status'} aria-live={/No text|Could not|scanned/i.test(pdfMsg) ? 'assertive' : 'polite'} style={{ fontSize: workspaceTextSize(11), color: /No text|Could not|scanned/i.test(pdfMsg) ? '#fca5a5' : '#86efac' }}>{pdfMsg}</span>}
          </div>
        </div>
        <div>
          <Label htmlFor={`${soloFormId}-job-description`}>Job description</Label>
          <textarea id={`${soloFormId}-job-description`} rows={3} style={{ ...textInput, resize: 'vertical' }} value={profile.jobDescription || ''} placeholder="Paste the job description…" onChange={e => patchProfile({ jobDescription: e.target.value })} />
        </div>
        {!hasContext && (
          <div role="status" style={{ fontSize: workspaceTextSize(12), color: '#fbbf24' }}>Add a resume or JD so questions stay practical and conversational.</div>
        )}
        <div>
          <Label>Knowledge & notes (optional)</Label>
          <Documents
            key={kitScoped ? `kit:${kitId}` : 'shared-library'}
            kitId={kitScoped ? kitId : null}
            hideBioTypes
            onLibraryChange={() => setSelectedDocIds(currentSelectedDocIds())}
          />
        </div>
      </Section>

      <Section title="Interview playbook" collapsible>
        <CustomPromptStudio
          value={profile.customPrompt || ''}
          onChange={nextPrompt => patchProfile({ customPrompt: String(nextPrompt || '').slice(0, CUSTOM_INSTRUCTIONS_STORE_MAX) })}
        />
      </Section>

      <Section title="Interview">
        <div className="mm-solo-setup-fields">
          <div>
            <Label htmlFor={`${soloFormId}-role`}>Role</Label>
            <input id={`${soloFormId}-role`} style={textInput} value={profile.targetRole || ''} placeholder="e.g. Senior backend engineer" onChange={e => patchProfile({ targetRole: e.target.value })} />
          </div>
          <div>
            <Label htmlFor={`${soloFormId}-company`}>Company (optional)</Label>
            <input id={`${soloFormId}-company`} style={textInput} value={profile.targetCompany || ''} onChange={e => patchProfile({ targetCompany: e.target.value })} />
          </div>
          <div>
            <Label htmlFor={`${soloFormId}-name`}>Your name</Label>
            <input id={`${soloFormId}-name`} autoComplete="name" style={textInput} value={profile.name || ''} onChange={e => patchProfile({ name: e.target.value })} />
          </div>
        </div>
        <div>
          <Chips label="Experience" options={['Student / New grad', '1–3 years', '4–6 years', '7+ years']} value={profile.yearsExp || ''} onChange={v => patchProfile({ yearsExp: v })} />
        </div>
        <div>
          <Chips label="Interview type" options={['Technical', 'Behavioral', 'System Design', 'Mixed']} value={interviewType} onChange={v => { setInterviewType(v); patchProfile({ interviewType: v }) }} />
        </div>
        <div>
          <Chips label="Follow-ups" options={[['light', 'Light'], ['normal', 'Normal'], ['deep', 'Deep']]} value={followupDepth} onChange={setFollowupDepth} />
        </div>
      </Section>

      <Section title="Session options" collapsible>
        <Chips label="Voice style" options={['Professional', 'Friendly', 'Concise', 'Detailed']} value={voiceStyle} onChange={v => { setVoiceStyle(v); patchProfile({ voiceStyle: v }) }} />
        <div role="status" style={{ fontSize: workspaceTextSize(11), color: T.text2, lineHeight: 1.5 }}>
          {freeModels
            ? 'OpenRouter selects an available free text model. Rate limits apply. Document retrieval and voice use their own providers.'
            : 'MockMate selects an available model automatically and switches when necessary.'}
        </div>
        {!managed && (freeModels || providers.some(provider => provider.id === 'openrouter')) && (
          <label style={{ color: T.text2, fontSize: workspaceTextSize(13) }}>
            <input type="checkbox" checked={freeModels} onChange={e => setFreeModels(e.target.checked)} /> Use OpenRouter Free Models for Solo
          </label>
        )}
        <div>
          <Label htmlFor={`${soloFormId}-language`}>Language</Label>
          <select id={`${soloFormId}-language`} value={profile.language || 'English'} onChange={e => patchProfile({ language: e.target.value })} style={{ ...textInput, maxWidth: 340 }}>
            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: workspaceTextSize(13), color: T.text2 }}>
          <input type="checkbox" checked={tts} onChange={() => setTts(v => !v)} /> Interviewer speaks the questions aloud
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: workspaceTextSize(13), color: T.text2 }}>
          <input type="checkbox" checked={relentless} onChange={() => setRelentless(v => !v)} /> Challenge mode — pushes back on canned answers
        </label>
      </Section>
    </div>
  )

  // Evaluating splash (scoring — no TTS / no STT mutation)
  if (phase === 'evaluating' || evaluating) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 320, fontFamily: T.font, gap: 12 }}>
        <div style={{ fontSize: workspaceTextSize(16), fontWeight: 600, color: T.text1 }}>Scoring your interview…</div>
        <div style={{ fontSize: workspaceTextSize(13), color: T.text3 }}>Hang tight — building your report.</div>
      </div>
    )
  }

  // ── INTERVIEW WORKSPACE (conversation-first) ─────────────────────────────────
  const tips = TIPS_BY_TYPE[interviewType] || TIPS_BY_TYPE.Mixed
  const lastTurn = [...transcript].reverse().find(t => t.role === 'interviewer')
  const lastQuestion = lastTurn?.text
  const lastIsCandidate = transcript.length > 0 && transcript[transcript.length - 1]?.role === 'candidate'
  const beatLabel = thinking && !lastQuestion
    ? 'Opening'
    : (lastTurn?.kind === 'followup' ? 'Follow-up' : (transcript.filter(t => t.role === 'interviewer' && t.kind !== 'followup').length <= 1 ? 'Opening' : 'New topic'))
  const thinkingCopy = !transcript.length
    ? 'Waiting for the first question…'
    : 'Interviewer is preparing the next question…'
  const panel = { background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, display: 'flex', flexDirection: 'column', minHeight: 0 }

  function applyPracticeQuestion(event) {
    event.preventDefault()
    const question = practiceQ.trim()
    if (!question || busyUi) return
    if (answerRef.current.trim() && !window.confirm('Use this practice question and discard your unsent answer?')) return
    setPracticeQ('')
    cancelAutoSubmit()
    if (retryTranscriptRef.current) {
      retryTranscriptRef.current = null
      setError('')
    }
    setTranscript(t => [...t, { role: 'interviewer', text: question, kind: 'question', ts: Date.now() }])
    setAnswer('')
    answerRef.current = ''
    answerSpokenRef.current = false
    answerStart.current = null
    endConfirmRef.current = false
    setEndingEmpty(false)
  }
  const busyUi = thinking || ttsPlaying
  const failedTurn = retryTranscriptRef.current?.at(-1)
  const canRetryTurn = retryTranscriptRef.current && (failedTurn?.role !== 'candidate' || failedTurn.text === answer.trim())

  return (
    <div className="mm-solo-interview" style={{ fontFamily: T.font }}>
      <div className="mm-solo-session-header">
        <div className="mm-solo-session-context">
          <h1 style={{ margin: 0, fontSize: workspaceTextSize(24), fontWeight: 600, color: T.text1 }}>{profile.targetRole || 'Interview'}</h1>
          <div className="mm-solo-session-meta">
            <span style={{ fontSize: workspaceTextSize(12), color: T.text3 }}>{interviewType}{profile.targetCompany ? ` · ${profile.targetCompany}` : ''}</span>
            <span style={{ fontSize: workspaceTextSize(12), fontWeight: 600, color: T.accentFrom, background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.3)', borderRadius: 999, padding: '2px 10px' }}
              aria-label={`Question ${currentQuestion || Math.max(1, transcript.filter(t => t.role === 'interviewer').length)}`}>
              Q{currentQuestion || Math.max(1, transcript.filter(t => t.role === 'interviewer').length || 1)}
            </span>
            {speech.reconnecting && (
              <span role="status" style={{ fontSize: workspaceTextSize(12), color: '#fbbf24' }}>Reconnecting voice…</span>
            )}
          </div>
        </div>
        <div className="mm-solo-session-actions">
          <span style={{ fontSize: workspaceTextSize(13), color: T.text2, fontVariantNumeric: 'tabular-nums' }}>⏱ {fmtClock(clock)}</span>
          <button onClick={end} disabled={evaluating}
            style={{ minHeight: 44, padding: '8px 14px', background: endingEmpty ? 'rgba(239,68,68,0.28)' : 'rgba(239,68,68,0.14)', color: '#f87171', border: '1px solid rgba(239,68,68,0.35)', borderRadius: T.rCtrl, fontSize: workspaceTextSize(13), fontWeight: 600, cursor: 'pointer', fontFamily: T.font }}>
            {evaluating ? 'Scoring…' : endingEmpty ? 'End again to leave' : 'End interview'}
          </button>
        </div>
      </div>

      {autoSubmitIn > 0 && (
        <div role="status" aria-live="assertive" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.35)', borderRadius: T.rCtrl, fontSize: workspaceTextSize(13), color: T.text1, flexShrink: 0 }}>
          <span>Sending in {autoSubmitIn}s</span>
          <button type="button" onClick={cancelAutoSubmit}
            style={{ marginLeft: 'auto', height: 28, padding: '0 12px', background: T.surface2, color: T.text1, border: `1px solid ${T.border}`, borderRadius: T.rCtrl, cursor: 'pointer', fontSize: workspaceTextSize(12), fontFamily: T.font }}>
            Cancel
          </button>
        </div>
      )}

      <div className="mm-solo-grid">
        <div className="mm-solo-composer">
          <div style={{ ...panel, padding: 'clamp(12px, 3vw, 20px)', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: workspaceTextSize(11), fontWeight: 600, letterSpacing: '0.06em', color: T.text3 }}>
                Q{currentQuestion || Math.max(1, transcript.filter(t => t.role === 'interviewer').length || 1)} · {beatLabel.toUpperCase()}
              </div>
              <div style={{ fontSize: workspaceTextSize(24), fontWeight: 500, color: T.text1, lineHeight: 1.4, marginTop: 8 }}>
                {thinking && !lastQuestion ? 'Waiting for the first question…' : (lastQuestion || '…')}
              </div>
              {lastTurn?.grounding && (
                <div style={{ marginTop: 10, display: 'inline-block', fontSize: workspaceTextSize(11), color: '#5eead4', background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.3)', borderRadius: 999, padding: '3px 10px' }}>
                  About: {lastTurn.grounding}
                </div>
              )}
            </div>
            <div style={{ marginTop: 16 }}>
              <Waveform active={speech.active && !ttsPlaying} />
              <div role="status" aria-live="polite" style={{ textAlign: 'center', fontSize: workspaceTextSize(11.5), color: T.text3, marginTop: 6 }}>
                {ttsPlaying ? 'Interviewer speaking…'
                  : micStarting ? 'Starting mic…'
                  : speech.reconnecting ? 'Reconnecting…'
                  : speech.active ? 'Listening — pause ~5s when done, or tap Continue'
                  : canSpeak ? 'Tap the mic to speak, or type below'
                  : 'Type your reply below'}
              </div>
            </div>
          </div>

          <textarea rows={3} style={{ ...textInput, fontSize: workspaceTextSize(13), resize: 'none', flexShrink: 0 }}
            aria-label="Your answer"
            placeholder={speech.active ? 'Listening…' : 'Type your answer · Enter to submit'}
            value={answer}
            onChange={e => {
              answerRef.current = e.target.value
              setAnswer(e.target.value)
              if (endingEmpty) { endConfirmRef.current = false; setEndingEmpty(false) }
            }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() }
            }} />
          {speech.interim && <div style={{ fontSize: workspaceTextSize(12), color: T.text3, fontStyle: 'italic', flexShrink: 0, marginTop: -4 }}>{speech.interim}…</div>}

          <div className="mm-solo-turn-actions">
            {canSpeak && (
              <button type="button" onClick={() => speech.active ? stopMic() : startMic()} disabled={micStarting || ttsPlaying}
                style={{ height: 42, width: 46, flexShrink: 0, display: 'grid', placeItems: 'center', borderRadius: T.rCtrl, cursor: 'pointer', fontSize: workspaceTextSize(16),
                  background: speech.active ? 'rgba(239,68,68,0.16)' : T.surface2, color: speech.active ? '#f87171' : T.text1, border: `1px solid ${speech.active ? 'rgba(239,68,68,0.4)' : T.border}` }}
                aria-label={speech.active ? 'Stop listening' : (voiceRef.current === false && error ? 'Retry voice' : 'Start speaking')}
                title={speech.active ? 'Stop listening' : (voiceRef.current === false && error ? 'Retry voice' : 'Speak')}>{speech.active ? '⏹' : '🎤'}</button>
            )}
            <button type="button" onClick={repeatQuestion} disabled={!lastQuestion || ttsPlaying || thinking}
              style={{ height: 42, padding: '0 14px', flexShrink: 0, background: T.surface2, color: T.text2, border: `1px solid ${T.border}`, borderRadius: T.rCtrl, cursor: 'pointer', fontSize: workspaceTextSize(12.5), fontFamily: T.font }}
              aria-label="Repeat question" title="Hear again">🔁 Repeat</button>
            {lastIsCandidate && !busyUi && (
              <button type="button" onClick={undoLastAnswer}
                style={{ height: 42, padding: '0 14px', flexShrink: 0, background: T.surface2, color: T.text2, border: `1px solid ${T.border}`, borderRadius: T.rCtrl, cursor: 'pointer', fontSize: workspaceTextSize(12.5), fontFamily: T.font }}
                aria-label="Undo last answer" title="Undo last answer">↩ Undo</button>
            )}
            <button type="button" onClick={() => submit()} disabled={!answer.trim() || busyUi}
              style={{ flex: '1 1 110px', minHeight: 44, background: T.accent, color: 'var(--mm-on-accent, #0B0D12)', border: 'none', borderRadius: T.rCtrl, fontSize: workspaceTextSize(14), fontWeight: 600, cursor: (!answer.trim() || busyUi) ? 'default' : 'pointer', opacity: (!answer.trim() || busyUi) ? 0.5 : 1, fontFamily: T.font }}
              aria-label="Continue to next turn">Continue</button>
          </div>
          {busyUi && (
            <div role="status" style={{ fontSize: workspaceTextSize(11.5), color: T.text3, flexShrink: 0 }}>
              {ttsPlaying ? 'Wait for the interviewer to finish speaking — then Continue unlocks.' : 'Interviewer is thinking…'}
            </div>
          )}
          {error && (
            <div role="alert" style={{ fontSize: workspaceTextSize(12), color: '#fca5a5', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>⚠ {error}</span>
              {!thinking && !ttsPlaying && canRetryTurn && (
                <button onClick={retryTurn} style={{ background: 'rgba(94,234,212,0.15)', border: '1px solid rgba(94,234,212,0.4)', color: '#5eead4', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: workspaceTextSize(11), fontWeight: 700 }}>Retry turn</button>
              )}
              {/Voice input stopped|Could not start voice/i.test(error) && canSpeak && (
                <button onClick={startMic} style={{ background: 'rgba(94,234,212,0.15)', border: '1px solid rgba(94,234,212,0.4)', color: '#5eead4', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: workspaceTextSize(11), fontWeight: 700 }}>Retry voice</button>
              )}
            </div>
          )}
          <details className="mm-solo-practice-options" style={{ fontSize: workspaceTextSize(12), color: T.text2 }}>
            <summary>Use your own question</summary>
            <form onSubmit={applyPracticeQuestion} className="mm-solo-practice-question">
              <input
                type="text"
                value={practiceQ}
                onChange={e => setPracticeQ(e.target.value)}
                placeholder="Enter a practice question"
                disabled={busyUi}
                aria-label="Type a practice question"
                style={{ ...textInput, flex: '1 1 145px', width: 'auto', minWidth: 0, minHeight: 44 }}
              />
              <button type="submit" disabled={!practiceQ.trim() || busyUi}
                style={{ minHeight: 44, padding: '0 12px', background: T.surface2, color: T.text1, border: `1px solid ${T.border}`, borderRadius: T.rCtrl, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: practiceQ.trim() && !busyUi ? 'pointer' : 'default', fontFamily: T.font }}>
                Use question
              </button>
            </form>
          </details>
          <details className="mm-solo-practice-options" style={{ fontSize: workspaceTextSize(12), color: T.text2 }}>
            <summary>Coaching tips</summary>
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {tips.map((t, i) => <div key={i}>✓ {t}</div>)}
              {nudge && <div style={{ color: nudge.rating === 'good' ? T.success : nudge.rating === 'weak' ? '#fca5a5' : '#fbbf24' }}>{nudge.text}</div>}
            </div>
          </details>
        </div>

        <section className="mm-solo-conversation" style={panel} aria-labelledby={`${soloFormId}-conversation`}>
          <h2 id={`${soloFormId}-conversation`} style={{ margin: 0, padding: '11px 14px', borderBottom: `1px solid ${T.border}`, fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text2 }}>Conversation</h2>
          <div className="mm-solo-conversation-scroll" ref={conversationRef} tabIndex={0}>
            {transcript.length > 48 && (
              <div style={{ fontSize: workspaceTextSize(11), color: T.text3 }}>Showing latest 48 turns · full transcript kept for scoring</div>
            )}
            {transcript.slice(-48).map((t, i) => (
              <div key={`${transcript.length}-${i}`} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: workspaceTextSize(11), fontWeight: 600, letterSpacing: '0.04em', color: t.role === 'interviewer' ? T.accentFrom : T.text3 }}>
                  {t.role === 'interviewer' ? (t.kind === 'followup' ? 'FOLLOW-UP' : 'INTERVIEWER') : 'YOU'}
                </span>
                <div style={{ fontSize: workspaceTextSize(13), lineHeight: 1.55, color: t.role === 'interviewer' ? T.text1 : T.text2 }}>{t.text}</div>
                {t.grounding && <div style={{ fontSize: workspaceTextSize(11), color: T.text3 }}>About: {t.grounding}</div>}
              </div>
            ))}
            {thinking && <div style={{ fontSize: workspaceTextSize(12), color: T.text3, fontStyle: 'italic' }}>{thinkingCopy}</div>}
          </div>
        </section>
      </div>
    </div>
  )
}
