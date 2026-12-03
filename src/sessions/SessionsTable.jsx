import React from 'react'
import { workspaceTheme as T } from '../auth/tokens'
import { workspaceTextSize } from '../lib/typography.js'
import { scoreColor } from '../lib/ui'

export function SessionsTable({ sessions = [], onOpen, onDelete, onRetryEvaluation, evaluationRetryId = null }) {
  if (!sessions.length) {
    return (
      <div style={{ background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, padding: '40px 24px', textAlign: 'center', color: T.text3, fontSize: workspaceTextSize(13), lineHeight: 1.6 }}>
        No saved sessions yet. Your saved practice and Live sessions appear here on this machine.
      </div>
    )
  }
  const cols = 'minmax(170px, 1.8fr) minmax(80px, .9fr) 60px 60px minmax(150px, 172px)'
  const cell = { padding: '12px 14px', fontSize: workspaceTextSize(12.5), color: T.text2, display: 'flex', alignItems: 'center', minWidth: 0 }
  return (
    <div role="table" aria-label="Saved interview sessions" style={{ background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, overflowX: 'auto' }}>
      <div role="row" style={{ display: 'grid', gridTemplateColumns: cols, background: T.surface2, borderBottom: `1px solid ${T.border}` }}>
        {['Session', 'Date', 'Score', 'Msgs', 'Actions'].map((h, i) => (
          <div key={i} role="columnheader" style={{ ...cell, fontSize: workspaceTextSize(10.5), fontWeight: 600, letterSpacing: '0.05em', color: T.text3, textTransform: 'uppercase' }}>{h}</div>
        ))}
      </div>
      {sessions.map((s, i) => {
        const label = s.kitSnapshot?.name || s.setup?.kitName || s.label || 'Interview'
        const date = new Date(s.ts)
        const dateLabel = Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
        return (
          <div key={s.id} role="row" style={{ display: 'grid', gridTemplateColumns: cols, borderBottom: i < sessions.length - 1 ? `1px solid ${T.border}` : 'none' }}
            onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.02)'}
            onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
            <div role="cell" style={{ ...cell, padding: 0 }}>
              <button type="button" onClick={() => onOpen?.(s)} data-pi-target="history_session_open" aria-label={`Open session ${label}`}
                style={{ ...cell, width: '100%', height: '100%', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', gap: 2, background: 'transparent', border: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>
                <span style={{ color: T.text1, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{label}</span>
                {s.label && s.label !== label && <span style={{ fontSize: workspaceTextSize(11), color: T.text2, overflowWrap: 'anywhere' }}>{s.label}</span>}
                {s.captureStatus === 'interrupted' && <span style={{ fontSize: workspaceTextSize(11), color: T.text3 }}>Interrupted — captured speech recovered</span>}
                {s.verdict && <span style={{ fontSize: workspaceTextSize(11), color: T.text3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{s.verdict}</span>}
              </button>
            </div>
            <div role="cell" style={cell}>{dateLabel}</div>
            <div role="cell" style={cell}>{typeof s.score === 'number' ? <span style={{ color: scoreColor(s.score), fontWeight: 600 }}>{(s.score / 10).toFixed(1)}</span> : <span style={{ color: s.report?.error || s.note === 'evaluate_error' ? '#fca5a5' : T.text3 }}>{s.report?.error || s.note === 'evaluate_error' ? 'Err' : '—'}</span>}</div>
            <div role="cell" style={cell}>{s.transcriptCount ?? s.transcript?.length ?? 0}</div>
            <div role="cell" style={{ ...cell, gap: 4, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => onOpen?.(s)} data-pi-target="history_session_view" title="View" aria-label={`View session ${label}`} style={iconBtn}>👁</button>
              <button type="button" onClick={() => onDelete?.(s.id)} data-pi-target="history_session_delete" title="Delete" aria-label={`Delete session ${label}`} style={iconBtn}>🗑</button>
              {s.mode === 'live' && s.score == null && ['failed', 'cancelled', 'pending'].includes(s.evaluationStatus) &&
                s.captureStatus === 'captured' && !s.legacyReadOnly &&
                <button type="button" disabled={!!evaluationRetryId}
                  aria-label={`Retry evaluation for ${label}`}
                  onClick={() => onRetryEvaluation?.(s.id)}
                  style={{ ...iconBtn, fontSize: workspaceTextSize(10.5), border: `1px solid ${T.borderStrong}`, padding: '4px 5px', borderRadius: 5 }}>
                  {evaluationRetryId === s.id ? 'Scoring…' : 'Retry score'}
                </button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
const iconBtn = { background: 'none', border: 'none', cursor: 'pointer', fontSize: workspaceTextSize(13), opacity: 0.8, padding: 4, color: T.text2, borderRadius: 4 }
