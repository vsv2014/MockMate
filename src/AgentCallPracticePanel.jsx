import { useEffect, useRef, useState } from 'react'
import { T } from './auth/tokens'
import { S } from './lib/secondaryUi'
import { workspaceTextSize } from './lib/typography'
import { activeAccountScope } from './lib/accountScope'
import { isManaged } from './lib/aiMode'
import { downloadTextFile } from './lib/clipboard'
import {
  agentCallAvailability, agentCallFeedbackDraft, agentCallReviewTranscript,
  agentCallStatus, connectAgentCallVoice, endAgentCallPractice,
  speakAgentCall, startAgentCallPractice,
} from './lib/agentCallClient'

const inputStyle = { ...S.input, width: '100%', boxSizing: 'border-box' }

/**
 * Duo lobby → AgentCall external practice meeting. The bot joins a real
 * Meet/Teams/Zoom call as a disclosed AI interviewer with explicit consent.
 * This panel never sends résumé/profile content to the provider: start sends
 * only purpose + consent flags + meeting URL; speak sends bounded question
 * text the user typed here.
 */
export default function AgentCallPracticePanel({ scope }) {
  const [available, setAvailable] = useState(false)
  const [meetingUrl, setMeetingUrl] = useState('')
  const [consent, setConsent] = useState(false)
  const [disclosure, setDisclosure] = useState(false)
  const [candidateId, setCandidateId] = useState('')
  const [interviewerId, setInterviewerId] = useState('')
  const [question, setQuestion] = useState('')
  const [practiceId, setPracticeId] = useState('')
  const [status, setStatus] = useState('')
  const [transcript, setTranscript] = useState(null)
  const [reviewed, setReviewed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(null)
  const eligible = () => isManaged() && scope !== 'guest' && scope === activeAccountScope()

  useEffect(() => {
    const controller = new AbortController()
    void agentCallAvailability(scope, controller.signal).then(result => {
      if (!controller.signal.aborted) setAvailable(result.available)
    })
    return () => { controller.abort(); pending.current?.abort() }
  }, [scope])

  async function run(action) {
    if (!eligible() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true); setError('')
    try {
      const result = await action(controller.signal)
      if (pending.current === controller && eligible() && result) return result
    } catch {
      if (pending.current === controller && eligible()) {
        setError('AgentCall request failed. Check call status before retrying — provider actions may already have happened.')
      }
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
    return null
  }

  const canStart = meetingUrl.trim() && consent && disclosure
  const canConnect = practiceId && candidateId.trim() && interviewerId.trim()

  return (
    <section style={S.panel} aria-label="AgentCall external practice meeting">
      <div style={{ fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text1 }}>External practice meeting (AgentCall)</div>
      {!available || !eligible() ? (
        <p role="status" style={S.note}>AgentCall practice is unavailable for this account. Duo rooms with a human helper still work as before.</p>
      ) : (
        <>
          <p style={{ fontSize: workspaceTextSize(12), color: T.text3 }}>
            A disclosed AI interviewer bot (MockMate Practice Interviewer) joins your Meet/Teams/Zoom link for a
            consented practice conversation. No résumé or profile is sent. Calls are capped at 15 minutes.
          </p>
          <label htmlFor="agentcall-meeting-url" style={S.lbl}>Meeting link (Meet, Teams or Zoom)</label>
          <input id="agentcall-meeting-url" style={inputStyle} value={meetingUrl} disabled={busy || !!practiceId}
            onChange={event => setMeetingUrl(event.target.value)} placeholder="https://meet.google.com/abc-defg-hij" />
          <label style={{ display: 'flex', gap: 6, fontSize: workspaceTextSize(12), color: T.text2 }}>
            <input type="checkbox" checked={consent} disabled={busy || !!practiceId} onChange={event => setConsent(event.target.checked)} />
            I confirm every participant consents to this AI practice recording/transcription.
          </label>
          <label style={{ display: 'flex', gap: 6, fontSize: workspaceTextSize(12), color: T.text2 }}>
            <input type="checkbox" checked={disclosure} disabled={busy || !!practiceId} onChange={event => setDisclosure(event.target.checked)} />
            Show the provider disclosure message when the bot joins.
          </label>
          {!practiceId ? (
            <button type="button" style={S.btnSecondary} disabled={!canStart || busy} onClick={() => run(async signal => {
              const started = await startAgentCallPractice(scope, {
                purpose: 'mock-interview', participantConsent: consent,
                providerDisclosure: disclosure, meetingUrl: meetingUrl.trim(),
              }, signal)
              setPracticeId(started.practiceId); setStatus(started.status)
              return started
            })}>Start practice call</button>
          ) : (
            <>
              <p role="status" style={S.note}>
                Practice: {practiceId} · Status: {status || 'unknown'} · Voice transcript is captured only after you connect the voice bridge below.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={S.btnGhost} disabled={busy} onClick={() => run(async signal => {
                  const next = await agentCallStatus(scope, practiceId, signal)
                  setStatus(next.status); return next
                })}>Refresh status</button>
                <button type="button" style={S.btnGhost} disabled={busy} onClick={() => run(async signal => {
                  const ended = await endAgentCallPractice(scope, practiceId, signal)
                  setStatus(ended.status); setPracticeId(''); setTranscript(null)
                  return ended
                })}>End call</button>
              </div>
              <label htmlFor="agentcall-candidate-id" style={S.lbl}>Candidate speaker ID (from the meeting participant list)</label>
              <input id="agentcall-candidate-id" style={inputStyle} value={candidateId} disabled={busy}
                onChange={event => setCandidateId(event.target.value)} />
              <label htmlFor="agentcall-interviewer-id" style={S.lbl}>Interviewer (bot) speaker ID</label>
              <input id="agentcall-interviewer-id" style={inputStyle} value={interviewerId} disabled={busy}
                onChange={event => setInterviewerId(event.target.value)} />
              <button type="button" style={S.btnSecondary} disabled={!canConnect || busy} onClick={() => run(async signal => {
                const connected = await connectAgentCallVoice(scope, practiceId, [
                  { speakerId: candidateId.trim(), role: 'candidate' },
                  { speakerId: interviewerId.trim(), role: 'interviewer' },
                ], signal)
                setStatus(connected.status); return connected
              })}>Connect voice + transcript</button>
              <label htmlFor="agentcall-question" style={S.lbl}>Practice question for the bot to ask</label>
              <input id="agentcall-question" style={inputStyle} value={question} disabled={busy} maxLength={1000}
                onChange={event => setQuestion(event.target.value)} />
              <button type="button" style={S.btnGhost} disabled={!question.trim() || busy} onClick={() => run(async signal => {
                const spoke = await speakAgentCall(scope, practiceId, question.trim(), signal)
                setQuestion(''); return spoke
              })}>Ask via bot (TTS)</button>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={S.btnGhost} disabled={busy} onClick={() => run(async signal => {
                  const review = await agentCallReviewTranscript(scope, practiceId, signal)
                  setTranscript(review); return review
                })}>Review transcript</button>
                <button type="button" style={S.btnGhost} disabled={busy} onClick={() => run(async signal => {
                  const draft = await agentCallFeedbackDraft(scope, practiceId, reviewed, signal)
                  downloadTextFile(`mockmate-agentcall-draft-${practiceId}.json`, JSON.stringify(draft, null, 2), 'application/json')
                  return draft
                })}>Download reviewed feedback draft</button>
              </div>
              <label style={{ display: 'flex', gap: 6, fontSize: workspaceTextSize(12), color: T.text2 }}>
                <input type="checkbox" checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
                I reviewed the transcript above for accuracy and consent before using the draft.
              </label>
              {transcript && (
                <div role="status" style={S.note}>
                  {transcript.transcript?.length
                    ? transcript.transcript.map((turn, index) => (
                        <div key={index}><strong>{turn.role}:</strong> {turn.text}</div>
                      ))
                    : 'No final transcript turns captured yet.'}
                  {transcript.reviewRequired && <div>Coverage needs review before feedback.</div>}
                </div>
              )}
            </>
          )}
          {error && <p role="alert" style={S.note}>{error}</p>}
        </>
      )}
    </section>
  )
}
