import WindowResizeHandles from './WindowResizeHandles'
import { readableTextSize } from './lib/typography.js'
import DiagramBlock from './components/DiagramBlock'
import { showFullCodeDuringStream } from '../shared/answerQuality'
// Debounce indexing prefetch without changing its independent retrieval deadline.
const RAG_PREFETCH_DEBOUNCE_MS = 320

async function companionRequest(path, options = {}) {
  const response = await apiFetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data?.error || `Phone companion request failed (${response.status}).`)
    error.status = response.status
    throw error
  }
  return data
}

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'
import { apiFetch } from './lib/apiClient'
import { budgetSaverEngaged } from './lib/sessionBudget'
import { useSystemAudio } from './useSystemAudio'
import { useDeepgram } from './useDeepgram'
import { createCandidateMicGate } from './lib/dualChannelCapture.js'
import SoloFeedback from './SoloFeedback'
import { T, overlayTheme } from './auth/tokens'
import { isManaged } from './lib/aiMode'
import { getAutoSkip, getAnswerStyle, setAnswerStyle as persistAnswerStyle } from './lib/aiSettings'
import { retrieveContext, warmDocs, getSelectedDocIds, getKitSelectedDocIds, canReuseSpeculativeRag, captureRetrievalSnapshot, matchesRetrievalSnapshot } from './lib/docs'
import { buildInterviewConfig } from './lib/interviewConfig'
import { OverlayPanel } from './components/OverlayPanel.jsx'
import { LocalRecordingControls, formatDuration as formatRecordingDuration } from './components/LocalRecordingControls.jsx'
import { ScreenAnalysisPanel } from './components/ScreenAnalysisPanel.jsx'
import { CodeBlock } from './components/CodeBlock.jsx'
import ApiKeysPanel from './ApiKeys'
import { appendCapturedTurns, sqliteEnabled } from './lib/desktopSessionStore'
import { activeAccountScope } from './lib/accountScope'
import { usesDeviceLocalAccounts } from './auth/api'
import { buildCompanionSnapshot, formatCompanionCode } from './live/companionRelay.js'
import { preserveLiveSession } from './lib/liveSessionPersistence'
import { saveLiveCheckpoint, loadLiveCheckpoint, clearLiveCheckpoint, checkpointToConversation } from './lib/liveCheckpoint'
import { fmtClock } from './lib/ui'
import { STT_LANG } from './lib/languages'
import { estimateCost } from './cost'
import { mountPip } from './pip'
import { mergeTurns } from './lib/transcript'
import { buildLiveSttKeyterms as resumeKeyterms } from './lib/liveSttKeyterms'
import { glanceLayers, stripHintMeta, ensureCodingCodeBlock } from '../shared/hintLayers.js'
import { modelDisplayName } from '../shared/modelRegistry.js'
import { classifyTurn, shouldRetrieveDocs } from '../shared/interviewClassify.js'
import { evaluateScreenRelevance, formatScreenDebugTrace } from '../shared/screenContext.js'
import { selectScreenForTurn, updateCodingSessionContext } from '../shared/codingSessionContext.js'
import { createSessionMetrics } from './lib/sessionMetrics'
import { createSessionId } from './lib/sessionGen'
import { createInterviewState } from '../shared/interviewState.js'
import { createGenerationManager } from '../shared/generationManager.js'
import { resolveContextSources, formatInterviewDevTrace } from '../shared/contextSelection.js'
import { createTranscriptBuffer, normalizeCaptureText } from '../shared/transcriptBuffer.js'
import { createQuestionCaptureController, formatCaptureDebugLine } from '../shared/questionCapture.js'
import { LIVE_HINT_OVERALL_TIMEOUT_MS, LIVE_HINT_STALL_TIMEOUT_MS } from '../shared/liveTiming.js'
import { createLiveSessionController } from './live/LiveSessionController.js'
import { createSpeculativeHint } from './live/speculativeHint.js'
import { createDiagnosticRequestId, diagnostic } from './lib/diagnostics'
import { createRendererExecutionTrace, executionErrorFields } from './lib/rendererExecutionTrace.js'
import LiveSetup from './live/LiveSetup.jsx'
import { resolveAnswerNowCandidate } from './live/liveGate.js'
import { formatLiveError } from './live/hintTransport.js'
import { copyText } from './lib/clipboard'
import { trackProductEvent } from './lib/productIntelligence'
import { nid } from '../shared/id.js'

function newQuestionId() {
  return nid('q', 6)
}

/** RAG options for this turn — session document selection is the only hard gate. */
function liveRagOpts(_classification, interviewConfig, budgetMs = 600) {
  const ids = interviewConfig?.selectedDocumentIds
  // Large knowledge banks need more than 600ms on first cold embed.
  const n = Array.isArray(ids) ? ids.length : 0
  const ms = Math.max(budgetMs, n >= 2 ? 1800 : 1200)
  return {
    budgetMs: ms,
    docIds: Array.isArray(ids) ? ids : undefined,
    kitId: interviewConfig?.kitId || null,
    // Soft policy: do not hard-filter by classifier ragTypes (that hid knowledge banks).
  }
}

const THINKING_BY_LANG = {
  Spanish: 'Pensando…',
  French: 'Réflexion…',
  German: 'Denke nach…',
  Portuguese: 'Pensando…',
  Hindi: 'सोच रहा हूँ…',
  Japanese: '考え中…',
  Chinese: '思考中…',
  Korean: '생각 중…',
  Arabic: 'جارٍ التفكير…',
  Italian: 'Sto pensando…',
  Dutch: 'Even nadenken…',
}

function thinkingLabel(language = 'English') {
  if (language !== 'English' && THINKING_BY_LANG[language]) return THINKING_BY_LANG[language]
  return 'Thinking…'
}


// Simple markdown → JSX: bold, bullets, section headers
function renderMd(text) {
  if (!text) return null
  const lines = text.split('\n')
  const out = []
  let code = null   // { language, lines } inside a ``` fence
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim().startsWith('```')) {            // fence open/close
      if (code === null) code = { language: line.trim().slice(3).trim(), lines: [] }
      else { out.push(code.language.toLowerCase() === 'mermaid' ? <DiagramBlock key={'c' + i} source={code.lines.join('\n')} /> : <CodeBlock fontScale={2} key={'c' + i} code={code.lines.join('\n')} language={code.language} />); code = null }
      continue
    }
    if (code !== null) { code.lines.push(line); continue } // inside code — keep raw
    const trimmed = line.trim()
    if (!trimmed) { out.push(<div key={i} style={{ height: 6 }} />); continue }
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      out.push(
        <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 3, alignItems: 'flex-start' }}>
          <span style={{ color: T.accentFrom, flexShrink: 0, marginTop: 2, fontSize: 22 }}>▸</span>
          <span>{inlineMd(trimmed.slice(2))}</span>
        </div>
      )
      continue
    }
    if (/^\*\*[^*]+:\*\*/.test(trimmed)) {
      out.push(<div key={i} style={{ fontWeight: 700, color: T.accentFrom, fontSize: 26, letterSpacing: '0.04em', marginTop: 8, marginBottom: 3 }}>{inlineMd(trimmed)}</div>)
      continue
    }
    out.push(<div key={i} style={{ marginBottom: 4 }}>{inlineMd(trimmed)}</div>)
  }
  // Streaming: a code block may still be open (closing ``` not arrived yet) — render it live anyway.
  if (code !== null && code.lines.length) out.push(<CodeBlock fontScale={2} key="c-open" code={code.lines.join('\n')} language={code.language} />)
  return out
}

function inlineMd(text) {
  const parts = text.split(/(\*\*[^*]+\*\*)/)
  return parts.map((p, i) =>
    p.startsWith('**') && p.endsWith('**')
      ? <strong key={i} style={{ color: T.text1, fontWeight: 700 }}>{p.slice(2, -2)}</strong>
      : <span key={i}>{p}</span>
  )
}

function stopSpeaking() { window.speechSynthesis?.cancel() }

