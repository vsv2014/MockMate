import React, { useState, useRef, useEffect, useMemo } from 'react'
import { T, overlayTheme } from '../auth/tokens'
import CustomPromptStudio from '../components/CustomPromptStudio'
import { OverlayPanel } from '../components/OverlayPanel.jsx'
import Documents from '../Documents'
import { isManaged } from '../lib/aiMode'
import { getAnswerStyle, setAnswerStyle as persistAnswerStyle } from '../lib/aiSettings'
import { apiFetch } from '../lib/apiClient'
import { addDoc, getSelectedDocIds, getKitSelectedDocIds, listDocs, listKitDocs, isHiddenBioDocument } from '../lib/docs'
import { buildInterviewConfig, CUSTOM_INSTRUCTIONS_STORE_MAX } from '../lib/interviewConfig'
import { CODING_LANGUAGES, LANGUAGES } from '../lib/languages'
import { liveModelOptions, loadModelSelection, persistModelSelection, resolveLiveProviderSelection } from '../lib/modelPicker'
import { trackProductEvent } from '../lib/productIntelligence'
import { loadProfile, saveProfile } from '../lib/profile'
import { workspaceTextSize } from '../lib/typography.js'
import { extractPdfText } from '../pdf'
import { computeLiveCanStart } from './liveGate.js'

