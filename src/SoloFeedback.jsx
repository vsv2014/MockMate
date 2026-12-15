import { validateSession } from '../shared/rehearsal/engine.js'
import { workspaceTextSize } from './lib/typography.js'
import React, { useEffect, useRef, useState } from 'react'
import { workspaceTheme as T } from './auth/tokens'
import { scoreColor } from './lib/ui'
import { feedbackToText, transcriptToText } from './history'
import { CopyBtn as SharedCopyBtn } from './lib/secondaryUi'

import { apiFetch } from './lib/apiClient'
import './solo-layout.css'

function Ring({ value, size = 128 }) {
  const pct = Math.max(0, Math.min(100, value))
  const r = (size - 14) / 2, c = 2 * Math.PI * r
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={scoreColor(pct)} strokeWidth="8"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} strokeLinecap="round" />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div>
          <div style={{ fontSize: size * 0.28, fontWeight: 600, color: T.text1, lineHeight: 1 }}>{(pct / 10).toFixed(1)}</div>
          <div style={{ fontSize: workspaceTextSize(11), color: T.text3, marginTop: 3 }}>/ 10</div>
        </div>
      </div>
    </div>
  )
}

function CopyBtn({ text, label }) {
  return <SharedCopyBtn text={text} label={label} variant="button" />
}

const panel = { background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, padding: '14px 16px', minWidth: 0 }
const h2 = { margin: '0 0 10px', fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text1 }

function FeedbackHeader({ title, onAgain, actionLabel, disabled = false }) {
  return (
    <header className="mm-solo-feedback-header">
      <h1 style={{ margin: 0, fontSize: workspaceTextSize(24), fontWeight: 600, color: T.text1 }}>{title}</h1>
      <button type="button" disabled={disabled} onClick={onAgain} style={{ minHeight: 44, padding: '0 16px', background: T.accent, color: T.onAccent, border: 'none', borderRadius: T.rCtrl, fontSize: workspaceTextSize(13), fontWeight: 600, cursor: 'pointer', fontFamily: T.font }}>{actionLabel}</button>
    </header>
  )
}

function RehearsalScorecard({ record }) {
  const c = record.comparison
  const evidence = e => e ? '“' + e.quote + '”' : 'No candidate evidence'
  return <section style={panel}>
    <h2 style={h2}>Original requirements: before / after</h2>
    <p>{c.beforeScore}% → {c.afterScore}% · new requirements scored separately: {c.changedScore}%</p>
    {c.original.map(x => <div key={x.id} style={{marginBottom:14}}>
      <strong>{x.name}: {x.before.score}/5 → {x.after.score}/5 ({x.status})</strong>
      <p>Before: {evidence(x.before.evidence)} — {x.before.comment}</p>
      <p>After: {evidence(x.after.evidence)} — {x.after.comment}</p>
    </div>)}
    <h2 style={h2}>Changed requirements</h2>
    {c.changed.map(x => <div key={x.id}><strong>{x.name}: {x.score}/5</strong><p>{evidence(x.evidence)} — {x.comment}</p></div>)}
    <h2 style={h2}>Remaining gaps</h2>
    {c.remainingGaps.length ? <ul>{c.remainingGaps.map(x => <li key={x.id}>{x.name}: {x.action}</li>)}</ul> : <p>No remaining rubric gaps below 4/5.</p>}
    <p><strong>Next exercise:</strong> {c.next.exercise}</p>
    <CopyBtn text={JSON.stringify(record, null, 2)} label="Copy portable rehearsal JSON" />
  </section>
}

// Pair the transcript into Question → Answer items for the timeline.
function pairs(transcript) {
  const out = []
  for (let i = 0; i < transcript.length; i++) {
    if (transcript[i].role === 'interviewer') {
      const next = transcript[i + 1] && transcript[i + 1].role !== 'interviewer' ? transcript[i + 1] : null
      out.push({
        q: transcript[i].text,
        answerIndex: next?.role === 'candidate' ? i + 1 : null,
        a: next?.text ?? null,
        spoken: next?.meta?.spoken,
        hasMeta: !!(next && next.meta && typeof next.meta.spoken === 'boolean'),
      })
    }
  }
  return out
}

