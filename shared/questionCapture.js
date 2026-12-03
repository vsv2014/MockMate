/**
 * Question boundary detection + stabilization (M2).
 * Does NOT commit solely because Deepgram emitted one final fragment.
 */

import { normalizeCaptureText, isDuplicateQuestion, sanitizeCaptureText, repairInterviewTerms } from './transcriptBuffer.js'
import { isLogisticalCheck } from './interviewClassify.js'

export const QUESTION_CAPTURE_VERSION = 'question_capture_v2_bounded'

/** Incomplete / wait-for-more shapes */
const INCOMPLETE_OPENERS = /^(can you design|how would you design|how would you|what about|how about|tell me about(?: a time)?|tell me about|walk me through|describe|explain|why(?:\s+\w+)?|what are|what is|what was|given an|design a|design an|let'?s (?:start|switch|do)|okay\.?\s*(?:forget|let'?s)?)$/i
const INCOMPLETE_TRAILING = /\b(design a|design an|tell me about(?: a time)?|how would you|what about|can you|walk me through)\s*$/i
const CORRECTION_MARK = /(?:\b(?:actually|no,?\s*i meant|rather|i mean|i(?:'m| am) asking|what i(?:'m| am) saying is|let me (?:repeat|rephrase)|i(?:'ll| will) repeat(?: the question)?|you(?:'re| are) answering (?:it )?wrong)\b|\bwait[,.!]+(?:\s*wait[,.!]+)*)/i
const REVISION_SIGNAL = /^(?:(?:ai\s+)?(?:wait|sorry|no|hold on|one second)[,.!\s]*)+(?:i(?:'ll| will) repeat|let me (?:repeat|rephrase)|you(?:'re| are) answering (?:it )?wrong)?[,.!\s]*$/i
const REFINEMENT_SIGNAL = /^(?:so\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:write|show|give|provide|do)\s+(?:it|that|this)(?:\s+(?:as|in|using|with)\b[\s\S]*)?[?.!]*$|^(?:be\s+)?brief(?:ly)?(?:\s+about it)?[?.!]*$/i

const INTERROGATIVE = /\b(tell me|describe|explain|how would|how do|how does|what is|what are|what was|what were|what about|how about|walk me|can you|could you|would you|why did|why do|why is|why are|why use|have you|give me|when did|where did|design (?:a|an|the)|given an?)\b/i

