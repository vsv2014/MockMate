import React, { useState } from 'react'
import ApiKeysPanel from '../ApiKeys'
import { T } from '../auth/tokens'
import ProductIntelligencePanel from '../components/ProductIntelligencePanel'
import { getAnswerStyle, setAnswerStyle, getScreenshotSpeed, setScreenshotSpeed, getAutoSkip, setAutoSkip, getDocThreshold, setDocThreshold } from '../lib/aiSettings'
import { workspaceTextSize } from '../lib/typography.js'

export default function SettingsScreen({ auth, shellHeader, recheckProviders, onShowWhatsNew, diagnosticStatus, exportDiagnostics, clearDiagnostics }) {
  return (
    <div className="mm-settings" style={{ maxWidth: 980, width: '100%', margin: '0 auto' }}>
      <h1 style={shellHeader}>Settings</h1>
      <div style={{ fontSize: workspaceTextSize(13), color: T.text2, lineHeight: 1.5, marginBottom: 16 }}>Choose how MockMate gets its AI. <strong>Bring your own key</strong> keeps provider keys on this device. <strong>Managed AI</strong> uses MockMate’s hosted proxy when configured — otherwise add your own keys.</div>
      {auth?.guest && (
        <div style={{ marginBottom: 14, padding: '10px 14px', background: 'rgba(20,184,166,0.1)', border: '1px solid rgba(20,184,166,0.35)', borderRadius: T.rCard, fontSize: workspaceTextSize(12.5), color: '#5eead4', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1 }}>You're a guest — use <strong>your own API keys</strong> below. Sign in for an account; keyless Managed AI needs the hosted backend.</span>
          <button onClick={() => auth.signIn?.()} style={{ height: 32, padding: '0 14px', background: T.accent, color: T.onAccent, border: 'none', borderRadius: T.rCtrl, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: 'pointer', fontFamily: T.font, whiteSpace: 'nowrap' }}>Sign in</button>
        </div>
      )}
      <ApiKeysPanel showStatus onSaved={recheckProviders} onModeChange={recheckProviders} />
      <AiAnswerSettings />
      <div style={{ marginTop: 18, padding: '14px 16px', background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <div className="mm-settings-action-copy" style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1 }}>App updates</div>
          <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, marginTop: 2 }}>MockMate updates automatically in the background. <button onClick={onShowWhatsNew} style={{ background: 'none', border: 'none', color: T.accentFrom, cursor: 'pointer', padding: 0, fontSize: workspaceTextSize(11.5), fontFamily: T.font, textDecoration: 'underline' }}>See what's new</button>.</div>
        </div>
        <button onClick={() => window.electronAPI?.checkForUpdates?.()}
          style={{ height: 36, padding: '0 16px', background: 'transparent', color: T.text1, border: `1px solid ${T.borderStrong}`, borderRadius: T.rCtrl, fontSize: workspaceTextSize(12.5), fontWeight: 500, cursor: 'pointer', fontFamily: T.font, whiteSpace: 'nowrap' }}>Check for updates</button>
      </div>
      <ProductIntelligencePanel />
      <div style={{ marginTop: 12, padding: '14px 16px', background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <div className="mm-settings-action-copy" style={{ flex: '1 1 280px', minWidth: 0 }}>
            <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1 }}>Diagnostics</div>
            <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, marginTop: 2, lineHeight: 1.45 }}>Privacy-safe local events for API, transcription, screenshots, sessions, auth and updates. Keys, tokens, passwords, résumé, transcripts, prompts and screenshots are redacted.</div>
          </div>
          <button onClick={exportDiagnostics} style={{ height: 36, padding: '0 14px', background: T.accent, color: T.onAccent, border: 'none', borderRadius: T.rCtrl, fontSize: workspaceTextSize(12), fontWeight: 600, cursor: 'pointer', fontFamily: T.font, whiteSpace: 'nowrap' }}>Export logs</button>
          <button onClick={clearDiagnostics} style={{ height: 36, padding: '0 14px', background: 'transparent', color: T.text2, border: `1px solid ${T.borderStrong}`, borderRadius: T.rCtrl, fontSize: workspaceTextSize(12), cursor: 'pointer', fontFamily: T.font, whiteSpace: 'nowrap' }}>Clear</button>
        </div>
        {diagnosticStatus && <div role="status" style={{ marginTop: 8, fontSize: workspaceTextSize(11.5), color: diagnosticStatus === 'Exported' || diagnosticStatus === 'Cleared' ? '#5eead4' : T.text2 }}>{diagnosticStatus}</div>}
      </div>
    </div>
  )
}