export default function SoloFeedback({ report, onAgain, transcript = [], allowRetry = false, retryProvider = '', onAgainLabel = 'Practice again', onAgainDisabled = false }) {
  const [openQ, setOpenQ] = useState(null)
  const [retryIndex, setRetryIndex] = useState(null)

  if (report?.rehearsal) {
    let record
    try { record = validateSession(report.rehearsal) } catch {}
    return <div className="mm-solo-feedback" style={{ maxWidth: 720, fontFamily: T.font }}>
      <FeedbackHeader title="Design rehearsal feedback" onAgain={onAgain} actionLabel={onAgainLabel} disabled={onAgainDisabled} />
      {!record ? <p role="alert">This saved rehearsal is damaged or uses an unsupported rubric. No score is displayed. Your original session remains in History.</p> : record.comparison ? <RehearsalScorecard record={record} /> : <p>Resume this rehearsal in the Interview Kit’s Ready Room.</p>}
    </div>
  }

  if (!report || report.error) {
    const qa = pairs(transcript)
    return (
      <div className="mm-solo-feedback" style={{ maxWidth: 720, fontFamily: T.font }}>
        <FeedbackHeader title="Scoring unavailable" onAgain={onAgain} actionLabel={onAgainLabel} />
        <div role="alert" style={{ ...panel, borderColor: 'rgba(248,113,113,0.35)', background: 'rgba(248,113,113,0.08)', color: '#fca5a5', fontSize: workspaceTextSize(13), lineHeight: 1.5 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{report?._storageWarning ? 'Evaluation and local save need attention' : 'Session saved — evaluation failed'}</div>
          <div>{report?.error || 'The session ended without enough answers to score.'}</div>
          <div style={{ marginTop: 8, color: '#fda4af', fontSize: workspaceTextSize(12) }}>{report?._storageWarning || 'Your transcript is kept in Sessions. You can practice again when ready.'}</div>
        </div>
        {qa.length > 0 && (
          <div style={panel}>
            <h2 style={h2}>What you practiced</h2>
            <div style={{ fontSize: workspaceTextSize(12.5), color: T.text2 }}>{qa.length} question{qa.length === 1 ? '' : 's'} · transcript kept locally</div>
          </div>
        )}
      </div>
    )
  }

  const pct = report.overallScore == null ? null : Math.max(0, Math.min(100, report.overallScore))
  const d = report._delivery
  const qa = pairs(transcript)
  const gaps = (Array.isArray(report.practiceGaps) ? report.practiceGaps : []).slice(0, 3)
    .filter(gap => typeof gap?.action === 'string' && typeof gap.evidence === 'string'
      && qa.some(item => item.answerIndex === gap.answerIndex && item.a?.includes(gap.evidence)))
  const retryItem = allowRetry ? qa.find(item => item.answerIndex === retryIndex && item.a?.trim()) : null
  const recs = report.improvements || []
  const strengths = report.strengths || []
  const answered = qa.filter(x => x.hasMeta)
  const spokenN = answered.filter(x => x.spoken).length
  const typedN = answered.length - spokenN
  const mostlyTyped = answered.length > 0 && typedN >= spokenN

  return (
    <div className="mm-solo-feedback" style={{ fontFamily: T.font }}>
      <FeedbackHeader title="Your feedback" onAgain={onAgain} actionLabel={onAgainLabel} />

      {report._storageWarning && (
        <div role="alert" style={{ ...panel, borderColor: 'rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.08)', color: '#fbbf24', fontSize: workspaceTextSize(12.5), lineHeight: 1.5 }}>
          {report._storageWarning}
        </div>
      )}

      {gaps.length > 0 && (
        <section style={panel}>
          <h2 style={h2}>What to improve next</h2>
          {gaps.map(gap => (
            <div key={gap.answerIndex} style={{ borderTop: `1px solid ${T.border}`, padding: '10px 0', color: T.text2 }}>
              <div>{gap.action}</div>
              <blockquote style={{ margin: '6px 0', overflowWrap: 'anywhere' }}>“{gap.evidence}”</blockquote>
              {allowRetry && <button type="button" style={retryButton} onClick={() => setRetryIndex(gap.answerIndex)}>Retry this question</button>}
            </div>
          ))}
        </section>
      )}
      {retryItem && <AnswerRetry key={retryIndex} item={retryItem} provider={retryProvider} onClose={() => setRetryIndex(null)} />}

      {/* Overall + summary */}
      <div style={{ ...panel, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        {pct != null && <Ring value={pct} />}
        <div style={{ flex: '1 1 190px', minWidth: 0 }}>
          {report.verdict && <div style={{ fontSize: workspaceTextSize(16), fontWeight: 600, color: T.text1, marginBottom: 6 }}>{report.verdict}</div>}
          {report.summary && <div style={{ fontSize: workspaceTextSize(13.5), color: T.text2, lineHeight: 1.6 }}>{report.summary}</div>}
          {answered.length > 0 && (
            <div style={{ fontSize: workspaceTextSize(12), color: T.text3, marginTop: 8 }}>
              Answers: {spokenN} spoken · {typedN} typed
            </div>
          )}
        </div>
      </div>

      {/* Score breakdown */}
      {report.dimensions?.length > 0 && (
        <div style={panel}>
          <h2 style={h2}>Score breakdown</h2>
          <div style={{ fontSize: workspaceTextSize(11.5), color: T.text3, marginBottom: 12, lineHeight: 1.4 }}>
            Overall above is out of 10. Each dimension below is scored out of 5.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {report.dimensions.map((dim, i) => {
              const s = Math.max(0, Math.min(5, Number(dim.score) || 0))
              return (
                <div key={i}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: workspaceTextSize(13), marginBottom: 5 }}>
                    <span style={{ color: T.text1, fontWeight: 500, minWidth: 0 }}>{dim.name}</span>
                    <span style={{ color: scoreColor((s / 5) * 100), fontWeight: 600, flexShrink: 0 }}>{s} / 5</span>
                  </div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.07)', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${(s / 5) * 100}%`, background: scoreColor((s / 5) * 100), borderRadius: 3 }} />
                  </div>
                  {dim.comment && <div style={{ fontSize: workspaceTextSize(11.5), color: T.text3, marginTop: 5, lineHeight: 1.45 }}>{dim.comment}</div>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Strengths + recommendations */}
      {(strengths.length || recs.length) ? (
        <div className="mm-solo-feedback-grid">
          {strengths.length > 0 && (
            <div style={panel}>
              <h2 style={{ ...h2, color: T.success }}>Strengths</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {strengths.map((s, i) => <Bullet key={i} color={T.success} mark="✓">{s}</Bullet>)}
              </div>
            </div>
          )}
          {recs.length > 0 && (
            <div style={panel}>
              <h2 style={{ ...h2, color: T.accentFrom }}>Recommendations</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {recs.slice(0, 5).map((s, i) => <Bullet key={i} color={T.accentFrom} mark={`${i + 1}`}>{s}</Bullet>)}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Delivery (measured locally) */}
      {d && (
        <div style={panel}>
          <h2 style={h2}>Delivery</h2>
          {mostlyTyped && (
            <div role="status" style={{ fontSize: workspaceTextSize(12), color: '#fbbf24', marginBottom: 10, lineHeight: 1.45 }}>
              Most answers were typed — pace/filler stats reflect text, not spoken delivery.
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Stat>{d.words} words</Stat>
            {d.wpm != null && !mostlyTyped && <Stat>{d.wpm} wpm</Stat>}
            <Stat>{d.fillers.count} fillers</Stat>
            {d.jargon?.count > 0 && <Stat>{d.jargon.count} buzzwords</Stat>}
            {d.hedges?.count > 0 && <Stat>{d.hedges.count} hedges</Stat>}
          </div>
          {report.delivery?.tip && !mostlyTyped && (
            <div style={{ fontSize: workspaceTextSize(12.5), color: '#fbbf24', marginTop: 12, lineHeight: 1.5 }}>Next time: {report.delivery.tip}</div>
          )}
        </div>
      )}

      {/* Question timeline */}
      {qa.length > 0 && (
        <div style={panel}>
          <h2 style={h2}>Question timeline</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {qa.map((item, i) => {
              const open = openQ === i
              return (
                <div key={i} style={{ border: `1px solid ${T.border}`, borderRadius: T.rCtrl, overflow: 'hidden' }}>
                  <button type="button" aria-expanded={open} onClick={() => setOpenQ(open ? null : i)}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 12px', background: open ? T.surface2 : 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: T.font }}>
                    <span style={{ width: 24, height: 24, flexShrink: 0, borderRadius: 6, background: 'rgba(20,184,166,0.16)', color: T.accentFrom, display: 'grid', placeItems: 'center', fontSize: workspaceTextSize(11), fontWeight: 700 }}>Q{i + 1}</span>
                    <span style={{ flex: 1, minWidth: 0, fontSize: workspaceTextSize(13), color: T.text1, whiteSpace: open ? 'normal' : 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.q}</span>
                    {item.hasMeta && (
                      <span style={{ flexShrink: 0, fontSize: workspaceTextSize(10), fontWeight: 600, color: item.spoken ? '#5eead4' : T.text3, background: item.spoken ? 'rgba(20,184,166,0.12)' : T.surface2, border: `1px solid ${item.spoken ? 'rgba(20,184,166,0.3)' : T.border}`, borderRadius: 999, padding: '2px 8px' }}>
                        {item.spoken ? 'Spoken' : 'Typed'}
                      </span>
                    )}
                    <span style={{ color: T.text3, fontSize: workspaceTextSize(12) }}>{open ? '▾' : '▸'}</span>
                  </button>
                  {open && (
                    <div style={{ padding: '6px 12px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ fontSize: workspaceTextSize(10.5), fontWeight: 600, color: T.text3, letterSpacing: '0.04em' }}>YOUR ANSWER</div>
                        {item.hasMeta && (
                          <span style={{ fontSize: workspaceTextSize(10), color: item.spoken ? '#5eead4' : T.text3 }}>
                            {item.spoken ? 'Spoken (voice contributed)' : 'Typed'}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: workspaceTextSize(13), color: T.text2, lineHeight: 1.6 }}>{item.a || <span style={{ color: T.text3, fontStyle: 'italic' }}>No answer recorded.</span>}</div>
                      {allowRetry && item.answerIndex !== null && item.a?.trim() && <button type="button" style={{ ...retryButton, alignSelf: 'flex-start' }} onClick={() => setRetryIndex(item.answerIndex)}>Retry this question</button>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <CopyBtn text={feedbackToText(report)} label="Copy feedback" />
        {transcript.length > 0 && <CopyBtn text={transcriptToText(transcript)} label="Copy transcript" />}
      </div>
    </div>
  )
}

const retryButton = {
  padding: '8px 12px', border: `1px solid ${T.border}`, borderRadius: T.rCtrl,
  background: T.surface2, color: T.text1, fontFamily: T.font, cursor: 'pointer',
}

function AnswerRetry({ item, provider, onClose }) {
  const [answer, setAnswer] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function compare(event) {
    event.preventDefault()
    if (request.current || !answer.trim()) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError('')
    setRows(null)
    try {
      const response = await apiFetch('/api/evaluate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        timeoutMs: 60000, signal: controller.signal,
        body: JSON.stringify({
          transcript: [{ role: 'interviewer', text: item.q }, { role: 'candidate', text: item.a }],
          provider, retry: { answerIndex: 1, answer },
        }),
      })
      const data = await response.json()
      if (!response.ok || !Array.isArray(data.report?.retryComparison)) {
        throw new Error(data.error || 'Answer comparison is unavailable. Try again.')
      }
      if (!controller.signal.aborted) setRows(data.report.retryComparison)
    } catch (err) {
      if (!controller.signal.aborted) setError(err.name === 'AbortError' ? 'Comparison timed out. Try again.' : err.message)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  return (
    <form onSubmit={compare} style={{ ...panel, display: 'grid', gap: 10, color: T.text2 }}>
      <h2 style={{ ...h2, margin: 0 }}>Retry this question</h2>
      <div style={{ color: T.text1, overflowWrap: 'anywhere' }}>{item.q}</div>
      <details><summary>Original answer</summary><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.a}</p></details>
      <label>
        Your new answer
        <textarea autoFocus value={answer} onChange={event => { setAnswer(event.target.value); setRows(null) }}
          rows={5} maxLength={6000} disabled={pending}
          style={{ display: 'block', width: '100%', boxSizing: 'border-box', padding: 8, marginTop: 6,
            font: 'inherit', background: T.surface2, color: T.text1, border: `1px solid ${T.border}`, borderRadius: T.rCtrl }} />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="submit" style={retryButton} disabled={pending || !answer.trim()}>{pending ? 'Comparing…' : 'Compare answers'}</button>
        <button type="button" style={retryButton} onClick={onClose}>Close retry</button>
      </div>
      {error && <div role="alert">{error}</div>}
      <div aria-live="polite">
        {rows?.map(row => <p key={row.name}><strong>{row.name}</strong> · {row.before}/5 → {row.after}/5<br />{row.comment}</p>)}
      </div>
    </form>
  )
}

function Bullet({ children, color, mark }) {
  return (
    <div style={{ display: 'flex', gap: 9, fontSize: workspaceTextSize(13), color: T.text2, lineHeight: 1.5 }}>
      <span style={{ flexShrink: 0, width: 18, height: 18, borderRadius: 5, background: `${color}22`, color, display: 'grid', placeItems: 'center', fontSize: workspaceTextSize(10.5), fontWeight: 700, marginTop: 1 }}>{mark}</span>
      <span>{children}</span>
    </div>
  )
}
function Stat({ children }) {
  return <span style={{ fontSize: workspaceTextSize(11.5), color: T.text2, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 999, padding: '4px 11px' }}>{children}</span>
}
