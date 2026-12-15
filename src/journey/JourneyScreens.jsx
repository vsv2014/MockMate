import { workspaceTextSize } from '../lib/typography.js'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { workspaceTheme as T } from '../auth/tokens'
import { apiFetch } from '../lib/apiClient'
import { readyRoomFailureFields, verifyReadyRoomLiveStream } from './readyRoomAiProbe.js'
import { readyRoomVoiceAction } from './readyRoomVoiceAction.js'
import { LIVE_HINT_OVERALL_TIMEOUT_MS } from '../../shared/liveTiming.js'
import { diagnostic } from '../lib/diagnostics.js'
import { isManaged } from '../lib/aiMode'
import { LANGUAGES, STT_LANG } from '../lib/languages'
import { trackProductEvent } from '../lib/productIntelligence'
import { useDeepgram } from '../useDeepgram'
import { useSystemAudio } from '../useSystemAudio'
import { getKitSelectedDocIds } from '../lib/docs'
import { loadModelSelection, persistModelSelection } from '../lib/modelPicker'
import Documents from '../Documents'

const panelStyle = {
  background: T.surface1,
  border: `1px solid ${T.border}`,
  borderRadius: T.rCard,
  boxShadow: T.cardShadow,
}
const controlStyle = {
  width: '100%', boxSizing: 'border-box', background: T.surface2,
  border: `1px solid ${T.borderStrong}`, color: T.text1, borderRadius: T.rCtrl,
  padding: '10px 12px', font: `${workspaceTextSize(13)}px ${T.font}`, outlineColor: T.accentFrom,
}

function Button({ children, onClick, variant = 'secondary', disabled = false, title, type = 'button', style = {}, ...props }) {
  const variants = {
    primary: disabled
      ? { background: T.surface2, color: T.text2, border: `1px solid ${T.borderStrong}` }
      : { background: T.accent, color: T.onAccent, border: '1px solid transparent' },
    secondary: { background: T.surface2, color: T.text1, border: `1px solid ${T.borderStrong}` },
    quiet: { background: 'transparent', color: T.text2, border: `1px solid ${T.border}` },
    danger: { background: 'rgba(244,63,94,0.12)', color: '#fda4af', border: '1px solid rgba(244,63,94,0.28)' },
  }
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick} {...props}
      style={{
        minHeight: 44, maxWidth: '100%', padding: '8px 14px', borderRadius: T.rCtrl, font: `600 ${workspaceTextSize(12.5)}px ${T.font}`,
        cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled && variant !== 'primary' ? 0.7 : 1,
        transition: 'transform .12s ease, border-color .12s ease, opacity .12s ease',
        whiteSpace: 'normal', overflowWrap: 'anywhere', ...variants[variant], ...style,
      }}>
      {children}
    </button>
  )
}

function Eyebrow({ children, color = T.accentFrom }) {
  return <div style={{ color, fontSize: workspaceTextSize(10), fontWeight: 750, letterSpacing: '0.12em', textTransform: 'uppercase' }}>{children}</div>
}

function PageHeading({ title, detail, action }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
      <div style={{ flex: 1, minWidth: 'min(240px, 100%)' }}>
        <h1 style={{ margin: 0, color: T.text1, font: `600 ${workspaceTextSize(27)}px ${T.fontDisplay}`, letterSpacing: '-0.025em' }}>{title}</h1>
        {detail && <div style={{ maxWidth: 720, color: T.text2, fontSize: workspaceTextSize(13), lineHeight: 1.55, marginTop: 5 }}>{detail}</div>}
      </div>
      {action}
    </div>
  )
}

function Pill({ children, tone = 'neutral' }) {
  const colors = {
    neutral: { color: T.text2, bg: 'rgba(255,255,255,0.05)', border: T.border },
    teal: { color: '#5eead4', bg: 'rgba(20,184,166,0.12)', border: 'rgba(20,184,166,0.26)' },
    amber: { color: '#fcd34d', bg: 'rgba(245,158,11,0.1)', border: 'rgba(245,158,11,0.25)' },
    red: { color: '#fda4af', bg: 'rgba(244,63,94,0.1)', border: 'rgba(244,63,94,0.24)' },
  }
  const c = colors[tone] || colors.neutral
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 8px', borderRadius: 999, color: c.color, background: c.bg, border: `1px solid ${c.border}`, fontSize: workspaceTextSize(10.5), fontWeight: 650, lineHeight: 1.1 }}>{children}</span>
}

function statusTone(status) {
  if (status === 'passed' || status === 'ready' || status === 'done') return 'teal'
  if (status === 'blocked' || status === 'failed' || status === 'missing') return 'red'
  if (status === 'testing' || status === 'checking' || status === 'listening' || status === 'finishing') return 'amber'
  return 'neutral'
}

function formatTime(value) {
  if (!value) return ''
  try { return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) } catch { return '' }
}

function formatDate(value) {
  if (!value) return ''
  try { return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) } catch { return '' }
}

function kitContextCount(kit, includeAttachments = true) {
  if (!kit) return 0
  const fields = [kit.targetRole, kit.targetCompany, kit.resume, kit.jobDescription, kit.customPrompt]
    .filter(value => String(value || '').trim()).length
  return fields + (includeAttachments ? getKitSelectedDocIds(kit.id).length : 0)
}

function kitContextReady(kit, includeAttachments = true) {
  return !!kit && kitContextCount(kit, includeAttachments) > 0
}