function Segmented({ label, hint, value, options, onChange }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1, marginBottom: hint ? 2 : 8 }}>{label}</div>
      {hint && <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, marginBottom: 8, lineHeight: 1.4 }}>{hint}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        {options.map(o => {
          const on = value === o.value
          return (
            <button key={o.value} onClick={() => onChange(o.value)}
              style={{ flex: 1, height: 36, borderRadius: T.rCtrl, cursor: 'pointer', fontFamily: T.font, fontSize: workspaceTextSize(12.5), fontWeight: on ? 600 : 400,
                background: on ? 'rgba(20,184,166,0.16)' : T.surface2, border: `1px solid ${on ? 'rgba(20,184,166,0.45)' : T.border}`, color: on ? T.text1 : T.text2 }}>
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function AiAnswerSettings() {
  const [style, setStyle] = useState(getAnswerStyle())
  const [shot, setShot] = useState(getScreenshotSpeed())
  const [skip, setSkip] = useState(getAutoSkip() ? 'on' : 'off')
  return (
    <details style={{ marginTop: 18, padding: 16, background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard }}>
      <summary style={{ fontSize: workspaceTextSize(14), fontWeight: 600, color: T.text1, cursor: 'pointer', fontFamily: T.font }}>
        AI answers · advanced
      </summary>
      <div style={{ marginTop: 12 }}>
        <Segmented label="Response length"
          hint="Concise (default) streams the first word soonest and is easiest to glance at mid-interview; Detailed adds depth. Same preference as Live."
          value={style} onChange={v => { setStyle(v); setAnswerStyle(v) }}
          options={[{ value: 'concise', label: 'Concise' }, { value: 'balanced', label: 'Balanced' }, { value: 'detailed', label: 'Detailed' }]} />
        <Segmented label="Screenshot replies"
          hint="Faster gives quicker, more concise answers when solving from a screenshot; Quality keeps full depth."
          value={shot} onChange={v => { setShot(v); setScreenshotSpeed(v) }}
          options={[{ value: 'quality', label: 'Quality' }, { value: 'fast', label: 'Faster' }]} />
        <Segmented label="Auto-skip noise"
          hint="On: stay silent on small talk and non-questions during Live. Off: answer every line the interviewer says."
          value={skip} onChange={v => { setSkip(v); setAutoSkip(v === 'on') }}
          options={[{ value: 'on', label: 'Enable' }, { value: 'off', label: 'Disable' }]} />
        <DocThreshold />
      </div>
    </details>
  )
}

// "Filter document" — the RAG relevance cutoff for how strict document retrieval is.
function DocThreshold() {
  const [v, setV] = useState(getDocThreshold())
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 2 }}>
        <div style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1 }}>Filter documents</div>
        <div style={{ marginLeft: 'auto', fontSize: workspaceTextSize(12), color: T.text2, fontVariantNumeric: 'tabular-nums' }}>{v.toFixed(2)}</div>
      </div>
      <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, marginBottom: 8, lineHeight: 1.4 }}>How strictly to match uploaded docs when grounding Live answers. Higher = fewer, more-relevant snippets. Default 0.20.</div>
      <input type="range" min="0" max="0.6" step="0.05" value={v} aria-label="Document retrieval match threshold"
        onChange={e => { const n = parseFloat(e.target.value); setV(n); setDocThreshold(n) }}
        style={{ width: '100%', accentColor: T.accentFrom, cursor: 'pointer' }} />
    </div>
  )
}