// Turn-1 system-audio openers (blast-radius review fix): relax the gates ONLY for
// imperative interview openers. Greetings ("Good morning."), interviewer
// self-introductions, agenda-setting, and pleasantries must NEVER commit as questions.
const SYSTEM_TURN1_OPENERS = /^(?:[\s,.!]*(?:so|okay|ok|alright|right|great|sure|now|first|then|please)[\s,.!]+)*(?:introduce yourself|tell (?:me|us) about|walk (?:me|us) through|describe yourself|give (?:me|us) (?:a |your |an )?(?:brief |quick )?(?:introduction|overview|background|summary)|start (?:by|with)|i(?:'d| would) love to hear about|share (?:a bit|some|a little) about|can i (?:get|have) (?:you to introduce yourself|an introduction|a brief introduction))\b/i

/**
 * Measured stabilization windows (ms) — not a blind 2–3s everywhere.
 * Tuned for: fast commit on complete ? ; accumulate on incomplete openers.
 */
export const STABILIZE_MS = {
  completeQuestionMark: 700,
  completeInterrogative: 900,
  likelyComplete: 1100,
  incomplete: 1400,
  unknownSpeaker: 1500,
  maxAccumulate: 4500,
  hardExpire: 6500,
}

/**
 * @returns {{
 *   action: 'reject'|'wait'|'stabilize'|'commit',
 *   reason: string,
 *   waitMs: number,
 *   confidence: number,
 *   completeness: 'incomplete'|'likely'|'complete',
 * }}
 */
export function assessQuestionBoundary({
  text = '',
  silenceMs = 0,
  isFinal = false,
  speakerRole = 'unknown',
  hadPriorQuestion = false,
  laneAgeMs = 0,
  source = null,
} = {}) {
  const q = String(text || '').trim()
  if (!q) {
    return { action: 'reject', reason: 'empty', waitMs: 0, confidence: 0, completeness: 'incomplete' }
  }

  // Turn-1 system-audio boost (blast-radius review hardened): system/loopback capture
  // is, by construction, the meeting audio — no candidate mic, no diarization wait.
  // The FIRST interviewer prompt is frequently a short imperative ("Introduce
  // yourself.") that generic gates would reject or stall on. Relaxation applies ONLY
  // to known imperative openers (SYSTEM_TURN1_OPENERS) — greetings, interviewer
  // self-introductions, agenda-setting and pleasantries keep the strict gates.
  const systemTurn1 = source === 'system' && !hadPriorQuestion && SYSTEM_TURN1_OPENERS.test(q)

  if (isLogisticalCheck(q)) {
    return { action: 'reject', reason: 'logistical_check', waitMs: 0, confidence: 1, completeness: 'complete' }
  }

  if (speakerRole === 'candidate') {
    return { action: 'reject', reason: 'candidate_speech', waitMs: 0, confidence: 0, completeness: 'incomplete' }
  }

  const words = q.split(/\s+/).filter(Boolean).length
  const hasQ = /\?\s*$/.test(q)
  const incomplete = isIncompleteUtterance(q)
  const interrogative = INTERROGATIVE.test(q) || hasQ
  const shortFollowUp = words <= 3 && hadPriorQuestion && (hasQ || /^(why|how|and then|what if|what about|how about)\b/i.test(q))

  let completeness = 'incomplete'
  if (!incomplete && (hasQ || (interrogative && words >= 6) || shortFollowUp)) completeness = 'complete'
  else if (!incomplete && interrogative && words >= 4) completeness = 'likely'
  else if (!incomplete && words >= 10 && interrogative) completeness = 'likely'
  else if (systemTurn1 && !incomplete && words >= 2) completeness = 'likely'

  if (speakerRole === 'unknown') {
    // Never confidently treat unknown as interviewer on weak evidence.
    if (!(hasQ && words >= 5) && !(interrogative && words >= 8)) {
      if (silenceMs < STABILIZE_MS.unknownSpeaker && laneAgeMs < STABILIZE_MS.maxAccumulate) {
        return {
          action: 'wait',
          reason: 'speaker_unknown',
          waitMs: STABILIZE_MS.unknownSpeaker,
          confidence: 0.25,
          completeness,
        }
      }
      if (!hasQ && words < 8) {
        return { action: 'reject', reason: 'speaker_unknown', waitMs: 0, confidence: 0.2, completeness }
      }
    }
  }

  if (incomplete || completeness === 'incomplete') {
    if (laneAgeMs >= STABILIZE_MS.maxAccumulate && interrogative && words >= 5) {
      return {
        action: 'commit',
        reason: 'max_accumulate',
        waitMs: 0,
        confidence: 0.55,
        completeness: 'likely',
      }
    }
    if (laneAgeMs >= STABILIZE_MS.hardExpire) {
      return { action: 'reject', reason: 'stale_incomplete', waitMs: 0, confidence: 0.15, completeness: 'incomplete' }
    }
    return {
      action: 'wait',
      reason: 'incomplete',
      waitMs: STABILIZE_MS.incomplete,
      confidence: 0.35,
      completeness: 'incomplete',
    }
  }

  if (!interrogative && !shortFollowUp && words < 8 && !(systemTurn1 && words >= 2)) {
    return { action: 'reject', reason: 'low_confidence', waitMs: 0, confidence: 0.2, completeness }
  }

  const waitMs = hasQ
    ? STABILIZE_MS.completeQuestionMark
    : completeness === 'complete'
      ? STABILIZE_MS.completeInterrogative
      : STABILIZE_MS.likelyComplete

  // Silence / finality gate
  const silenceOk = silenceMs >= waitMs || (isFinal && silenceMs >= Math.min(waitMs, 200))
  if (!silenceOk && laneAgeMs < STABILIZE_MS.maxAccumulate) {
    return {
      action: 'stabilize',
      reason: hasQ ? 'stabilizing_terminal' : 'stabilizing',
      waitMs,
      confidence: completeness === 'complete' ? 0.8 : 0.6,
      completeness,
    }
  }

  return {
    action: 'commit',
    reason: hasQ ? 'terminal_question' : (shortFollowUp ? 'short_follow_up' : 'semantic_complete'),
    waitMs: 0,
    confidence: Math.min(0.99, (completeness === 'complete' ? 0.92 : 0.75) + (systemTurn1 ? 0.25 : 0)),
    completeness,
  }
}

export function isIncompleteUtterance(text) {
  const q = sanitizeCaptureText(text).replace(/\s+/g, ' ')
  if (!q) return true
  if (/\?\s*$/.test(q)) return false
  if (INCOMPLETE_OPENERS.test(q)) return true
  if (INCOMPLETE_TRAILING.test(q)) return true
  // Ends mid-phrase without object
  if (/\b(a|an|the|about|design|for|with|to|of|write|explain|tell|related|using|against|as|like|maybe|please)\s*$/i.test(q)) return true
  if (/\b(can|could|would|do) you (?:please )?(?:write|explain|tell|show|give|try)\s*$/i.test(q)) return true
  // "design a booking" without system/app/feature — still incomplete
  if (/\bdesign (?:a|an|the) \w{3,20}$/i.test(q) && !/\b(system|service|app|feature|platform|pipeline|architecture|layer|cache|database)\b/i.test(q)) {
    return true
  }
  // Very short interrogative stem
  const words = q.split(/\s+/).filter(Boolean).length
  if (words <= 3 && /^(what|why|how|can|could|would|tell|describe|explain|design)\b/i.test(q) && !/\?$/.test(q)) {
    return true
  }
  return false
}

/**
 * Apply interviewer self-correction inside one candidate window.
 * "How would you design Redis—actually, how would you design the whole caching layer?"
 */
export function applyUtteranceCorrection(text) {
  const raw = sanitizeCaptureText(text)
  if (!CORRECTION_MARK.test(raw)) return raw
  // Prefer text after the last correction marker
  const parts = raw.split(CORRECTION_MARK)
  if (parts.length < 2) return raw
  const last = parts[parts.length - 1].replace(/^[\s,.—\-]+/, '').trim()
  return last || raw
}

export function isRevisionSignal(text) {
  return REVISION_SIGNAL.test(sanitizeCaptureText(text))
}

export function isRefinementSignal(text) {
  const clean = sanitizeCaptureText(text)
  return REFINEMENT_SIGNAL.test(clean) || /^(?:please\s+)?(?:draw(?:\s+(?:it|that|the diagram|the architecture))?|show (?:me )?(?:the )?(?:code|snippet|diagram)|explain (?:the )?(?:architecture|code)|give (?:me )?(?:an? )?example)[?.!]*$/i.test(clean)
}

/**
 * Create capture controller: buffer → candidate → stabilize → commit.
 */
export function createQuestionCaptureController(opts = {}) {
  const {
    buffer,
    setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
    now = () => Date.now(),
    onCandidate = () => {},
    onCommitted = () => {},
    onReject = () => {},
    onLive = () => {},
    onDebug = () => {},
    onRevision = () => {},
    onRefinement = () => {},
    // Called when a complete or likely-complete question is only waiting for the
    // silence window. `text` is exactly what commitCurrent() would commit now, so a
    // consumer can prepare (but not show) the answer during the wait.
    onStabilizing = () => {},
    getHadPriorQuestion = () => false,
    getLastCommittedText = () => '',
    getAudioSource = () => null,
  } = opts

  let stabilizeTimer = null
  let silenceTimer = null
  let candidate = null // { id, text, speaker, createdAt, revisionCount, status }
  let lastSilenceAt = now()
  const metrics = {
    candidates: 0,
    commits: 0,
    rejects: 0,
    revisions: 0,
    duplicates: 0,
    timeToCommitMs: [],
    candidateDurationMs: [],
  }

  function debug(stage, detail = {}) {
    onDebug({ stage, ts: now(), ...detail })
  }

  function clearTimers() {
    if (stabilizeTimer) { clearTimeoutFn(stabilizeTimer); stabilizeTimer = null }
    if (silenceTimer) { clearTimeoutFn(silenceTimer); silenceTimer = null }
  }

  function ensureCandidate(text, speaker) {
    const cleaned = repairInterviewTerms(applyUtteranceCorrection(text), getLastCommittedText())
    if (!candidate) {
      candidate = {
        id: `qc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        text: cleaned,
        rawTranscript: text,
        speaker,
        createdAt: now(),
        revisionCount: 0,
        status: 'candidate',
      }
      metrics.candidates += 1
      onCandidate({ ...candidate })
      debug('QUESTION_CANDIDATE', { questionId: candidate.id, text: cleaned, speaker })
      return candidate
    }
    if (normalizeCaptureText(cleaned) !== normalizeCaptureText(candidate.text)) {
      candidate.text = cleaned
      candidate.rawTranscript = text
      candidate.revisionCount += 1
      candidate.status = 'stabilizing'
      metrics.revisions += 1
      onCandidate({ ...candidate })
      debug('QUESTION_REVISION', { questionId: candidate.id, text: cleaned, revisionCount: candidate.revisionCount })
    }
    return candidate
  }

  function reject(reason, detail = {}) {
    metrics.rejects += 1
    debug('QUESTION_REJECT', { reason, ...detail })
    onReject(reason, detail)
  }

  function commitCurrent(reason) {
    if (!candidate) return null
    const text = repairInterviewTerms(applyUtteranceCorrection(candidate.text), getLastCommittedText())
    const last = getLastCommittedText()
    if (last && isDuplicateQuestion(text, last)) {
      metrics.duplicates += 1
      reject('duplicate', { text })
      candidate = null
      buffer.clearLane()
      clearTimers()
      return null
    }
    const committed = {
      ...candidate,
      text,
      normalizedTranscript: normalizeCaptureText(text),
      status: 'committed',
      commitReason: reason,
      committedAt: now(),
      captureLatencyMs: now() - candidate.createdAt,
    }
    metrics.commits += 1
    metrics.timeToCommitMs.push(committed.captureLatencyMs)
    metrics.candidateDurationMs.push(committed.captureLatencyMs)
    debug('QUESTION_COMMITTED', {
      questionId: committed.id,
      text: committed.text,
      reason,
      captureLatencyMs: committed.captureLatencyMs,
      revisions: committed.revisionCount,
    })
    onCommitted(committed)
    candidate = null
    buffer.clearLane()
    clearTimers()
    return committed
  }

  function scheduleEvaluate(waitMs) {
    clearTimers()
    const w = Math.max(50, waitMs || STABILIZE_MS.likelyComplete)
    stabilizeTimer = setTimeoutFn(() => {
      stabilizeTimer = null
      evaluate({ silenceMs: now() - lastSilenceAt, isFinal: true })
    }, w)
  }

  function evaluate({ silenceMs = 0, isFinal = false } = {}) {
    const lane = buffer.getLane()
    if (!lane || !lane.text) return null

    if (lane.speaker === 'candidate') {
      reject('candidate_speech', { text: lane.text })
      buffer.clearLane()
      clearTimers()
      candidate = null
      return null
    }

    const assessment = assessQuestionBoundary({
      text: applyUtteranceCorrection(lane.text),
      silenceMs,
      isFinal,
      speakerRole: lane.speaker,
      hadPriorQuestion: getHadPriorQuestion(),
      laneAgeMs: now() - lane.startedAt,
      source: getAudioSource(),
    })

    debug('BOUNDARY', { ...assessment, text: lane.text, speaker: lane.speaker, silenceMs })

    if (assessment.action === 'reject') {
      reject(assessment.reason, { text: lane.text, speaker: lane.speaker })
      // Keep accumulating if incomplete was already shown as unclear — don't wipe live UI aggressively
      if (assessment.reason === 'low_confidence' || assessment.reason === 'speaker_unknown') {
        onLive({ text: lane.text, status: 'unclear', reason: assessment.reason })
      }
      // Never let a rejected lane survive for minutes and inflate the next
      // question's latency/context. A fresh STT fragment starts a fresh lane.
      if (assessment.reason === 'logistical_check' || assessment.reason === 'stale_incomplete' || (now() - lane.startedAt >= STABILIZE_MS.hardExpire)) {
        candidate = null
        buffer.clearLane()
        clearTimers()
      }
      return assessment
    }

    ensureCandidate(lane.text, lane.speaker)

    if (assessment.action === 'wait' || assessment.action === 'stabilize') {
      if (candidate) candidate.status = 'stabilizing'
      onLive({ text: candidate?.text || lane.text, status: assessment.action, reason: assessment.reason })
      scheduleEvaluate(assessment.waitMs)
      // Only question-shaped text that is merely waiting for silence; incomplete
      // openers and unknown speakers ('wait') never trigger early preparation.
      if (assessment.action === 'stabilize' && candidate) {
        const commitText = repairInterviewTerms(applyUtteranceCorrection(candidate.text), getLastCommittedText())
        const last = getLastCommittedText()
        if (commitText && !(last && isDuplicateQuestion(commitText, last))) {
          try {
            onStabilizing({
              questionId: candidate.id, text: commitText, waitMs: assessment.waitMs,
              completeness: assessment.completeness, reason: assessment.reason,
            })
          } catch {}
        }
      }
      return assessment
    }

    if (assessment.action === 'commit') {
      return { ...assessment, committed: commitCurrent(assessment.reason) }
    }
    return assessment
  }

  /**
   * Ingest STT fragment (interim or final).
   */
  function ingest(fragment) {
    lastSilenceAt = now()
    let incoming = sanitizeCaptureText(fragment?.text)
    const candidateSpeech = buffer.roleFromMeta(fragment?.meta) === 'candidate'
    if (!candidateSpeech) {
      if (isRevisionSignal(incoming)) {
        debug('QUESTION_REVISION_SIGNAL', { text: incoming })
        onRevision({ text: incoming, reason: 'interviewer_revision' })
        reset()
        onLive({ text: '', status: 'listening', reason: 'interviewer_revision' })
        return { liveText: '', flushed: null, rejected: 'revision_signal' }
      }
      const correctedIncoming = applyUtteranceCorrection(incoming)
      if (correctedIncoming && normalizeCaptureText(correctedIncoming) !== normalizeCaptureText(incoming)) {
        debug('QUESTION_REVISION_CONTINUATION', { text: incoming, corrected: correctedIncoming })
        onRevision({ text: incoming, correctedText: correctedIncoming, reason: 'interviewer_revision_continuation' })
        reset()
        incoming = correctedIncoming
      }
      if (isRefinementSignal(incoming) && getHadPriorQuestion()) {
        debug('QUESTION_REFINEMENT', { text: incoming })
        onRefinement({ text: incoming, reason: 'interviewer_refinement' })
        reset()
        onLive({ text: '', status: 'listening', reason: 'interviewer_refinement' })
        return { liveText: '', flushed: null, rejected: 'refinement_signal' }
      }
    }
    fragment = { ...fragment, text: incoming }

    // A lane that has been silent past the hard boundary belongs to an old
    // utterance. Drop it before pushing the new fragment; otherwise the buffer
    // can join a weak old phrase to a clear new question and report minute-scale
    // capture latency.
    const priorLane = buffer.getLane()
    const fragmentTs = Number(fragment.ts) || now()
    if (priorLane?.text && fragmentTs - priorLane.updatedAt >= STABILIZE_MS.hardExpire) {
      reject('stale_gap', { text: priorLane.text, idleMs: fragmentTs - priorLane.updatedAt })
      candidate = null
      buffer.clearLane()
      clearTimers()
    }
    const result = buffer.push(fragment)

    // Flushed prior speaker lane — evaluate it as possible question
    if (result.flushed?.text && result.flushed.speaker !== 'candidate') {
      ensureCandidate(result.flushed.text, result.flushed.speaker)
      const snap = { ...buffer.getLane() }
      // Temporarily evaluate flushed text
      const flushedAssessment = assessQuestionBoundary({
        text: applyUtteranceCorrection(result.flushed.text),
        silenceMs: STABILIZE_MS.completeInterrogative,
        isFinal: true,
        speakerRole: result.flushed.speaker,
        hadPriorQuestion: getHadPriorQuestion(),
        laneAgeMs: STABILIZE_MS.maxAccumulate,
        source: getAudioSource(),
      })
      if (flushedAssessment.action === 'commit' || flushedAssessment.completeness !== 'incomplete') {
        // Restore candidate to flushed text and commit
        if (candidate) {
          candidate.text = applyUtteranceCorrection(result.flushed.text)
        } else {
          ensureCandidate(result.flushed.text, result.flushed.speaker)
        }
        commitCurrent(flushedAssessment.reason || 'speaker_switch_flush')
      } else {
        reject('incomplete_speaker_switch', { text: result.flushed.text })
        candidate = null
      }
      // Continue with new lane (snap unused intentionally — buffer already has new lane)
      void snap
    }

    if (candidateSpeech) {
      reject('candidate_speech', { text: result.liveText || fragment.text })
      onLive({ text: '', status: 'listening', reason: 'candidate_speech' })
      buffer.clearLane()
      clearTimers()
      return result
    }

    onLive({ text: result.liveText, status: 'listening' })

    if (fragment.isFinal) {
      evaluate({ silenceMs: 0, isFinal: true })
    } else {
      // Soft evaluate on interim for early candidate visibility
      const lane = buffer.getLane()
      if (lane?.text && !isIncompleteUtterance(lane.text) && INTERROGATIVE.test(lane.text)) {
        ensureCandidate(lane.text, lane.speaker)
      }
      scheduleEvaluate(STABILIZE_MS.incomplete)
    }
    return result
  }

  function notifySilence(ms) {
    lastSilenceAt = now() - ms
    return evaluate({ silenceMs: ms, isFinal: true })
  }

  function forceCommit() {
    const lane = buffer.getLane()
    if (lane?.text) ensureCandidate(lane.text, lane.speaker)
    return commitCurrent('force')
  }

  function reset() {
    clearTimers()
    candidate = null
    buffer.clearLane()
  }

  function getMetrics() {
    const t = metrics.timeToCommitMs
    return {
      ...metrics,
      avgTimeToCommitMs: t.length ? Math.round(t.reduce((a, b) => a + b, 0) / t.length) : null,
      questionCaptureSuccessHint: metrics.commits,
    }
  }

  function getCandidate() {
    return candidate ? { ...candidate } : null
  }

  return {
    version: QUESTION_CAPTURE_VERSION,
    ingest,
    evaluate,
    notifySilence,
    forceCommit,
    reset,
    getMetrics,
    getCandidate,
    clearTimers,
  }
}

export function formatCaptureDebugLine(evt = {}) {
  const parts = [
    '[mm-capture]',
    evt.stage || '?',
    evt.questionId ? `id=${evt.questionId}` : null,
    evt.reason ? `reason=${evt.reason}` : null,
    evt.action ? `action=${evt.action}` : null,
    evt.text ? `text=${JSON.stringify(String(evt.text).slice(0, 80))}` : null,
    evt.captureLatencyMs != null ? `commitMs=${evt.captureLatencyMs}` : null,
  ]
  return parts.filter(Boolean).join(' ')
}