function KitMiniCard({ kit, active = false, onSelect, onEdit, previewMode = false }) {
  const contextCount = kitContextCount(kit, !previewMode)
  return (
    <div style={{ ...panelStyle, padding: 15, borderColor: active ? 'rgba(20,184,166,0.44)' : T.border, background: active ? 'linear-gradient(150deg, rgba(20,184,166,0.11), rgba(18,21,27,0.98) 62%)' : T.surface1 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ width: 38, height: 38, borderRadius: 11, display: 'grid', placeItems: 'center', flexShrink: 0, background: 'rgba(20,184,166,0.12)', border: '1px solid rgba(20,184,166,0.24)', fontSize: workspaceTextSize(18) }}>▤</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <div style={{ color: T.text1, fontSize: workspaceTextSize(14), fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{kit?.title || 'Untitled interview kit'}</div>
            {active && <Pill tone="teal">ACTIVE</Pill>}
          </div>
          <div style={{ color: T.text2, fontSize: workspaceTextSize(11.5), marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {[kit?.targetRole, kit?.targetCompany].filter(Boolean).join(' · ') || 'Add a target role or company'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 10, flexWrap: 'wrap' }}>
            <Pill>{kit?.interviewType || 'Technical'}</Pill>
            <span style={{ color: contextCount ? '#5eead4' : T.text3, fontSize: workspaceTextSize(10.5) }}>{contextCount} context item{contextCount === 1 ? '' : 's'}</span>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        {onSelect && <Button variant={active ? 'quiet' : 'secondary'} onClick={onSelect} style={{ flex: 1 }}>{active ? 'Selected' : 'Use this Kit'}</Button>}
        {onEdit && <Button variant="quiet" onClick={onEdit} aria-label={`Edit ${kit?.title || 'interview kit'}`}>Edit</Button>}
      </div>
    </div>
  )
}

export function JourneyHome({
  auth, sessions = [], kits = [], activeKit, onSelectKit, onOpenKits, onCreateFirstKit,
  onOpenReadyRoom, onStartPractice, onOpenHistory, onOpenSession, onSettings, onOpenSources, previewMode = false,
}) {
  const [createError, setCreateError] = useState(false)
  const recent = sessions.slice(0, 3)
  const roleContext = [activeKit?.targetRole, activeKit?.targetCompany].filter(Boolean).join(' · ')
  const contextCount = kitContextCount(activeKit, !previewMode)

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
      {auth?.guest && (
        <div style={{ ...panelStyle, padding: '10px 14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderColor: T.borderStrong }}>
          <div style={{ flex: '1 1 220px', minWidth: 0, color: T.text2, fontSize: workspaceTextSize(11.5), lineHeight: 1.5 }}>Guest mode keeps Kits, sessions, and API keys on this device.</div>
          <Button variant="quiet" onClick={() => auth.signIn?.()}>Sign in</Button>
        </div>
      )}

      <section style={{ ...panelStyle, padding: 'clamp(16px, 3vw, 26px)', background: `linear-gradient(125deg, ${T.surface1}, #14291D)` }}>
        <h1 style={{ margin: '0 0 14px', color: T.text1, font: `600 clamp(26px, 4vw, 36px)/1.15 ${T.fontDisplay}`, letterSpacing: '-0.025em' }}>Interview workspace</h1>
        {activeKit ? (
          <>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 190px', minWidth: 0 }}>
                <div style={{ color: T.text3, fontSize: workspaceTextSize(11) }}>Active Kit</div>
                <h2 style={{ color: T.text1, font: `600 ${workspaceTextSize(20)}px ${T.fontDisplay}`, margin: '3px 0', overflowWrap: 'anywhere' }}>{activeKit.title}</h2>
                {roleContext && roleContext !== activeKit.title && <div style={{ color: T.text2, fontSize: workspaceTextSize(12), overflowWrap: 'anywhere' }}>{roleContext}</div>}
              </div>
              {kits.length > 1 && (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '0 1 260px', minWidth: 0, color: T.text3, fontSize: workspaceTextSize(10.5), fontWeight: 650 }}>
                  Switch Kit
                  <select aria-label="Active Interview Kit" value={activeKit.id} onChange={event => onSelectKit?.(event.target.value)} style={{ ...controlStyle, padding: '8px 10px', fontSize: workspaceTextSize(12) }}>
                    {kits.map(kit => <option key={kit.id} value={kit.id}>{kit.title}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <Pill>{activeKit.interviewType || 'Technical'}</Pill>
              <span style={{ color: T.text3, fontSize: workspaceTextSize(11) }}>{contextCount} context item{contextCount === 1 ? '' : 's'}</span>
            </div>
            <div role="group" aria-label="Interview actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              <Button variant="primary" onClick={onStartPractice}>Start Solo practice</Button>
              <Button variant="secondary" onClick={onOpenReadyRoom}>Open Ready Room</Button>
              <Button variant="quiet" onClick={onOpenKits}>Edit Kit</Button>
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: '0 0 13px', maxWidth: 560, color: T.text2, fontSize: workspaceTextSize(13), lineHeight: 1.5 }}>Start with a Kit for the role you’re preparing for. You can add a résumé, job description, or notes later.</p>
            {onCreateFirstKit
              ? <Button variant="primary" onClick={() => setCreateError(onCreateFirstKit() === false)}>Create a Kit</Button>
              : <Button variant="primary" onClick={onOpenKits}>Open Interview Kits</Button>}
            {createError && <p role="alert" style={{ color: T.warn, margin: '8px 0 0' }}>{KIT_SAVE_ERROR}</p>}
          </>
        )}
      </section>

      <div role="group" aria-label="Workspace shortcuts" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {onOpenSources && <Button variant="quiet" onClick={onOpenSources} aria-label="Open Sources & ARCH">Sources &amp; ARCH</Button>}
        {onSettings && <Button variant="quiet" onClick={onSettings}>AI &amp; Voice settings</Button>}
      </div>

      <section style={{ ...panelStyle, padding: 15 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: recent.length ? 8 : 0 }}>
          <div style={{ flex: 1 }}>
            <Eyebrow>RECENT SESSIONS</Eyebrow>
          </div>
          {sessions.length > 0 && <Button variant="quiet" onClick={onOpenHistory}>View history →</Button>}
        </div>
        {recent.length === 0 ? (
          <div style={{ color: T.text3, fontSize: workspaceTextSize(12), paddingTop: 6 }}>Completed sessions appear here.</div>
        ) : recent.map(session => (
          <button key={session.id} type="button" onClick={() => onOpenSession ? onOpenSession(session.id) : onOpenHistory?.()} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '10px 2px', border: 0, borderTop: `1px solid ${T.border}`, background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
            <span style={{ width: 28, height: 28, borderRadius: 8, background: 'rgba(255,255,255,0.05)', display: 'grid', placeItems: 'center', fontSize: workspaceTextSize(13) }}>◷</span>
            <span style={{ flex: 1, minWidth: 0 }}><strong style={{ display: 'block', color: T.text1, fontSize: workspaceTextSize(12), overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{session.kitSnapshot?.name || session.label || 'Interview session'}</strong><span style={{ display: 'block', color: T.text3, fontSize: workspaceTextSize(10.5), marginTop: 2 }}>{formatDate(session.ts)}{session.mode ? ` · ${session.mode === 'live' ? 'Live' : 'Solo'}` : ''}</span></span>
            {typeof session.score === 'number' && <Pill tone={session.score >= 75 ? 'teal' : 'amber'}>{(session.score / 10).toFixed(1)}/10</Pill>}
            <span style={{ color: T.text3 }}>›</span>
          </button>
        ))}
      </section>

    </div>
  )
}

function TextField({ label, value, onChange, placeholder = '', maxLength, help, type = 'text' }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, color: T.text2, fontSize: workspaceTextSize(11.5), fontWeight: 600 }}>
      {label}
      <input type={type} value={value || ''} maxLength={maxLength} placeholder={placeholder} onChange={event => onChange(event.target.value)} style={controlStyle} />
      {help && <span style={{ color: T.text3, fontSize: workspaceTextSize(10.5), fontWeight: 400, lineHeight: 1.45 }}>{help}</span>}
    </label>
  )
}

function TextAreaField({ label, value, onChange, placeholder = '', maxLength, rows = 6, help }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, color: T.text2, fontSize: workspaceTextSize(11.5), fontWeight: 600 }}>
      {label}
      <textarea value={value || ''} maxLength={maxLength} rows={rows} placeholder={placeholder} onChange={event => onChange(event.target.value)} style={{ ...controlStyle, resize: 'vertical', lineHeight: 1.55 }} />
      <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: T.text3, fontSize: workspaceTextSize(10.5), fontWeight: 400, lineHeight: 1.45 }}>
        <span>{help || 'Stored locally with this Kit.'}</span><span>{String(value || '').length.toLocaleString()} / {maxLength.toLocaleString()}</span>
      </span>
    </label>
  )
}