// ── Setup screen ──────────────────────────────────────────────────────────────
export default function LiveSetup({ onStart, onHome, recoveredLive, onRecoverLive, onDiscardLive, panelSize, stealth, minimized, onStealth, onMinimize, onResize, onDrag, opacity, onOpacity, initialProfile, initialKit, onProfileChange, initialAudioSource }) {
  const kitScoped = Boolean(initialKit?.id && initialProfile)
  // Preserve the stored strategy rather than silently overriding it.
  // The server validates supported strategies and defaults to balanced when absent.
  const [profile, setProfile] = useState(() => ({ ...loadProfile(), ...(initialProfile || {}) }))
  const inElectron = typeof window !== 'undefined' && !!window.electronAPI
  const isLinux = inElectron && window.electronAPI.platform === 'linux'
  const getAudioSources = inElectron && !isLinux ? window.electronAPI.getAudioSources : null
  const [audio, setAudio] = useState({ status: 'checking', systemId: null })
  const [audioCheck, setAudioCheck] = useState(0)
  const [sourceId, setSourceId] = useState(initialAudioSource || 'microphone')
  const [service, setService] = useState({ status: 'checking', providers: [], routingAvailable: null, dgAvailable: false })
  const [serviceCheck, setServiceCheck] = useState(0)
  const [modelDiscovery, setModelDiscovery] = useState(null)
  const [preferredProvider, setPreferredProvider] = useState(() => loadModelSelection())
  const [answerStyle, setAnswerStyle] = useState(getAnswerStyle)
  const [modelQuery, setModelQuery] = useState('')
  const [documentMeta, setDocumentMeta] = useState(() => kitScoped && initialKit?.id ? listKitDocs(initialKit.id) : listDocs())
  const managed = isManaged()
  const { providers, routingAvailable, dgAvailable } = service
  const modelOptions = useMemo(
    () => managed ? [] : liveModelOptions(providers, modelDiscovery, preferredProvider, { query: modelQuery }),
    [managed, providers, modelDiscovery, preferredProvider, modelQuery],
  )
  const selectedProvider = resolveLiveProviderSelection(preferredProvider, modelOptions)
  const selectedModel = modelOptions.find(option => option.id === selectedProvider)
  const preferredBlocked = !managed && Boolean(preferredProvider) && !selectedModel
  const savedModelUnlisted = !managed && !selectedModel && preferredProvider.includes('::')
    && Array.isArray(modelDiscovery?.discoveredProviders) && Array.isArray(modelDiscovery?.models)
    && modelDiscovery.discoveredProviders.includes(preferredProvider.split('::')[0])
  const catalogSize = [modelDiscovery?.models, modelDiscovery?.cachedModels]
    .reduce((size, rows) => size + (Array.isArray(rows) ? rows.length : 0), 0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const readinessSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    apiFetch('/api/providers', { signal: readinessSignal }).then(async response => {
      if (!response.ok) throw new Error('Readiness check failed')
      const data = await response.json()
      readinessSignal.throwIfAborted()
      if (!Array.isArray(data?.providers) || typeof data.deepgram !== 'boolean') throw new Error('Invalid readiness response')
      setService({
        status: 'ready', providers: data.providers, dgAvailable: data.deepgram,
        routingAvailable: data.routing ? Boolean(data.routing.fast || data.routing.strong) : null,
      })
    }).catch(() => {
      if (!signal.aborted) setService(previous => ({ ...previous, status: 'error' }))
    })

    if (!managed) {
      // Optional catalog refresh. Provider aliases and setup are usable while it runs.
      const discoverySignal = AbortSignal.any([signal, AbortSignal.timeout(8000)])
      apiFetch('/api/models', { localOnly: true, signal: discoverySignal }).then(async response => {
        if (!response.ok) return
        const data = await response.json()
        if (!discoverySignal.aborted) setModelDiscovery(data)
      }).catch(() => {})
    }
    return () => controller.abort()
  }, [managed, serviceCheck])

  useEffect(() => {
    if (!getAudioSources) return
    let current = true
    async function checkAudio() {
      try {
        const sources = await getAudioSources()
        if (!current) return
        if (!Array.isArray(sources)) throw new Error('Invalid audio source list')
        const systemId = sources.find(source => /^screen:/i.test(source?.id || '')
          || (source?.id && /screen|entire|display/i.test(source.name)))?.id || null
        setAudio({ status: 'ready', systemId })
        if (!initialAudioSource && audioCheck === 0 && systemId) setSourceId(systemId)
      } catch {
        if (current) setAudio({ status: 'error', systemId: null })
      }
    }
    void checkAudio()
    return () => { current = false }
  }, [audioCheck, getAudioSources, initialAudioSource])

  useEffect(() => {
    setDocumentMeta(kitScoped && initialKit?.id ? listKitDocs(initialKit.id) : listDocs())
  }, [kitScoped, initialKit?.id])

  function patch(p) {
    const next = { ...profile, ...p }
    setProfile(next)
    if (kitScoped) onProfileChange?.(next)
    else saveProfile(next)
  }
  const [resumePdfMsg, setResumePdfMsg] = useState('')
  const [jdPdfMsg, setJdPdfMsg] = useState('')
  const resumePdfRef = useRef(null)
  const jdPdfRef = useRef(null)
  const isDevLocal = Boolean(import.meta.env?.DEV)
    && typeof window !== 'undefined'
    && /^(localhost|127\.0\.0\.1)$/i.test(window.location?.hostname || '')
  const [linuxAck, setLinuxAck] = useState(isDevLocal)
  const [shareVerified, setShareVerified] = useState(isDevLocal)
  const [protectionTest, setProtectionTest] = useState(
    isDevLocal
      ? { status: 'passed', message: 'Dev mode: local preflight unlocked for testing.' }
      : { status: 'idle', message: '' },
  )
  const [meetingContext, setMeetingContext] = useState({ active: false, app: null, label: null })
  const [shareMode, setShareMode] = useState('entire-screen')
  // BYOK with no LLM configured → hints would error on every question mid-call. Block Start and say why.
  // Public builds enforce the full Electron + OS protection + share-preview safety gate;
  // frictionless bypass is strictly restricted to local dev mode.
  const noLLM = !managed && (providers.length === 0 || routingAvailable === false)
  const canStart = service.status === 'ready' && !preferredBlocked && computeLiveCanStart({
    dgAvailable,
    noLLM,
    inElectron: !!inElectron,
    isLinux: !!isLinux,
    linuxAck,
    protectionStatus: protectionTest.status,
    shareVerified,
    isDevLocal,
  })
  // Mic preflight is amber (may hear you); SysAudio on Win/mac is green.
  const micMode = sourceId === 'microphone'
  const audioPreflightColor = micMode ? '#fbbf24' : (isLinux ? '#fbbf24' : '#4ade80')
  const selectedExtraCount = documentMeta.filter(d => d.selected !== false && d.type !== 'resume' && !isHiddenBioDocument(d, true)).length
  const contextSourceCount = Number(!!profile.resume?.trim()) + Number(!!profile.jobDescription?.trim()) + selectedExtraCount
  const startBlocker = !inElectron && !isDevLocal ? 'Open the desktop app to start.'
    : service.status === 'checking' ? 'Checking AI and voice readiness…'
      : service.status === 'error' ? 'Retry the AI and voice readiness check above.'
        : !dgAvailable ? 'Add Voice (Deepgram) in Settings first.'
          : preferredBlocked && providers.length > 0 ? 'Choose an available model or Automatic under More options.'
            : noLLM ? (providers.length ? 'All AI providers are temporarily unavailable. Test your keys in Settings.' : 'Add an AI provider key in Settings first.')
              : isLinux ? 'Acknowledge the Linux screen-share risk above.'
                : 'Complete the capture protection and share-preview checks above.'

  const inp = { width: '100%', background: T.surface2, border: `1px solid ${T.border}`, color: T.text1, padding: '10px 12px', borderRadius: T.rCtrl, fontSize: workspaceTextSize(13), boxSizing: 'border-box', fontFamily: T.font }
  const actionStyle = { minHeight: 40, background: T.surface2, border: `1px solid ${T.borderStrong}`, color: T.text1, borderRadius: T.rCtrl, padding: '6px 12px', fontSize: workspaceTextSize(12), cursor: 'pointer', fontFamily: T.font }
  const preflightOk = (ok) => ok ? '#4ade80' : '#f87171'

  useEffect(() => {
    window.electronAPI?.getMeetingContext?.().then(ctx => setMeetingContext(ctx || { active: false })).catch(() => {})
    const off = window.electronAPI?.onMeetingDetected?.(ctx => {
      setMeetingContext(typeof ctx === 'object' ? ctx : { active: !!ctx, app: null, label: null })
      if (!isDevLocal) setShareVerified(false) // a meeting/config change invalidates the prior preview assertion
    })
    return () => { try { off?.() } catch {} }
  }, [])

  async function testCaptureProtection() {
    setProtectionTest({ status: 'testing', message: 'Applying OS capture protection…' })
    try {
      const result = await window.electronAPI?.setContentProtection?.(true)
      if (!result?.ok) {
        setProtectionTest({ status: 'failed', message: result?.unsupported
          ? 'OS capture protection is unsupported on this platform.'
          : 'MockMate could not apply OS capture protection.' })
        return
      }
      setProtectionTest({
        status: 'passed',
        message: 'OS protection applied. This does not prove your meeting share mode—verify the preview below.',
      })
    } catch {
      trackProductEvent('preflight_failed', { reason: 'protection_test_failed' })
      setProtectionTest({ status: 'failed', message: 'OS capture-protection test failed.' })
    }
  }

  useEffect(() => {
    trackProductEvent('live_setup')
  }, [])

  return (
    <OverlayPanel
      panelSize={panelSize}
      stealth={stealth}
      minimized={minimized}
      onStealth={onStealth}
      onMinimize={onMinimize}
      onResize={onResize}
      onDrag={onDrag}
      onClose={onHome}
      opacity={opacity}
      onOpacity={onOpacity}
      title="Live Interview setup"
    >
    <div data-mm-live-setup-scroll style={{ flex: 1, minHeight: 0, background: T.bg, color: T.text1, fontFamily: T.font, overflowY: 'auto', overflowWrap: 'anywhere' }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '16px clamp(12px, 4vw, 26px)', display: 'flex', flexDirection: 'column', gap: 12, boxSizing: 'border-box' }}>

        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 4, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: T.text1, fontFamily: T.fontDisplay, letterSpacing: '-0.01em' }}>Live setup</h1>
            <p style={{ fontSize: workspaceTextSize(13), color: T.text2, margin: '4px 0 0' }}>Check your audio and share preview before starting.</p>
          </div>
          <button type="button" onClick={onHome} style={actionStyle}>← Back</button>
        </div>

        {recoveredLive && (
          <div role="status" style={{ background: 'rgba(20,184,166,0.10)', border: '1px solid rgba(20,184,166,0.40)', borderRadius: T.rCard, padding: '12px 14px', color: T.text1 }}>
            <div style={{ fontSize: workspaceTextSize(13), fontWeight: 650 }}>Recover notes from an interrupted Live session</div>
            <div style={{ fontSize: workspaceTextSize(12), color: T.text2, marginTop: 5, lineHeight: 1.5 }}>
              {recoveredLive.transcript.length} saved question{recoveredLive.transcript.length === 1 ? '' : 's'} from your previous session. Notes are stored locally for up to 12 hours. Recovery opens a read-only timeline; it does not restart audio, reconnect the interview, or create a score.
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 9 }}>
              <button type="button" onClick={onRecoverLive} style={{ background: T.accentFrom, color: T.bg, border: 0, borderRadius: T.rCtrl, padding: '8px 12px', fontSize: workspaceTextSize(12), cursor: 'pointer' }}>View recovered notes</button>
              <button type="button" onClick={onDiscardLive} style={{ background: 'transparent', color: T.text2, border: `1px solid ${T.borderStrong}`, borderRadius: T.rCtrl, padding: '8px 12px', fontSize: workspaceTextSize(12), cursor: 'pointer' }}>Discard</button>
            </div>
          </div>
        )}

        {/* Preflight — clear pass/fail before a real interview */}
        <div style={{ background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, padding: '12px 14px' }}>
          <h2 style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1, margin: '0 0 8px' }}>Readiness</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: workspaceTextSize(12.5) }}>
            {service.status === 'checking' && <div role="status" style={{ color: T.text2 }}>Checking AI and voice readiness…</div>}
            {service.status === 'error' && <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <span role="alert" style={{ color: '#fca5a5' }}>Could not check AI and voice readiness.</span>
              <button type="button" style={actionStyle} onClick={() => {
                setService(previous => ({ ...previous, status: 'checking' }))
                setServiceCheck(check => check + 1)
              }}>Retry readiness check</button>
            </div>}
            {service.status === 'ready' && <>
              <div style={{ color: preflightOk(dgAvailable) }}>{dgAvailable ? 'Voice configured (Deepgram)' : 'Voice missing (Deepgram is required)'}</div>
              <div style={{ color: preflightOk(!noLLM) }}>{noLLM ? 'AI unavailable' : `AI configured (${managed ? 'Managed' : 'your keys'})`}</div>
            </>}
            <div style={{ color: audioPreflightColor }}>
              {micMode
                ? '⚠ Microphone — may hear you; tap Answer this for each question (prefer System Audio on Win/macOS)'
                : isLinux
                  ? '⚠ System Audio unavailable on Linux — use Microphone'
                  : '⚠ System Audio hears interviewer playback only — this session will not be scored unless candidate answers are captured separately'}
            </div>
            <div style={{ color: isLinux ? '#fbbf24' : (inElectron ? '#4ade80' : '#fbbf24') }}>
              {isLinux
                ? '⚠ Overlay stealth NOT supported on Linux — visible in screen share'
                : inElectron
                  ? '✓ Content protection available (Win/macOS) — still verify share preview'
                  : isDevLocal
                    ? '⚠ Local dev browser mode — preflight unlocked for local testing (no screen-capture protection)'
                    : '⚠ Browser/dev mode — Live Start blocked (no screen-capture protection)'}
            </div>
          </div>
        </div>

        {!inElectron && !isDevLocal && (
          <div role="alert" style={{ background: 'rgba(244,63,94,0.1)', border: '1px solid rgba(244,63,94,0.35)', borderRadius: T.rCtrl, padding: '10px 12px', fontSize: workspaceTextSize(12), color: '#fca5a5' }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Live Start blocked</div>
            <div>Live Interview needs the desktop app (Electron) for system audio + content protection. Open MockMate from the installed app, not a browser tab.</div>
          </div>
        )}

        {inElectron && !isLinux && (
          <div style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: T.rCtrl, padding: '10px 12px', fontSize: workspaceTextSize(12), color: T.text2 }}>
            <div style={{ fontWeight: 600, marginBottom: 6, color: '#4ade80' }}>Test Stealth Mode</div>
            <div style={{ marginBottom: 8, lineHeight: 1.45 }}>Step 1 checks whether MockMate can apply the operating-system protection flag. It cannot verify Zoom, Meet, or Teams by itself.</div>
            <button type="button" onClick={testCaptureProtection} disabled={protectionTest.status === 'testing'}
              style={{ marginBottom: 8, background: protectionTest.status === 'passed' ? 'rgba(34,197,94,0.18)' : 'rgba(94,234,212,0.14)', border: `1px solid ${protectionTest.status === 'failed' ? '#ef4444' : 'rgba(94,234,212,0.4)'}`, color: protectionTest.status === 'failed' ? '#fca5a5' : '#5eead4', borderRadius: 5, padding: '5px 10px', cursor: protectionTest.status === 'testing' ? 'default' : 'pointer', fontSize: workspaceTextSize(11), fontWeight: 700 }}>
              {protectionTest.status === 'testing' ? 'Testing…' : protectionTest.status === 'passed' ? '✓ OS protection applied' : 'Run protection test'}
            </button>
            {protectionTest.message && <div role="status" style={{ color: protectionTest.status === 'failed' ? '#fca5a5' : protectionTest.status === 'passed' ? '#86efac' : T.text2, marginBottom: 8 }}>{protectionTest.message}</div>}
            <div style={{ fontWeight: 600, marginBottom: 5, color: T.text1 }}>Step 2 — meeting preview</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
              <span style={{ color: meetingContext.active ? '#86efac' : '#fbbf24' }}>
                {meetingContext.active ? `✓ Detected ${meetingContext.label || 'meeting app'}` : '⚠ No supported meeting app detected'}
              </span>
              <select aria-label="Meeting share preview type" value={shareMode} onChange={e => { setShareMode(e.target.value); setShareVerified(false) }}
                style={{ marginLeft: 'auto', background: T.surface2, color: T.text1, border: `1px solid ${T.border}`, borderRadius: 5, padding: '4px 7px', fontSize: workspaceTextSize(11) }}>
                <option value="entire-screen">Entire screen</option>
                <option value="window">Window</option>
                <option value="browser-tab">Browser tab</option>
              </select>
            </div>
            <div style={{ marginBottom: 8, lineHeight: 1.45 }}>Before a real interview: open your meeting share preview and confirm the MockMate overlay does <strong style={{ color: T.text1 }}>not</strong> appear in what others see.</div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={shareVerified} disabled={protectionTest.status !== 'passed'} onChange={e => { setShareVerified(e.target.checked); if (e.target.checked) trackProductEvent('preflight_verified') }} style={{ marginTop: 2 }} />
              <span>I verified the <strong>{shareMode.replace('-', ' ')}</strong> preview{meetingContext.label ? ` in ${meetingContext.label}` : ''} — MockMate did not appear.</span>
            </label>
          </div>
        )}

        {isLinux && (
          <div role="alert" style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: T.rCtrl, padding: '10px 12px', fontSize: workspaceTextSize(12), color: '#fbbf24' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Linux: overlay will appear in screen share</div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', color: T.text2 }}>
              <input type="checkbox" checked={linuxAck} onChange={e => setLinuxAck(e.target.checked)} style={{ marginTop: 2 }} />
              <span>I understand MockMate is visible in screen share on Linux and I still want to start (practice only / I accept the risk).</span>
            </label>
          </div>
        )}

        <div style={{ background: T.surface1, border: `1px solid ${T.border}`, borderRadius: T.rCard, padding: '12px 14px' }}>
          <h2 style={{ fontSize: workspaceTextSize(13), fontWeight: 600, color: T.text1, margin: '0 0 8px' }}>Audio source</h2>
          <div style={{ fontSize: workspaceTextSize(12.5), color: T.text2, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span><strong style={{ color: T.text1 }}>{micMode ? 'Microphone' : 'System Audio'}</strong> · {micMode ? 'includes your voice. Confirm each question.' : 'captures interviewer playback. Scoring needs candidate answers.'}</span>
            {(!micMode || audio.systemId) && <button type="button" style={actionStyle}
              onClick={() => setSourceId(micMode ? audio.systemId : 'microphone')}>
              {micMode ? 'Use System Audio' : 'Use microphone instead'}
            </button>}
          </div>
          {getAudioSources && audio.status !== 'ready' && <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', color: T.text2, fontSize: workspaceTextSize(12), gap: 8, marginTop: 8 }}>
            <span role="status">{audio.status === 'checking' ? 'Checking for system audio…' : 'Could not check for system audio.'}</span>
            {audio.status === 'error' && <button type="button" style={actionStyle} onClick={() => {
              setAudio({ status: 'checking', systemId: null })
              setAudioCheck(check => check + 1)
            }}>Retry system audio check</button>}
          </div>}
          {getAudioSources && audio.status === 'ready' && !audio.systemId && <p style={{ color: T.text2, fontSize: workspaceTextSize(12), margin: '8px 0 0' }}>No system audio source detected.</p>}
        </div>

        <Section n={1} title="Interview" subtitle="Optional — name, role, company" defaultOpen={false}>
        <Field label="Your name" htmlFor="live-profile-name"><input id="live-profile-name" style={inp} value={profile.name || ''} autoComplete="name" placeholder="e.g. Charan" onChange={e => patch({ name: e.target.value })} /></Field>
        <Field label="Target role" htmlFor="live-target-role"><input id="live-target-role" style={inp} value={profile.targetRole || ''} placeholder="e.g. Senior AI Engineer" onChange={e => patch({ targetRole: e.target.value })} /></Field>
        <Field label="Target company (sharpens 'why us' answers + web search)" htmlFor="live-target-company"><input id="live-target-company" style={inp} value={profile.targetCompany || ''} placeholder="e.g. Stripe" onChange={e => patch({ targetCompany: e.target.value })} /></Field>
        </Section>

        <Section
          n={2}
          title="Interview Playbook"
          subtitle="Recommended · 1-click role templates, saved presets & auto-routed rules"
          defaultOpen
          highlight
        >
          <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, lineHeight: 1.5 }}>
            Pick a role playbook below or write your own rules (`VOICE:`, `TRUTH:`, `CODING/DSA:`, `SYSTEM DESIGN:`, `SQL/DATABASE:`). MockMate always retains your core rules and dynamically routes matching sections for each question.
          </div>
          <CustomPromptStudio
            value={profile.customPrompt || ''}
            onChange={nextPrompt => patch({ customPrompt: String(nextPrompt || '').slice(0, CUSTOM_INSTRUCTIONS_STORE_MAX) })}
          />
        </Section>

        <Section n={3} title="Interview Documents" subtitle={`${contextSourceCount} source${contextSourceCount === 1 ? '' : 's'} ready · choose exactly what AI may use`} defaultOpen={false}>
        <div style={{ fontSize: workspaceTextSize(11), color: T.text3, lineHeight: 1.45, marginBottom: 4 }}>
          {kitScoped
            ? 'Resume & JD below feed identity answers. Supporting files belong to this Kit; check only the material you want used for this opportunity.'
            : 'Resume & JD below feed identity answers. Knowledge banks / notes go in the library — check what to use. They are not duplicated in the list.'}
        </div>
        <Field label="Resume (optional — answers reference your projects)" htmlFor="live-profile-resume">
          <textarea id="live-profile-resume" rows={3} style={{ ...inp, resize: 'vertical' }} value={profile.resume || ''} placeholder="Paste resume text…" onChange={e => patch({ resume: e.target.value })} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5 }}>
            <button type="button" onClick={() => resumePdfRef.current?.click()} aria-label="Upload resume PDF"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: workspaceTextSize(10), color: '#5eead4', cursor: 'pointer', background: 'rgba(13,148,136,0.12)', border: '1px solid rgba(13,148,136,0.3)', borderRadius: 6, padding: '4px 9px', fontFamily: T.font }}>
              📄 Upload PDF
            </button>
            <input ref={resumePdfRef} type="file" accept="application/pdf,.pdf" aria-label="Choose a resume PDF" style={{ display: 'none' }}
              onChange={async e => {
                const file = e.target.files?.[0]; e.target.value = ''
                if (!file) return
                setResumePdfMsg('Reading resume PDF…')
                try {
                  const text = await extractPdfText(file)
                  if (text && text.length > 20) { patch({ resume: text }); setResumePdfMsg(`✓ Loaded ${text.length.toLocaleString()} chars`) }
                  else setResumePdfMsg('⚠ No text found (scanned image?) — paste it instead')
                } catch { setResumePdfMsg('⚠ Could not read that PDF — please paste the text') }
              }} />
            {resumePdfMsg && <span role={resumePdfMsg.startsWith('⚠') ? 'alert' : 'status'} aria-live={resumePdfMsg.startsWith('⚠') ? 'assertive' : 'polite'} style={{ fontSize: workspaceTextSize(10), color: resumePdfMsg.startsWith('⚠') ? '#fca5a5' : '#86efac' }}>{resumePdfMsg}</span>}
          </div>
        </Field>
        <Field label="Job description (optional — sharpens answers to this role)" htmlFor="live-profile-job-description">
          <textarea id="live-profile-job-description" rows={2} style={{ ...inp, resize: 'vertical' }} value={profile.jobDescription || ''} placeholder="Paste job description…" onChange={e => patch({ jobDescription: e.target.value })} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5 }}>
            <button type="button" onClick={() => jdPdfRef.current?.click()} aria-label="Upload job description PDF"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: workspaceTextSize(10), color: '#5eead4', cursor: 'pointer', background: 'rgba(13,148,136,0.12)', border: '1px solid rgba(13,148,136,0.3)', borderRadius: 6, padding: '4px 9px', fontFamily: T.font }}>
              📄 Upload PDF
            </button>
            <input ref={jdPdfRef} type="file" accept="application/pdf,.pdf" aria-label="Choose a job description PDF" style={{ display: 'none' }}
              onChange={async e => {
                const file = e.target.files?.[0]; e.target.value = ''
                if (!file) return
                setJdPdfMsg('Reading job description PDF…')
                try {
                  const text = await extractPdfText(file)
                  if (text && text.length > 20) { patch({ jobDescription: text }); setJdPdfMsg(`✓ JD loaded ${text.length.toLocaleString()} chars`) }
                  else setJdPdfMsg('⚠ No text found (scanned image?) — paste it instead')
                } catch { setJdPdfMsg('⚠ Could not read that PDF — please paste the text') }
              }} />
            {jdPdfMsg && <span role={jdPdfMsg.startsWith('⚠') ? 'alert' : 'status'} aria-live={jdPdfMsg.startsWith('⚠') ? 'assertive' : 'polite'} style={{ fontSize: workspaceTextSize(10), color: jdPdfMsg.startsWith('⚠') ? '#fca5a5' : '#86efac' }}>{jdPdfMsg}</span>}
          </div>
        </Field>
        <Field label={kitScoped ? 'Kit-only knowledge & notes (checked = used for retrieval)' : 'Knowledge & notes (checked = used for retrieval)'}>
          <Documents
            key={kitScoped ? `kit:${initialKit.id}` : 'shared-library'}
            kitId={kitScoped ? initialKit.id : null}
            hideBioTypes
            onLibraryChange={setDocumentMeta}
          />
        </Field>
        </Section>

        <Section n={4} title="More options" subtitle="AI model, answer depth, and languages" defaultOpen={preferredBlocked}>
        <div role="status" style={{ fontSize: workspaceTextSize(11.5), color: T.text2, lineHeight: 1.5 }}>
          <strong style={{ color: T.text1 }}>AI routing: {selectedModel ? selectedModel.label : preferredBlocked ? 'Saved choice unavailable' : 'Automatic'}.</strong>
          {selectedModel ? ' Live answers use this selection.' : !preferredBlocked && (managed ? ' MockMate chooses a hosted model.' : ' Live may use any configured provider before showing an answer.')}
          {!managed && selectedModel?.unconfirmed && (selectedModel.cached
            ? ' This model was listed previously. The current catalog could not be refreshed.'
            : ' The saved model could not be confirmed by the current catalog.')}
          {savedModelUnlisted && ' The saved model is no longer listed for this key.'}
        </div>

        {!managed && catalogSize > 3 && (
          <Field label="Search compatible model IDs" htmlFor="live-model-search">
            <input id="live-model-search" type="search" style={inp} value={modelQuery} onChange={event => setModelQuery(event.target.value)} />
          </Field>
        )}
        {!managed && <Field label="Primary AI model or provider for this interview" htmlFor="live-ai-provider">
          <select id="live-ai-provider" style={inp}
            value={preferredBlocked ? '__unavailable' : selectedProvider}
            onChange={event => {
              const value = event.target.value
              const option = modelOptions.find(row => row.id === value)
              setPreferredProvider(value)
              persistModelSelection(value, { discovered: Boolean(option?.provider && (!option.unconfirmed || option.cached)) })
            }}>
            {preferredBlocked && <option value="__unavailable" disabled>Saved choice unavailable</option>}
            <option value="">Automatic (choose among my configured providers)</option>
            {modelOptions.map(option => <option key={option.id} value={option.id}>{option.label}{option.cached ? ' (cached catalog)' : option.unconfirmed ? ' (saved, unconfirmed)' : ''}</option>)}
          </select>
          <span style={{ fontSize: workspaceTextSize(10.5), color: T.text3 }}>Choose a model or let a provider route select one. Checking the model catalog does not test inference. Your choice is saved for this account.</span>
        </Field>}

        <Field label="Full answer depth" htmlFor="live-answer-style">
          <select id="live-answer-style" style={inp} value={answerStyle} onChange={event => {
            const value = event.target.value
            setAnswerStyle(value)
            persistAnswerStyle(value)
          }}>
            <option value="concise">Concise</option>
            <option value="balanced">Balanced</option>
            <option value="detailed">Detailed</option>
          </select>
          <span style={{ fontSize: workspaceTextSize(10.5), color: T.text3 }}>The hint stays compact. This sets the depth of the answer behind it.</span>
        </Field>

        <Field label="Turn detection (interviewer pauses)" htmlFor="live-turn-detection">
          <select id="live-turn-detection" style={inp} value={profile.turnDetection || 'balanced'}
            onChange={e => patch({ turnDetection: e.target.value })}>
            <option value="responsive">Responsive · 200 ms pause, more false starts</option>
            <option value="balanced">Balanced · 300 ms pause (recommended)</option>
            <option value="thoughtful">Thoughtful · 500 ms pause, fewer interrupted questions</option>
          </select>
          <span style={{ fontSize: workspaceTextSize(10.5), color: T.text2 }}>Choose Thoughtful if Live splits questions too early.</span>
        </Field>

        <Field label="Interview language" htmlFor="live-interview-language">
          <select id="live-interview-language" style={inp} value={profile.language || 'English'} onChange={e => patch({ language: e.target.value })}>
            {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>

        <Field label="Coding language (spoken and screenshot questions)" htmlFor="live-coding-language">
          <select id="live-coding-language" style={inp} value={profile.codingLanguage || 'Python'} onChange={e => patch({ codingLanguage: e.target.value })}>
            {CODING_LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>
        </Section>
      </div>
    </div>

    <footer aria-label="Start Live" style={{ flexShrink: 0, background: T.surface1, borderTop: `1px solid ${T.borderStrong}` }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '10px clamp(12px, 4vw, 26px)', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
        {!canStart && <div id="live-start-check" style={{ flex: '1 1 180px', color: T.text2, lineHeight: 1.4, fontSize: workspaceTextSize(12) }}>
          {startBlocker}
        </div>}
        <button type="button" aria-describedby={!canStart ? 'live-start-check' : undefined} disabled={!canStart} onClick={() => {
          // Kit-owned materials remain separate from the shared profile/document library.
          if (!kitScoped) {
            if (profile.resume?.trim()) addDoc({ name: 'Resume', type: 'resume', text: profile.resume })
            if (profile.jobDescription?.trim()) addDoc({ name: 'Job Description', type: 'jd', text: profile.jobDescription })
          }
          const selectedDocumentIds = kitScoped ? getKitSelectedDocIds(initialKit.id) : getSelectedDocIds()
          const interviewConfig = buildInterviewConfig({ profile, selectedDocumentIds, source: 'live' })
          if (kitScoped) {
            interviewConfig.kitId = initialKit.id
            interviewConfig.kitName = initialKit.name || 'Interview Kit'
          }
          onStart({ profile, sourceId, provider: selectedProvider, interviewConfig, kitId: initialKit?.id, kitName: initialKit?.name })
        }}
          style={{ minHeight: 44, padding: '8px 18px', background: canStart ? overlayTheme.accent : T.surface2, color: canStart ? overlayTheme.onAccent : T.text2, border: `1px solid ${canStart ? overlayTheme.accentBorder : T.border}`, borderRadius: T.rCtrl, fontSize: workspaceTextSize(15), fontWeight: 700, cursor: canStart ? 'pointer' : 'default', fontFamily: T.font }}>
          Start Live →
        </button>
      </div>
    </footer>
    </OverlayPanel>
  )
}

function Field({ label, children, htmlFor }) {
  return (
    <div>
      {htmlFor
        ? <label htmlFor={htmlFor} style={{ display: 'block', fontSize: workspaceTextSize(11.5), color: T.text2, marginBottom: 6, fontFamily: T.font }}>{label}</label>
        : <div style={{ fontSize: workspaceTextSize(11.5), color: T.text2, marginBottom: 6, fontFamily: T.font }}>{label}</div>}
      {children}
    </div>
  )
}

// Numbered, collapsible setup section (declutters the flat form — the LockedIn 1·2·3 pattern).
function Section({ n, title, subtitle, defaultOpen = true, highlight = false, children }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div style={{
      background: highlight ? 'linear-gradient(145deg, rgba(8,145,178,0.13), rgba(15,23,42,0.96) 58%)' : T.surface1,
      border: `1px solid ${highlight ? 'rgba(34,211,238,0.58)' : T.border}`,
      boxShadow: highlight ? '0 0 0 1px rgba(34,211,238,0.08), 0 10px 28px rgba(8,145,178,0.10)' : 'none',
      borderRadius: T.rCard,
      overflow: 'hidden',
    }}>
      <button onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '13px 16px', background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: T.font, textAlign: 'left' }}>
        <span style={{ width: 24, height: 24, borderRadius: '50%', background: highlight ? 'rgba(34,211,238,0.16)' : T.surface2, border: `1px solid ${highlight ? 'rgba(34,211,238,0.55)' : T.border}`, color: highlight ? '#67e8f9' : T.text2, display: 'grid', placeItems: 'center', fontSize: workspaceTextSize(12), fontWeight: 700, flexShrink: 0 }}>{n}</span>
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontSize: workspaceTextSize(14), fontWeight: 600, color: highlight ? '#ecfeff' : T.text1 }}>{title}</span>
          {subtitle && <span style={{ display: 'block', fontSize: workspaceTextSize(11.5), color: highlight ? '#67e8f9' : T.text3, marginTop: 1 }}>{subtitle}</span>}
        </span>
        <span style={{ color: T.text3, fontSize: workspaceTextSize(12) }}>{open ? '▾' : '▸'}</span>
      </button>
      {open && <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>}
    </div>
  )
}
