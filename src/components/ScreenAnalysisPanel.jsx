import React, { useEffect, useState } from 'react'
import { T } from '../auth/tokens'
import { CODING_LANGUAGES } from '../lib/languages'
import { trackProductEvent } from '../lib/productIntelligence'
import { readableTextSize } from '../lib/typography.js'
import { TYPE_LABEL } from '../lib/ui'
import { CodeBlock } from './CodeBlock.jsx'

// ── Screen Analysis Panel — shown when Ctrl+Shift+U is pressed ───────────────
export function ScreenAnalysisPanel({ analysis, analyzing, flowStatus, onDismiss, onReanalyze, onRecapture, onContinueCapture, onNewCapture, onUndoMerge, captureDisplays, captureDisplayId, onCaptureDisplayId, liveAttachHint }) {
  const [requestedLanguage, setRequestedLanguage] = useState('')
  const [codingTab, setCodingTab] = useState('all') // 'all' | 'code' | 'approach'
  useEffect(() => { if (!analyzing) setRequestedLanguage('') }, [analyzing, analysis])
  useEffect(() => { setCodingTab('all') }, [analysis])
  if (!analyzing && !analysis) return null
  // Supports wrapped screen-context records { analysis, status, error } and legacy flat analysis.
  const record = analysis?.analysis || analysis
  const status = analysis?.status
  const err = analysis?.error || record?.error
  const isCoding = (record?.contentType === 'coding') || (record?.screenFamily === 'screen_code')
  const hasCodingTabs = Boolean(record?.code && Array.isArray(record?.approach) && record.approach.length > 0)
  const activeCodingTab = hasCodingTabs ? codingTab : 'all'
  const accent = isCoding ? 'rgba(34,197,94,0.28)' : 'rgba(234,179,8,0.28)'
  const accentBg = isCoding ? 'rgba(12, 28, 22, 0.88)' : 'rgba(28, 23, 12, 0.88)'
  const statusLabel = analyzing ? 'Analyzing…'
    : status === 'not_captured' ? 'SCREEN NOT CAPTURED'
    : status === 'unsupported' ? 'CAPTURE UNSUPPORTED'
    : status === 'failed' || err ? 'SCREEN ANALYSIS FAILED'
    : status === 'analyzed_cached' ? 'SCREEN ANALYZED (cached)'
    : liveAttachHint === 'attached' ? 'SCREEN CONTEXT ATTACHED'
    : liveAttachHint === 'irrelevant' ? 'SCREEN SOLVED INDEPENDENTLY'
    : 'SCREEN ANALYZED'
  return (
    <div style={{ background: accentBg, border: `1px solid ${accent}`, borderRadius: 10, padding: '12px', marginBottom: 10, boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,0.08)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <span style={{ fontSize: readableTextSize(12), fontWeight: 700, color: isCoding ? '#4ade80' : '#fbbf24' }}>{isCoding ? 'Coding Solution' : 'Screen Analysis'}</span>
        <span style={{ fontSize: readableTextSize(9), color: T.text3, background: 'rgba(255,255,255,0.06)', padding: '1px 6px', borderRadius: 8, fontFamily: T.fontMono }}>F7 / Ctrl+Shift+U</span>
        <span style={{ fontSize: readableTextSize(9), color: err ? '#f87171' : T.text3, marginLeft: 4 }}>{statusLabel}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {onRecapture && <button onClick={() => onRecapture()} title="Re-capture the screen" style={{ background: 'none', border: 'none', color: T.text3, cursor: 'pointer', fontSize: readableTextSize(13) }}>↻</button>}
          <button onClick={onDismiss} title="Dismiss" style={{ background: 'none', border: 'none', color: T.text3, cursor: 'pointer', fontSize: readableTextSize(13) }}>✕</button>
        </div>
      </div>
      {captureDisplays?.length > 1 && onCaptureDisplayId && (
        <div style={{ marginBottom: 8 }}>
          <select
            value={captureDisplayId || ''}
            onChange={e => {
              const v = e.target.value
              onCaptureDisplayId(v)
              try { localStorage.setItem('mm-capture-display-id', v) } catch {}
            }}
            style={{ fontSize: readableTextSize(11), background: 'rgba(0,0,0,0.25)', color: T.text2, border: '1px solid rgba(255,255,255,0.08)', borderRadius: 6, padding: '3px 6px', maxWidth: '100%' }}
            aria-label="Capture display"
          >
            <option value="">Primary display</option>
            {captureDisplays.map(d => (
              <option key={d.id} value={d.id}>{d.primary ? `${d.label} (primary)` : d.label}</option>
            ))}
          </select>
        </div>
      )}
      {flowStatus && (
        <div role="status" aria-live="polite" style={{ marginBottom: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(45,212,191,0.1)', border: '1px solid rgba(45,212,191,0.24)', color: '#99f6e4', fontSize: readableTextSize(10.5), lineHeight: 1.4 }}>
          {flowStatus}
        </div>
      )}
      {analyzing
        ? <div style={{ fontSize: readableTextSize(12), color: '#fbbf24' }}>{requestedLanguage ? `Rewriting complete solution in ${requestedLanguage}…` : 'Analyzing screen…'}</div>
        : err
          ? <div style={{ fontSize: readableTextSize(12), color: '#f87171' }}>⚠ {err}</div>
            : isCoding
            ? (
              <>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
                  {record.pattern && <span style={{ fontSize: readableTextSize(9), padding: '2px 8px', background: 'rgba(20,184,166,0.3)', color: '#99f6e4', borderRadius: 10, fontWeight: 700 }}>{record.pattern}</span>}
                  {record.complexity && <span style={{ fontSize: readableTextSize(9), padding: '2px 8px', background: '#0d1117', color: '#7ee787', borderRadius: 10, fontFamily: T.fontMono }}>{record.complexity}</span>}
                  {record.language && <span style={{ fontSize: readableTextSize(9), padding: '2px 8px', background: 'rgba(255,255,255,0.06)', color: T.text2, borderRadius: 10 }}>{record.language}</span>}
                  {record.code && Array.isArray(record.approach) && record.approach.length > 0 && (
                    <div style={{ marginLeft: 'auto', display: 'inline-flex', background: 'rgba(0,0,0,0.32)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 7, padding: 2, gap: 2 }}>
                      {[['all', 'All'], ['code', 'Code'], ['approach', 'Steps']].map(([id, lbl]) => (
                        <button key={id} type="button" onClick={() => { setCodingTab(id); if (id !== 'all') trackProductEvent('coding_tab_used', { tab: id }) }}
                          style={{ fontSize: readableTextSize(9.5), fontWeight: 600, padding: '2px 7px', borderRadius: 5, border: 'none', cursor: 'pointer',
                            background: codingTab === id ? 'rgba(20,184,166,0.28)' : 'transparent',
                            color: codingTab === id ? '#5eead4' : T.text3 }}>{lbl}</button>
                      ))}
                    </div>
                  )}
                </div>
                {record.detectedText && <div style={{ fontSize: readableTextSize(11), color: T.text2, marginBottom: 8, borderLeft: '2px solid rgba(34,197,94,0.35)', paddingLeft: 7 }}>{record.detectedText}</div>}
                {onReanalyze && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                    {CODING_LANGUAGES.map(lang => {
                      const on = (record.language || '').toLowerCase() === lang.toLowerCase()
                      return (
                        <button key={lang} disabled={analyzing} onClick={() => { setRequestedLanguage(lang); onReanalyze(lang) }} title={`Solve in ${lang}`}
                          style={{ fontSize: readableTextSize(10), padding: '2px 8px', borderRadius: 6, cursor: 'pointer', border: 'none', fontWeight: 600,
                            background: on ? 'rgba(34,197,94,0.2)' : 'rgba(255,255,255,0.05)', color: on ? '#4ade80' : T.text3 }}>{lang}</button>
                      )
                    })}
                  </div>
                )}
                {activeCodingTab !== 'code' && Array.isArray(record.approach) && record.approach.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ fontSize: readableTextSize(9), color: T.text3, fontWeight: 700, letterSpacing: '0.08em', marginBottom: 4 }}>APPROACH</div>
                    {record.approach.map((step, i) => (
                      <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 3, fontSize: readableTextSize(12), color: T.text1 }}>
                        <span style={{ color: '#4ade80', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{i + 1}.</span><span>{step}</span>
                      </div>
                    ))}
                  </div>
                )}
                {activeCodingTab !== 'approach' && record.code && <CodeBlock fontScale={2} code={record.code} runnableCode={record.runnableCode} language={record.language} />}
                {activeCodingTab !== 'code' && Array.isArray(record.testCases) && record.testCases.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    <div style={{ fontSize: readableTextSize(9), color: T.text3, fontWeight: 700, letterSpacing: '0.08em', marginBottom: 4 }}>SAMPLE TESTS</div>
                    {record.testCases.slice(0, 4).map((test, i) => (
                      <div key={i} style={{ background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 6, padding: '5px 7px', marginBottom: 4, fontFamily: T.fontMono, fontSize: readableTextSize(10), color: T.text2 }}>
                        <div><span style={{ color: T.text3 }}>input:</span> {String(test?.input ?? '')}</div>
                        <div><span style={{ color: T.text3 }}>expected:</span> {String(test?.expectedOutput ?? '')}</div>
                        <div style={{ color: test?.source === 'question' ? '#86efac' : '#fbbf24', marginTop: 2, fontFamily: T.font }}>
                          {test?.source === 'question' ? 'From visible question' : 'Illustrative sanity test'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {activeCodingTab !== 'code' && Array.isArray(record.edgeCases) && record.edgeCases.length > 0 && (
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: readableTextSize(9), color: T.text3, fontWeight: 700, letterSpacing: '0.08em', marginBottom: 4 }}>EDGE CASES</div>
                    {record.edgeCases.map((ec, i) => (
                      <div key={i} style={{ fontSize: readableTextSize(11), color: T.text2, marginBottom: 2 }}>• {ec}</div>
                    ))}
                  </div>
                )}
                {record.watchOut && <div style={{ fontSize: readableTextSize(11), color: '#f59e0b' }}>⚠ {record.watchOut}</div>}
              </>
            )
            : record && (
              <>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                  <span style={{ fontSize: readableTextSize(9), padding: '1px 7px', background: 'rgba(234,179,8,0.15)', color: '#fbbf24', borderRadius: 10, fontWeight: 700 }}>{TYPE_LABEL[record.contentType] || record.contentType}</span>
                </div>
                {record.detectedText && <div style={{ fontSize: readableTextSize(11), color: '#fcd34d', fontStyle: 'italic', marginBottom: 8, borderLeft: '2px solid rgba(234,179,8,0.3)', paddingLeft: 7 }}>{record.detectedText}</div>}
                {record.resumeStory && <div style={{ fontSize: readableTextSize(11), color: '#86efac', borderLeft: '2px solid #4ade80', paddingLeft: 7, marginBottom: 8 }}>{record.resumeStory}</div>}
                <div style={{ fontSize: readableTextSize(14), color: '#fef3c7', lineHeight: 1.7, marginBottom: 8 }}>{record.fullAnswer}</div>
                {record.watchOut && <div style={{ fontSize: readableTextSize(11), color: '#f59e0b' }}>⚠ {record.watchOut}</div>}
              </>
            )
      }
      {!analyzing && !err && record && (onContinueCapture || onNewCapture) && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10, paddingTop: 9, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          {onContinueCapture && <button type="button" onClick={onContinueCapture}
            style={{ flex: 1, minHeight: 32, borderRadius: 7, border: '1px solid rgba(45,212,191,0.4)', background: 'rgba(13,148,136,0.18)', color: '#99f6e4', cursor: 'pointer', fontSize: readableTextSize(10.5), fontWeight: 700 }}>
            + Add next screenshot
          </button>}
          {onNewCapture && <button type="button" onClick={onNewCapture}
            style={{ flex: 1, minHeight: 32, borderRadius: 7, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(255,255,255,0.05)', color: T.text2, cursor: 'pointer', fontSize: readableTextSize(10.5), fontWeight: 650 }}>
            Start separate question
          </button>}
          {onUndoMerge && <button type="button" onClick={onUndoMerge}
            style={{ flexBasis: '100%', minHeight: 30, borderRadius: 7, border: '1px solid rgba(251,191,36,0.32)', background: 'rgba(251,191,36,0.08)', color: '#fcd34d', cursor: 'pointer', fontSize: readableTextSize(10.5), fontWeight: 650 }}>
            ↶ Undo merge
          </button>}
        </div>
      )}
    </div>
  )
}