const KIT_SAVE_ERROR = 'Could not save. Check available device storage and try again.'

export function InterviewKitsScreen({
  kits = [], activeKitId, onCreate, onSave, onDelete, onActivate, onOpenReadyRoom, previewMode = false,
}) {
  const [selectedId, setSelectedId] = useState(activeKitId || kits[0]?.id || '')
  const [draft, setDraft] = useState(null)
  const [saveMessage, setSaveMessage] = useState('')
  const [, setDocumentsRevision] = useState(0)
  const selectedKit = kits.find(kit => kit.id === selectedId) || null
  const dirty = !!draft && !!selectedKit && JSON.stringify(draft) !== JSON.stringify(selectedKit)

  useEffect(() => {
    if (!selectedId || !kits.some(kit => kit.id === selectedId)) setSelectedId(activeKitId || kits[0]?.id || '')
  }, [kits, activeKitId, selectedId])

  useEffect(() => {
    setDraft(selectedKit ? { ...selectedKit } : null)
    setSaveMessage('')
  }, [selectedId, selectedKit?.updatedAt, selectedKit?.id])

  const patch = (key, value) => setDraft(current => current ? { ...current, [key]: value } : current)
  const save = () => {
    if (!draft) return false
    const next = { ...draft, updatedAt: new Date().toISOString() }
    const ok = onSave?.(next)
    setSaveMessage(ok === false ? KIT_SAVE_ERROR : 'Saved on this device.')
    if (ok !== false) setDraft(next)
    return ok !== false
  }
  const openInReadyRoom = () => {
    if (onOpenReadyRoom?.(draft, { saveDraft: dirty }) === false) setSaveMessage(KIT_SAVE_ERROR)
  }
  const create = () => {
    setSaveMessage('')
    const id = onCreate?.()
    if (id) setSelectedId(id)
    else setSaveMessage('Could not create the Kit. Check available device storage and try again.')
  }
  const remove = () => {
    if (!selectedKit) return
    const ok = window.confirm(`Delete “${selectedKit.title}”? Completed session snapshots remain in history.`)
    if (!ok) return
    if (onDelete?.(selectedKit.id) === false) {
      setSaveMessage('Could not delete the Kit. Check available device storage and try again.')
      return
    }
    setSelectedId('')
    setDraft(null)
    setSaveMessage('Kit deleted. Existing session snapshots were not changed.')
  }
  const selectKit = id => {
    setSelectedId(id)
    setSaveMessage('')
  }

  if (!kits.length) return (
    <div style={{ maxWidth: 1120, margin: '0 auto' }}>
      <PageHeading title="Interview Kits" />
      <section style={{ ...panelStyle, padding: 'clamp(18px, 3vw, 28px)' }}>
        <h2 style={{ color: T.text1, font: `600 ${workspaceTextSize(20)}px ${T.fontDisplay}`, margin: '0 0 6px' }}>Create your first Kit</h2>
        <p style={{ color: T.text2, fontSize: workspaceTextSize(12.5), lineHeight: 1.5, margin: '0 0 14px' }}>Start with a role or company. Add a résumé, job description, and notes as you prepare.</p>
        <Button variant="primary" onClick={create}>Create a Kit</Button>
        {saveMessage && <p role="status" style={{ color: '#fda4af', fontSize: workspaceTextSize(11.5) }}>{saveMessage}</p>}
      </section>
    </div>
  )

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto' }}>
      <PageHeading title="Interview Kits" detail="Organize materials and preferences by role. Kits stay separate from your shared profile." action={<Button variant="primary" onClick={create}>New Kit</Button>} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, .72fr) minmax(420px, 1.28fr)', gap: 15, alignItems: 'start' }} className="mm-kit-layout">
        <section style={{ ...panelStyle, padding: 14 }}>
          <div style={{ padding: '2px 2px 12px' }}>
            <div><Eyebrow>YOUR KIT LIBRARY</Eyebrow><div style={{ color: T.text3, fontSize: workspaceTextSize(10.5), marginTop: 4 }}>{kits.length} of 30 saved</div></div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {kits.map(kit => <KitMiniCard key={kit.id} kit={kit} active={kit.id === activeKitId} previewMode={previewMode} onSelect={() => { onActivate?.(kit.id); selectKit(kit.id) }} onEdit={() => selectKit(kit.id)} />)}
          </div>
          <div style={{ color: T.text3, fontSize: workspaceTextSize(10.5), lineHeight: 1.5, borderTop: `1px solid ${T.border}`, padding: '12px 2px 2px', marginTop: 12 }}>Completed sessions keep a local copy of their Kit details.</div>
        </section>

        <section style={{ ...panelStyle, padding: '18px clamp(14px, 3vw, 22px)' }}>
          {draft ? (
            <>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 17 }}>
                <div style={{ flex: 1, minWidth: 200 }}><Eyebrow>EDITING KIT</Eyebrow><div style={{ color: T.text1, font: `600 ${workspaceTextSize(18)}px ${T.fontDisplay}`, marginTop: 5 }}>{draft.title || 'Untitled interview kit'}</div><div style={{ color: T.text3, fontSize: workspaceTextSize(10.5), marginTop: 3 }}>Updated {formatDate(draft.updatedAt || draft.createdAt)}</div></div>
                <Button variant="secondary" onClick={openInReadyRoom}>{dirty ? 'Save & open Ready Room' : 'Open in Ready Room'}</Button>
              </div>
              <div className="mm-kit-fields" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 11 }}>
                <TextField label="Kit name" value={draft.title} maxLength={100} placeholder="e.g. Senior Backend · Acme" onChange={value => patch('title', value)} />
                <TextField label="Candidate name" value={draft.candidateName} maxLength={120} placeholder="Name used in this interview" onChange={value => patch('candidateName', value)} />
                <TextField label="Target role" value={draft.targetRole} maxLength={120} placeholder="e.g. Senior Backend Engineer" onChange={value => patch('targetRole', value)} />
                <TextField label="Company" value={draft.targetCompany} maxLength={120} placeholder="e.g. Acme" onChange={value => patch('targetCompany', value)} />
                <TextField label="Experience / level" value={draft.yearsExp} maxLength={80} placeholder="e.g. 6 years · Senior" onChange={value => patch('yearsExp', value)} />
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, color: T.text2, fontSize: workspaceTextSize(11.5), fontWeight: 600 }}>Interview type<select value={draft.interviewType} onChange={event => patch('interviewType', event.target.value)} style={controlStyle}>{['Technical', 'Behavioral', 'System Design', 'Mixed'].map(value => <option key={value}>{value}</option>)}</select></label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, color: T.text2, fontSize: workspaceTextSize(11.5), fontWeight: 600 }}>Interview language<select value={draft.language} onChange={event => patch('language', event.target.value)} style={controlStyle}>{LANGUAGES.map(value => <option key={value}>{value}</option>)}</select></label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, color: T.text2, fontSize: workspaceTextSize(11.5), fontWeight: 600 }}>Interviewer tone<select value={draft.voiceStyle} onChange={event => patch('voiceStyle', event.target.value)} style={controlStyle}>{['Professional', 'Friendly', 'Concise', 'Detailed'].map(value => <option key={value}>{value}</option>)}</select></label>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
                <TextAreaField label="Resume / candidate background" value={draft.resume} maxLength={40_000} rows={7} placeholder="Paste the version of your resume you want this Kit to use…" onChange={value => patch('resume', value)} help="Used as Kit context for this interview. Stored locally on this device." />
                <TextAreaField label="Job description" value={draft.jobDescription} maxLength={40_000} rows={6} placeholder="Paste the job description for this opportunity…" onChange={value => patch('jobDescription', value)} help="This stays in this Kit; it does not replace your shared profile’s job description." />
                <TextAreaField label="Interview focus / notes" value={draft.customPrompt} maxLength={3_000} rows={3} placeholder="Optional: areas to probe, important constraints, or coaching focus…" onChange={value => patch('customPrompt', value)} help="Optional instructions for this Kit’s practice/live session." />
              </div>
              <div style={{ marginTop: 15 }}>
                <div style={{ color: T.text1, fontSize: workspaceTextSize(12.5), fontWeight: 700, marginBottom: 5 }}>Supporting materials for this Kit</div>
                <div style={{ color: T.text3, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginBottom: 8 }}>Select project notes or case studies for this Kit’s Solo and Live sessions.</div>
                {previewMode
                  ? <div role="note" style={{ padding: '10px 12px', border: `1px solid ${T.border}`, borderRadius: T.rCtrl, color: T.text3, fontSize: workspaceTextSize(11), lineHeight: 1.5 }}>File upload and selection are available in the desktop app. This design preview does not read or save attachments.</div>
                  : <Documents key={draft.id} kitId={draft.id} hideBioTypes onLibraryChange={() => setDocumentsRevision(revision => revision + 1)} />}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap', borderTop: `1px solid ${T.border}`, paddingTop: 14, marginTop: 17 }}>
                <Button variant="primary" disabled={!dirty} onClick={save}>Save Kit</Button>
                <Button variant="quiet" onClick={remove} style={{ marginLeft: 'auto' }}>Delete Kit</Button>
                {saveMessage && <span role="status" style={{ width: '100%', color: saveMessage.startsWith('Could not') ? '#fda4af' : '#5eead4', fontSize: workspaceTextSize(11.5) }}>{saveMessage}</span>}
              </div>
            </>
          ) : (
            <p role="status" style={{ color: T.text2 }}>Loading Kit…</p>
          )}
        </section>
      </div>
    </div>
  )
}