function LiveElapsedTime({ startedAt }) {
  const [elapsed, setElapsed] = useState(() => performance.now() - startedAt)
  useEffect(() => {
    const timer = setInterval(() => setElapsed(performance.now() - startedAt), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  return <span style={{ fontSize: 14, color: overlayTheme.text2, fontFamily: T.fontMono, fontVariantNumeric: 'tabular-nums' }}>{fmtClock(elapsed)}</span>
}

// ── Live overlay ──────────────────────────────────────────────────────────────
function LiveOverlay({ runId, onCaptured, initialStorageWarning = '', profile, sourceId, provider: initialProvider, onEnd, onSessionEnd, panelSize, stealth, minimized, onStealth, onMinimize, onResize, onDrag, opacity, onOpacity, screenAnalysis, screenAnalyzing, screenFlowStatus, onDismissScreen, codingDetected, onCaptureScreen, onContinueScreen, onNewScreen, onUndoScreen, onReanalyze, onPipActive, pip: initialPip, clickThrough, onClickThrough, captureDisplays, captureDisplayId, onCaptureDisplayId, interviewConfig: initialInterviewConfig, kitId }) {
  const interviewConfigRef = useRef(initialInterviewConfig || {
    ...buildInterviewConfig({
      profile,
      selectedDocumentIds: kitId ? getKitSelectedDocIds(kitId) : getSelectedDocIds(),
      source: 'live',
    }),
    ...(kitId ? { kitId } : {}),
  })
  const [transcript, setTranscript] = useState([])
  const [candidateSpeechTurns, setCandidateSpeechTurns] = useState(0)
  // Explicit opt-in. This is a separate STT stream (with separate provider usage),
  // never mixed into the interviewer audio or hint-generation pipeline.
  const [candidateMicEnabled, setCandidateMicEnabled] = useState(false)
  const [candidateMicError, setCandidateMicError] = useState('')
  const [hint, setHint] = useState(null)
  const [hintLoading, setHintLoading] = useState(false)
  const [buyTimePhrase, setBuyTimePhrase] = useState('') // holds thinkingLabel only (never a scripted "Say:" line)
  const [manualQ, setManualQ] = useState('') // last candidate/interviewer text awaiting Answer this
  const [typedQ, setTypedQ] = useState('')   // user-typed question → Enter submits to LLM
  const [switchingAudio, setSwitchingAudio] = useState(false)
  const switchingAudioRef = useRef(false)
  const [pipWindow, setPipWindow] = useState(initialPip || null)
  const [pipProtected, setPipProtected] = useState(true)  // false → show warning banner
  const pipSupported = typeof window !== 'undefined' && !!window.documentPictureInPicture
  const bcRef = useRef(null)   // BroadcastChannel to sync state to PiP window
  const [streaming, setStreaming] = useState(false)
  const [usage, setUsage] = useState({ tokens: 0, cost: 0 })   // session token/cost burn (BYOK gauge)
  // Free-tier session budget guard: after ~15 answers / 60k tokens the rest
  // of the session requests the fast tier + concise answers so a 1-hour
  // session survives per-minute free-tier windows instead of dying at the
  // limit. See src/lib/sessionBudget.js. Pinned models are never switched.
  const [budgetSaver, setBudgetSaver] = useState(false)
  const budgetSaverRef = useRef(false)
  // Last provider-reported quota headroom from usage events (when the
  // provider sends x-ratelimit-remaining-* headers); null = unknown.
  const [quotaHeadroom, setQuotaHeadroom] = useState(null)
  const sessionAnswersRef = useRef(0)
  const sessionTokensRef = useRef(0)
  const [coachMode, setCoachMode] = useState(false)   // 💬 Answer (full answer) ↔ 🎓 Coach (structure only)
  const coachModeRef = useRef(false)
  // Answer verbosity — same SOT as Settings (`getAnswerStyle` / `persistAnswerStyle`).
  const [answerStyle, setAnswerStyle] = useState(() => getAnswerStyle())
  const answerStyleRef = useRef(getAnswerStyle())
  const [error, setError] = useState(initialStorageWarning)
  const [extraContext, setExtraContext] = useState('')
  const [expandedAnswers, setExpandedAnswers] = useState(() => new Set())
  const autoExpandedCodeRef = useRef(new Set())
  const [copiedKey, setCopiedKey] = useState('')
  const extraContextRef = useRef('')
  const [verifyTip, setVerifyTip] = useState(false)
  const [teleprompter, setTeleprompter] = useState(false)
  const inElectronLive = typeof window !== 'undefined' && !!window.electronAPI

  function toggleTeleprompter() {
    const next = !teleprompter
    setTeleprompter(next)
    trackProductEvent('teleprompter_toggle', { teleprompter: next, source: 'toolbar' })
    window.electronAPI?.setWindowMode?.(next ? 'teleprompter' : 'overlay')
  }

  const sessionIdRef = useRef(runId || createSessionId())
  const interviewStateRef = useRef(null)
  if (!interviewStateRef.current) {
    interviewStateRef.current = createInterviewState({ sessionId: sessionIdRef.current, profile })
  }
  const genManagerRef = useRef(null)
  if (!genManagerRef.current) genManagerRef.current = createGenerationManager()
  const liveHintTraceRef = useRef(null)
  const sessionActiveRef = useRef(true)
  const [phoneCompanionPanelOpen, setPhoneCompanionPanelOpen] = useState(false)
  const [phoneCompanion, setPhoneCompanion] = useState(null)
  const phoneCompanionRef = useRef(null)
  phoneCompanionRef.current = phoneCompanion
  const phoneCompanionSnapshotRef = useRef(null)
  const [phoneCompanionBusy, setPhoneCompanionBusy] = useState(false)
  const [phoneCompanionError, setPhoneCompanionError] = useState('')
  const [phoneCompanionCopied, setPhoneCompanionCopied] = useState(false)
  const canUsePhoneCompanion = isManaged() && !usesDeviceLocalAccounts
  const closeCaptureJournalRef = useRef(null)
  const checkpointRowsRef = useRef(transcript)
  checkpointRowsRef.current = transcript
  const pendingManualQ = useRef(null) // { text, questionId } | null — never lose id on mic flush
  const lastHintText = useRef('')
  const lastClassificationRef = useRef(null)
  const recentScreenRef = useRef(null)
  const codingScreenRef = useRef(null)
  const [screenAttachHint, setScreenAttachHint] = useState(null) // attached | irrelevant | null
  const [liveCaptureText, setLiveCaptureText] = useState('') // STATE A — subtle live fragments
  const [captureStatus, setCaptureStatus] = useState('listening') // listening | unclear | stabilizing | committed
  const activeQuestionIdRef = useRef(null)
  const activeGenerationRef = useRef(null)
  const pendingSpeakerRef = useRef(null)
  const hintInFlight = useRef(false)  // prevent double API calls
  const hintIncompleteRef = useRef(false)
  const lockTimerRef = useRef(null)   // replaces the window._mockmateLockTimeout global
  const postMetaTimerRef = useRef(null)
  const profileRef = useRef(profile)
  const providerRef = useRef(initialProvider)
  const liveSourceIdRef = useRef(sourceId)
  const diarizationLockedRef = useRef(false)
  const degradedRef = useRef(false)
  const startedAt = useRef(performance.now())
  const [localRecordingState, setLocalRecordingState] = useState({ status: 'idle', elapsedSeconds: 0, summary: null, active: false })
  const localRecordingControlRef = useRef(null)
  const streamTimer = useRef(null)
  const latestQuestionRef = useRef(null)
  const latestAnswerRef = useRef(null)
  const feedRef = useRef(null)
  const followLatestRef = useRef(true)
  const programmaticScrollRef = useRef(false)
  const programmaticScrollTimerRef = useRef(null)
  const [showJumpLatest, setShowJumpLatest] = useState(false)
  const ragSpec = useRef({ q: '', p: null, ac: null, timer: null })
  // Early answer start: prepares the committed request during the capture silence window.
  const speculativeHintRef = useRef(null)
  const startSpeculativeHintRef = useRef(null)
  if (!speculativeHintRef.current) {
    speculativeHintRef.current = createSpeculativeHint({
      // Metadata only: outcome, reason and timings — never question or answer text.
      onEvent: evt => diagnostic('live', 'speculative_hint', evt),
    })
  }
  const liveCaptureTextRef = useRef('')
  const manualQRef = useRef('')
  const generateHintRef = useRef(null)
  const metricsRef = useRef(null)
  const captureRef = useRef(null)
  const handleCommittedRef = useRef(null)
  const handleRevisionRef = useRef(null)
  const handleRefinementRef = useRef(null)
  // One-shot guard: Turn-1 Finalize-on-pause is disabled after the first committed question.
  const finalizeOffOnceRef = useRef(false)

  const cancelSpeculativeRag = useCallback(({ keepComplete = false } = {}) => {
    clearTimeout(ragSpec.current?.timer)
    if (ragSpec.current) ragSpec.current.timer = null
    if (!keepComplete) {
      try { ragSpec.current?.ac?.abort() } catch {}
      ragSpec.current = { q: '', p: null, ac: null, timer: null }
    }
  }, [])

  const startSpeculativeRag = useCallback((rawText, { immediate = false } = {}) => {
    const text = String(rawText || '').trim()
    clearTimeout(ragSpec.current?.timer)
    if (ragSpec.current) ragSpec.current.timer = null
    if (!text) return
    // Reuse only the exact query and still-current selected source snapshot.
    if (ragSpec.current?.p && canReuseSpeculativeRag(ragSpec.current.q, text) && matchesRetrievalSnapshot(ragSpec.current.snapshot, liveRagOpts(null, interviewConfigRef.current))) return

    const launch = () => {
      if (!sessionActiveRef.current) return
      if (ragSpec.current?.p && canReuseSpeculativeRag(ragSpec.current.q, text) && matchesRetrievalSnapshot(ragSpec.current.snapshot, liveRagOpts(null, interviewConfigRef.current))) return
      const peek = classifyTurn({
        question: text,
        profile: profileRef.current,
        conversationHistory: interviewStateRef.current?.getLlmHistory?.({ includeLastAnswer: false }) || [],
        lastClassification: lastClassificationRef.current,
        recentScreen: recentScreenRef.current,
      })
      if (!shouldRetrieveDocs(peek)) return
      try { ragSpec.current?.ac?.abort() } catch {}
      const ac = new AbortController()
      const opts = { ...liveRagOpts(peek, interviewConfigRef.current, 600), signal: ac.signal }
      ragSpec.current = {
        q: text,
        snapshot: captureRetrievalSnapshot(opts),
        ac,
        timer: null,
        p: retrieveContext(text, opts).catch(() => ''),
      }
    }

    if (immediate) {
      launch()
    } else {
      ragSpec.current.timer = setTimeout(launch, RAG_PREFETCH_DEBOUNCE_MS)
    }
  }, [])

  // M2 question capture pipeline — commit BEFORE generate.
  if (!captureRef.current) {
    const buffer = createTranscriptBuffer()
    captureRef.current = createQuestionCaptureController({
      buffer,
      getHadPriorQuestion: () => {
        const snap = interviewStateRef.current?.getSnapshot?.()
        return !!(snap?.questionHistory?.length || snap?.questions?.some(q => q.committedAt))
      },
      getLastCommittedText: () => {
        const snap = interviewStateRef.current?.getSnapshot?.()
        const hist = snap?.questionHistory || []
        return hist[hist.length - 1]?.text || lastHintText.current || ''
      },
      // System/loopback capture is meeting audio by construction → Turn-1 commit boost.
      getAudioSource: () => (liveSourceIdRef.current && liveSourceIdRef.current !== 'microphone' ? 'system' : 'microphone'),
      onLive: ({ text, status, reason }) => {
        liveCaptureTextRef.current = text || ''
        setLiveCaptureText(text || '')
        setCaptureStatus(status || 'listening')
        interviewStateRef.current?.setLiveCapture?.({ text, status, reason })
      },
      onCandidate: (c) => {
        interviewStateRef.current?.upsertCaptureCandidate?.({
          questionId: c.id,
          text: c.text,
          rawTranscript: c.rawTranscript,
          speaker: c.speaker,
          status: c.status || 'candidate',
          revisionCount: c.revisionCount,
          source: 'stt',
        })
        // Debounced, single-flight speculative RAG pre-warm DURING the stabilization window.
        const candText = String(c?.text || '').trim()
        if (candText && candText.split(/\s+/).length >= 5) {
          startSpeculativeRag(candText, { immediate: false })
        }
        // The interviewer kept talking: an early answer for the shorter text is stale.
        speculativeHintRef.current?.cancelUnlessKey(normalizeCaptureText(candText), 'speech_continued')
      },
      onStabilizing: (c) => { startSpeculativeHintRef.current?.(c) },
      onCommitted: (c) => { handleCommittedRef.current?.(c) },
      onRevision: (evt) => { speculativeHintRef.current?.cancel('revision'); handleRevisionRef.current?.(evt) },
      onRefinement: (evt) => { speculativeHintRef.current?.cancel('refinement'); handleRefinementRef.current?.(evt) },
      onReject: (reason) => {
        metricsRef.current?.markQuestionReject?.(reason)
        speculativeHintRef.current?.cancel('rejected')
      },
      onDebug: (evt) => {
        if (typeof localStorage !== 'undefined' && localStorage.getItem('mm-debug-live') === '1') {

          console.info(formatCaptureDebugLine(evt))
        }
      },
    })
  }

  useEffect(() => { extraContextRef.current = extraContext }, [extraContext])
  useEffect(() => { coachModeRef.current = coachMode }, [coachMode])   // so generateHint (a [] useCallback closure) reads the live value
  useEffect(() => { liveCaptureTextRef.current = liveCaptureText }, [liveCaptureText])
  useEffect(() => { manualQRef.current = manualQ }, [manualQ])
  useEffect(() => {
    interviewStateRef.current?.setProfile?.(profile)
    profileRef.current = profile
  }, [profile])

  // Bound recent screen context for spoken fusion (replaces older capture).
  useEffect(() => {
    if (!screenAnalysis) return
    recentScreenRef.current = screenAnalysis
    codingScreenRef.current = updateCodingSessionContext(codingScreenRef.current, screenAnalysis)
    interviewStateRef.current?.setScreenContext?.(screenAnalysis)
    const a = screenAnalysis.analysis
    const isCode = !screenAnalysis.error && (
      screenAnalysis.contentType === 'screen_code'
      || a?.contentType === 'coding'
      || a?.screenFamily === 'screen_code'
    )
    if (!isCode || !a) return
    // Seed coding thread so "do it without X" keeps House Robber context after F7.
    lastClassificationRef.current = {
      questionType: 'screen_code',
      playbookKey: 'dsa',
      isFollowUp: false,
      parentType: null,
      parentTopic: a.detectedText || 'Screen coding problem',
      contextNeeds: { identity: true, resume: 'short', jd: 'none', rag: true, ragTypes: null, customPrompt: true, codingLanguage: true, history: true },
      classifierVersion: 'screen_f7_seed',
      question: a.detectedText || 'Screen coding problem',
    }
    const seedText = [
      a.detectedText && `Problem: ${a.detectedText}`,
      a.pattern && `Pattern: ${a.pattern}`,
      Array.isArray(a.approach) && a.approach.length ? `Approach: ${a.approach.slice(0, 5).join(' | ')}` : '',
      a.code ? `Code:\n${String(a.code)}` : '',
      a.complexity && `Complexity: ${a.complexity}`,
    ].filter(Boolean).join('\n')
    if (!seedText.trim()) return
    const state = interviewStateRef.current
    if (!state?.commitQuestion || !state?.commitAnswer) return
    const qid = screenAnalysis.screenContextId || `f7_${Date.now().toString(36)}`
    let q = state.getSnapshot?.()?.questions?.find?.(x => x.id === qid)
    if (!q) {
      q = state.commitQuestion(a.detectedText || 'Screen solve (F7)', null, {
        questionId: qid,
        source: 'screen_f7',
      })
    }
    if (q?.id) {
      state.attachClassification?.(q.id, lastClassificationRef.current)
      state.commitAnswer({
        questionId: q.id,
        generationId: `f7_${qid}`,
        text: seedText,
        hint: { ...a, fullAnswer: seedText },
        incomplete: false,
      })
    }
  }, [screenAnalysis])

  useEffect(() => { answerStyleRef.current = answerStyle; persistAnswerStyle(answerStyle) }, [answerStyle])

  useEffect(() => {
    const scope = activeAccountScope()
    const runId = sessionIdRef.current
    const committed = new Map()
    let latest = null
    let failed = []
    let draining = false
    let closed = false

    async function drain() {
      if (draining) return
      draining = true
      try {
        while (!closed && latest) {
          const turns = latest
          latest = null
          const changes = turns.map((turn, seq) => {
            const record = { ...turn, seq }
            return { record, serialized: JSON.stringify(record) }
          }).filter(({ record, serialized }) => committed.get(record.id) !== serialized)
          if (!changes.length || (changes.length === failed.length &&
            changes.every(({ serialized }, index) => serialized === failed[index]))) continue

          const batch = changes.slice(0, 100)
          try {
            const ack = await appendCapturedTurns(runId, batch.map(({ record }) => record), scope)
            if (closed || ack?.enabled === false) continue
            for (const { record, serialized } of batch) committed.set(record.id, serialized)
            failed = []
            // Reuse this snapshot for remaining turns only if nothing newer arrived.
            if (!latest && changes.length > batch.length) latest = turns
          } catch (error) {
            if (closed) continue
            failed = changes.map(({ serialized }) => serialized)
            diagnostic('session', 'capture_commit_failed', { runId, errorCode: error.code || 'capture_write_failed' }, 'error')
            setError('Capture could not be saved. Keep this window open and copy your transcript before leaving.')
          }
        }
      } finally {
        draining = false
      }
    }

    const off = interviewStateRef.current.subscribe(snapshot => {
      latest = snapshot.speechTurns
      void drain()
    })
    const close = () => {
      if (closed) return
      closed = true
      latest = null
      off()
    }
    closeCaptureJournalRef.current = close
    return close
  }, [])


  // Save the visible Q&A feed, not profile/secrets/raw audio. A crash or
  // unexpected renderer reload can then offer explicit read-only recovery.
  useEffect(() => {
    if (!transcript.some(item => item.isQuestion)) return
    const timer = setTimeout(() => {
      if (sessionActiveRef.current) {
        saveLiveCheckpoint({ sessionId: sessionIdRef.current, transcript })
      }
    }, 500)
    return () => clearTimeout(timer)
  }, [transcript])

  useEffect(() => {
    bcRef.current = new BroadcastChannel('mockmate-live')
    sessionActiveRef.current = true
    budgetSaverRef.current = false
    sessionAnswersRef.current = 0
    sessionTokensRef.current = 0
    setBudgetSaver(false)
    setQuotaHeadroom(null)
    return () => {
      if (sessionActiveRef.current && checkpointRowsRef.current.length) {
        saveLiveCheckpoint({ sessionId: sessionIdRef.current, transcript: checkpointRowsRef.current })
      }
      sessionActiveRef.current = false
      const companionId = phoneCompanionRef.current?.id
      phoneCompanionRef.current = null
      if (companionId) void companionRequest(`/companion/${encodeURIComponent(companionId)}`, { method: 'DELETE', timeoutMs: 8000 }).catch(() => {})
      cancelSpeculativeRag()
      speculativeHintRef.current?.cancel('unmount')
      try { genManagerRef.current?.cancelCurrent?.('unmount') } catch {}
      try { captureRef.current?.reset?.() } catch {}
      bcRef.current?.close()
      try { pipWindow?.close() } catch {}
      clearInterval(streamTimer.current)
      clearTimeout(lockTimerRef.current)
      clearTimeout(postMetaTimerRef.current)
      stopSpeaking()
    }
  }, [])

  async function openProtectedPip() {
    if (!window.documentPictureInPicture) return
    try {
      const pip = await window.documentPictureInPicture.requestWindow({ width: 440, height: 620 })
      pip.document.title = 'MockMate — Protected'
      pip.document.body.style.cssText = `margin:0;padding:0;background:${T.bg};font-family:${T.font};color:${T.text1};overflow-y:auto;`
      mountPip(pip.document)
      pip.addEventListener('pagehide', () => setPipWindow(null))
      setPipWindow(pip)
      // Sync current state immediately
      bcRef.current?.postMessage({ type: 'init', transcript, hint, hintLoading, buyTimePhrase, lastQ: lastHintText.current, streaming })
      // Ask the Electron main process to apply setContentProtection(true) to the new window.
      // The browser-window-created listener in main.cjs is the primary safety net, but we
      // invoke this handler as belt-and-suspenders and to surface a warning if it fails.
      if (window.electronAPI?.excludeFromCapture) {
        await new Promise(r => setTimeout(r, 100))  // let the OS register the window
        const result = await window.electronAPI.excludeFromCapture()
        // Honest confirmation (round-5 review): the handler returns the id of the
        // window it actually protected AND the sender's id. If they match, only
        // the opener was protected — do not claim PiP confirmation (the
        // browser-window-created listener still auto-protects new windows, but
        // we surface the warning rather than a false positive).
        const pipConfirmed = Boolean(result?.ok) && result.senderId != null && result.id !== result.senderId
        if (!result?.ok || !pipConfirmed) {
          setPipProtected(false)
          console.warn('[MockMate] Screen protection not confirmed for PiP window:', result?.error || `protected window ${result?.id} is the opener (${result?.senderId})`)
        } else {
          setPipProtected(true)
          console.log('[MockMate] Screen protection confirmed on hints window', result.id)
        }
      }
    } catch (e) { console.warn('PiP failed:', e.message) }
  }

  const questionFeed = useMemo(() => transcript.filter(s => s.isQuestion).reverse(), [transcript])
  const latestQuestion = questionFeed[0]
  const latestQuestionId = latestQuestion?.questionId
  const latestHasAnswer = !!(latestQuestion?.hint && (latestQuestion.answer?.trim() || latestQuestion.hint.incomplete))
  // The companion snapshot must come from one question row only. Falling back to
  // the global `hint` here can pair a prior answer with a newly committed question
  // while microphone input is awaiting manual confirmation.
  const relayHint = latestQuestion?.hint || null
  const latestQuestionIsGenerating = hintLoading && latestQuestion?.questionId === activeQuestionIdRef.current
  phoneCompanionSnapshotRef.current = buildCompanionSnapshot({
    questionId: latestQuestion?.questionId,
    question: latestQuestion?.text,
    status: latestQuestionIsGenerating ? 'thinking'
      : relayHint?.failed || latestQuestion?.status === 'failed' ? 'failed'
        : (relayHint || latestQuestion?.answer ? 'ready' : 'waiting'),
    hint: relayHint,
    answer: latestQuestion?.answer,
  })

  useEffect(() => {
    const id = phoneCompanion?.id
    if (!id) return
    let active = true
    let stopped = false
    let delay = 2500
    let timer
    let controller
    const refresh = async () => {
      controller = new AbortController()
      try {
        const data = await companionRequest(`/companion/${encodeURIComponent(id)}`, {
          signal: controller.signal, timeoutMs: 8000,
        })
        if (!active) return
        if (data.status === 'expired') {
          stopped = true
          setPhoneCompanion(current => {
            if (current?.id !== id) return current
            const next = { ...current, code: '', status: 'expired' }
            phoneCompanionRef.current = next
            return next
          })
          return
        }
        setPhoneCompanion(current => {
          if (current?.id !== id) return current
          const next = { ...current, code: data.status === 'waiting' ? current.code : '', status: data.status, codeExpiresAt: data.codeExpiresAt || current.codeExpiresAt }
          phoneCompanionRef.current = next
          return next
        })
        setPhoneCompanionError('')
        delay = 2500
      } catch (cause) {
        if (!active || controller.signal.aborted) return
        if (cause?.status === 404) {
          stopped = true
          setPhoneCompanion(current => {
            if (current?.id !== id) return current
            const next = { ...current, code: '', status: 'ended' }
            phoneCompanionRef.current = next
            return next
          })
        } else {
          setPhoneCompanionError(cause instanceof Error ? cause.message : 'Could not refresh the phone pairing.')
          delay = 5000
        }
      } finally {
        if (active && !stopped) timer = setTimeout(refresh, delay)
      }
    }
    void refresh()
    return () => {
      active = false
      clearTimeout(timer)
      controller?.abort()
    }
  }, [phoneCompanion?.id])

  useEffect(() => {
    const id = phoneCompanion?.id
    if (!id || phoneCompanion.status !== 'paired') return
    let active = true
    let stopped = false
    let pending = false
    let delay = 400
    let timer
    let controller
    let lastSent = ''
    const publish = async () => {
      if (!active || pending) return
      const snapshot = phoneCompanionSnapshotRef.current
      const serialized = snapshot ? JSON.stringify(snapshot) : ''
      if (!serialized || serialized === lastSent) {
        timer = setTimeout(publish, delay)
        return
      }
      pending = true
      controller = new AbortController()
      try {
        await companionRequest(`/companion/${encodeURIComponent(id)}/snapshot`, {
          method: 'PUT', body: serialized, signal: controller.signal, timeoutMs: 9000,
        })
        lastSent = serialized
        delay = 400
        setPhoneCompanionError('')
      } catch (cause) {
        if (!active || controller.signal.aborted) return
        if (cause?.status === 404) {
          stopped = true
          setPhoneCompanion(current => {
            if (current?.id !== id) return current
            const next = { ...current, code: '', status: 'ended' }
            phoneCompanionRef.current = next
            return next
          })
        } else {
          setPhoneCompanionError(cause instanceof Error ? cause.message : 'Could not send the latest hint to the phone.')
          delay = Math.min(delay * 2, 5000)
        }
      } finally {
        pending = false
        if (active && !stopped) timer = setTimeout(publish, delay)
      }
    }
    void publish()
    return () => {
      active = false
      clearTimeout(timer)
      controller?.abort()
    }
  }, [phoneCompanion?.id, phoneCompanion?.status])

  async function createPhoneCompanion() {
    if (!canUsePhoneCompanion) {
      setPhoneCompanionError('Phone Companion requires Live in Managed mode and the same hosted MockMate account on both devices.')
      return
    }
    setPhoneCompanionBusy(true); setPhoneCompanionError('')
    try {
      const data = await companionRequest('/companion/pairings', {
        method: 'POST', body: '{}', timeoutMs: 10_000,
      })
      if (!data?.id || !data?.code) throw new Error('The server returned an incomplete pairing code. Retry.')
      const next = { id: String(data.id), code: String(data.code), codeExpiresAt: data.codeExpiresAt, expiresAt: data.expiresAt, status: 'waiting' }
      phoneCompanionRef.current = next
      setPhoneCompanion(next)
      setPhoneCompanionCopied(false)
    } catch (cause) {
      setPhoneCompanionError(cause instanceof Error ? cause.message : 'Could not create a phone pairing code.')
    } finally { setPhoneCompanionBusy(false) }
  }

  async function stopPhoneCompanion() {
    const current = phoneCompanionRef.current
    if (!current?.id || phoneCompanionBusy) return
    setPhoneCompanionBusy(true); setPhoneCompanionError('')
    try {
      await companionRequest(`/companion/${encodeURIComponent(current.id)}`, { method: 'DELETE', timeoutMs: 8000 })
      phoneCompanionRef.current = null
      setPhoneCompanion(null)
    } catch (cause) {
      if (cause?.status === 404) {
        phoneCompanionRef.current = null
        setPhoneCompanion(null)
      } else setPhoneCompanionError(cause instanceof Error ? cause.message : 'Could not stop phone sharing.')
    } finally { setPhoneCompanionBusy(false) }
  }

  async function copyPhoneCompanionCode() {
    const code = formatCompanionCode(phoneCompanion?.code)
    const copied = await copyText(code)
    setPhoneCompanionCopied(copied)
    if (!copied) setPhoneCompanionError('Could not copy the code. Select and copy it manually.')
  }

  const releaseProgrammaticScroll = useCallback(() => {
    clearTimeout(programmaticScrollTimerRef.current)
    programmaticScrollRef.current = false
  }, [])
  useEffect(() => releaseProgrammaticScroll, [releaseProgrammaticScroll])
  const scrollLatestIntoView = useCallback((target, animate = false) => {
    if (!target) return
    programmaticScrollRef.current = true
    clearTimeout(programmaticScrollTimerRef.current)
    const smooth = animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    target.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start', inline: 'nearest' })
    programmaticScrollTimerRef.current = setTimeout(releaseProgrammaticScroll, smooth ? 500 : 60)
  }, [releaseProgrammaticScroll])

  useEffect(() => {
    if (!latestQuestionId) return
    if (!followLatestRef.current) {
      setShowJumpLatest(true)
      return
    }
    const frame = requestAnimationFrame(() => {
      if (followLatestRef.current) scrollLatestIntoView(latestQuestionRef.current)
      else setShowJumpLatest(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [latestQuestionId, scrollLatestIntoView])

  // The question is shown before generation. When the answer bubble is created,
  // move that bubble into view once; otherwise compact overlays leave it below
  // the fold and make the user scroll during the interview.
  useEffect(() => {
    if (!latestQuestionId || !latestHasAnswer) return
    if (!followLatestRef.current) {
      setShowJumpLatest(true)
      return
    }
    const frame = requestAnimationFrame(() => {
      if (followLatestRef.current) scrollLatestIntoView(latestAnswerRef.current)
      else setShowJumpLatest(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [latestQuestionId, latestHasAnswer, scrollLatestIntoView])

  const jumpToLatest = useCallback(() => {
    followLatestRef.current = true
    setShowJumpLatest(false)
    scrollLatestIntoView(latestAnswerRef.current || latestQuestionRef.current, true)
  }, [scrollLatestIntoView])

  const copyFeedText = useCallback(async (key, value) => {
    const ok = await copyText(String(value || ''))
    if (!ok) {
      setError('Could not copy text — select it manually or retry')
      return
    }
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(current => current === key ? '' : current), 1400)
  }, [])

  // Pure planning shared by generateHint and the early answer start. `pending`
  // previews the history as it will be once the question commits, so a request
  // prepared during stabilization is byte-identical to the committed one.
  function planHintTurn(qText, { pending = false } = {}) {
    const history = interviewStateRef.current.getLlmHistory({
      limit: 12, includeLastAnswer: true, ...(pending ? { pendingInterviewerText: qText } : {}),
    })
    const prevClassification = lastClassificationRef.current
    const classification = classifyTurn({
      question: qText,
      profile: profileRef.current,
      conversationHistory: history.filter(t => t.role === 'interviewer' || t.role === 'candidate'),
      lastClassification: prevClassification,
      recentScreen: recentScreenRef.current,
    })
    const selectedScreen = selectScreenForTurn({
      question: qText,
      classification,
      recentScreen: recentScreenRef.current,
      codingScreen: codingScreenRef.current,
    })
    const relevance = evaluateScreenRelevance({ question: qText, classification, screen: selectedScreen })
    return { prevClassification, classification, selectedScreen, relevance }
  }

  function composeHintBody({ qText, history, prevClassification, classification, attachScreen, selectedScreen, ragContext }) {
    const frugal = budgetSaverRef.current
    return {
      question: qText,
      // Budget saver (long-session free-tier guard): fast strategy + concise
      // answers for the rest of the session. A pinned provider is untouched
      // (server honors pins over strategy); only length is trimmed.
      profile: frugal ? { ...profileRef.current, modelStrategy: 'fast' } : profileRef.current,
      conversationHistory: history,
      provider: providerRef.current, language: profileRef.current?.language || 'English',
      primaryOnly: Boolean(providerRef.current),
      extraContext: [extraContextRef.current, ragContext].filter(Boolean).join('\n\n') || undefined,
      mode: coachModeRef.current ? 'coach' : 'answer',
      style: frugal ? 'concise' : answerStyleRef.current, autoSkip: getAutoSkip(),
      lastClassification: prevClassification,
      classification, // one authority — server must not re-classify when present
      recentScreen: attachScreen ? selectedScreen : null,
    }
  }

  // Early answer start (system audio, BYOK only). Capture reports a complete
  // question that is only waiting for its silence window; prepare the exact request
  // generateHint would send and start it without showing anything. generateHint
  // claims it on commit if nothing changed; otherwise it is aborted.
  const earlyAnswerEnabled = () => {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem('mm-live-early-answer') === '0') return false
    } catch {}
    return !isManaged()   // never spend managed quota on a request that may be discarded
  }
  startSpeculativeHintRef.current = async (captured) => {
    const early = speculativeHintRef.current
    if (!early || !earlyAnswerEnabled() || !sessionActiveRef.current) return
    if (!liveSourceIdRef.current || liveSourceIdRef.current === 'microphone') return
    const text = String(captured?.text || '').trim()
    const key = normalizeCaptureText(text)
    if (!key || early.activeKey() === key) return
    const ticket = early.prepare(key)
    try {
      const plan = planHintTurn(text, { pending: true })
      let ragContext = ''
      if (shouldRetrieveDocs(plan.classification)) {
        // Share the retrieval generateHint will reuse so both bodies get identical context.
        let spec = ragSpec.current
        if (!(spec?.p && canReuseSpeculativeRag(spec.q, text) && matchesRetrievalSnapshot(spec.snapshot, liveRagOpts(null, interviewConfigRef.current)))) {
          startSpeculativeRag(text, { immediate: true })
          spec = ragSpec.current
        }
        if (!(spec?.p && canReuseSpeculativeRag(spec.q, text) && matchesRetrievalSnapshot(spec.snapshot, liveRagOpts(null, interviewConfigRef.current)))) { early.abandon(ticket, 'retrieval_unavailable'); return }
        ragContext = await spec.p.catch(() => '')
        if (!matchesRetrievalSnapshot(spec.snapshot, liveRagOpts(null, interviewConfigRef.current))) { early.abandon(ticket, 'retrieval_changed'); return }
      }
      // Re-read history after the await: an earlier answer may have completed meanwhile.
      const history = interviewStateRef.current.getLlmHistory({ limit: 12, includeLastAnswer: true, pendingInterviewerText: text })
      const body = composeHintBody({
        qText: text, history, prevClassification: plan.prevClassification, classification: plan.classification,
        attachScreen: plan.relevance.attach, selectedScreen: plan.selectedScreen, ragContext,
      })
      early.start(ticket, { key, bodyJson: JSON.stringify(body) })
    } catch {
      early.abandon(ticket, 'prepare_failed')
    }
  }

  function markHintContentCommitted(node, row) {
    const trace = liveHintTraceRef.current
    if (!node || !trace || !sessionActiveRef.current || activeQuestionIdRef.current !== row.questionId
      || trace.requestId !== row.hintStreamRequestId || trace.turnId !== row.questionId) return
    trace.markVisible()
  }

  // Hint generation — only after QUESTION_COMMITTED (or manual Answer this).
  async function generateHint(question, { force, manual = false, questionId: existingQuestionId, captureMs } = {}) {
    if (!question) return
    const sameQ = question === lastHintText.current
    if (!force && sameQ && hintInFlight.current) return
    if (!force && sameQ && !hintIncompleteRef.current) return
    if (force) hintIncompleteRef.current = false
    const preparationStarted = performance.now()

    const state = interviewStateRef.current
    const gm = genManagerRef.current

    // Classify AFTER durable capture (M2). Never classify unstable fragments here.
    const priorTurns = () => state.getLlmHistory({ limit: 12, includeLastAnswer: true })

    const prevClassification = lastClassificationRef.current
    let qRec = existingQuestionId ? state.getQuestion(existingQuestionId) : null
    if (!qRec || qRec.status === 'candidate' || qRec.status === 'stabilizing') {
      qRec = state.commitQuestion(question, null, {
        questionId: existingQuestionId || newQuestionId(),
        source: existingQuestionId ? 'stt_capture' : 'manual',
      })
    }

    // STATE B — question must be visible before thinking / generation.
    setTranscript(t => {
      if (t.some(s => s.questionId === qRec.id)) {
        return t.map(s => (s.questionId === qRec.id ? { ...s, text: qRec.text, status: 'committed' } : s))
      }
      return [...t, {
        text: qRec.text,
        questionId: qRec.id,
        ts: qRec.committedAt || Date.now(),
        isQuestion: true,
        answer: '',
        status: 'committed',
      }]
    })
    lastHintText.current = qRec.text
    setLiveCaptureText('')
    setCaptureStatus('committed')

    // Same pure planning the early answer start uses (history already includes qRec).
    const plan = planHintTurn(qRec.text)
    const classification = plan.classification
    state.attachClassification(qRec.id, classification)
    lastClassificationRef.current = classification

    const selectedScreen = plan.selectedScreen
    const relevance = plan.relevance
    const ctx = resolveContextSources({
      classification,
      screenRelevant: relevance.attach,
      hasPriorTopicDiscussion: !!classification.isFollowUp,
    })
    state.setContextDecision(qRec.id, {
      contextSources: ctx.allowed,
      screenRelevant: relevance.attach,
      screenReason: relevance.reason,
      screenContextId: selectedScreen?.screenContextId || null,
    })
    setScreenAttachHint(relevance.attach ? 'attached' : (recentScreenRef.current && !recentScreenRef.current.error ? 'irrelevant' : null))

    // Trust evaluateScreenRelevance (career types already neverAttach unless deictic).
    // Do not double-strip screen here — that deleted valid "this/code" evidence.
    const attachScreen = relevance.attach

    const prevType = prevClassification?.questionType === 'follow_up'
      ? prevClassification?.parentType
      : prevClassification?.questionType
    const topicSwitch = !classification.isFollowUp
      && ['behavioral', 'experience', 'intro', 'situational'].includes(classification.questionType)
      && ['system_design', 'dsa', 'coding', 'product_case'].includes(prevType)

    const questionId = qRec.id
    const qText = qRec.text
    const previousQuestionId = activeQuestionIdRef.current
    activeQuestionIdRef.current = questionId
    state.supersedeOpenQuestions?.(questionId, 'new_question')
    if (previousQuestionId && previousQuestionId !== questionId) {
      setTranscript(t => t.map(s => s.questionId === previousQuestionId && !s.answer
        ? { ...s, status: 'superseded' }
        : s))
    }

    if (activeGenerationRef.current?.canCommit?.()) {
      metricsRef.current?.markGenerationCancelled?.()
    }
    const gen = gm.start({
      questionId,
      reason: topicSwitch ? 'topic_switch' : 'new_question',
    })
    state.setQuestionGeneration?.(questionId, gen.generationId, { retry: Boolean(force && manual && existingQuestionId) })
    activeGenerationRef.current = gen
    liveHintTraceRef.current = null
    const accountScope = activeAccountScope()
    const isCurrent = () => sessionActiveRef.current && gen.canCommit()

    clearTimeout(lockTimerRef.current)
    clearTimeout(postMetaTimerRef.current)
    hintInFlight.current = true
    setManualQ('')
    pendingManualQ.current = null
    gen.markGenerating()

    let incomplete = false
    let gotToken = false
    let hintTrace = null
    let rawAnswer = '', answer = '', hintObj = null
    let parsedLength = 0
    let answerFrame = null
    let hasVisibleAnswer = false
    const markIncomplete = (answer, hintObj, reason) => {
      incomplete = true
      hintIncompleteRef.current = true
      metricsRef.current?.markIncomplete?.()
      if (!isCurrent()) return
      const text = (answer || '').trimEnd()
      const patched = text ? `${text}\n\n[incomplete — ${reason}]` : ''
      const h = { ...(hintObj || { confidence: 'general' }), fullAnswer: answer || '', incomplete: true }
      if (patched) upsert({ answer: patched, hint: h })
      else upsert({ hint: h })
      setHint(prev => (prev ? { ...prev, incomplete: true } : h))
      setError(`Hint timed out — tap Retry`)
      state.commitAnswer({
        questionId, generationId: gen.generationId, text: answer || '', hint: h, incomplete: true,
        validation: { status: 'incomplete', reason },
      })
    }

    // Hard backstop before the first token: the server may spend one attempt budget on
    // each configured provider before it finds a healthy fallback. Keep this deadline
    // above the default three-provider budget so the browser does not cancel failover.
    // Once text is streaming, a long answer is never cut off for being long: only a
    // stall (no new tokens for LIVE_HINT_STALL_TIMEOUT_MS) ends it.
    const onBackstop = reason => () => {
      if (!isCurrent()) return
      readBufferedAnswer()
      cancelAnswerFrame()
      hintInFlight.current = false
      hintTrace?.finish('hint_failed', { reason: 'timeout', partial: Boolean(lastAnswer.trim()) }, 'warn')
      setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
      if (gotToken || incomplete) markIncomplete(lastAnswer, lastHintObj, reason)
      else {
        hintIncompleteRef.current = true
        incomplete = true
        setError('Hint timed out — tap Retry')
        upsert({ hint: { confidence: 'general', fullAnswer: '', incomplete: true } })
        state.markQuestionFailed?.(questionId, 'timed_out')
      }
      try { gen.fail(gotToken ? 'stalled' : 'timed_out') } catch {}
    }
    let lockTimeout = setTimeout(onBackstop('timed out'), LIVE_HINT_OVERALL_TIMEOUT_MS)
    lockTimerRef.current = lockTimeout
    const armStallBackstop = () => {
      clearTimeout(lockTimeout)
      lockTimeout = setTimeout(onBackstop('answer stopped arriving'), LIVE_HINT_STALL_TIMEOUT_MS)
      lockTimerRef.current = lockTimeout
    }

    let lastAnswer = ''
    let lastHintObj = null

    if (isCurrent()) {
      setBuyTimePhrase(thinkingLabel(profileRef.current?.language))
      setHint(null)
      setStreaming(false)
      clearInterval(streamTimer.current)
      setHintLoading(true)
      setError(e => (e === 'Hint timed out — tap Retry' ? '' : e))
    }

    // Upsert the feed entry for this question by questionId (avoids same-text collisions).
    const upsert = patch => {
      if (!isCurrent()) return
      setTranscript(t => {
        const idx = t.findIndex(s => s.questionId === questionId || (!s.questionId && s.text === question && !s.answer))
        if (idx >= 0) {
          const next = t.slice()
          next[idx] = { ...next[idx], questionId, ...patch }
          return next
        }
        return [...t, { text: question, questionId, ts: Date.now(), isQuestion: true, answer: '', ...patch }]
      })
    }

    const clearTimers = () => {
      clearTimeout(lockTimeout)
      clearTimeout(postMetaTimerRef.current)
      cancelAnswerFrame()
    }

    const logTrace = (status) => {
      if (typeof localStorage === 'undefined' || localStorage.getItem('mm-debug-live') !== '1') return
      const trace = state.getDevTrace(questionId, { generationId: gen.generationId, status })

      console.info(formatInterviewDevTrace({
        ...trace,
        contextSources: ctx.allowed,
        generationStatus: status || gen.status,
      }))
    }

    const finalize = (answer, hintObj, hintStreamRequestId = null) => {
      if (!isCurrent()) return
      if (incomplete || hintIncompleteRef.current) return // never finalize over an incomplete upsert
      clearTimers()
      setStreaming(false); setHintLoading(false); hintInFlight.current = false
      setBuyTimePhrase('')
      hintIncompleteRef.current = false
      const formattedAnswer = ensureCodingCodeBlock(answer, hintObj?.questionType || classification.questionType)
      if (answer?.trim()) metricsRef.current?.markFirstToken?.(timing)
      if (formattedAnswer.includes('```') && !autoExpandedCodeRef.current.has(questionId)) {
        autoExpandedCodeRef.current.add(questionId)
        setExpandedAnswers(prev => new Set(prev).add(questionId))
      }
      const layers = glanceLayers(formattedAnswer, hintObj || {})
      const finalHint = {
        ...(hintObj || { confidence: 'general' }),
        opener: layers.opener,
        keyPoints: layers.keyPoints,
        fullAnswer: layers.fullAnswer || answer,
        sampleAnswer: layers.fullAnswer || answer,
        incomplete: false,
      }
      setHint(finalHint)
      if (hintObj?._routing || hintObj?.questionType) {
        lastClassificationRef.current = {
          questionType: hintObj._routing?.questionType || hintObj.questionType,
          parentType: hintObj._routing?.parentType,
          parentTopic: question,
          playbookKey: hintObj._routing?.playbook,
          question,
        }
      }
      // Authoritative answer commit — do NOT push AI text into interviewer/candidate convo.
      state.commitAnswer({
        questionId,
        generationId: gen.generationId,
        text: layers.fullAnswer || answer,
        hint: finalHint,
        validation: { status: 'ok' },
      })
      upsert({ isQuestion: true, answer: layers.fullAnswer || answer, hint: finalHint, hintStreamRequestId })
      gen.complete()
      logTrace('completed')
    }
    const resetSkip = () => {
      if (!isCurrent()) return
      clearTimers()
      setHintLoading(false); setStreaming(false); hintInFlight.current = false
      lastHintText.current = ''; setBuyTimePhrase(''); hintIncompleteRef.current = false
      state.markQuestionCancelled?.(questionId, 'skip')
      upsert({ status: 'failed', hint: { failed: true, incomplete: true }, answer: '' })
      setError('No answer: the model skipped this question. Use Answer this or retry to request an answer explicitly.')
      gen.complete()
    }

    const armPostMetaWatchdog = () => {
      clearTimeout(postMetaTimerRef.current)
      postMetaTimerRef.current = setTimeout(() => {
        if (!isCurrent() || gotToken) return
        hintInFlight.current = false
        setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
        markIncomplete('', lastHintObj, 'no tokens after meta')
        hintTrace?.finish('hint_failed', { reason: 'timeout', partial: false }, 'warn')
        try { gen.fail('no_tokens_after_meta') } catch {}
      }, 8000)
    }

    if (typeof localStorage !== 'undefined' && localStorage.getItem('mm-debug-screen') === '1') {

      console.info('[MockMate screen]', formatScreenDebugTrace({
        capture: recentScreenRef.current,
        classification,
        relevance,
        playbook: classification.playbookKey,
        attached: relevance.attach,
      }))
    }
    logTrace('generating')

    let ragContext = ''
    const retrievalStarted = performance.now()
    cancelSpeculativeRag({ keepComplete: true })
    if (shouldRetrieveDocs(classification)) {
      const spec = ragSpec.current
      const opts = liveRagOpts(classification, interviewConfigRef.current, 600)
      if (spec?.p && canReuseSpeculativeRag(spec.q, question) && matchesRetrievalSnapshot(spec.snapshot, opts)) {
        ragContext = await spec.p.catch(() => '')
        if (!isCurrent()) return
        if (!matchesRetrievalSnapshot(spec.snapshot, liveRagOpts(classification, interviewConfigRef.current))) {
          ragContext = await retrieveContext(question, liveRagOpts(classification, interviewConfigRef.current)).catch(() => '')
        }
      } else {
        try { spec?.ac?.abort() } catch {}
        ragContext = await retrieveContext(question, opts).catch(() => '')
      }
    }
    ragSpec.current = { q: '', p: null, ac: null, timer: null }
    if (!isCurrent()) return
    const hintBody = () => ({ ...composeHintBody({
      qText, history: priorTurns(), prevClassification, classification,
      attachScreen, selectedScreen, ragContext,
    }), ...(manual ? { autoSkip: false } : {}) })

    const timing = metricsRef.current?.startHint?.({
      captureMs,
      preparationMs: Math.round(retrievalStarted - preparationStarted),
      retrievalMs: Math.round(performance.now() - retrievalStarted),
    })
    function readBufferedAnswer() {
      if (rawAnswer.length === parsedLength) return
      parsedLength = rawAnswer.length
      const cleaned = stripHintMeta(rawAnswer)
      if (Object.keys(cleaned.meta).length) {
        hintObj = {
          ...(hintObj || { confidence: 'general' }),
          confidence: cleaned.meta.confidence === 'resume' ? 'resume' : (hintObj?.confidence || 'general'),
          questionType: cleaned.meta.type || hintObj?.questionType,
          pattern: cleaned.meta.pattern ?? hintObj?.pattern ?? null,
          complexity: cleaned.meta.complexity ?? hintObj?.complexity ?? null,
          watchOut: cleaned.meta.watch || cleaned.meta.watchOut || hintObj?.watchOut || null,
        }
        lastHintObj = hintObj
      }
      answer = cleaned.pending ? '' : cleaned.prose
      lastAnswer = ensureCodingCodeBlock(answer, hintObj?.questionType || classification.questionType)
    }
    function cancelAnswerFrame() {
      if (answerFrame !== null) cancelAnimationFrame(answerFrame)
      answerFrame = null
    }
    function publishBufferedAnswer() {
      answerFrame = null
      if (!isCurrent()) return
      readBufferedAnswer()
      if (!answer.trim()) return
      if (!hasVisibleAnswer) {
        hasVisibleAnswer = true
        metricsRef.current?.markFirstToken?.(timing)
        setHintLoading(false)
        setStreaming(true)
      }
      if (lastAnswer.includes('```') && !autoExpandedCodeRef.current.has(questionId)) {
        autoExpandedCodeRef.current.add(questionId)
        setExpandedAnswers(prev => new Set(prev).add(questionId))
      }
      const layers = glanceLayers(lastAnswer, hintObj || {})
      const liveHint = {
        ...(hintObj || { confidence: 'general' }), opener: layers.opener, keyPoints: layers.keyPoints,
        fullAnswer: layers.fullAnswer || lastAnswer, watchOut: layers.watchOut || hintObj?.watchOut || null,
      }
      upsert({ answer: layers.fullAnswer || lastAnswer, hint: liveHint, hintStreamRequestId: requestId })
      setHint(liveHint)
    }
    // Adopt the early request only if it was prepared for exactly this request body;
    // otherwise claim() aborts it and the normal request below is sent.
    const requestBody = hintBody()
    const early = speculativeHintRef.current?.claim({
      key: normalizeCaptureText(qText), bodyJson: JSON.stringify(requestBody),
    }) || null
    if (early) gen.signal?.addEventListener?.('abort', early.abort, { once: true })
    let earlyResponse = early?.response || null
    const requestId = early?.requestId || createDiagnosticRequestId('hint')
    const startedAt = early?.startedAt ?? performance.now()
    hintTrace = createRendererExecutionTrace('live', {
      requestId, sessionId: sessionIdRef.current, turnId: questionId, transport: 'sse',
    }, { signal: gen.signal, cancellationEvent: 'hint_cancelled', accountScope })
    let visible = false
    liveHintTraceRef.current = {
      requestId, turnId: questionId,
      markVisible: () => {
        if (visible || accountScope !== activeAccountScope() || gen.status === 'cancelled' || gen.status === 'stale') return
        visible = true
        hintTrace.emit('hint_first_visible', { durationMs: Math.round(performance.now() - startedAt) })
      },
    }
    const controller = createLiveSessionController({
      isCurrent,
      requestId,
      getSignal: () => gen.signal,
      getHintBody: () => requestBody,
      getPrefetchedResponse: () => { const response = earlyResponse; earlyResponse = null; return response },
      onMarkFallback: status => {
        hintTrace.finish('hint_failed', { status, reason: 'stream_unavailable', partial: false }, 'warn')
        metricsRef.current?.markFallback?.()
      },
      onSkip: () => { metricsRef.current?.markSkip?.(); resetSkip() },
      onFallbackHint: h => {
        gotToken = true
        finalize(h.fullAnswer || h.sampleAnswer || '', h)
      },
      onStreamEvent: async ({ event: ev, data }) => {
        if (ev === 'meta') {
          hintObj = {
            confidence: data?.confidence === 'resume' ? 'resume' : 'general',
            questionType: data?.type, pattern: data?.pattern || null,
            complexity: data?.complexity || null, watchOut: data?.watch || null,
            _searchSources: data?.searchSources,
            _routing: data?._routing || null,
            fullAnswer: '', sampleAnswer: ''
          }
          lastHintObj = hintObj
          if (data?._routing) {
            lastClassificationRef.current = {
              ...classification,
              playbookKey: data._routing.playbook || classification.playbookKey,
              parentTopic: classification.parentTopic || qText,
              question: qText,
            }
          }
          if (isCurrent()) {
            setHint(hintObj); setHintLoading(false); setStreaming(true)
            upsert({ isQuestion: true, answer: '', hint: hintObj, hintStreamRequestId: null })
            armPostMetaWatchdog()
          }
        } else if (ev === 'token') {
          gotToken = true
          armStallBackstop()
          clearTimeout(postMetaTimerRef.current)
          rawAnswer += typeof data === 'string' ? data : ''
          if (!hasVisibleAnswer) publishBufferedAnswer()
          else if (answerFrame === null) answerFrame = requestAnimationFrame(publishBufferedAnswer)
        } else if (ev === 'usage') {
          const u = data || {}
          setUsage(s => ({ tokens: s.tokens + (u.input || 0) + (u.output || 0), cost: s.cost + estimateCost(u.model, u.input || 0, u.output || 0) }))
          sessionAnswersRef.current += 1
          sessionTokensRef.current += (u.input || 0) + (u.output || 0)
          if (Number.isFinite(u.quotaRemainingRequests) || Number.isFinite(u.quotaRemainingTokens)) {
            setQuotaHeadroom({
              requests: Number.isFinite(u.quotaRemainingRequests) ? u.quotaRemainingRequests : null,
              tokens: Number.isFinite(u.quotaRemainingTokens) ? u.quotaRemainingTokens : null,
            })
          }
          if (!budgetSaverRef.current && budgetSaverEngaged({ tokens: sessionTokensRef.current, answers: sessionAnswersRef.current, quotaRemainingTokens: u.quotaRemainingTokens ?? null, quotaRemainingRequests: u.quotaRemainingRequests ?? null })) {
            budgetSaverRef.current = true
            setBudgetSaver(true)
          }
        } else if (ev === 'provider') {
          metricsRef.current?.markProviderEvent?.(data || {})
          if (data?.type === 'started') upsert({ providerUsed:{ provider:String(data.provider || '').slice(0,120),model:String(data.model || '').slice(0,160),fallback:Number(data.attemptIndex)>0 } })
        } else if (ev === 'skip') {
          hintTrace.finish('hint_skipped', { reason: 'skipped' })
          metricsRef.current?.markSkip?.()
          resetSkip()
          return 'stop'
        } else if (ev === 'error') {
          readBufferedAnswer()
          hintTrace.finish('hint_failed', { ...executionErrorFields(data), reason: 'stream_error', partial: Boolean(answer.trim()) }, 'warn')
          if (answer.trim()) {
            incomplete = true
            hintIncompleteRef.current = true
            metricsRef.current?.markIncomplete?.()
            const message = data?.error
              ? formatLiveError(data)
              : 'The answer stream failed after partial output; the partial answer was kept and not retried automatically.'
            if (isCurrent()) {
              clearTimers()
              hintInFlight.current = false
              setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
              metricsRef.current?.markError?.(message)
              setError(message)
              const layers = glanceLayers(answer, hintObj || {})
              upsert({
                answer: answer.trimEnd() + '\n\n[incomplete — connection/provider error]',
                hint: { ...(hintObj || { confidence: 'general' }), opener: layers.opener, keyPoints: layers.keyPoints, fullAnswer: answer, incomplete: true },
              })
              setHint(h => h ? { ...h, incomplete: true } : { confidence: 'general', incomplete: true })
              gen.fail('sse_error')
            }
          } else if (isCurrent()) {
            // The stream failed before producing a token: expose a retryable
            // error instead of leaving the loading spinner on indefinitely.
            clearTimers()
            hintInFlight.current = false
            hintIncompleteRef.current = true
            setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
            const message = data?.error ? formatLiveError(data) : 'The answer stream ended before a response arrived.'
            metricsRef.current?.markError?.(message)
            setError(message)
            state.markQuestionFailed?.(questionId, message)
            upsert({
              answer: 'Answer unavailable — tap Retry',
              hint: { confidence: 'general', fullAnswer: '', incomplete: true, failed: true },
            })
            gen.fail('sse_error')
          }
          return 'stop'
        }
      },
    })
    try {
      const mode = await controller.generateViaTransport()

      if (!isCurrent()) { hintTrace.finish('hint_cancelled', { reason: 'superseded' }); return }
      // streamLiveHint returns a result object, not a string. Never finalize a
      // skipped, aborted or failed generation (or trigger a duplicate fallback).
      if (['aborted', 'fallback', 'stopped', 'incomplete'].includes(mode?.mode)) return
      if (incomplete || hintIncompleteRef.current) {
        hintInFlight.current = false
        if (isCurrent()) {
          setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
        }
        clearTimers()
        return
      }
      readBufferedAnswer()
      if (!answer.trim()) throw Object.assign(new Error('The model returned no visible answer. Please retry.'), { code: 'empty_output' })
      finalize(answer, hintObj, requestId)
      hintTrace.finish('hint_completed')
    } catch (e) {
      if (e.name === 'AbortError') {
        hintTrace.finish('hint_cancelled', { reason: 'aborted' })
        if (!isCurrent()) return
        if (incomplete) {
          hintInFlight.current = false
          setHintLoading(false); setStreaming(false); setBuyTimePhrase('')
        }
        return
      }
      if (!isCurrent()) { hintTrace.finish('hint_cancelled', { reason: 'superseded' }); return }
      readBufferedAnswer()
      const errorFields = executionErrorFields(e)
      const reason = errorFields.status ? 'http_error' : errorFields.code === 'empty_output' ? 'empty_output' : 'network_error'
      hintTrace.finish('hint_failed', { ...errorFields, reason, partial: Boolean(answer.trim()) }, 'warn')
      // The transport already handles the explicit 404/405/501 compatibility
      // fallback. Retrying after 401/402/429/5xx or a mid-stream failure can
      // start a second paid LLM generation and overwrite a partial answer.
      clearTimers()
      setHintLoading(false); setStreaming(false)
      hintInFlight.current = false
      hintIncompleteRef.current = true
      setBuyTimePhrase('')
      const message = formatLiveError(e) || 'Unable to complete the Live answer.'
      metricsRef.current?.markError?.(message)
      setError(message)
      state.markQuestionFailed?.(questionId, message)
      if (answer.trim()) {
        const layers = glanceLayers(answer, hintObj || {})
        upsert({
          answer: answer.trimEnd() + '\n\n[incomplete — connection/provider error]',
          hint: { ...(hintObj || { confidence: 'general' }), opener: layers.opener, keyPoints: layers.keyPoints, fullAnswer: answer, incomplete: true, failed: true },
        })
      } else {
        upsert({
          answer: 'Answer unavailable — tap Retry',
          hint: { confidence: 'general', fullAnswer: '', incomplete: true, failed: true },
        })
      }
      gen.fail(message)
      logTrace('failed')
    } finally { cancelAnswerFrame() }
  }

  // Durable commit handler — question visible before any generation.
  handleCommittedRef.current = (captured) => {
    if (!sessionActiveRef.current || !captured?.text) return
    // Turn-1 opener fix: once the first question commits, the Finalize-on-pause
    // heuristic has served its purpose — hand utterance timing back to Deepgram's
    // own endpointing for the rest of the session.
    if (!finalizeOffOnceRef.current) {
      finalizeOffOnceRef.current = true
      try { audio.setFinalizeOnPause?.(false) } catch {}
    }
    const state = interviewStateRef.current
    const q = state.commitQuestion(captured.text, null, {
      questionId: captured.id || newQuestionId(),
      rawTranscript: captured.rawTranscript,
      speaker: captured.speaker || 'interviewer',
      confidence: captured.confidence,
      source: 'stt_capture',
    })
    metricsRef.current?.markQuestionCapture?.({
      captureLatencyMs: captured.captureLatencyMs,
      revisions: captured.revisionCount,
      reason: captured.commitReason,
    })
    setTranscript(t => {
      if (t.some(s => s.questionId === q.id)) {
        return t.map(s => (s.questionId === q.id ? { ...s, text: q.text, status: 'committed' } : s))
      }
      return [...t, {
        text: q.text,
        questionId: q.id,
        ts: q.committedAt || Date.now(),
        isQuestion: true,
        answer: '',
        status: 'committed',
      }]
    })
    liveCaptureTextRef.current = ''
    setLiveCaptureText('')
    setCaptureStatus('committed')
    lastHintText.current = q.text

    const isMic = liveSourceIdRef.current === 'microphone'
    if (isMic && !(diarizationLockedRef.current && !degradedRef.current)) {
      // Pre-warm RAG once while waiting for manual confirmation
      startSpeculativeRag(q.text, { immediate: true })
      pendingManualQ.current = { text: q.text, questionId: q.id }
      manualQRef.current = q.text
      setManualQ(q.text)
      return
    }
    pendingManualQ.current = null
    manualQRef.current = ''
    setManualQ('')
    generateHint(q.text, { force: true, questionId: q.id, captureMs: captured.captureLatencyMs })
  }
  generateHintRef.current = generateHint

  // A clear interviewer correction invalidates the answer currently being generated.
  // Keep the old card as an explicit superseded record instead of a mysterious blank.
  handleRevisionRef.current = () => {
    if (liveSourceIdRef.current === 'microphone' && !(diarizationLockedRef.current && !degradedRef.current)) return
    const activeId = activeQuestionIdRef.current
    if (activeGenerationRef.current?.canCommit?.()) {
      activeGenerationRef.current.cancel?.('interviewer_revision')
      metricsRef.current?.markGenerationCancelled?.()
    }
    if (activeId) {
      interviewStateRef.current?.markQuestionSuperseded?.(activeId, 'interviewer_revision')
      setTranscript(t => t.map(s => s.questionId === activeId && !s.answer
        ? { ...s, status: 'superseded' }
        : s))
    }
    hintInFlight.current = false
    setHintLoading(false)
    setStreaming(false)
    setBuyTimePhrase('')
    activeQuestionIdRef.current = null
  }


  // "Write it as code" / "be brief" modifies the active question rather than
  // becoming a second card. Regenerate the same card with the explicit contract.
  handleRefinementRef.current = ({ text }) => {
    if (liveSourceIdRef.current === 'microphone' && !(diarizationLockedRef.current && !degradedRef.current)) return
    const activeId = activeQuestionIdRef.current || interviewStateRef.current?.getCurrentQuestionId?.()
    const current = activeId ? interviewStateRef.current?.getQuestion?.(activeId) : null
    if (!current?.text || !text) return
    const revised = `${current.text}\nInterviewer instruction: ${text}`
    interviewStateRef.current?.commitQuestion?.(revised, current.classification, {
      questionId: activeId,
      source: 'stt_refinement',
      spokenRefinement: text,
    })
    setTranscript(t => t.map(s => s.questionId === activeId
      ? { ...s, text: revised, answer: '', hint: null, status: 'committed' }
      : s))
    generateHint(revised, { force: true, questionId: activeId })
  }

  const onEarlyQuestion = useCallback((text, meta) => {
    if (!sessionActiveRef.current) return
    if (liveSourceIdRef.current === 'microphone' && !(diarizationLockedRef.current && !degradedRef.current)) return // Wait for the microphone speaker heuristic to lock.
    const trimmed = String(text || '').trim()
    if (!trimmed) return
    if (meta?.isCandidate) {
      captureRef.current?.ingest?.({
        text: trimmed,
        isFinal: false,
        meta: { isCandidate: true, speakerRole: 'candidate', speaker: meta?.speaker },
      })
      return
    }
    const isSysAudio = Boolean(liveSourceIdRef.current && liveSourceIdRef.current !== 'microphone')
    captureRef.current?.ingest?.({
      text: trimmed,
      isFinal: false,
      meta: {
        isCandidate: false,
        speaker: meta?.speaker,
        speakerRole: isSysAudio ? 'interviewer' : (meta?.speakerRole || 'unknown'),
        diarizationLocked: isSysAudio || diarizationLockedRef.current,
      },
    })
    if (!hintInFlight.current && trimmed.split(/\s+/).length >= 4) {
      setBuyTimePhrase(thinkingLabel(profileRef.current?.language))
    }
  }, [])

  const lastSystemFinalRef = useRef({ text: '', at: 0 })
  const onFinal = useCallback((text, meta) => {
    if (!sessionActiveRef.current) return
    const trimmed = String(text || '').trim()
    if (!trimmed) return
    metricsRef.current?.markSttFinal?.({
      confidence: meta?.confidence,
      degraded: !!meta?.degraded,
      // System playback is interviewer-only; its forced 'locked' identity is
      // not evidence that the microphone can distinguish candidate speech.
      diarizationLocked: liveSourceIdRef.current === 'microphone' && !!meta?.diarizationLocked && !meta?.degraded,
    })

    // Candidate speech: record, never commit as question.
    if (meta?.isCandidate) {
      // A real candidate's response may contain a rhetorical question.
      // Trust speaker attribution rather than discarding question-shaped
      // candidate speech, and never treat it as an interviewer prompt.
      if (trimmed.split(/\s+/).length >= 2) {
        const captured = interviewStateRef.current?.recordCandidate?.(trimmed)
        if (captured) setCandidateSpeechTurns(n => n + 1)
      }
      captureRef.current?.ingest?.({
        text: trimmed,
        isFinal: true,
        meta: { isCandidate: true, speakerRole: 'candidate', speaker: meta?.speaker },
      })
      return
    }

    const isSysAudio = Boolean(liveSourceIdRef.current && liveSourceIdRef.current !== 'microphone')
    if (isSysAudio) lastSystemFinalRef.current = { text: trimmed, at: Date.now() }
    const trustedMic = meta?.diarizationLocked && !meta?.degraded && meta?.speakerRole === 'interviewer'
    if (!isSysAudio && !trustedMic) {
      // Uncertain microphone speakers still need explicit confirmation.
      pendingManualQ.current = { text: trimmed, questionId: newQuestionId() }
      manualQRef.current = trimmed
      setManualQ(trimmed)
      return
    }
    captureRef.current?.ingest?.({
      text: trimmed,
      isFinal: true,
      confidence: meta?.confidence,
      meta: {
        isCandidate: false,
        speaker: meta?.speaker,
        speakerRole: isSysAudio ? 'interviewer' : (meta?.speakerRole || 'unknown'),
        diarizationLocked: isSysAudio || diarizationLockedRef.current,
        degraded: degradedRef.current,
      },
    })
  }, [])

  const [liveSourceId, setLiveSourceId] = useState(sourceId)
  const audio = useSystemAudio(onFinal, reason => { metricsRef.current?.markError?.(reason); setError(`Transcription stopped: ${reason}`) }, onEarlyQuestion, () => metricsRef.current?.markSttReconnect?.())
  // In System Audio mode the interviewer's audio is never a reliable record
  // of the candidate's response. Capture the microphone as a second channel
  // only after an explicit user action; voice data goes to Deepgram.
  const candidateMicGateRef = useRef(null)
  if (!candidateMicGateRef.current) candidateMicGateRef.current = createCandidateMicGate()
  const onCandidateMicFinal = useCallback((spoken) => {
    const text = candidateMicGateRef.current({ spoken, text: spoken,
      sourceId: liveSourceIdRef.current, sessionActive: sessionActiveRef.current,
      systemFinal: lastSystemFinalRef.current })
    if (!text) return
    const captured = interviewStateRef.current?.recordCandidate?.(text)
    if (captured) {
      setCandidateSpeechTurns(n => n + 1)
      diagnostic('stt', 'candidate_microphone_final', { wordCount: text.split(/\s+/).length, source: 'dual_channel' })
    }
  }, [])
  const candidateAudio = useDeepgram(onCandidateMicFinal, (reason) => {
    setCandidateMicError('Candidate microphone stopped: ' + String(reason || 'unknown error'))
    setCandidateMicEnabled(false)
  }, STT_LANG[profile?.language] || 'en-US')
  async function toggleCandidateMic() {
    if (!sessionActiveRef.current) return
    if (candidateMicEnabled) {
      candidateAudio.stop()
      setCandidateMicEnabled(false)
      setCandidateMicError('')
      return
    }
    if (liveSourceIdRef.current === 'microphone') {
      setCandidateMicError('Switch interviewer capture to System Audio before enabling the separate candidate microphone.')
      return
    }
    setCandidateMicError('')
    // Set intent before awaiting permission/token so a synchronous onFail callback
    // cannot be overwritten by a stale success flag after start() resolves.
    setCandidateMicEnabled(true)
    try {
      await candidateAudio.start()
      // Real transport readiness comes from candidateAudio.active, not this intent flag.
    } catch (error) {
      candidateAudio.stop()
      setCandidateMicEnabled(false)
      setCandidateMicError('Cannot start candidate microphone: ' + String(error?.message || error))
    }
  }

  useEffect(() => { liveSourceIdRef.current = liveSourceId }, [liveSourceId])
  useEffect(() => {
    diarizationLockedRef.current = !!audio.diarizationLocked
    degradedRef.current = !!audio.degraded
  }, [audio.diarizationLocked, audio.degraded])

  // Microphone speaker identities are inferred, not authenticated. Never flush
  // a pending question automatically when that heuristic changes.

  function audioOpts() {
    return {
      keyterms: resumeKeyterms(profileRef.current),
      language: STT_LANG[profileRef.current?.language] || 'en-US',
      turnDetection: profileRef.current?.turnDetection || 'balanced',
    }
  }

  function retryTranscription() {
    if (!sessionActiveRef.current || switchingAudioRef.current) return
    setError('')
    // Session-level state stays authoritative: do NOT reset finalizeOffOnceRef here —
    // a mid-session STT retry must not re-arm the Turn-1 Finalize heuristic.
    // Re-assert the current state defensively once the socket is back up.
    audio.restart(liveSourceId, audioOpts())
      .then(() => {
        if (sessionActiveRef.current) audio.setFinalizeOnPause(!finalizeOffOnceRef.current)
      })
      .catch(e => {
        if (sessionActiveRef.current) setError(`Could not restart transcription: ${e.message || e}`)
      })
  }

  async function switchAudioSource() {
    if (!sessionActiveRef.current || switchingAudioRef.current) return
    const isLinux = window.electronAPI?.platform === 'linux'
    const next = liveSourceId === 'microphone' ? 'system' : 'microphone'
    if (next === 'system' && isLinux) {
      setError('System Audio is not available on Linux — staying on Microphone')
      return
    }
    switchingAudioRef.current = true
    setSwitchingAudio(true)
    try {
      let id = next
      if (next === 'system') {
        const sources = await window.electronAPI?.getAudioSources?.() || []
        if (!sessionActiveRef.current) return
        id = sources.find(source => /screen|entire|display/i.test(source.name))?.id
        if (!id || id === 'microphone') {
          setError('System Audio not available — staying on Microphone')
          return
        }
      }
      setError('')
      setLiveSourceId(id)
      if (id === 'microphone') {
        candidateAudio.stop()
        setCandidateMicEnabled(false)
        setCandidateMicError('')
      }
      await audio.restart(id, audioOpts())
      // Source switching is still the SAME Live session — keep the Turn-1 Finalize
      // decision authoritative (disabled once the first question committed).
      if (sessionActiveRef.current) audio.setFinalizeOnPause(!finalizeOffOnceRef.current)
    } catch (e) {
      if (sessionActiveRef.current) setError(`Could not switch audio: ${e.message || e}`)
    } finally {
      switchingAudioRef.current = false
      if (sessionActiveRef.current) setSwitchingAudio(false)
    }
  }

  // Sync all state to the PiP window whenever anything changes. Declared AFTER
  // `audio` so audio.active is in scope and can be a real dependency — otherwise
  // the PiP "Listening / Not capturing" indicator goes stale on reconnect/stop.
  useEffect(() => {
    if (!pipWindow || pipWindow.closed) return
    bcRef.current?.postMessage({
      type: 'update',
      transcript, hint, hintLoading, buyTimePhrase,
      lastQ: lastHintText.current,
      active: audio.active,
      streaming,
    })
  }, [transcript, hint, hintLoading, buyTimePhrase, pipWindow, audio.active, streaming])

  useEffect(() => {
    finalizeOffOnceRef.current = false
    audio.start(liveSourceId, audioOpts())
    warmDocs(interviewConfigRef.current?.selectedDocumentIds, { kitId: interviewConfigRef.current?.kitId || kitId })   // pre-embed selected docs only
    metricsRef.current = createSessionMetrics('live', { runId: sessionIdRef.current })
    if (initialPip && !initialPip.closed) {
      initialPip.addEventListener('pagehide', () => {
        setPipWindow(null)
        onPipActive?.(false)
      })
      // The PiP was created in the Setup screen before LiveOverlay mounted. The
      // browser-window-created listener in main.cjs already applied protection, but
      // we confirm here and surface a warning if it somehow was not applied.
      if (window.electronAPI?.excludeFromCapture) {
        setTimeout(async () => {
          const result = await window.electronAPI.excludeFromCapture()
          const pipConfirmed = Boolean(result?.ok) && result.senderId != null && result.id !== result.senderId
          if (!result?.ok || !pipConfirmed) {
            setPipProtected(false)
            console.warn('[MockMate] Screen protection not confirmed for pre-opened PiP:', result?.error || `protected window ${result?.id} is the opener (${result?.senderId})`)
          } else {
            setPipProtected(true)
            console.log('[MockMate] Screen protection confirmed on hints window', result.id)
          }
        }, 100)
      }
    }
    const offCmd = window.electronAPI?.onOverlayCommand?.(cmd => {
      if (!cmd || typeof cmd !== 'object') return
      if (cmd.type === 'teleprompter') {
        setTeleprompter(!!cmd.active)
        trackProductEvent('teleprompter_toggle', { teleprompter: !!cmd.active, source: 'hotkey' })
      } else if (cmd.type === 'scroll-up') {
        followLatestRef.current = false
        feedRef.current?.scrollBy?.({ top: -140, behavior: 'smooth' })
      } else if (cmd.type === 'scroll-down') {
        feedRef.current?.scrollBy?.({ top: 140, behavior: 'smooth' })
      } else if (cmd.type === 'answer-now') {
        trackProductEvent('alt_r_answer_now')
        const candidateNow = resolveAnswerNowCandidate({
          liveCaptureText: liveCaptureTextRef.current,
          manualQ: manualQRef.current,
          pendingManualText: pendingManualQ.current?.text,
          lastHintText: lastHintText.current,
        })
        if (candidateNow) generateHintRef.current?.(candidateNow, { force: true, manual: true })
      }
    })
    return () => { try { offCmd?.() } catch {} }
  }, [])

  const [ending, setEnding] = useState(false)
  const evaluationRef = useRef(null)
  useEffect(() => () => evaluationRef.current?.controller.abort(), [])
  async function leaveEvaluation() {
    const pending = evaluationRef.current
    if (!pending) return
    // A close click while scoring was the primary cause of aborted evaluations
    // in the real diagnostics. Make loss of this scoring attempt explicit.
    if (!window.confirm('Cancel scoring? Your transcript is already saved. You can retry scoring later from Sessions, but this AI request will stop.')) return
    if (evaluationRef.current !== pending) return
    evaluationRef.current = null
    pending.controller.abort()
    await onEnd({ runId: sessionIdRef.current, conversation: pending.conversation, report: null, evaluationStatus: 'cancelled' })
  }

  async function endSession() {
    if (!sessionActiveRef.current) return
    const localRecorder = localRecordingControlRef.current
    if (localRecorder?.isRecording?.()) {
      const stopped = await localRecorder.stop()
      if (!stopped?.ok) return
    }
    try { metricsRef.current?.end({ tokens: usage.tokens, cost: usage.cost }) } catch {}
    metricsRef.current = null
    sessionActiveRef.current = false
    const companionId = phoneCompanionRef.current?.id
    phoneCompanionRef.current = null
    if (companionId) void companionRequest(`/companion/${encodeURIComponent(companionId)}`, { method: 'DELETE', timeoutMs: 8000 }).catch(() => {})
    setPhoneCompanion(null)
    // The full conversation below becomes authoritative at End.
    closeCaptureJournalRef.current?.()
    setSwitchingAudio(false)
    onSessionEnd?.(sessionIdRef.current)
    speculativeHintRef.current?.cancel('session_ended')
    try { genManagerRef.current?.cancelCurrent?.('end_session') } catch {}

    audio.stop(); candidateAudio.stop(); stopSpeaking()
    clearTimeout(postMetaTimerRef.current)
    // The REAL conversation: interviewer questions + what YOU actually said (diarized),
    // NOT the AI's suggested answers. Merge consecutive same-speaker segments into clean turns.
    const conversation = mergeTurns(
      (interviewStateRef.current?.getSnapshot?.()?.speechTurns || [])
        .filter(t => t.role === 'interviewer' || t.role === 'candidate')
        .map(t => ({ role: t.role, text: t.text, ts: t.ts, questionId: t.questionId })),
    )
    if (conversation.length === 0) {
      await onCaptured?.({ runId: sessionIdRef.current, conversation, evaluationStatus: 'not_applicable' })
      await onEnd({ runId: sessionIdRef.current, conversation, report: null, evaluationStatus: 'not_applicable' }); return
    }

    const hasCandidate = conversation.some(t => t.role === 'candidate')
    // Commit captured material before starting any evaluator request.
    const captureCommit = await onCaptured?.({ runId: sessionIdRef.current, conversation, evaluationStatus: hasCandidate ? 'pending' : 'not_applicable' })
    if (!captureCommit?.stored) {
      await onEnd({ runId: sessionIdRef.current, conversation, evaluationStatus: 'failed', report: { overallScore: null, summary: 'Evaluation was not requested because transcript preservation failed.', dimensions: [], strengths: [], improvements: [] } })
      return
    }
    if (!hasCandidate) {
      // Pair interviewer turns with overlay AI hints so notes can show "hints below".
      const withHints = []
      for (const turn of conversation) {
        withHints.push(turn)
        if (turn.role === 'interviewer') {
          const match = transcript.find(s => s.isQuestion && s.text === turn.text && (s.answer || s.hint?.fullAnswer))
          const hintText = (match?.answer || match?.hint?.fullAnswer || '').trim()
          if (hintText) withHints.push({ role: 'hint', text: hintText, ts: turn.ts })
        }
      }
      await onEnd({
        runId: sessionIdRef.current, evaluationStatus: 'not_applicable',
        conversation: withHints.length ? withHints : conversation,
        report: {
          summary: 'No candidate answers were captured. System Audio records interviewer playback, not your microphone; microphone mode also requires a reliable candidate-speaker attribution. These are interviewer notes and AI hints, not a scored interview.',
          overallScore: null,
          dimensions: [],
          strengths: [],
          improvements: ['For a real score, select Microphone and verify MockMate recognizes your speech as candidate answers before ending the session. System Audio alone cannot score your answers.'],
        },
      })
      return
    }

    const pendingEvaluation = { controller: new AbortController(), conversation }
    evaluationRef.current = pendingEvaluation
    setEnding(true)
    try {
      const res = await apiFetch('/api/evaluate', {
        timeoutMs: 45000, signal: pendingEvaluation.controller.signal,
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: { runId: sessionIdRef.current, domainLabel: profileRef.current?.targetRole || 'Live interview', roundLabel: 'Live interview' },
          transcript: conversation,
          profile: profileRef.current,
          provider: providerRef.current,
          primaryOnly: Boolean(providerRef.current),
        })
      }).then(async r => { if (!r.ok) throw new Error('Evaluation request failed'); return r.json() })
      if (evaluationRef.current === pendingEvaluation) {
        evaluationRef.current = null
        await onEnd({ runId: sessionIdRef.current, conversation, report: res?.report || null, evaluationStatus: res?.report?.overallScore != null ? 'scored' : 'failed' })
      }
    } catch {
      if (evaluationRef.current === pendingEvaluation) {
        evaluationRef.current = null
        await onEnd({ runId: sessionIdRef.current, conversation, report: null, evaluationStatus: 'failed' })
      }
    } finally { setEnding(false) }
  }
  const badge = (bg, color) => ({
    fontSize: 'var(--live-support)', padding: '2px 7px', background: bg, color, borderRadius: 10,
    fontWeight: 600, maxWidth: '100%', boxSizing: 'border-box', overflowWrap: 'anywhere', lineHeight: 1.35,
  })
  const btn = (bg, color) => ({ fontSize: 'var(--live-support)', padding: '4px 8px', minHeight: 34, background: bg, color, border: 'none', borderRadius: 5, cursor: 'pointer', fontFamily: T.font })

  // Clean status pill (left of header): one dot + one word + the timer. Nothing else.
  const recordingCaptureEnabled = import.meta.env?.VITE_LOCAL_RECORDING_CAPTURE_DISABLED !== 'true'
  const isLinuxLive = typeof window !== 'undefined' && window.electronAPI?.platform === 'linux'
  const statusColor = switchingAudio ? overlayTheme.warn : audio.active ? overlayTheme.success : audio.reconnecting ? overlayTheme.warn : overlayTheme.text2
  const statusLabel = switchingAudio ? 'Switching…' : audio.active ? 'Listening' : audio.reconnecting ? 'Reconnecting' : 'Paused'
  const localRecordingActive = ['recording', 'stopping'].includes(localRecordingState.status)
    || (localRecordingState.status === 'error' && localRecordingState.active === true)
  const titleExtra = (
    <div style={{ display: 'flex', gap: '2px 8px', flexWrap: 'wrap', alignItems: 'center' }}>
      <span role="status" style={{ fontWeight: 700, color: statusColor }}>{statusLabel}</span>
      <LiveElapsedTime startedAt={startedAt.current} />
      {localRecordingActive && <span role="status" aria-label={localRecordingState.status === 'error' ? 'Local recording needs finalization retry' : 'Local session recording active; no participant notification is sent'}
        title="MockMate does not send a recording notification to participants"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 800, color: '#f87171' }}>
        <span aria-hidden="true">●</span> {localRecordingState.status === 'error' ? 'SAVE RETRY' : localRecordingState.status === 'stopping' ? 'SAVING' : `REC ${formatRecordingDuration(localRecordingState.elapsedSeconds)}`}
      </span>}
    </div>
  )

  const liveActions = (
    <>
      {!isLinuxLive && (
        <button type="button" onClick={switchAudioSource} disabled={switchingAudio}
          aria-label={liveSourceId === 'microphone' ? 'Switch from microphone to system audio' : 'Switch from system audio to microphone'}>
          {liveSourceId === 'microphone' ? 'Mic' : 'System audio'}
        </button>
      )}
      {inElectronLive && recordingCaptureEnabled && (
        <button type="button"
          onClick={() => {
            if (localRecordingActive) void localRecordingControlRef.current?.stop?.()
            else localRecordingControlRef.current?.togglePanel?.()
          }}
          disabled={localRecordingState.status === 'starting' || localRecordingState.status === 'stopping'}
          aria-label={localRecordingState.status === 'error' && localRecordingState.active
            ? 'Retry saving local session recording'
            : localRecordingActive ? 'Stop and save local session recording' : 'Open local session recorder'}
          title={localRecordingState.status === 'error' && localRecordingState.active
            ? 'Retry finalizing the local recording'
            : localRecordingActive ? 'Stop and save local recording' : 'Record locally only after everyone has agreed; MockMate sends no participant notification'}
          style={{ color: localRecordingActive ? '#fecaca' : undefined }}>
          {localRecordingState.status === 'error' && localRecordingState.active ? '↻ Retry save' : localRecordingActive ? '■ Stop recording' : 'Record'}
        </button>
      )}
      {inElectronLive && (
        <button type="button" onClick={toggleTeleprompter} aria-pressed={teleprompter} aria-label="Camera view"
          title="Camera view · Alt+T">Camera</button>
      )}
      <button type="button" aria-label="Screen-share privacy check" aria-pressed={!!(pipWindow && !pipWindow.closed) || verifyTip}
        onClick={() => {
          if (pipSupported && !isLinuxLive) {
            if (pipWindow && !pipWindow.closed) { pipWindow.close(); setPipWindow(null) }
            else openProtectedPip()
          } else setVerifyTip(v => !v)
        }}>Privacy</button>
      <button type="button" aria-label="Phone companion" aria-pressed={phoneCompanionPanelOpen}
        onClick={() => setPhoneCompanionPanelOpen(open => !open)}>
        {phoneCompanion?.status === 'paired' ? 'Phone ✓' : 'Phone'}
      </button>
    </>
  )
  const liveOptions = (
    <div className="mm-live-options">
      <label style={{ display: 'grid', gap: 4 }}>Answer length
        <select aria-label="Answer length" value={answerStyle} onChange={event => setAnswerStyle(event.target.value)}>
          <option value="concise">Concise</option>
          <option value="balanced">Balanced</option>
          <option value="detailed">Detailed</option>
        </select>
      </label>
      <button type="button" aria-pressed={coachMode} onClick={() => {
        const next = !coachModeRef.current
        coachModeRef.current = next
        setCoachMode(next)
        const q = lastHintText.current
        if (q) generateHint(q, { force: true, questionId: activeQuestionIdRef.current })
      }}>Coach mode</button>
      <label style={{ display: 'grid', gap: 4 }}>Extra context for AI interview hints
        <textarea value={extraContext} onChange={e => setExtraContext(e.target.value)} rows={2} />
      </label>
      {usage.tokens > 0 && <span>{usage.tokens.toLocaleString()} tokens · est. ${usage.cost.toFixed(3)}{budgetSaver ? ' · budget saver on (fast tier + concise — long-session guard)' : ''}{quotaHeadroom?.requests != null ? ` · ~${quotaHeadroom.requests} provider req left` : ''}{quotaHeadroom?.tokens != null ? ` · ~${quotaHeadroom.tokens.toLocaleString()} provider tok left` : ''}</span>}
    </div>
  )

  if (ending) {
    return (
      <OverlayPanel panelSize={panelSize} stealth={stealth} minimized={minimized} onStealth={onStealth}
        onMinimize={onMinimize} onResize={onResize} onDrag={onDrag}
        opacity={opacity} onOpacity={onOpacity}
        clickThrough={false} onClickThrough={onClickThrough}
        onClose={leaveEvaluation} extra={<span style={{ fontSize: 22, fontWeight: 600, color: '#5eead4' }}>Ending…</span>}>
        <div role="status" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'safe center', overflow: 'auto', gap: 8, padding: 16, textAlign: 'center' }}>
          <div style={{ fontSize: 28, fontWeight: 600, color: T.text1 }}>Wrapping up…</div>
          <div style={{ fontSize: 24, color: T.text2, lineHeight: 1.45 }}>Scoring from your saved transcript. Leave this panel open for the result. If you cancel, you can retry from Sessions.</div>
        </div>
      </OverlayPanel>
    )
  }

  return (
    <>
    {recordingCaptureEnabled && <LocalRecordingControls
      runId={sessionIdRef.current}
      controlRef={localRecordingControlRef}
      onRecordingState={setLocalRecordingState}
      minimized={minimized}
    />}
    <OverlayPanel panelSize={panelSize} stealth={stealth} minimized={minimized} recordingIndicator={localRecordingActive} onStealth={onStealth} actions={liveActions} options={liveOptions} confirmClose
      onMinimize={onMinimize} onResize={onResize} onDrag={onDrag}
      opacity={opacity} onOpacity={onOpacity}
      clickThrough={clickThrough} onClickThrough={onClickThrough}
      onClose={endSession} extra={titleExtra}>
      <div className="mm-live-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
      {phoneCompanionPanelOpen && <section role="region" aria-label="Phone companion setup" data-mm-hit="1" onMouseDown={event => event.stopPropagation()}
        style={{ flexShrink: 0, maxHeight: '42%', overflowY: 'auto', padding: '10px 12px', background: 'rgba(8,24,31,0.98)', borderBottom: `1px solid ${T.borderStrong}`, color: T.text1, fontSize: 'var(--live-support)', lineHeight: 1.45 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong style={{ color: '#5eead4', flex: 1 }}>Phone companion{phoneCompanion?.status === 'paired' ? ' · connected' : ''}</strong>
          <button type="button" onClick={() => setPhoneCompanionPanelOpen(false)} style={btn('rgba(255,255,255,0.08)', T.text2)}>Close</button>
        </div>
        {!phoneCompanion || ['expired', 'ended'].includes(phoneCompanion.status) ? <>
          <p style={{ margin: '6px 0 8px', color: T.text2 }}>After you create a one-use code, pair the phone signed in to the same hosted MockMate account. MockMate relays only the current question and allowlisted hint text over HTTPS—no raw audio, recording media, full transcript, résumé, profile, or screen capture. Recording files stay on this computer and are not sent through the phone relay. The latest hint is deleted when you stop sharing, end Live, or delete the account; a two-hour TTL is the safety net if cleanup cannot reach the server.</p>
          {!canUsePhoneCompanion && <p style={{ margin: '0 0 8px', color: '#fcd34d' }}>This needs desktop Live in Managed mode with a hosted account. Local/BYOK accounts cannot securely connect to the phone app.</p>}
          <button type="button" disabled={!canUsePhoneCompanion || phoneCompanionBusy} onClick={createPhoneCompanion}
            style={{ ...btn('rgba(20,184,166,0.2)', '#5eead4'), border: '1px solid rgba(20,184,166,0.4)', fontWeight: 700 }}>
            {phoneCompanionBusy ? 'Creating code…' : 'Create pairing code'}
          </button>
        </> : phoneCompanion.status === 'waiting' ? <>
          <p style={{ margin: '6px 0 8px', color: T.text2 }}>On the phone, open Companion, sign in to this same account, and enter this one-time code.</p>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong aria-label="One-time phone pairing code" style={{ fontFamily: T.fontMono, fontSize: 'calc(var(--live-support) * 1.2)', letterSpacing: 2, color: T.text1 }}>{formatCompanionCode(phoneCompanion.code)}</strong>
            <button type="button" onClick={copyPhoneCompanionCode} style={btn('rgba(20,184,166,0.2)', '#5eead4')}>{phoneCompanionCopied ? 'Copied' : 'Copy code'}</button>
          </div>
          <div style={{ marginTop: 4, color: T.text3 }}>Code expires {phoneCompanion.codeExpiresAt ? new Date(phoneCompanion.codeExpiresAt).toLocaleTimeString() : 'in 10 minutes'}. It can be used only once by this account.</div>
          {!!phoneCompanionError && <div role="alert" style={{ marginTop: 6, color: '#fca5a5' }}>{phoneCompanionError}</div>}
          <button type="button" onClick={stopPhoneCompanion} disabled={phoneCompanionBusy} style={{ ...btn('rgba(255,255,255,0.08)', T.text2), marginTop: 7 }}>Cancel pairing</button>
        </> : <>
          <p role="status" style={{ margin: '6px 0 8px', color: phoneCompanion.status === 'paired' ? '#5eead4' : '#fcd34d' }}>
            {phoneCompanion.status === 'paired' ? 'Phone connected. New committed questions and private hints will be relayed to that account’s phone.' : 'This pairing code expired or the phone disconnected. Create a new code to reconnect.'}
          </p>
          {!!phoneCompanionError && <div role="alert" style={{ marginBottom: 6, color: '#fca5a5' }}>{phoneCompanionError}</div>}
          <button type="button" onClick={phoneCompanion.status === 'paired' ? stopPhoneCompanion : createPhoneCompanion} disabled={phoneCompanionBusy}
            style={phoneCompanion.status === 'paired' ? { ...btn('rgba(239,68,68,0.14)', '#fca5a5'), border: '1px solid rgba(239,68,68,0.35)' } : btn('rgba(20,184,166,0.2)', '#5eead4')}>
            {phoneCompanionBusy ? 'Working…' : phoneCompanion.status === 'paired' ? 'Stop phone sharing' : 'Create a new code'}
          </button>
        </>}
        {!!phoneCompanionError && (!phoneCompanion || ['expired', 'ended'].includes(phoneCompanion.status)) && <div role="alert" style={{ marginTop: 6, color: '#fca5a5' }}>{phoneCompanionError}</div>}
      </section>}
      <div ref={feedRef} className="mm-live-feed" role="region" aria-label="Interview feed" tabIndex={0}
        onWheel={releaseProgrammaticScroll} onTouchStart={releaseProgrammaticScroll}
        onKeyDown={event => {
          if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) releaseProgrammaticScroll()
        }} onScroll={e => {
        if (programmaticScrollRef.current) return
        const latestAnchor = latestAnswerRef.current || latestQuestionRef.current
        const nearLatest = e.currentTarget.scrollTop < (latestAnchor?.offsetTop || 0) + 48
        followLatestRef.current = nearLatest
        if (nearLatest) setShowJumpLatest(false)
      }}>
      {verifyTip && (
        <div role="status" style={{ marginBottom: 8, padding: '8px 10px', background: 'rgba(13,148,136,0.12)', border: '1px solid rgba(13,148,136,0.35)', borderRadius: 8, fontSize: 'var(--live-support)', color: T.text2, lineHeight: 1.5 }}>
          <div style={{ fontWeight: 700, color: '#5eead4', marginBottom: 4 }}>Verify share preview</div>
          {isLinuxLive
            ? <>OS capture protection is unavailable on Linux. MockMate may be visible in your screen share or recording. Check your meeting’s preview before sharing.</>
            : stealth
            ? <>Stealth is ON and OS capture protection is enabled{inElectronLive ? ' (Electron)' : ''}. Open Zoom/Meet/Teams → Share and confirm MockMate is absent from the preview.</>
            : <>Capture protection is off. Check your meeting’s share preview to understand what will be visible.</>}
          <button type="button" onClick={() => setVerifyTip(false)} style={{ ...btn('transparent', '#5eead4'), display: 'block', marginTop: 4 }}>Dismiss</button>
        </div>
      )}
        {showJumpLatest && (
          <button type="button" onClick={jumpToLatest}
            style={{ position: 'sticky', top: 2, zIndex: 4, alignSelf: 'center', background: '#0f766e', color: '#fff', border: '1px solid rgba(94,234,212,0.55)', borderRadius: 999, padding: '5px 12px', marginBottom: 8, cursor: 'pointer', fontSize: 21, fontWeight: 700, boxShadow: '0 4px 14px rgba(0,0,0,0.35)' }}>
            Jump to latest ↓
          </button>
        )}
        {error && (
          <div role="alert" style={{ background: '#450a0a', border: '1px solid #ef4444', borderRadius: 5, padding: '5px 8px', fontSize: 20, color: '#fca5a5', marginBottom: 6, lineHeight: 1.4 }}>
            ⚠ {error}
            <div style={{ display: 'flex', gap: 8, marginTop: 6, alignItems: 'center' }}>
              {/transcription|deepgram|connection|captur|token grant|audio/i.test(error) && (
                <>
                  <button onClick={retryTranscription} disabled={switchingAudio}
                    style={{ background: 'rgba(94,234,212,0.15)', border: '1px solid rgba(94,234,212,0.4)', color: '#5eead4', borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 20, fontWeight: 700 }}>
                    Retry transcription
                  </button>
                  {!isLinuxLive && (
                    <button onClick={switchAudioSource} disabled={switchingAudio}
                      style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)', color: T.text2, borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: 20, fontWeight: 600 }}>
                      Switch to {liveSourceId === 'microphone' ? 'System Audio' : 'Mic'}
                    </button>
                  )}
                </>
              )}
              <button onClick={() => { setError(''); hintInFlight.current = false; lastHintText.current = '' }}
                style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer' }}>✕</button>
            </div>
          </div>
        )}

        {audio.captureStalled && (
          <div role="alert" style={{
            padding: '8px 10px', marginBottom: 8, borderRadius: 7,
            background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.5)',
            color: '#fcd34d', fontSize: readableTextSize(16), lineHeight: 1.5,
          }}>
            <strong>Audio capture needs attention.</strong> The transcription socket is open,
            but audio frames have stopped reaching it. This differs from normal quiet speech.
            Check your selected audio device or screen share.
            <button type="button" onClick={retryTranscription} disabled={switchingAudio}
              style={{ display: 'block', marginTop: 7, padding: '5px 9px',
                border: '1px solid rgba(245,158,11,0.5)', borderRadius: 6,
                background: 'rgba(245,158,11,0.12)', color: '#fcd34d',
                fontSize: readableTextSize(14), cursor: 'pointer' }}>
              Restart transcription
            </button>
          </div>
        )}

        <div role="status" aria-label="Candidate speech capture status" style={{
          padding: '7px 10px', marginBottom: 8, borderRadius: 7,
          background: candidateSpeechTurns ? 'rgba(20,184,166,0.10)' : 'rgba(245,158,11,0.10)',
          border: `1px solid ${candidateSpeechTurns ? 'rgba(20,184,166,0.30)' : 'rgba(245,158,11,0.35)'}`,
          color: candidateSpeechTurns ? '#5eead4' : '#fcd34d', fontSize: 18, lineHeight: 1.4,
        }}>
          {candidateSpeechTurns
            ? `Candidate answers captured: ${candidateSpeechTurns} speech segment${candidateSpeechTurns === 1 ? '' : 's'}. Only captured answers can be scored.`
            : liveSourceId === 'microphone'
              ? audio.diarizationLocked && !audio.degraded
                ? 'Microphone speaker lock active, but no candidate answers identified yet. Verify your speech is being recognized before expecting a score.'
                : 'Microphone speaker lock pending. Questions may need manual confirmation; candidate answers are not yet captured for scoring.'
              : candidateMicEnabled
                ? candidateAudio.active ? 'Separate candidate microphone is recording for scoring. Verify it recognizes only your speech; this stream has separate STT usage.' : 'Separate candidate microphone is connecting or reconnecting. Candidate scoring requires captured answer text.'
                : 'System Audio captures interviewer playback only. Enable the separate candidate mic below to capture your answers for scoring.'}
        </div>

        {liveSourceId !== 'microphone' && (
          <div style={{ padding: '8px 10px', marginBottom: 8, border: `1px solid ${T.border}`, borderRadius: 7, fontSize: readableTextSize(11.5), color: T.text2 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={candidateMicEnabled} onChange={() => { void toggleCandidateMic() }}
                aria-label="Record my microphone on a separate candidate channel" />
              Record my microphone separately for candidate-answer scoring
            </label>
            <div style={{ fontSize: readableTextSize(10.5), marginTop: 4 }}>
              Off by default. Requires microphone permission and sends candidate speech to Deepgram as an additional billable STT stream. Headphones reduce interviewer echo; only your captured speech should be scored.
            </div>
            {candidateMicEnabled && <div role="status" style={{ marginTop: 4, color: candidateAudio.active ? '#5eead4' : '#fcd34d' }}>
              {candidateAudio.active ? 'Candidate microphone connected' : candidateAudio.reconnecting ? 'Candidate microphone reconnecting' : 'Candidate microphone starting'}
            </div>}
            {candidateMicError && <div role="alert" style={{ marginTop: 4, color: '#fca5a5' }}>{candidateMicError}</div>}
          </div>
        )}

        {/* Manual screenshot is always available, not only on detected coding sites. */}
        <button type="button" onClick={() => onCaptureScreen?.()}
          disabled={screenAnalyzing || !onCaptureScreen}
          aria-label={screenAnalyzing ? 'Screenshot analysis in progress' : 'Capture screenshot and analyze'}
          title="Capture the selected display and analyze it (F7 / Ctrl+Shift+U)"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: '100%',
            marginBottom: 8, padding: '8px 12px', borderRadius: 8,
            background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.4)',
            color: '#ccfbf1', cursor: screenAnalyzing ? 'wait' : 'pointer',
            opacity: screenAnalyzing ? 0.65 : 1, font: 'inherit', fontSize: 16 }}>
          <span aria-hidden="true">📸</span>
          {screenAnalyzing ? 'Analyzing screenshot…' : 'Screenshot · Analyze'}
        </button>

        {/* Coding platform auto-detected → one tap to capture + solve (no surprise auto-captures) */}
        {codingDetected && !screenAnalyzing && !screenAnalysis && (
          <button type="button" onClick={() => onCaptureScreen?.()}
            style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: 8, padding: '9px 11px', marginBottom: 8, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}>
            <span style={{ fontSize: 30 }}>💻</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 24, color: '#4ade80', fontWeight: 700 }}>Coding question detected</div>
              <div style={{ fontSize: 20, color: T.text3 }}>Tap to read the screen and get a solution · or press F7 / Ctrl+Shift+U</div>
            </div>
            <span style={{ fontSize: 22, color: '#4ade80', fontWeight: 700, background: 'rgba(34,197,94,0.15)', padding: '4px 10px', borderRadius: 6 }}>Solve it →</span>
          </button>
        )}

        <ScreenAnalysisPanel
          analysis={screenAnalysis} analyzing={screenAnalyzing}
          flowStatus={screenFlowStatus}
          onDismiss={onDismissScreen} onReanalyze={onReanalyze} onRecapture={onCaptureScreen}
          onContinueCapture={onContinueScreen} onNewCapture={onNewScreen}
          onUndoMerge={onUndoScreen}
          captureDisplays={captureDisplays} captureDisplayId={captureDisplayId} onCaptureDisplayId={onCaptureDisplayId}
          liveAttachHint={screenAttachHint}
        />

        {/* PiP active banner */}
        {pipWindow && !pipWindow.closed && pipProtected && (
          <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 32 }}>🛡️</span>
            <div>
              <div style={{ fontSize: 24, color: '#4ade80', fontWeight: 700 }}>Protected window active</div>
              <div style={{ fontSize: 20, color: T.text3 }}>Hints are in a content-protected window — verify in your share preview before a real interview</div>
            </div>
            <button onClick={() => { pipWindow.close(); setPipWindow(null) }} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: T.text3, cursor: 'pointer', fontSize: 24 }}>✕</button>
          </div>
        )}

        {/* Warning: screen protection could not be applied — user must know */}
        {pipWindow && !pipWindow.closed && !pipProtected && (
          <div role="alert" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.4)', borderRadius: 8, padding: '10px 12px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 32 }}>⚠️</span>
            <div>
              <div style={{ fontSize: 24, color: '#f87171', fontWeight: 700 }}>Content protection unavailable — verify share preview</div>
              <div style={{ fontSize: 20, color: T.text3 }}>This window may appear in screen share. Restart MockMate or keep hints in the main overlay and verify preview.</div>
            </div>
          </div>
        )}

        {/* Keep the feed ready for the first answer. Shortcuts stay on their controls. */}
        {transcript.length === 0 && !hintLoading && !audio.interim && !liveCaptureText && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '6px 2px', color: T.text2, fontSize: 'var(--live-support)', lineHeight: 1.5 }}>
            <span style={{ flex: '1 1 160px' }}>{audio.active
              ? liveSourceId === 'microphone' ? 'Confirm a question while MockMate learns the speakers.' : 'Hints appear when an interviewer asks a question.'
              : audio.reconnecting ? 'Transcription is reconnecting. You can still type a question.' : 'Type a question or retry transcription.'}</span>
            {!audio.active && !audio.reconnecting && !error && <button type="button" onClick={retryTranscription}
              style={btn('rgba(94,234,212,0.15)', '#5eead4')}>Retry transcription</button>}
          </div>
        )}

        {/* STATE A — live transcript fragments (not yet committed) */}
        {!!liveCaptureText && !hintLoading && (
          <div style={{ fontSize: 22, color: T.text3, marginBottom: 8, paddingLeft: 4, opacity: 0.88 }}>
            {captureStatus === 'unclear' ? 'Question unclear — listening…' : 'Listening…'} {liveCaptureText}
          </div>
        )}

        {/* Mic waiting for lock — Answer this for the queued question */}
        {manualQ && liveSourceId === 'microphone' && !(audio.diarizationLocked && !audio.degraded) && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: 'rgba(251,191,36,0.08)', border: '1px solid rgba(251,191,36,0.35)', borderRadius: 8, padding: '9px 11px', marginBottom: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 22, color: '#fbbf24', fontWeight: 700, marginBottom: 3 }}>Microphone question — confirm before answering</div>
              <div style={{ fontSize: 24, color: T.text1, lineHeight: 1.4 }}>❓ {manualQ}</div>
            </div>
            <button type="button" onClick={() => {
              const pending = pendingManualQ.current
              generateHint(manualQ, { force: true, manual: true, questionId: pending?.questionId })
            }}
              style={{ background: 'rgba(94,234,212,0.15)', border: '1px solid rgba(94,234,212,0.4)', color: '#5eead4', borderRadius: 6, padding: '6px 10px', cursor: 'pointer', fontSize: 22, fontWeight: 700, whiteSpace: 'nowrap' }}>
              Answer this
            </button>
          </div>
        )}

        {/* STATE C — Thinking… question text stays in transcript (STATE B), not replaced */}
        {hintLoading && (
          <div style={{ marginBottom: 10, marginLeft: 10, background: 'rgba(255,255,255,0.03)', borderRadius: 7, padding: '7px 10px', border: '1px solid rgba(255,255,255,0.05)' }}>
            <div style={{ fontSize: 22, color: '#5eead4', marginBottom: 4, fontWeight: 600 }}>{buyTimePhrase || thinkingLabel(profileRef.current?.language)}</div>
            <div style={{ height: 2, background: 'rgba(255,255,255,0.04)', borderRadius: 2, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: '40%', background: `linear-gradient(90deg,${T.accentFrom},#3b82f6)`, animation: 'slide 1.2s ease-in-out infinite' }} />
            </div>
          </div>
        )}

        {audio.interim && !liveCaptureText && <div style={{ fontSize: 22, color: T.text3, marginBottom: 8, paddingLeft: 4 }}>… {audio.interim}</div>}

        {questionFeed.map((s, i) => {
          const isLatest = i === 0
          const turnKey = s.questionId || s.ts || s.text
          return (
          <div
            key={turnKey}
            ref={isLatest ? latestQuestionRef : null}
            style={{ marginBottom: teleprompter ? 10 : 14, opacity: isLatest ? 1 : (teleprompter ? 0.55 : 0.72), scrollMarginTop: 10 }}
          >
            {/* Q bubble — never replaced by Thinking…; in Teleprompter mode, compress to a single-line context bar so spoken cues dominate */}
            <div style={{
              display: 'flex', alignItems: teleprompter ? 'center' : 'flex-start', gap: 6,
              fontSize: teleprompter ? 'var(--live-support)' : 'var(--live-prose)',
              color: teleprompter ? T.text2 : T.text1,
              background: 'rgba(255,255,255,0.055)',
              border: '1px solid rgba(255,255,255,0.06)',
              borderRadius: '0 8px 8px 8px',
              padding: teleprompter ? '4px 8px 4px 10px' : '7px 8px 7px 11px',
              marginBottom: teleprompter ? 5 : 6,
              lineHeight: 1.45,
              fontWeight: isLatest ? 600 : 400,
              userSelect: 'text', WebkitUserSelect: 'text',
            }}>
              <span style={{
                flex: 1, minWidth: 0,
                ...(teleprompter ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
              }}>Q: {s.text}</span>
              <button type="button" onMouseDown={e => e.stopPropagation()}
                onClick={() => copyFeedText(`q:${s.questionId || s.ts}`, s.text)}
                style={btn('rgba(255,255,255,0.05)', T.text3)} title="Copy question" aria-label="Copy question">
                {copiedKey === `q:${s.questionId || s.ts}` ? '✓' : 'Copy'}
              </button>
            </div>
            {!s.answer && !s.hint && ['superseded', 'cancelled', 'failed'].includes(s.status) && (
              <div style={{ marginLeft: 10, marginBottom: 5, fontSize: 20, color: s.status === 'failed' ? '#fbbf24' : T.text3 }}>
                {s.status === 'failed' ? '⚠ Answer failed — use Retry' : '↪ Replaced by the corrected/latest question'}
                {s.status === 'failed' && (
                  <button type="button" onClick={() => generateHint(s.text, { force: true, manual: true, questionId: s.questionId })}
                    style={{ ...btn('rgba(251,191,36,0.15)', '#fbbf24'), marginLeft: 7 }}>Retry</button>
                )}
              </div>
            )}
            {/* A bubble (or incomplete stub with Retry) */}
            {s.hint && (s.answer !== undefined || s.hint.incomplete) && (
              <div style={{ marginLeft: teleprompter ? 4 : 10 }}>
                <div style={{ display: 'flex', gap: 4, marginBottom: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                  {s.hint.incomplete && <span style={badge('rgba(251,191,36,0.2)', '#fbbf24')}>⚠ INCOMPLETE</span>}
                  {s.hint.confidence === 'resume' && (
                    <span style={badge('rgba(34,197,94,0.16)', '#86efac')} title="Grounded in your verified resume experience">✓ RESUME</span>
                  )}
                  {Array.isArray(s.hint._routing?.ragSources) && s.hint._routing.ragSources.slice(0, 2).map((src, si) => {
                    const label = [src.doc?.replace(/\.(pdf|docx|txt|md)$/i, ''), src.section ? `§${src.section.slice(0, 22)}` : null].filter(Boolean).join(' · ')
                    return (
                      <span key={si} style={badge('rgba(56,189,248,0.14)', '#7dd3fc')} title={`Retrieved from ${src.doc}${src.section ? ` (${src.section})` : ''}`}>
                        📄 {label}
                      </span>
                    )
                  })}
                  {s.hint._routing?.screenAttached && (
                    <span style={badge('rgba(168,85,247,0.16)', '#d8b4fe')} title="Grounded in active screen capture">🖥 SCREEN</span>
                  )}
                  {Array.isArray(s.hint._searchSources) && s.hint._searchSources.length > 0 && (
                    <span style={badge('rgba(45,212,191,0.14)', '#5eead4')} title="Grounded in live web search">🌐 WEB</span>
                  )}
                  {s.providerUsed?.model && <span style={s.providerUsed.fallback
                    ? badge('rgba(251,191,36,0.15)', '#fbbf24') : badge(T.surface2, T.text2)}
                    title={`${s.providerUsed.provider} · ${s.providerUsed.model}`}>{s.providerUsed.fallback ? 'Backup · ' : ''}{modelDisplayName(s.providerUsed.model)}</span>}
                  {s.hint.complexity && (
                    <span style={{ ...badge('rgba(255,255,255,0.06)', T.text2), fontFamily: T.fontMono }}>{s.hint.complexity}</span>
                  )}
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 3 }}>
                    {s.hint.incomplete && (
                      <button type="button" onClick={() => generateHint(s.text, { force: true, manual: true, questionId: s.questionId })} style={btn('rgba(251,191,36,0.15)', '#fbbf24')}>Retry</button>
                    )}
                    <button type="button" onMouseDown={e => e.stopPropagation()}
                      onClick={() => copyFeedText(`a:${s.questionId || s.ts}`, s.hint.fullAnswer || s.hint.sampleAnswer || s.answer || '')}
                      style={btn('rgba(255,255,255,0.05)', T.text3)} title="Copy answer" aria-label="Copy answer">
                      {copiedKey === `a:${s.questionId || s.ts}` ? '✓' : 'Copy'}
                    </button>
                  </div>
                </div>
                {s.hint.resumeStory && <div style={{ borderLeft: '2px solid #4ade80', paddingLeft: 7, fontSize: 21, color: '#86efac', marginBottom: 6 }}>{s.hint.resumeStory}</div>}
                {(() => {
                  const streamingThis = isLatest && streaming && s.questionId === activeQuestionIdRef.current
                  const layers = glanceLayers(s.answer || '', s.hint || {})
                  // Never auto-expand latest — that duplicated opener/bullets + full prose.
                  const expanded = expandedAnswers.has(turnKey) || (streamingThis && showFullCodeDuringStream(layers.fullAnswer))
                  const showBullets = !expanded && layers.keyPoints.length > 0
                  const watch = s.hint.watchOut || layers.watchOut
                  const hasMore = streamingThis ? showFullCodeDuringStream(layers.fullAnswer) : layers.hasFullAnswer
                  const isResumeCard = s.hint.confidence === 'resume'
                  const answerVisible = expanded && hasMore ? !!layers.fullAnswer : !!(layers.opener || showBullets)
                  return (
                    <div role="log" aria-live="polite" aria-label="Suggested answer"
                      ref={isLatest ? node => {
                        latestAnswerRef.current = node
                        if (!minimized && answerVisible && s.hint.fullAnswer && s.hintStreamRequestId) markHintContentCommitted(node, s)
                      } : undefined} style={{
                      fontSize: teleprompter ? 'var(--live-cue)' : 'var(--live-prose)',
                      color: isResumeCard ? '#dcfce7' : T.text1,
                      background: isResumeCard ? overlayTheme.resumeAnswerBg : overlayTheme.answerBg,
                      border: `1px solid ${isResumeCard ? overlayTheme.resumeAnswerBorder : overlayTheme.answerBorder}`,
                      boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,0.07)',
                      borderRadius: '8px 8px 8px 0',
                      padding: teleprompter ? '11px 14px' : '10px 12px',
                      lineHeight: teleprompter ? 1.5 : 1.55,
                      userSelect: 'text', WebkitUserSelect: 'text', overflowWrap: 'anywhere', scrollMarginTop: 4,
                    }}>
                      {/* Glance OR full — never both (was repeating the same answer twice). */}
                      {expanded && hasMore ? (
                        <div style={{ lineHeight: 1.62 }}>{renderMd(layers.fullAnswer || s.answer || '')}</div>
                      ) : (
                        <>
                          <div style={{ fontWeight: 600, marginBottom: showBullets ? 8 : 0, lineHeight: teleprompter ? 1.48 : 1.45 }}>
                            {layers.opener || (streamingThis || !hasMore ? '…' : 'See full answer.')}
                            {streamingThis && <span style={{ display: 'inline-block', width: 2, height: '0.9em', background: T.accentFrom, marginLeft: 2, verticalAlign: 'text-bottom', animation: 'blink 0.7s step-end infinite' }} />}
                          </div>
                          {showBullets && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: teleprompter ? 6 : 4, marginBottom: 4 }}>
                              {layers.keyPoints.map((pt, bi) => (
                                <div key={bi} style={{ display: 'flex', gap: 7, alignItems: 'flex-start', lineHeight: 1.45, color: isResumeCard ? '#bbf7d0' : '#E2E8F0' }}>
                                  <span style={{ color: T.accentFrom, flexShrink: 0, marginTop: 2, fontSize: 20 }}>▸</span>
                                  <span>{pt}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                      {hasMore && (
                        <button type="button" aria-expanded={expanded} onClick={() => setExpandedAnswers(prev => {
                          const n = new Set(prev)
                          if (n.has(turnKey)) n.delete(turnKey); else n.add(turnKey)
                          return n
                        })}
                          style={{ ...btn('transparent', '#5eead4'), padding: '6px 0 0', fontWeight: 600 }}>
                          {expanded ? 'Show hint' : 'Full answer'}
                        </button>
                      )}
                      {watch && <div style={{ fontSize: 'var(--live-support)', color: '#f59e0b', marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.06)' }}>⚠ {watch}</div>}
                    </div>
                  )
                })()}
              </div>
            )}
          </div>
          )
        })}
        </div>

        {/* Type a question when STT fails / for silent practice — Enter → LLM */}
        <form
          onSubmit={e => {
            e.preventDefault()
            const q = typedQ.trim()
            if (!q || hintInFlight.current) return
            setTypedQ('')
            setManualQ('')
            generateHint(q, { force: true, manual: true })
          }}
          className="mm-live-compose"
          data-mm-hit="1"
        >
          <input
            type="text"
            value={typedQ}
            onChange={e => setTypedQ(e.target.value)}
            placeholder="Type a question"
            disabled={!!hintLoading || ending}
            aria-label="Type interview question"
            style={{
              flex: 1, minWidth: 0, padding: '0 10px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(0,0,0,0.35)', color: T.text1, fontFamily: T.font,
            }}
          />
          <button
            type="submit"
            disabled={!typedQ.trim() || !!hintLoading || ending}
            style={{
              padding: '0 12px', borderRadius: 8, border: 'none', fontWeight: 700,
              background: typedQ.trim() && !hintLoading ? 'rgba(13,148,136,0.45)' : 'rgba(255,255,255,0.06)',
              color: typedQ.trim() && !hintLoading ? '#5eead4' : T.text3, cursor: typedQ.trim() && !hintLoading ? 'pointer' : 'default',
            }}
          >Ask</button>
        </form>

      </div>
    </OverlayPanel>
    </>
  )
}

// ── Main export ───────────────────────────────────────────────────────────────
export default function LiveCompanion({ onHome, onSetupBack = onHome, onPhaseChange, onSessionStart, onSessionEnd, panelSize, stealth, minimized, onStealth, onMinimize, onResize, onDrag, opacity, onOpacity, screenAnalysis, screenAnalyzing, screenFlowStatus, onDismissScreen, codingDetected, onCaptureScreen, onContinueScreen, onNewScreen, onUndoScreen, onReanalyze, onPipActive, clickThrough, onClickThrough, captureDisplays, captureDisplayId, onCaptureDisplayId, initialProfile, initialKit, onProfileChange, initialAudioSource }) {
  const [phase, setPhase] = useState('setup')
  const [sessionConfig, setSessionConfig] = useState(null)
  const [sessionNotes, setSessionNotes] = useState(null)
  const [recoveredLive, setRecoveredLive] = useState(() => loadLiveCheckpoint())
  const startPendingRef = useRef(false)
  const activeRunId = phase === 'live' ? sessionConfig?.runId : null
  useLayoutEffect(() => {
    if (!activeRunId) return
    onSessionStart?.(activeRunId)
    return () => onSessionEnd?.(activeRunId)
  }, [activeRunId, onSessionStart, onSessionEnd])
  // Tell the parent our phase so it can size the window: setup/notes = full dashboard
  // window; live = compact invisible overlay.
  useEffect(() => { onPhaseChange?.(phase) }, [phase, onPhaseChange])

  if (phase === 'notes' && sessionNotes?.recovered) {
    const recovered = sessionNotes.checkpoint
    return (
      <div style={{ height: '100dvh', background: T.bg, color: T.text1, fontFamily: T.font, overflowY: 'auto' }}>
        <WindowResizeHandles />
        <div style={{ maxWidth: 900, margin: '0 auto', padding: '22px 26px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>Recovered Live notes</h2>
          <p style={{ fontSize: readableTextSize(13), color: T.text2, lineHeight: 1.6, margin: 0 }}>
            These are questions and AI suggestions from an interrupted session, not your spoken answers or a scored interview.
            Audio and pending requests are not resumed. The original notes remain on this device for up to 12 hours unless discarded.
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => copyText(checkpointToConversation(recovered).map(t => (t.role === 'interviewer' ? 'QUESTION: ' : 'AI SUGGESTION: ') + t.text).join('\n\n'))}
              style={{ border: 0, borderRadius: T.rCtrl, padding: '9px 12px', background: T.accentFrom, color: T.bg, cursor: 'pointer' }}>Copy recovered notes</button>
            <button type="button" onClick={onHome}
              style={{ border: `1px solid ${T.borderStrong}`, borderRadius: T.rCtrl, padding: '9px 12px', background: T.surface2, color: T.text1, cursor: 'pointer' }}>← Dashboard</button>
          </div>
          {recovered.transcript.map((item, i) => {
            const suggested = item.answer || item.hint?.fullAnswer || ''
            return <div key={item.questionId || i} style={{ background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, padding: '14px 16px' }}>
              <div style={{ fontSize: readableTextSize(11), fontWeight: 600, color: T.accentFrom }}>QUESTION {i + 1}</div>
              <div style={{ fontSize: readableTextSize(13), marginTop: 6, whiteSpace: 'pre-wrap' }}>{item.text}</div>
              {suggested && <>
                <div style={{ fontSize: readableTextSize(11), fontWeight: 600, color: T.text3, marginTop: 12 }}>AI SUGGESTION {item.hint?.incomplete ? '— INCOMPLETE' : ''}</div>
                <div style={{ fontSize: readableTextSize(12.5), color: T.text2, marginTop: 5, whiteSpace: 'pre-wrap' }}>{suggested}</div>
              </>}
            </div>
          })}
        </div>
      </div>
    )
  }

  if (phase === 'notes') {
    const conversation = sessionNotes?.conversation || []
    const report = sessionNotes?.report || { summary: 'Session ended — your conversation is below.', overallScore: null, dimensions: [], strengths: [], improvements: [] }
    const nativeResize = typeof window !== 'undefined' && window.electronAPI?.isElectron
    return (
      <OverlayPanel panelSize={panelSize} stealth={stealth} minimized={minimized}
        onMinimize={onMinimize} onResize={nativeResize ? undefined : onResize} onDrag={onDrag}
        onClose={() => window.electronAPI ? window.close() : onHome()}
        extra={<button type="button" onClick={onHome} style={{ fontSize: readableTextSize(18), padding: '8px 12px', color: T.text1, background: T.surface1, border: `1px solid ${T.borderStrong}`, borderRadius: 8 }}>← Back to dashboard</button>}>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', background: T.bg }}>
          <WindowResizeHandles />
        <div style={{ maxWidth: 900, margin: '0 auto', padding: '22px 26px', boxSizing: 'border-box' }}>
            {report._storageWarning && sessionNotes?.runId && <button type="button" onClick={async () => {
              const result = await preserveLiveSession({ runId: sessionNotes.runId, conversation, report,
                evaluationStatus: sessionNotes.evaluationStatus, final: true,
                config: { interviewSetup: { ...sessionConfig?.interviewConfig, source: 'live' } }, profile: sessionConfig?.profile || {} })
              if (result.stored) setRecoveredLive(null)
              setSessionNotes({ ...sessionNotes, report: result.report })
            }} style={{ padding: '10px 16px', marginBottom: 12, color: T.text1, background: T.surface1,
              border: `1px solid ${T.borderStrong}`, borderRadius: 8 }}>Retry local save</button>}
            <SoloFeedback report={report} transcript={conversation} onAgain={onHome} onAgainLabel="← Back to dashboard" />
          </div>
        </div>
      </OverlayPanel>
    )
  }

  if (phase === 'setup') return (
    <LiveSetup initialAudioSource={initialAudioSource}
      recoveredLive={recoveredLive}
      initialProfile={initialProfile}
      initialKit={initialKit}
      onProfileChange={onProfileChange}
      onRecoverLive={() => {
        setSessionNotes({ recovered: true, checkpoint: recoveredLive })
        setPhase('notes')
      }}
      onDiscardLive={() => { clearLiveCheckpoint(); setRecoveredLive(null) }}
      onStart={async config => {
        if (startPendingRef.current) return
        startPendingRef.current = true
        try {
          const runId = globalThis.crypto?.randomUUID?.() || createSessionId()
          const provisional = await preserveLiveSession({ runId, conversation: [], captureStatus: 'provisional', evaluationStatus: 'not_requested',
            config: { interviewSetup: { ...config.interviewConfig, source: 'live' } }, profile: config.profile })
          if (!provisional.stored && await sqliteEnabled().catch(() => true)) {
            setSessionNotes({ runId, conversation: [], evaluationStatus: 'not_requested', report: provisional.report })
            setPhase('notes'); return
          }
          // Keep recovery until a verified final History commit.
          // Do not auto-open Protected/PiP — user opens it explicitly from the live overlay.
          setSessionConfig({ ...config, runId, initialStorageWarning: provisional.report._storageWarning || '', pip: null })
          setPhase('live')
        } finally { startPendingRef.current = false }
      }}
      onHome={onSetupBack}
      panelSize={panelSize} stealth={stealth}
      minimized={minimized}
      onStealth={onStealth} onMinimize={onMinimize}
      onResize={onResize} onDrag={onDrag}
      opacity={opacity} onOpacity={onOpacity}
    />
  )

  return (
    <LiveOverlay
      {...sessionConfig}
      panelSize={panelSize} stealth={stealth} minimized={minimized}
      onStealth={onStealth} onMinimize={onMinimize}
      onResize={onResize} onDrag={onDrag}
      opacity={opacity} onOpacity={onOpacity}
      onCaptured={data => preserveLiveSession({
        ...data, config: { interviewSetup: { ...sessionConfig?.interviewConfig, source: 'live' }, kitId: sessionConfig?.kitId },
        profile: sessionConfig?.profile || {},
      })}
      onSessionEnd={onSessionEnd}
      onEnd={async data => {
        const result = await preserveLiveSession({
          ...data, runId: data?.runId || sessionConfig.runId, final: true,
          config: { domainLabel: sessionConfig?.profile?.targetRole || 'Live interview', kitId: sessionConfig?.kitId,
            kitName: sessionConfig?.kitName, interviewSetup: { ...sessionConfig?.interviewConfig, source: 'live' } },
          profile: sessionConfig?.profile || {},
        })
        if (result.stored) setRecoveredLive(null)
        setSessionNotes({ ...data, report: result.report }); setPhase('notes')
      }}
      screenAnalysis={screenAnalysis} screenAnalyzing={screenAnalyzing} onDismissScreen={onDismissScreen}
      screenFlowStatus={screenFlowStatus} onContinueScreen={onContinueScreen} onNewScreen={onNewScreen}
      onUndoScreen={onUndoScreen}
      codingDetected={codingDetected} onCaptureScreen={onCaptureScreen} onReanalyze={onReanalyze}
      captureDisplays={captureDisplays} captureDisplayId={captureDisplayId} onCaptureDisplayId={onCaptureDisplayId}
      onPipActive={onPipActive}
      clickThrough={clickThrough} onClickThrough={onClickThrough}
    />
  )
}