function CheckCard({ number, title, status, statusText, children, action, tone }) {
  const circle = status === 'passed' || status === 'done' ? { color: '#5eead4', bg: 'rgba(20,184,166,0.13)', icon: '✓' }
    : status === 'failed' || status === 'missing' || status === 'blocked' ? { color: '#fda4af', bg: 'rgba(244,63,94,0.12)', icon: '!' }
      : status === 'testing' || status === 'checking' || status === 'listening' || status === 'finishing' ? { color: '#fcd34d', bg: 'rgba(245,158,11,0.12)', icon: '…' }
        : { color: T.text3, bg: 'rgba(255,255,255,0.06)', icon: number }
  return (
    <section style={{ ...panelStyle, display: 'flex', gap: 13, padding: 15, borderColor: circle.color === '#5eead4' ? 'rgba(20,184,166,0.24)' : T.border }}>
      <div aria-hidden="true" style={{ width: 31, height: 31, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center', color: circle.color, background: circle.bg, fontSize: workspaceTextSize(12), fontWeight: 800 }}>{circle.icon}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, color: T.text1, fontSize: workspaceTextSize(13.5), fontWeight: 700 }}>{title}</h2>
          <Pill tone={tone || statusTone(status)}>{statusText}</Pill>
        </div>
        <div style={{ color: T.text2, fontSize: workspaceTextSize(11.5), lineHeight: 1.55, marginTop: 6 }}>{children}</div>
        {action && <div style={{ marginTop: 11 }}>{action}</div>}
      </div>
    </section>
  )
}

export function ReadyRoom({
  kit, onOpenKits, onEditKit, onSettings, onContinueLive, onStartPractice, onDesignRehearsal, onApplyProtection, isLinux = false, stealth = true, previewMode = false,
}) {
  const [service, setService] = useState({ status: 'checking', providers: [], deepgram: false, error: '' })
  const [aiTest, setAiTest] = useState({ status: 'idle', message: '' })
  const [aiBusy, setAiBusy] = useState(false)
  const aiController = useRef(null)
  const [voiceTest, setVoiceTest] = useState({ status: 'idle', message: '' })
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [audioSource, setAudioSource] = useState('microphone')
  const [audioSources, setAudioSources] = useState([])
  const [systemAudioAvailability, setSystemAudioAvailability] = useState('checking')
  const audioSourceRef = useRef('microphone')
  const voiceTestSource = useRef('microphone')
  const [protectionStatus, setProtectionStatus] = useState('idle')
  const [protectionMessage, setProtectionMessage] = useState('')
  const [privacyBusy, setPrivacyBusy] = useState(false)
  const [sharePreviewConfirmed, setSharePreviewConfirmed] = useState(false)
  const [linuxAcknowledged, setLinuxAcknowledged] = useState(false)
  const [primaryMessage, setPrimaryMessage] = useState('')
  const voiceStopTimer = useRef(null)
  const voiceResultTimer = useRef(null)
  const voiceAttempt = useRef(0) // monotonic across device changes and cancelled starts
  const voiceHasFinal = useRef(false)
  const voiceFailure = useRef(false)
  const voiceCancelled = useRef(false)
  const voiceRef = useRef(null)
  const checkRef = useRef(null)
  const serviceCheckGeneration = useRef(0)
  const checkServices = useCallback(async () => {
    const generation = ++serviceCheckGeneration.current
    const managed = isManaged()
    setService({ status: 'checking', providers: [], deepgram: false, error: '' })
    try {
      const response = await apiFetch('/api/providers', { timeoutMs: 12000 })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error || `Service returned ${response.status}`)
      if (serviceCheckGeneration.current !== generation) return
      const route = managed ? data.managedTextRouting?.live : null
      const managedLiveRoute = ['configured', 'cooling', 'unavailable'].includes(route) ? route : null
      if (managedLiveRoute === 'cooling' || managedLiveRoute === 'unavailable') setAiTest({ status: 'idle', message: '' })
      setService({ status: 'ready', providers: Array.isArray(data.providers) ? data.providers : [], deepgram: !!data.deepgram, error: '', managedLiveRoute })
    } catch (error) {
      if (serviceCheckGeneration.current !== generation) return
      setService({ status: 'error', providers: [], deepgram: false, error: error?.message || 'Could not reach the AI service.' })
    }
  }, [])

  useEffect(() => {
    if (previewMode) {
      serviceCheckGeneration.current += 1
      setService({ status: 'ready', providers: [{ id: 'preview-provider' }], deepgram: true, error: '' })
      return () => { serviceCheckGeneration.current += 1 }
    }
    checkServices()
    return () => { serviceCheckGeneration.current += 1 }
  }, [checkServices, previewMode])

  useEffect(() => {
    aiController.current?.abort()
    aiController.current = null
    setAiBusy(false)
    voiceCancelled.current = true
    voiceAttempt.current += 1
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    voiceRef.current?.stop?.()
    setAiTest({ status: 'idle', message: '' })
    setVoiceTest({ status: 'idle', message: '' })
    setVoiceTranscript('')
    setProtectionStatus('idle')
    setProtectionMessage('')
    setSharePreviewConfirmed(false)
    setLinuxAcknowledged(false)
  }, [kit?.id])

  useEffect(() => {
    let current = true
    if (previewMode || isLinux) {
      setSystemAudioAvailability('unavailable')
      return
    }
    if (!window.electronAPI?.getAudioSources) {
      setSystemAudioAvailability('unavailable')
      return
    }
    Promise.resolve(window.electronAPI.getAudioSources()).then(sources => {
      if (!current) return
      const screens = (sources || []).filter(source => /screen|entire|display/i.test(source.name))
      setAudioSources(screens)
      setSystemAudioAvailability(screens.length ? 'available' : 'unavailable')
      // Do not silently switch an already-working microphone test to a screen.
      // System Audio must be explicitly chosen and verified on its own.
    }).catch(() => {
      if (current) setSystemAudioAvailability('unavailable')
    })
    return () => { current = false }
  }, [previewMode, isLinux])

  useEffect(() => {
    if (isLinux || stealth) return
    setProtectionStatus('idle')
    setProtectionMessage('Stealth was turned off. Re-apply OS protection and re-check your meeting preview.')
    setSharePreviewConfirmed(false)
  }, [isLinux, stealth])

  useEffect(() => {
    const devices = navigator.mediaDevices
    if (!devices?.addEventListener) return
    const changed = () => {
      voiceCancelled.current = true
      voiceAttempt.current += 1
      clearTimeout(voiceStopTimer.current)
      clearTimeout(voiceResultTimer.current)
      voiceRef.current?.stop?.()
      setVoiceTranscript('')
      setVoiceTest({ status: 'idle', message: 'Audio devices changed. Test the selected source again with your current headphones.' })
    }
    devices.addEventListener('devicechange', changed)
    return () => devices.removeEventListener('devicechange', changed)
  }, [])

  useEffect(() => {
    const off = window.electronAPI?.onMeetingDetected?.(() => setSharePreviewConfirmed(false))
    return () => { try { off?.() } catch {} }
  }, [])

  useEffect(() => () => {
    aiController.current?.abort()
    aiController.current = null
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    voiceCancelled.current = true
    voiceAttempt.current += 1
    voiceRef.current?.stop?.()
  }, [])

  const runAiTest = async () => {
    if (previewMode) { setPrimaryMessage('Preview only: no AI request was sent.'); return }
    if (aiController.current || !providerReady) return
    const pinned = !isManaged() && Boolean(loadModelSelection())
    const controller = new AbortController()
    aiController.current = controller
    setAiBusy(true)
    setAiTest({ status: 'testing', message: 'Sending one short test question…' })
    trackProductEvent('ready_room_ai_test_started')
    const started = performance.now()
    const timeout = setTimeout(() => controller.abort(), LIVE_HINT_OVERALL_TIMEOUT_MS)
    try {
      // A successful /api/hint JSON response can still mask a broken Live
      // streaming route. Probe exactly the Live SSE path through its terminal event.
      const { model } = await verifyReadyRoomLiveStream({ signal: controller.signal })
      if (aiController.current !== controller) return
      setAiTest({ status: 'passed', message: `Live AI stream completed${model ? ` with ${model}` : ''} at ${formatTime(new Date().toISOString())}.` })
      diagnostic('ready_room', 'ai_probe_passed', { durationMs: Math.round(performance.now() - started) })
      trackProductEvent('ready_room_ai_test_passed')
    } catch (error) {
      if (aiController.current !== controller) return
      setAiTest({ status: 'failed', pinned, message: error?.name === 'AbortError'
        ? `The AI test timed out after ${LIVE_HINT_OVERALL_TIMEOUT_MS / 1000} seconds. Check the connection and provider status, then retry.`
        : `${error?.message || 'AI round trip failed. Check Settings and retry.'}${error?.code ? ` (Code: ${error.code})` : ''}` })
      diagnostic('ready_room', 'ai_probe_failed', { ...readyRoomFailureFields(error), durationMs: Math.round(performance.now() - started) }, 'warn')
      trackProductEvent('ready_room_ai_test_failed')
    } finally {
      clearTimeout(timeout)
      if (aiController.current === controller) { aiController.current = null; setAiBusy(false) }
    }
  }

  const switchToAutomatic = () => {
    if (!persistModelSelection('')) {
      setAiTest(previous => ({ ...previous, message: 'Could not change the saved model. Retry or check local storage.' }))
      return
    }
    setAiTest({ status: 'idle', message: 'Automatic can use any configured answer provider. Run the AI test again.' })
  }

  const onVoiceFinal = useCallback(text => {
    const transcript = String(text || '').trim()
    if (!transcript || !voiceAttempt.current || voiceCancelled.current) return
    voiceHasFinal.current = true
    voiceFailure.current = false
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    setVoiceTranscript(transcript)
    setVoiceTest({ status: 'passed', message: voiceTestSource.current === 'microphone' ? 'Microphone audio reached Deepgram. Your own voice is captured; Live questions require Answer this.' : 'System playback reached Deepgram and returned a final transcript. Keep the same headphones and output device for Live.' })
    trackProductEvent('ready_room_voice_test_passed')
    voiceRef.current?.stop?.()
  }, [])

  const onVoiceFail = useCallback(message => {
    if (!voiceAttempt.current || voiceCancelled.current) return
    voiceFailure.current = true
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    setVoiceTest({ status: 'failed', message: String(message || 'Voice test failed. Check microphone permission and Deepgram settings.') })
    trackProductEvent('ready_room_voice_test_failed')
  }, [])

  const microphoneVoice = useDeepgram(onVoiceFinal, onVoiceFail, STT_LANG[kit?.language] || 'en-US')
  const systemVoice = useSystemAudio(onVoiceFinal, onVoiceFail)
  const voice = audioSource === 'microphone' ? microphoneVoice : systemVoice
  voiceRef.current = voice

  const selectAudioSource = source => {
    voiceCancelled.current = true
    voiceAttempt.current += 1
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    microphoneVoice.stop()
    systemVoice.stop()
    audioSourceRef.current = source
    setAudioSource(source)
    setVoiceTranscript('')
    setVoiceTest({ status: 'idle', message: '' })
  }

  const startVoiceTest = async () => {
    if (previewMode) { setPrimaryMessage('Preview only: microphone capture is disabled.'); return }
    clearTimeout(voiceStopTimer.current)
    clearTimeout(voiceResultTimer.current)
    voiceResultTimer.current = null
    voiceAttempt.current += 1
    const attempt = voiceAttempt.current
    voiceHasFinal.current = false
    voiceFailure.current = false
    voiceCancelled.current = false
    setVoiceTranscript('')
    voiceTestSource.current = audioSourceRef.current
    setVoiceTest({ status: 'listening', message: audioSource === 'microphone' ? 'Allow the microphone, then say “MockMate voice check” and pause.' : 'Play speech in your meeting or an audio clip through your headphones. This test captures system playback, not your microphone.' })
    trackProductEvent('ready_room_voice_test_started')
    try {
      if (audioSource === 'microphone') await microphoneVoice.start()
      else await systemVoice.start(audioSource, { language: STT_LANG[kit?.language] || 'en-US' })
    } catch (error) {
      if (voiceAttempt.current === attempt) onVoiceFail(error?.message)
      return
    }
    if (voiceAttempt.current !== attempt || voiceFailure.current || voiceCancelled.current || voiceHasFinal.current) return
    voiceStopTimer.current = setTimeout(() => {
      if (voiceAttempt.current !== attempt || voiceHasFinal.current) return
      finishVoiceTest(attempt)
    }, 10_000)
  }

  const finishVoiceTest = attempt => {
    if (voiceAttempt.current !== attempt || voiceCancelled.current || voiceHasFinal.current || voiceFailure.current || voiceResultTimer.current != null) return
    clearTimeout(voiceStopTimer.current)
    const systemSelected = audioSourceRef.current !== 'microphone'
    const finalizing = voiceRef.current?.finalizeForReadinessTest?.()
    setVoiceTest({ status: 'finishing', message: finalizing && systemSelected
      ? 'Requesting the final System Audio transcript from Deepgram…'
      : 'Finishing capture and waiting for the final transcript…' })
    if (!finalizing) voiceRef.current?.stop?.()
    voiceResultTimer.current = setTimeout(() => {
      if (voiceAttempt.current !== attempt || voiceHasFinal.current || voiceCancelled.current) return
      voiceRef.current?.stop?.()
      setVoiceTest({ status: 'failed', message: systemSelected
        ? 'System Audio produced no final transcript. Play audible speech through the selected Windows output, select an entire screen, and retry; microphone success is separate.'
        : 'No final microphone transcript arrived. Check microphone permission and retry.' })
      trackProductEvent('ready_room_voice_test_failed')
    }, finalizing && systemSelected ? 5_000 : 2_500)
  }

  const stopVoiceTest = () => {
    const attempt = voiceAttempt.current
    if (!voice.active) {
      voiceCancelled.current = true
      voiceAttempt.current += 1
      clearTimeout(voiceStopTimer.current)
      clearTimeout(voiceResultTimer.current)
      voice.stop()
      setVoiceTest({ status: 'idle', message: 'Voice test cancelled. Select a source and try again.' })
      return
    }
    finishVoiceTest(attempt)
  }

  const applyProtection = async () => {
    if (previewMode) { setPrimaryMessage('Preview only: OS capture protection was not called.'); return }
    setPrivacyBusy(true)
    setProtectionStatus('testing')
    setProtectionMessage('Applying supported OS capture protection…')
    try {
      const result = await onApplyProtection?.()
      if (!result?.ok) {
        setProtectionStatus('failed')
        setProtectionMessage(result?.unsupported ? 'OS capture protection is not supported on this platform.' : (result?.error || 'Could not apply OS capture protection.'))
      } else {
        setProtectionStatus('passed')
        setProtectionMessage('OS capture protection applied. This does not prove what your meeting share preview shows.')
      }
    } catch (error) {
      setProtectionStatus('failed')
      setProtectionMessage(error?.message || 'Could not apply OS capture protection.')
    } finally { setPrivacyBusy(false) }
  }

  const contextReady = kitContextReady(kit, !previewMode)
  const selectedKitMaterialCount = previewMode ? 0 : getKitSelectedDocIds(kit?.id).length
  const managedRouteIssue = service.managedLiveRoute === 'cooling' ? 'Managed Live providers cooling'
    : service.managedLiveRoute === 'unavailable' ? 'Managed Live route unavailable' : ''
  const providerReady = service.status === 'ready'
    && (service.managedLiveRoute ? !managedRouteIssue : service.providers.length > 0)
  const voiceConfigured = service.status === 'ready' && service.deepgram
  const privacyReady = isLinux ? linuxAcknowledged : protectionStatus === 'passed' && sharePreviewConfirmed
  const allReady = contextReady && providerReady && voiceConfigured && aiTest.status === 'passed' && voiceTest.status === 'passed' && privacyReady
  const voiceAction = readyRoomVoiceAction({ status: voiceTest.status, active: voice.active, audioSource })
  const runVoiceAction = () => {
    if (previewMode) return
    if (voiceAction.action === 'stop') stopVoiceTest()
    if (voiceAction.action === 'start') startVoiceTest()
  }
  const voiceTestInProgress = voiceTest.status === 'listening' || voiceTest.status === 'finishing'
  const firstAction = voiceTestInProgress ? 'voice-test' : !kit ? 'kits'
    : !contextReady ? 'context'
      : service.status === 'checking' ? 'checking'
        : service.status === 'error' || managedRouteIssue ? 'service'
          : !providerReady ? 'ai-settings'
            : aiTest.status !== 'passed' ? 'ai-test'
              : !voiceConfigured ? 'voice-settings'
                : voiceTest.status !== 'passed' ? 'voice-test'
                  : !privacyReady ? 'privacy'
                    : 'continue'

  const goToCheck = action => {
    if (action === 'kits') { onOpenKits?.(); return }
    if (action === 'context') { onEditKit?.(kit); return }
    if (action === 'service') { checkServices(); return }
    if (action === 'ai-settings' || action === 'voice-settings') { onSettings?.(); return }
    if (action === 'ai-test') { runAiTest(); return }
    if (action === 'voice-test') { runVoiceAction(); return }
    if (action === 'privacy') {
      const check = checkRef.current
      check?.scrollIntoView?.({ block: 'start' })
      const confirmation = check?.querySelector('input[type="checkbox"]:enabled')
      const focusTarget = confirmation || check
      focusTarget?.focus({ preventScroll: true })
      if (!isLinux && protectionStatus !== 'passed') applyProtection()
      return
    }
    if (action === 'continue' && allReady) { onContinueLive?.(kit, { audioSource }); return }
    setPrimaryMessage('Checking the local AI and voice services…')
  }

  const primaryDisabled = previewMode || (firstAction === 'voice-test' ? voiceAction.disabled : aiBusy || privacyBusy || service.status === 'checking')
  const primaryAction = () => {
    if (primaryDisabled) return
    setPrimaryMessage('')
    goToCheck(firstAction)
  }
  const primaryLabel = {
    kits: 'Open Interview Kits', context: 'Add context to this Kit', checking: 'Checking services…',
    service: 'Retry the AI service check', 'ai-settings': 'Configure an AI provider', 'ai-test': aiBusy ? 'Testing AI…' : aiTest.status === 'failed' ? 'Retry the AI test' : 'Run the AI test',
    'voice-settings': 'Configure Voice (Deepgram)', 'voice-test': voiceAction.label,
    privacy: isLinux ? 'Review Linux visibility risk' : privacyBusy ? 'Applying protection…' : protectionStatus === 'passed' ? 'Confirm share preview' : 'Apply OS protection',
    continue: 'Continue to Live setup',
  }[firstAction]
  const actionDetail = {
    'ai-test': 'Sends a sample AI request. API credits may apply.',
    'voice-test': 'Sends up to 10 seconds of the selected audio to Deepgram.',
    privacy: isLinux ? 'Review and acknowledge the overlay visibility risk.' : 'Check the meeting preview yourself before continuing.',
    continue: 'Live starts after you confirm its setup.',
  }[firstAction] || 'Complete the checks before starting Live.'

  const aiStatus = service.status === 'checking' ? 'checking'
    : service.status === 'error' ? 'failed'
      : !providerReady ? 'missing'
        : aiTest.status === 'passed' ? 'passed'
          : aiTest.status === 'failed' ? 'failed'
            : aiTest.status === 'testing' ? 'testing' : 'idle'
  const aiStatusText = service.status === 'checking' ? 'Checking service…'
    : service.status === 'error' ? 'Service unavailable'
      : managedRouteIssue || (!providerReady ? 'No AI provider detected'
        : aiTest.status === 'passed' ? 'Round trip verified'
          : aiTest.status === 'failed' ? 'Test failed'
            : aiTest.status === 'testing' ? 'Testing now…' : 'Configured · not tested')
  const voiceStatus = service.status === 'checking' ? 'checking'
    : service.status === 'error' ? 'idle'
      : !voiceConfigured ? 'missing'
        : voiceTest.status
  const voiceStatusText = service.status === 'checking' ? 'Checking service…'
    : service.status === 'error' ? 'Service unavailable'
      : !voiceConfigured ? 'Deepgram not detected'
        : voiceTest.status === 'passed' ? (audioSource === 'microphone' ? 'Microphone verified' : 'System playback verified')
          : voiceTest.status === 'failed' ? 'Test failed'
            : voiceTest.status === 'listening' ? (voice.active ? 'Listening · up to 10 sec' : 'Connecting…')
              : voiceTest.status === 'finishing' ? 'Waiting for transcript…'
                : 'Configured · not tested'

  return (
    <div className="mm-content-medium mm-ready-room">
      <PageHeading title="Ready Room" detail="Check AI, audio and screen sharing before Live." />

      {!kit ? (
        <section className="mm-panel" style={panelStyle}>
          <h2 className="mm-title" style={{ fontSize: workspaceTextSize(18), margin: '0 0 6px' }}>Choose an Interview Kit</h2>
          <p className="mm-body-muted" style={{ margin: '0 0 13px' }}>A Kit holds the role and materials for this session.</p>
          <Button variant="primary" onClick={onOpenKits}>Open Interview Kits</Button>
        </section>
      ) : (
        <>
          <section className="mm-ready-room-action" style={panelStyle} aria-label="Live readiness">
            <div style={{ minWidth: 0 }}>
              <strong>{allReady ? 'Checks complete' : 'Next step'}</strong>
              <div role="status" style={{ color: primaryMessage ? T.warn : T.text2, fontSize: workspaceTextSize(11), marginTop: 3 }}>
                {primaryMessage || actionDetail}
              </div>
            </div>
            <Button variant="primary" data-mm-ready-room-primary="1" disabled={primaryDisabled} onClick={primaryAction}>
              {allReady ? 'Continue to Live setup →' : primaryLabel || 'Complete readiness checks'}
            </Button>
          </section>
          {(onStartPractice || onDesignRehearsal) && <section className="mm-panel" style={{ ...panelStyle, padding: 16 }}>
            <h2>Solo practice</h2>
            <p>Practice a standard interview or rehearse a design and adapt it to a changed requirement.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onStartPractice && <Button disabled={previewMode} onClick={onStartPractice}>Standard Solo</Button>}
              {onDesignRehearsal && <Button disabled={previewMode} onClick={onDesignRehearsal}>Design Rehearsal</Button>}
            </div>
          </section>}
          <div className="mm-ready-room-checks">
              <CheckCard number="01" title="Interview context" status={contextReady ? 'passed' : 'missing'} statusText={contextReady ? 'Kit context found' : 'Needs context'} action={<Button variant="quiet" onClick={() => onEditKit?.(kit)}>{contextReady ? 'Review Kit' : 'Add role or materials'}</Button>}>
                <div style={{ color: T.text1, fontWeight: 650, marginBottom: 6 }}>{kit.title}</div>
                {contextReady
                  ? `${kit.targetRole || 'Role not set'}${kit.targetCompany ? ` · ${kit.targetCompany}` : ''}. ${selectedKitMaterialCount ? `${selectedKitMaterialCount} selected Kit-only attachment${selectedKitMaterialCount === 1 ? '' : 's'}. ` : ''}Live uses a snapshot of this Kit.`
                  : 'Add a role or materials to ground session answers.'}
              </CheckCard>

              <CheckCard number="02" title="AI answer service" status={aiStatus} statusText={aiStatusText} action={
                service.status === 'error' || managedRouteIssue
                  ? <Button variant="secondary" onClick={checkServices}>Retry service check</Button>
                  : !providerReady
                    ? <Button variant="secondary" onClick={onSettings}>Open AI settings</Button>
                    : previewMode
                      ? <Button variant="quiet" disabled>Test disabled in preview</Button>
                      : <Button variant={aiTest.status === 'passed' ? 'quiet' : 'secondary'} disabled={aiBusy} onClick={runAiTest}>{aiBusy ? 'Testing…' : aiTest.status === 'passed' ? 'Run test again' : 'Test AI round trip'}</Button>
              }>
                {service.status === 'error'
                  ? `Could not reach the AI service. ${service.error}`
                  : managedRouteIssue
                    ? 'Retry the service check or switch to BYOK in Settings.'
                    : !providerReady && service.status === 'ready'
                      ? 'Add or select a provider in Settings.'
                      : aiTest.message || 'Verify that your AI provider completes a streaming answer.'}
                <div style={{ color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginTop: 7 }}>Uses sample text only. API credits may apply.</div>
                {!previewMode && !isManaged() && aiTest.status === 'failed' && aiTest.pinned && (
                  <div style={{ marginTop: 8 }}>
                    <Button variant="quiet" onClick={switchToAutomatic}>Switch Live to Automatic</Button>
                  </div>
                )}
              </CheckCard>

              <CheckCard number="03" title={audioSource === 'microphone' ? 'Microphone → Deepgram' : 'System Audio → Deepgram'} status={voiceStatus} statusText={voiceStatusText} action={
                service.status === 'error'
                  ? <Button variant="secondary" onClick={checkServices}>Retry service check</Button>
                  : !voiceConfigured
                    ? <Button variant="secondary" onClick={onSettings}>Open Voice settings</Button>
                    : previewMode
                      ? <Button variant="quiet" disabled>Test disabled in preview</Button>
                      : <Button variant={voiceAction.action === 'stop' ? 'danger' : voiceTest.status === 'passed' ? 'quiet' : 'secondary'}
                          disabled={voiceAction.disabled} onClick={runVoiceAction}>{voiceAction.label}</Button>
              }>
                {voiceTest.message || (!voiceConfigured && service.status === 'ready'
                  ? 'Set up Deepgram in Voice settings.'
                  : 'Verify that Deepgram receives and transcribes your selected audio source.')}
                <label style={{ display: 'block', marginTop: 9 }}>Audio source
                  <select aria-label="Ready Room audio source" value={audioSource} disabled={voiceTest.status === 'listening' || voiceTest.status === 'finishing'} onChange={event => selectAudioSource(event.target.value)} style={{ ...controlStyle, marginTop: 5 }}>
                    <option value="microphone">Microphone — includes your voice</option>
                    {audioSources.map(source => <option key={source.id} value={source.id}>System Audio — {source.name}</option>)}
                  </select>
                </label>
                {audioSource === 'microphone' && <div style={{ color: T.text2, fontSize: workspaceTextSize(11), marginTop: 5 }}>Confirm each question in Live when using your microphone.</div>}
                <div style={{ color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginTop: 7 }}>Sends up to 10 seconds to Deepgram. Usage charges may apply. The test transcript stays out of your Kit and history.</div>
                <div role="status" style={{ color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginTop: 7 }}>
                  {systemAudioAvailability === 'unavailable'
                    ? 'System Audio is unavailable here. Windows desktop audio needs the installed app and a supported playback source.'
                    : audioSource === 'microphone'
                      ? 'Microphone and meeting playback are tested separately. To test playback, select System Audio and play a spoken clip.'
                      : 'Play a spoken clip through your meeting output and check the final transcript.'}
                </div>
                <details style={{ color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginTop: 7 }}>
                  <summary style={{ cursor: 'pointer' }}>Playback and echo checks</summary>
                  <p style={{ margin: '5px 0 0' }}>Connect headphones and speak while playback is paused. If your voice appears in System Audio, check your meeting and OS sound settings. Test again after changing output devices.</p>
                </details>
                {voice.active && <div aria-live="polite" style={{ color: '#5eead4', fontSize: workspaceTextSize(11), marginTop: 6 }}>{voice.interim ? `Hearing: ${voice.interim}` : 'Listening—play or speak a short sentence, then pause.'}</div>}
                {voiceTranscript && <div role="status" style={{ padding: '7px 9px', marginTop: 8, borderRadius: 8, background: 'rgba(20,184,166,0.08)', color: T.text1, fontSize: workspaceTextSize(11.5) }}><strong>Transcript:</strong> {voiceTranscript}</div>}
              </CheckCard>

              <div ref={checkRef} tabIndex={-1} role="group" aria-label="Screen-share privacy check">
                <CheckCard number="04" title="Screen-share privacy" status={privacyReady ? 'passed' : (protectionStatus === 'failed' ? 'failed' : 'idle')} statusText={isLinux ? (linuxAcknowledged ? 'Risk acknowledged' : 'Overlay may be visible') : privacyReady ? 'Preview confirmed' : protectionStatus === 'passed' ? 'Preview needs your check' : 'Not verified'}>
                  {isLinux ? (
                    <>
                      <div style={{ color: '#fcd34d', marginBottom: 8 }}>On Linux, other people may see MockMate in a screen share or recording.</div>
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: T.text1, fontSize: workspaceTextSize(11.5), cursor: 'pointer' }}><input type="checkbox" checked={linuxAcknowledged} disabled={previewMode} onChange={event => setLinuxAcknowledged(event.target.checked)} style={{ marginTop: 2 }} /><span>I understand the overlay remains visible on Linux and accept that risk before opening Live.</span></label>
                    </>
                  ) : (
                    <>
                      <div>{protectionMessage || 'Apply OS capture protection, then check your meeting’s share preview.'}</div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                        <Button variant="secondary" disabled={privacyBusy || previewMode} onClick={applyProtection}>{previewMode ? 'OS test disabled in preview' : privacyBusy ? 'Applying…' : protectionStatus === 'passed' ? 'Re-apply protection' : 'Apply OS protection'}</Button>
                      </div>
                      <div style={{ marginTop: 10, padding: 10, borderRadius: 9, background: 'rgba(255,255,255,0.035)', border: `1px solid ${T.border}` }}>
                        <div style={{ color: T.text1, fontWeight: 650, fontSize: workspaceTextSize(11.5), marginBottom: 6 }}>Manual preview check</div>
                        <div style={{ color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.5, marginBottom: 8 }}>Open your meeting’s share preview or test share. Only that preview shows what others can see.</div>
                        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color: T.text2, fontSize: workspaceTextSize(11), lineHeight: 1.45, cursor: protectionStatus === 'passed' ? 'pointer' : 'not-allowed', opacity: protectionStatus === 'passed' ? 1 : 0.55 }}><input type="checkbox" checked={sharePreviewConfirmed} disabled={previewMode || protectionStatus !== 'passed'} onChange={event => setSharePreviewConfirmed(event.target.checked)} style={{ marginTop: 2 }} /><span>I checked the meeting share preview and MockMate is not visible.</span></label>
                      </div>
                    </>
                  )}
                </CheckCard>
              </div>

          </div>
        </>
      )}
    </div>
  )
}
