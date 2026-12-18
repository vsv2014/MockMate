import { readableTextSize } from './lib/typography.js'
import { useWindowResize } from './lib/useWindowResize'
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, Suspense, lazy } from 'react'
import { apiFetch } from './lib/apiClient'
import LiveCompanion from './LiveCompanion'
import { OverlayPanel } from './components/OverlayPanel.jsx'
import { inElectron, isLinux } from './lib/desktopEnvironment.js'
import AuthGate from './auth/AuthGate'

const Solo = lazy(() => import('./Solo'))
const DesignRehearsal = lazy(() => import('./DesignRehearsal'))
const Duo = lazy(() => import('./Duo'))
const Jobs = lazy(() => import('./Jobs'))
const Career = lazy(() => import('./Career'))
const Account = lazy(() => import('./Account'))
const ConnectedSources = lazy(() => import('./ConnectedSources'))
import { T } from './auth/tokens'
import { AppShell } from './Dashboard'
import { JourneyHome, InterviewKitsScreen, ReadyRoom } from './journey/JourneyScreens'
import {
  activeInterviewKit,
  createInterviewKit,
  interviewKitFromProfile,
  loadInterviewKitState,
  normalizeInterviewKit,
  profileFromInterviewKit,
  saveInterviewKitState,
} from './lib/interviewKits'
import WhatsNew from './WhatsNew'
import ApiKeysPanel from './ApiKeys'
import { getAiMode } from './lib/aiMode'
import { screenshotStyle } from './lib/aiSettings'
import { removeKitDocs } from './lib/docs'
import { applyConnectorSyncUpdates } from './lib/connectorSync'
import { loadProfile, saveProfile } from './lib/profile'
import {
  buildInterviewJobSeed,
  applyInterviewJobSeed,
  interviewSeedConfirmMessage,
} from './lib/interviewJobSeed'
import { activeAccountScope } from './lib/accountScope'
import { startWindowDrag } from './lib/windowDrag'
import { diagnostic } from './lib/diagnostics'
import { createRendererExecutionTrace, executionErrorFields } from './lib/rendererExecutionTrace.js'
import { trackProductEvent, attachRageClickObserver } from './lib/productIntelligence'
import SettingsScreen from './settings/SettingsScreen'
import HistoryScreen from './sessions/HistoryScreen'
import { useSavedHistory } from './sessions/useSavedHistory'
import OperationsConsole from './OperationsConsole'
import {
  createScreenContextRecord,
  previousScreenForContinuation,
  screenContinuationCandidate,
  screenFingerprint,
} from '../shared/screenContext.js'

// Views that render in the full windowed app shell (large window + sidebar). Solo runs
// here too — there's no interviewer watching, so it gets the roomy dashboard, not the
// overlay. ONLY the Live companion drops to the compact always-on-top overlay.
const SHELL_VIEWS = ['home', 'kits', 'ready-room', 'solo', 'design-rehearsal', 'duo', 'jobs', 'career', 'sources', 'operations', 'settings', 'account', 'history']

function StealthSafetyPrompt({ confirmOff, notice, onCancel, onConfirmOff }) {
  if (!confirmOff && !notice) return null
  return (
    <div data-mm-hit="1" style={{ position: 'fixed', inset: 0, zIndex: 20000, pointerEvents: 'none', display: 'flex', justifyContent: 'center', alignItems: confirmOff ? 'center' : 'flex-start', padding: confirmOff ? 18 : '54px 18px 0', boxSizing: 'border-box', fontFamily: T.font }}>
      {confirmOff && <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.62)', pointerEvents: 'all' }} onClick={onCancel} />}
      <div role={confirmOff ? 'alertdialog' : 'status'} aria-live="assertive" style={{ position: 'relative', width: 'min(430px, 94vw)', background: confirmOff ? '#201116' : '#10211f', border: `1px solid ${confirmOff ? 'rgba(248,113,113,0.6)' : 'rgba(45,212,191,0.55)'}`, borderRadius: 12, boxShadow: '0 14px 44px rgba(0,0,0,0.6)', padding: '13px 15px', color: '#f8fafc', pointerEvents: 'all' }}>
        {confirmOff ? (
          <>
            <div style={{ fontSize: readableTextSize(14), fontWeight: 750, color: '#fca5a5', marginBottom: 6 }}>Turn Stealth OFF?</div>
            <div style={{ fontSize: readableTextSize(12.5), lineHeight: 1.5, color: '#e5e7eb' }}>MockMate may become visible in screen sharing and recordings. Turn it off only for a controlled visibility test.</div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button type="button" onClick={onCancel} style={{ height: 34, padding: '0 13px', borderRadius: 7, border: '1px solid rgba(255,255,255,0.16)', background: 'transparent', color: '#e5e7eb', cursor: 'pointer' }}>Keep Stealth ON</button>
              <button type="button" onClick={onConfirmOff} style={{ height: 34, padding: '0 13px', borderRadius: 7, border: 'none', background: '#dc2626', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Turn OFF</button>
            </div>
          </>
        ) : <div style={{ fontSize: readableTextSize(12.5), lineHeight: 1.45 }}>{notice}</div>}
      </div>
    </div>
  )
}

// ── Not in Electron — show landing page ──────────────────────────────────────
function BrowserGate() {
  // Redirect to the landing page served from public/
  window.location.replace('/landing.html')
  return null
}

// ── Electron shell — wraps every screen in the floating overlay ───────────────
function ElectronShell({ auth }) {
  const [view, setView] = useState('home')
  const rehearsalLeaveGuard = useRef(null)
  // Background sync events can arrive after the user starts a Live session.
  // Read the current view rather than the initial effect closure.
  const liveViewRef = useRef(false)
  liveViewRef.current = view === 'companion'
  // End-to-end sync: main fetches only previously approved source IDs. The
  // renderer owns its account-scoped document store and acknowledges ONLY after
  // the new revision and index invalidation have persisted successfully.
  useEffect(() => {
    const bridge = window.electronAPI?.connectors
    if (!bridge?.onSync) return
    let disposed = false
    const applyChanges = async result => {
      const canCommit = () => !disposed && !liveViewRef.current && result?.owner === activeAccountScope()
      if (!canCommit()) return
      const applied = await applyConnectorSyncUpdates((result.updates || []).slice(0, 30), {
        canCommit,
        request: async payload => {
          const response = await bridge.request(payload)
          if (payload.op === 'sync-ack' && !response?.ok) throw new Error('Sync acknowledgement was rejected')
        },
        onFailureReported: () => diagnostic('connectors', 'source_sync_failed', { code: 'source_sync_rejected' }, 'warn'),
      })
      if (applied !== null && canCommit()) window.dispatchEvent(new Event('mm-connected-sync'))
    }
    const unsubscribe = bridge.onSync(applyChanges)
    // Catch up after the app/account becomes ready, not during active Live.
    const timer = setTimeout(async () => {
      if (disposed || liveViewRef.current || !auth?.user?.id) return
      const owner = activeAccountScope()
      try {
        const result = await bridge.request({ op: 'sync' })
        if (result?.ok && (!result.data?.owner || result.data.owner === owner))
          await applyChanges({ ...result.data, owner })
      } catch {}
    }, 7000)
    return () => { disposed = true; clearTimeout(timer); unsubscribe?.() }
  }, [auth?.user?.id])

  useEffect(() => {
    window.electronAPI?.connectors?.setLive?.(view === 'companion').catch?.(() => {})
    return () => { window.electronAPI?.connectors?.setLive?.(false).catch?.(() => {}) }
  }, [view])
  const [kitState, setKitState] = useState(() => loadInterviewKitState(loadProfile()))
  const [launchKitId, setLaunchKitId] = useState(null)
  const [readyAudioSource, setReadyAudioSource] = useState(null)
  const liveSetupOrigin = useRef('ready-room')
  const kits = kitState.kits || []
  const activeKit = useMemo(() => activeInterviewKit(kitState), [kitState])
  const launchKit = kits.find(kit => kit.id === launchKitId) || null
  const [careerSeed, setCareerSeed] = useState(null)       // one-shot Jobs → Resume Studio handoff
  const [whatsNewSignal, setWhatsNewSignal] = useState(0)   // bump to re-open the What's New modal
  const [panelSize, setPanelSize] = useState(() => {
    try {
      const raw = localStorage.getItem('mm-overlay-size')
      if (raw) {
        const p = JSON.parse(raw)
        if (Number.isFinite(p?.w) && p.w >= 240 && Number.isFinite(p?.h) && p.h >= 180) {
          return { w: Math.round(p.w), h: Math.round(p.h) }
        }
      }
    } catch {}
    // Leave enough room for readable Live text on first launch.
    return { w: 600, h: 720 }
  })
  const [opacity, setOpacity] = useState(() => {
    try {
      const v = parseFloat(localStorage.getItem('mm-overlay-opacity'))
      if (Number.isFinite(v) && v >= 0.35 && v <= 1) return v
    } catch {}
    return 0.92
  })   // slightly translucent by default (stealth apps expose a transparency slider)
  // Privacy-first default: hidden from supported capture APIs unless the user
  // explicitly turns Stealth off to test/demo the overlay.
  const [stealth, setStealth] = useState(true)
  const [stealthConfirmOff, setStealthConfirmOff] = useState(false)
  const [stealthNotice, setStealthNotice] = useState('')
  const stealthNoticeTimer = useRef(null)
  const [clickThrough, setClickThrough] = useState(false)
  const onClickThrough = useCallback(enabled => {
    setClickThrough(current => typeof enabled === 'boolean' ? enabled : !current)
  }, [])
  const [minimized, setMinimized] = useState(false)
  const [screenAnalysis, setScreenAnalysis] = useState(null)   // vision analysis result
  const [screenAnalyzing, setScreenAnalyzing] = useState(false)
  const [screenFlowStatus, setScreenFlowStatus] = useState('')
  const profileRef = useRef({})

  function commitKitState(next) {
    if (!saveInterviewKitState(next)) return false
    setKitState(next)
    return true
  }

  function activateKit(id) {
    if (!kits.some(kit => kit.id === id)) return false
    return commitKitState({ ...kitState, activeKitId: id })
  }

  function createKit() {
    if (kits.length >= 30) {
      window.alert('You can save up to 30 Interview Kits on this device.')
      return null
    }
    const kit = createInterviewKit({}, { title: 'New interview kit' })
    const next = { ...kitState, kits: [kit, ...kits], activeKitId: kit.id }
    if (!commitKitState(next)) return null
    setLaunchKitId(kit.id)
    return kit.id
  }

  function saveKit(value, { activate = false } = {}) {
    const existing = kits.find(kit => kit.id === value?.id)
    if (!existing) return false
    const updated = normalizeInterviewKit({ ...existing, ...value, updatedAt: new Date().toISOString() })
    const next = {
      ...kitState,
      kits: kits.map(kit => kit.id === updated.id ? updated : kit),
      activeKitId: activate ? updated.id : kitState.activeKitId,
    }
    return commitKitState(next)
  }

  function deleteKit(id) {
    const remaining = kits.filter(kit => kit.id !== id)
    const next = { ...kitState, kits: remaining, activeKitId: kitState.activeKitId === id ? (remaining[0]?.id || null) : kitState.activeKitId }
    const ok = commitKitState(next)
    if (ok) {
      if (!removeKitDocs(id)) {
        diagnostic('kits', 'material_cleanup_failed', {}, 'warn')
        window.alert('The Kit was deleted, but its local attachments could not be cleared. Check device storage and remove them before sharing this device.')
      }
      setLaunchKitId(current => current === id ? null : current)
    }
    return ok
  }

  function saveKitProfile(id, profile) {
    const kit = kits.find(item => item.id === id)
    return kit ? saveKit(interviewKitFromProfile(kit, profile)) : false
  }

  function openKitEditor(kit) {
    if (kit?.id) activateKit(kit.id)
    setView('kits')
  }

  function openReadyRoom(kit = activeKit, { saveDraft = false } = {}) {
    if (saveDraft) {
      if (!saveKit(kit, { activate: true })) return false
    } else if (kit?.id && kit.id !== kitState.activeKitId && !activateKit(kit.id)) {
      return false
    }
    setView('ready-room')
    return true
  }

  function startPractice() {
    if (!activeKit) { setView('kits'); return }
    setLaunchKitId(activeKit.id)
    setView('solo')
  }

  function continueToLive(kit = activeKit, readiness = {}) {
    setReadyAudioSource(readiness.audioSource || null)
    if (!kit) { setView('kits'); return }
    activateKit(kit.id)
    setLaunchKitId(kit.id)
    liveSetupOrigin.current = 'ready-room'
    setCompanionPhase('setup')
    setView('companion')
  }

  async function handleNav(destination) {
    if (view === 'design-rehearsal' && destination !== view && rehearsalLeaveGuard.current && !await rehearsalLeaveGuard.current()) return
    if (view === 'history' && destination !== 'history') history.invalidateRequests()
    if (destination === 'companion') { setView('ready-room'); return }
    if (destination === 'solo') setLaunchKitId(activeKit?.id || null)
    if (destination === 'history') { history.openHistory(); return }
    setView(destination)
  }

  async function applyReadyRoomProtection() {
    if (!window.electronAPI?.setContentProtection) return { ok: false, unsupported: true, error: 'Electron capture protection is unavailable.' }
    try {
      const result = await window.electronAPI.setContentProtection(true)
      if (result?.ok) setStealth(true)
      return result || { ok: false, error: 'No protection status was returned.' }
    } catch (error) {
      return { ok: false, error: error?.message || 'Capture protection request failed.' }
    }
  }

  useEffect(() => {
    // Transparent body — no dark rectangle if panel is hidden
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
  }, [])

  // Stealth is explicit and on by default. Capture protection is independent
  // from transparency, pinning, click-through, and collapse-to-pill.
  useEffect(() => {
    if (!inElectron) return
    window.electronAPI?.setContentProtection?.(stealth).then(result => {
      if (stealth && result && !result.ok) setStealth(false)
    }).catch(() => { if (stealth) setStealth(false) })
  }, [stealth])

  function showStealthNotice(message) {
    clearTimeout(stealthNoticeTimer.current)
    setStealthNotice(message)
    stealthNoticeTimer.current = setTimeout(() => setStealthNotice(''), 4500)
  }

  async function applyStealth(next) {
    if (!inElectron) return
    try {
      const result = await window.electronAPI?.setContentProtection?.(next)
      if (!result?.ok) {
        setStealth(false)
        showStealthNotice(result?.unsupported
          ? 'Stealth is unavailable on this platform. Do not share the MockMate window.'
          : 'Capture protection could not be changed. Verify the meeting share preview.')
        return
      }
      setStealth(next)
      setStealthConfirmOff(false)
      showStealthNotice(next
        ? 'Stealth ON — capture protection enabled. Verify it in the meeting share preview.'
        : '⚠ Stealth OFF — MockMate may now be visible to others and in recordings.')
    } catch {
      showStealthNotice('Capture protection could not be changed. Stealth state was not trusted — verify the share preview.')
    }
  }

  function requestStealthToggle() {
    if (!inElectron || isLinux) return
    if (stealth) setStealthConfirmOff(true)
    else applyStealth(true)
  }

  const [noProviders, setNoProviders] = useState(false)
  const providerCheckRef = useRef(null)
  const [meetingActive, setMeetingActive] = useState(false)
  const [codingDetected, setCodingDetected] = useState(false)
  const [browserShareWarning, setBrowserShareWarning] = useState(false)
  const [diagnosticStatus, setDiagnosticStatus] = useState('')
  const exportDiagnostics = useCallback(async () => {
    setDiagnosticStatus('Preparing…')
    try {
      const r = await window.electronAPI?.exportDiagnostics?.()
      if (r?.canceled) setDiagnosticStatus('')
      else setDiagnosticStatus(r?.ok ? 'Exported' : (r?.error || 'Export failed'))
    } catch { setDiagnosticStatus('Export failed') }
  }, [])
  const clearDiagnostics = useCallback(async () => {
    if (!window.confirm('Clear local diagnostic logs? Saved interview sessions are not affected.')) return
    try {
      const r = await window.electronAPI?.clearDiagnostics?.()
      setDiagnosticStatus(r?.ok ? 'Cleared' : (r?.error || 'Clear failed'))
    } catch { setDiagnosticStatus('Clear failed') }
  }, [])
  const recheckProviders = useCallback(async () => {
    providerCheckRef.current?.abort()
    const controller = new AbortController()
    providerCheckRef.current = controller
    const scope = activeAccountScope()
    const mode = getAiMode()
    try {
      const response = await apiFetch('/api/providers', { signal: controller.signal, timeoutMs: 10000 })
      if (!response.ok) return
      const data = await response.json()
      if (!controller.signal.aborted && activeAccountScope() === scope
        && getAiMode() === mode && Array.isArray(data?.providers)) {
        const hasProviders = data.providers.length > 0
        setNoProviders(!hasProviders)
        return hasProviders
      }
    } catch {
      // Keep the last availability result when discovery cannot be verified.
    } finally {
      if (providerCheckRef.current === controller) providerCheckRef.current = null
    }
  }, [])
  useEffect(() => {
    void recheckProviders()
    return () => providerCheckRef.current?.abort()
  }, [recheckProviders])

  // First-run setup closes when an answer provider is reported or the user skips.
  const [welcomed, setWelcomed] = useState(() => { try { return localStorage.getItem('mm-welcomed') === '1' } catch { return false } })
  const dismissWelcome = useCallback(() => { try { localStorage.setItem('mm-welcomed', '1') } catch {} ; setWelcomed(true) }, [])
  // Managed AI needs no setup, so the first-run "connect a key" gate only applies to BYOK mode.
  const showWelcome = getAiMode() === 'byok' && !welcomed && noProviders

  const history = useSavedHistory(view, setView)

  const [companionPhase, setCompanionPhase] = useState('setup')
  const overlayPreferenceSent = useRef(false)

  // Auto-detect meeting apps (Zoom, Teams, Meet) + coding platforms (LeetCode, etc.)
  useEffect(() => {
    const cleanups = []
    cleanups.push(window.electronAPI?.onMeetingDetected(context => setMeetingActive(context?.active ?? !!context)))
    cleanups.push(window.electronAPI?.onCodingDetected?.(active => setCodingDetected(active)))
    // Alt+H: collapse/expand on-screen pill everywhere after login — never vanish to tray.
    cleanups.push(window.electronAPI?.onShortcutStealth?.(() => {
      setClickThrough(false)
      setMinimized(m => !m)
    }))
    cleanups.push(window.electronAPI?.onOverlayCommand?.(command => {
      if (command?.type !== 'overlay-size') return
      setPanelSize({ w: command.width, h: command.height })
    }))
    // Unpinned + switched to another app → collapse to pill (never vanish).
    cleanups.push(window.electronAPI?.onBlurCollapse?.(() => {
      setClickThrough(false)
      setMinimized(true)
    }))
    // Browser mode: warn if screen capture is likely active (getDisplayMedia check)
    if (!window.electronAPI?.isElectron) {
      navigator.mediaDevices?.addEventListener?.('devicechange', () => setBrowserShareWarning(true))
    }
    return () => cleanups.forEach(c => c?.())
  }, [])

  // Run vision analysis on a screenshot (optionally in a chosen coding language).
  // Single-flight + abort: rapid F7 presses used to stack requests and burn the vision
  // rate limit into "Screen analysis is busy right now".
  const lastShotRef = useRef(null)          // raw capture paired with the successful screenChainRef record
  const analysisAbortRef = useRef(null)
  const analysisGenRef = useRef(0)
  const analysisCacheRef = useRef(new Map()) // fingerprint → analysis
  const screenChainRef = useRef(null)       // immediately previous successful manual capture
  const captureQueueRef = useRef(Promise.resolve())
  const queuedCaptureCountRef = useRef(0)
  const screenSessionGenRef = useRef(0)
  const activeScreenCaptureRunRef = useRef(null)
  const screenUndoRef = useRef(null)         // exact state before the latest confirmed merge
  const [captureDisplays, setCaptureDisplays] = useState([])
  const [captureDisplayId, setCaptureDisplayId] = useState(() => {
    try { return localStorage.getItem('mm-capture-display-id') || '' } catch { return '' }
  })

  useEffect(() => {
    trackProductEvent('login')
    return attachRageClickObserver()
  }, [])

  useEffect(() => {
    const refreshDisplays = () => window.electronAPI?.listScreenDisplays?.().then(r => {
      if (r?.displays?.length) {
        setCaptureDisplays(r.displays)
        setCaptureDisplayId(current => {
          if (!current || r.displays.some(d => String(d.id) === String(current))) return current
          try { localStorage.removeItem('mm-capture-display-id') } catch {}
          return ''
        })
      }
    }).catch(() => {})
    refreshDisplays()
    const off = window.electronAPI?.onDisplayChanged?.(refreshDisplays)
    return () => { try { off?.() } catch {} }
  }, [])

  const runAnalysis = useCallback(async (shot, language, { retry = 0 } = {}) => {
    const base64 = typeof shot === 'string' ? shot : shot?.base64
    const mime = (typeof shot === 'object' && shot?.mime) || 'image/png'
    if (!base64) {
      setScreenAnalyzing(false)
      setScreenAnalysis(createScreenContextRecord({ error: 'No screenshot captured', status: 'not_captured' }))
      return
    }
    // Reject malformed renderer payloads before sending them to the vision API.
    // Keep the image data out of diagnostic logs and error messages.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime) || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
      setScreenAnalyzing(false)
      setScreenAnalysis(createScreenContextRecord({ error: 'Screenshot format is invalid. Capture the screen again.', status: 'not_captured' }))
      return
    }

    try { analysisAbortRef.current?.abort() } catch {}
    const abort = new AbortController()
    analysisAbortRef.current = abort
    const gen = ++analysisGenRef.current
    const sessionId = activeScreenCaptureRunRef.current
    const accountScope = activeAccountScope()
    const isCurrent = () => gen === analysisGenRef.current && !abort.signal.aborted && accountScope === activeAccountScope()
    const style = screenshotStyle()
    const previousRecord = shot?.previousScreenRecord || null
    const previousScreen = previousScreenForContinuation(previousRecord)
    const continuationMode = shot?.continuationMode || 'auto'
    const fp = await screenFingerprint(base64, {
      language: language || '', style,
      context: JSON.stringify({ mime, displayId: shot?.displayId, profile: profileRef.current || {}, previousScreen, continuationMode }),
    })
    if (!isCurrent()) return
    const requestId = `scr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const imageDimensions = (shot?.width && shot?.height)
      ? { width: shot.width, height: shot.height }
      : null

    const cached = fp && analysisCacheRef.current.get(fp)
    const trace = createRendererExecutionTrace('screen', { requestId, sessionId, retry }, {
      signal: abort.signal, cancellationEvent: 'analysis_cancelled', accountScope,
    })
    trace.emit('analysis_started', {
      language: language || 'auto', continuationMode,
      hasPreviousScreen: !!previousScreen, width: imageDimensions?.width, height: imageDimensions?.height,
    })
    if (cached && retry === 0) {
      trace.finish('analysis_cache_hit', { continuation: !!cached.isContinuation })
      const record = createScreenContextRecord({
        analysis: cached,
        screenContextId: cached.isContinuation && previousRecord?.screenContextId
          ? previousRecord.screenContextId
          : '',
        displayId: shot?.displayId,
        displayName: shot?.displayName,
        fingerprint: fp,
        mime,
        status: 'analyzed_cached',
      })
      if (!record.error) {
        screenChainRef.current = record
        lastShotRef.current = shot
      }
      if (!record.error && cached.isContinuation && previousRecord) {
        screenUndoRef.current = { record: previousRecord, shot: shot?.previousShot || null }
      } else if (!record.error) {
        screenUndoRef.current = null
      }
      setScreenAnalysis(record)
      if (!record.error) {
        setScreenFlowStatus(cached.isContinuation
          ? `Combined ${cached._captureCount || 2} screenshots — one answer updated`
          : 'Captured as a new question')
      }
      setScreenAnalyzing(queuedCaptureCountRef.current > 1)
      return
    }

    setScreenAnalyzing(true)
    setScreenAnalysis(null)
    try {
      const res = await apiFetch('/api/analyze-screen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        diagnosticRequestId: requestId,
        body: JSON.stringify({
          imageBase64: base64, mime, profile: profileRef.current, language,
          style,
          previousScreen,
          continuationMode,
          requestId, imageDimensions,
        }),
      })
      const d = await res.json().catch(() => null)
      if (!isCurrent()) { trace.finish('analysis_cancelled', { reason: 'superseded' }); return }
      const err = d?.error || (!res.ok ? `Screen analysis failed (${res.status})` : null)
      const errorFields = executionErrorFields({ code: d?.code, status: res.status, retryAfterMs: d?.retryAfterMs }, res.headers)
      // A 429 / VISION_RATE_LIMITED means the provider is cooling down.
      // Retrying the same screenshot 1.6s later only adds lag and another request.
      // Retry once for a temporary busy response, never for rate limits or auth.
      const rateLimited = d?.code === 'VISION_RATE_LIMITED' || res.status === 429 || /rate.?limit|429/i.test(err || '')
      if (err && !abort.signal.aborted && !rateLimited && /\bbusy\b/i.test(err) && retry < 1) {
        trace.finish('analysis_failed', { ...errorFields, reason: 'retry_scheduled' }, 'warn')
        await new Promise(r => setTimeout(r, 1600))
        if (!isCurrent()) return
        return runAnalysis({
          base64, mime, displayId: shot?.displayId, displayName: shot?.displayName,
          width: shot?.width, height: shot?.height,
          previousScreenRecord: previousRecord,
          previousShot: shot?.previousShot || null,
          continuationMode,
        }, language, { retry: retry + 1 })
      }
      if (err) {
        trace.finish('analysis_failed', { ...errorFields, reason: rateLimited ? 'rate_limited' : 'api_error' }, 'error')
        setScreenAnalysis(createScreenContextRecord({
          error: err, status: 'failed',
          displayId: shot?.displayId, displayName: shot?.displayName, fingerprint: fp, mime,
        }))
      } else {
        const responseAnalysis = d?.analysis
        let analysis = responseAnalysis && typeof responseAnalysis === 'object' && !Array.isArray(responseAnalysis)
          && Object.keys(responseAnalysis).length > 0 ? responseAnalysis : { error: 'Empty analysis' }
        if (!analysis.error) {
          const priorCount = Math.max(1, Number(previousRecord?.analysis?._captureCount) || 1)
          analysis = { ...analysis, _captureCount: analysis.isContinuation ? priorCount + 1 : 1 }
        }
        if (!analysis.error && fp) {
          analysisCacheRef.current.set(fp, analysis)
          if (analysisCacheRef.current.size > 12) {
            const first = analysisCacheRef.current.keys().next().value
            analysisCacheRef.current.delete(first)
          }
        }
        const continuationId = analysis.isContinuation && previousRecord?.screenContextId
          ? previousRecord.screenContextId
          : ''
        const record = createScreenContextRecord({
          analysis: analysis.error ? null : analysis,
          screenContextId: continuationId,
          error: analysis.error || null,
          status: analysis.error ? 'failed' : 'analyzed',
          displayId: shot?.displayId, displayName: shot?.displayName, fingerprint: fp, mime,
        })
        if (!record.error) {
          screenChainRef.current = record
          lastShotRef.current = shot
        }
        if (!record.error && analysis.isContinuation && previousRecord) {
          screenUndoRef.current = { record: previousRecord, shot: shot?.previousShot || null }
        } else if (!record.error) {
          screenUndoRef.current = null
        }
        setScreenAnalysis(record)
        if (!record.error) {
          trace.finish('analysis_completed', {
            status: res.status, continuation: !!analysis.isContinuation,
            captureCount: analysis._captureCount || 1, language: language || 'auto',
          })
          trackProductEvent('screen_analyzed', {
            continuation: !!analysis.isContinuation,
            captureCount: analysis._captureCount || 1,
          })
          setScreenFlowStatus(analysis.isContinuation
            ? `Combined ${analysis._captureCount} screenshots — one answer updated`
            : 'Captured as a new question')
        } else {
          trace.finish('analysis_failed', { status: res.status, reason: 'invalid_response' }, 'error')
        }
      }
    } catch (e) {
      if (!isCurrent()) { trace.finish('analysis_cancelled', { reason: 'superseded' }); return }
      trace.finish('analysis_failed', { ...executionErrorFields(e), reason: 'network_error' }, 'error')
      setScreenAnalysis(createScreenContextRecord({
        error: e.message || 'Screen analysis failed', status: 'failed',
        displayId: shot?.displayId, displayName: shot?.displayName, mime,
      }))
    }
    // Keep the loading state stable when another captured screen is already
    // queued; the next analysis begins immediately and should not flash idle.
    if (gen === analysisGenRef.current) setScreenAnalyzing(queuedCaptureCountRef.current > 1)
  }, [])

  // Re-solve the SAME captured screen in a different language (no re-capture).
  const reanalyze = useCallback((language) => { if (lastShotRef.current) runAnalysis(lastShotRef.current, language) }, [runAnalysis])

  const capturePreferredScreen = useCallback((continuationMode = 'auto') => {
    const runId = activeScreenCaptureRunRef.current
    if (!runId) return
    const generation = screenSessionGenRef.current
    const opts = { runId, generation, displayId: captureDisplayId || undefined, continuationMode }
    window.electronAPI?.captureScreen?.(opts)?.then(result => {
      if (result?.error !== 'live_session_required'
        || activeScreenCaptureRunRef.current !== runId || screenSessionGenRef.current !== generation) return
      setScreenFlowStatus('Start a new Live session to enable screen capture')
    }).catch(() => {})
  }, [captureDisplayId])

  const captureAsContinuation = useCallback(() => {
    if (!activeScreenCaptureRunRef.current) return
    setScreenFlowStatus('Capture the next portion — it will be combined with this question')
    capturePreferredScreen('continue')
  }, [capturePreferredScreen])

  const captureAsNewQuestion = useCallback(() => {
    if (!activeScreenCaptureRunRef.current) return
    setScreenFlowStatus('Capturing a separate new question')
    capturePreferredScreen('new')
  }, [capturePreferredScreen])

  const undoScreenMerge = useCallback(() => {
    const prior = screenUndoRef.current
    if (!prior?.record) return
    screenChainRef.current = prior.record
    lastShotRef.current = prior.shot || null
    screenUndoRef.current = null
    setScreenAnalyzing(false)
    setScreenAnalysis(prior.record)
    setScreenFlowStatus('Merge undone — restored the previous question and answer')
  }, [])

  // Listen for screen captures (Ctrl+Shift+U or "Solve it" button) from Electron
  useEffect(() => {
    const cleanup = window.electronAPI?.onScreenCaptured((payload) => {
      const runId = activeScreenCaptureRunRef.current
      if (!runId || payload?.runId !== runId || payload?.generation !== screenSessionGenRef.current) return
      if (payload?.error) {
        const unsupported = payload.error === 'linux_unsupported'
        const message = {
          linux_unsupported: 'Screen capture unavailable on Linux',
          no_sources: 'No screen source was available. Check OS screen-recording permission and try again.',
          display_unavailable: 'The selected display is unavailable. Choose a display in the capture menu and try again.',
        }[payload.error] || 'Screen capture failed. Check OS screen-recording permission and try again.'
        // Capture errors can arrive while an earlier screenshot is still
        // analyzing. Do not clear its loading state or replace its eventual
        // answer with an unrelated failed capture.
        if (queuedCaptureCountRef.current > 0) {
          setScreenFlowStatus(message)
          return
        }
        setScreenFlowStatus('Capture failed')
        setScreenAnalyzing(false)
        setScreenAnalysis(createScreenContextRecord({ error: message, status: unsupported ? 'unsupported' : 'not_captured' }))
        return
      }
      const shot = {
        base64: payload.base64,
        mime: payload.mime || 'image/jpeg',
        displayId: payload.displayId || null,
        displayName: payload.displayName || null,
        width: payload.width || null,
        height: payload.height || null,
        bytes: payload.bytes || null,
        continuationMode: payload.continuationMode || 'auto',
      }
      if (!shot.base64) {
        // A malformed second capture must not overwrite an earlier pending
        // screenshot answer. Preserve the in-flight analysis and its state.
        if (queuedCaptureCountRef.current > 0) {
          setScreenFlowStatus('Screen not captured — existing analysis is still running')
          return
        }
        setScreenFlowStatus('Capture failed')
        setScreenAnalysis(createScreenContextRecord({ error: 'Screen not captured', status: 'not_captured' }))
        return
      }
      const queuedForSession = screenSessionGenRef.current
      // Bound pending captures so repeated shortcut presses cannot build an
      // unbounded queue of large screenshots and expensive vision requests.
      if (queuedCaptureCountRef.current >= 3) {
        setScreenFlowStatus('Screenshot queue full (3 captures). Wait for analysis or dismiss the pending captures.')
        return
      }
      queuedCaptureCountRef.current += 1
      if (queuedCaptureCountRef.current > 1) {
        setScreenFlowStatus(`Screenshot queued (${queuedCaptureCountRef.current}) — earlier capture will not be cancelled`)
      }
      captureQueueRef.current = captureQueueRef.current.catch(() => {}).then(async () => {
        if (queuedForSession !== screenSessionGenRef.current) return
        const previous = screenChainRef.current
        if (shot.continuationMode === 'new') {
          screenChainRef.current = null
          lastShotRef.current = null
          screenUndoRef.current = null
        }
        const forcedContinue = shot.continuationMode === 'continue' && !!previous
        const automaticContinue = shot.continuationMode !== 'new' && screenContinuationCandidate(previous, shot)
        if (forcedContinue || automaticContinue) {
          shot.previousScreenRecord = previous
          if (lastShotRef.current) {
            const { previousShot: olderShot, ...undoShot } = lastShotRef.current
            shot.previousShot = undoShot
          }
          setScreenFlowStatus(forcedContinue
            ? 'Combining this capture with the previous question…'
            : 'Checking whether this continues the previous question…')
        } else {
          setScreenFlowStatus('Analyzing as a new question…')
        }
        trackProductEvent('f7_captured', { mode: shot.continuationMode || 'auto' })
        await runAnalysis(shot)
      }).finally(() => {
        // Dismissal starts a new screenshot session and resets the counter.
        // A late completion from the old session must not decrement the new
        // session's pending count or let its queue exceed the configured cap.
        if (queuedForSession === screenSessionGenRef.current) {
          queuedCaptureCountRef.current = Math.max(0, queuedCaptureCountRef.current - 1)
        }
      })
    })
    return () => {
      cleanup?.()
      screenSessionGenRef.current += 1
      analysisGenRef.current += 1
      analysisAbortRef.current?.abort()
      queuedCaptureCountRef.current = 0
      captureQueueRef.current = Promise.resolve()
    }
  }, [runAnalysis])

  const dismissScreenAnalysis = useCallback(() => {
    try { analysisAbortRef.current?.abort() } catch {}
    analysisAbortRef.current = null
    analysisGenRef.current += 1
    screenSessionGenRef.current += 1
    const runId = activeScreenCaptureRunRef.current
    if (runId) window.electronAPI?.setScreenCaptureSession?.({
      action: 'invalidate', runId, generation: screenSessionGenRef.current,
    })?.catch(() => {})
    captureQueueRef.current = Promise.resolve()
    queuedCaptureCountRef.current = 0
    lastShotRef.current = null
    screenChainRef.current = null
    screenUndoRef.current = null
    analysisCacheRef.current.clear()
    setScreenAnalyzing(false)
    setScreenFlowStatus('')
    setScreenAnalysis(null)
  }, [])

  // A Live session owns its capture and analysis state.
  const resetLiveSessionContext = useCallback((runId) => {
    const activeRunId = activeScreenCaptureRunRef.current
    if (runId && runId !== activeRunId) return
    activeScreenCaptureRunRef.current = null
    if (activeRunId) window.electronAPI?.setScreenCaptureSession?.({
      action: 'stop', runId: activeRunId,
    })?.catch(() => {})
    try { analysisAbortRef.current?.abort() } catch {}
    analysisAbortRef.current = null
    analysisGenRef.current += 1
    lastShotRef.current = null
    screenChainRef.current = null
    screenUndoRef.current = null
    screenSessionGenRef.current += 1
    captureQueueRef.current = Promise.resolve()
    queuedCaptureCountRef.current = 0
    analysisCacheRef.current.clear()
    setScreenAnalyzing(false)
    setScreenFlowStatus('')
    setScreenAnalysis(null)
  }, [])

  const startLiveSessionContext = useCallback((runId) => {
    resetLiveSessionContext()
    activeScreenCaptureRunRef.current = runId
    window.electronAPI?.setScreenCaptureSession?.({
      action: 'start', runId, generation: screenSessionGenRef.current,
    })?.catch(() => {})
  }, [resetLiveSessionContext])

  // Alt+H in Electron is handled by the global shortcut in main.cjs.
  useEffect(() => {
    if (inElectron) return
    const onKey = e => { if (e.altKey && e.key === 'h') setMinimized(m => !m) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const { startResize: startOverlayResize, stopResize } = useWindowResize({
    disabled: minimized,
    getSize() {
      const native = inElectron ? window.electronAPI?.getWindowSize?.() : null
      return native ? { w: native.width, h: native.height } : panelSize
    },
    onResize({ w, h, dx, dy }) {
      if (inElectron) window.electronAPI?.windowResize?.(w, h, { dx, dy })
      else setPanelSize({ w, h })
    },
  })

  // Collapsed to the badge: the native window can be bigger than the badge (a Windows
  // transparent-window artifact) and the app must not paint anything across it, or the
  // excess shows as a black rectangle. src/styles.css owns the rule; this only toggles it.
  // Layout effect, not effect: the class must be in place before the collapse paints,
  // otherwise the badge flashes a black frame on the way in.
  useLayoutEffect(() => {
    document.body.classList.toggle('mm-collapsed', minimized)
    return () => document.body.classList.remove('mm-collapsed')
  }, [minimized])

  function expandFromPill() {
    setMinimized(false)
  }

  function collapseToPill() {
    stopResize()
    window.electronAPI?.setWindowMode?.('pill')
    setClickThrough(false)
    setMinimized(true)
  }

  const startDrag = e => {
    stopResize()
    startWindowDrag(e)
  }

  function startResize(e, edge = 'se') {
    if (startOverlayResize(e, edge)) trackProductEvent('overlay_resize', { edge })
  }

  function setOverlayOpacity(v) {
    const n = Math.min(1, Math.max(0.35, Number(v) || 0.92))
    setOpacity(n)
    try { localStorage.setItem('mm-overlay-opacity', String(n)) } catch {}
  }

  function goHome() {
    resetLiveSessionContext()
    history.invalidateRequests()
    history.clearSelection()
    if (view === 'home') history.refreshSessions()
    else setView('home')
  }

  function leaveLiveSetup() {
    setReadyAudioSource(null)
    setCompanionPhase('setup')
    setView(liveSetupOrigin.current)
  }

  /** Explicit Jobs/Career → Solo/Live JD handoff (confirm before writing shared profile JD). */
  function useJobForInterview(payload, destination) {
    const seed = payload?.job
      ? buildInterviewJobSeed({ job: payload.job })
      : buildInterviewJobSeed(payload)
    if (!window.confirm(interviewSeedConfirmMessage(seed, destination))) return
    try {
      const next = applyInterviewJobSeed(loadProfile(), seed)
      saveProfile(next)
      // Explicit Jobs/Career handoff is the shared-profile route, not an active Kit launch.
      setLaunchKitId(null)
      if (destination === 'live') {
        liveSetupOrigin.current = view
        setReadyAudioSource(null)
        setCompanionPhase('setup')
      }
      setView(destination === 'live' ? 'companion' : 'solo')
    } catch (e) {
      window.alert(e?.message || 'Could not apply that job description.')
    }
  }

  // Persist manual edge-resizes so the next Live session opens at the same HUD size.
  useEffect(() => {
    try { localStorage.setItem('mm-overlay-size', JSON.stringify(panelSize)) } catch {}
  }, [panelSize])

  // Resize the OS window: full dashboard for shell views + Live setup/feedback; compact
  // overlay during Live; a logo pill when minimized. End any resize in the old mode.
  useLayoutEffect(() => {
    stopResize()
    let mode
    if (minimized) mode = 'pill'
    else if (view === 'companion') mode = companionPhase === 'live' ? 'overlay' : 'app'
    else mode = (!showWelcome && SHELL_VIEWS.includes(view)) ? 'app' : 'overlay'
    // Seed the native preference once. Later mode switches use main's accepted size,
    // which may already include a resize whose acknowledgment is still in transit.
    const preference = mode === 'overlay' && !overlayPreferenceSent.current ? panelSize : undefined
    window.electronAPI?.setWindowMode?.(mode, preference)
    if (preference) overlayPreferenceSent.current = true
  }, [view, showWelcome, companionPhase, minimized, stopResize])

  // Collapsed pill for dashboard/shell — keep shell views mounted (hidden) so Career JD /
  // form state survives minimize. Live overlay keeps its own minimized handling.
  const shellPill = minimized && !(view === 'companion' && companionPhase === 'live') && SHELL_VIEWS.includes(view)
  const stealthSafety = <StealthSafetyPrompt confirmOff={stealthConfirmOff} notice={stealthNotice}
    onCancel={() => setStealthConfirmOff(false)} onConfirmOff={() => applyStealth(false)} />

  // ── First-run welcome — guide a brand-new user straight to adding a key ──
  if (showWelcome) return (
    <OverlayPanel panelSize={panelSize} stealth={stealth} minimized={minimized} opacity={opacity} onOpacity={setOpacity}
      onDrag={startDrag} onResize={startResize}
      onStealth={requestStealthToggle} onMinimize={() => setMinimized(m => !m)} clickThrough={clickThrough} onClickThrough={onClickThrough}
      onClose={dismissWelcome} title="Connect your AI" autoHeight>
      {stealthSafety}
      <div style={{ padding: '14px 16px 16px', fontFamily: T.font }}>
        <h1 style={{ fontSize: readableTextSize(17), fontWeight: 600, color: T.text1, margin: '0 0 4px' }}>Connect your AI</h1>
        <div style={{ fontSize: readableTextSize(12.5), color: T.text2, lineHeight: 1.55, marginBottom: 12 }}>
          Add an AI provider key for interview answers. The key is saved on this device.
        </div>
        <ApiKeysPanel firstRun onSkip={dismissWelcome} onSaved={async () => { if (await recheckProviders()) dismissWelcome() }} />
        <div style={{ fontSize: readableTextSize(10), color: T.text3, marginTop: 8 }}>Add a separate voice key for Live or spoken practice in Settings.</div>
      </div>
    </OverlayPanel>
  )

  // ── Full windowed app shell (dashboard + sidebar) for the management views ──
  if (SHELL_VIEWS.includes(view)) {
    const shellHeader = { fontSize: 27, fontWeight: 600, color: T.text1, margin: '0 0 4px' }
    let content = null
    if (view === 'home') content = (
      <JourneyHome auth={auth} sessions={history.sessions} kits={kits} activeKit={activeKit}
        onSelectKit={activateKit}
        onCreateFirstKit={() => {
          if (!createKit()) return false
          setView('kits')
          return true
        }}
        onOpenKits={() => setView('kits')}
        onOpenReadyRoom={() => openReadyRoom(activeKit)}
        onStartPractice={startPractice}
        onOpenHistory={history.openHistory}
        onOpenSession={history.openSavedSession}
        onOpenSources={() => setView('sources')}
        onSettings={() => setView('settings')} />
    )
    else if (view === 'kits') content = (
      <InterviewKitsScreen key={activeKit?.id || 'no-active-kit'} kits={kits} activeKitId={activeKit?.id || null}
        onCreate={createKit} onSave={saveKit} onDelete={deleteKit} onActivate={activateKit}
        onOpenReadyRoom={openReadyRoom} />
    )
    else if (view === 'ready-room') content = (
      <ReadyRoom key={activeKit?.id || 'no-active-kit'} kit={activeKit}
        onOpenKits={() => setView('kits')}
        onEditKit={openKitEditor}
        onSettings={() => setView('settings')}
        onContinueLive={continueToLive}
        onStartPractice={startPractice}
        onDesignRehearsal={() => { if (activeKit) setView('design-rehearsal') }}
        onApplyProtection={applyReadyRoomProtection}
        isLinux={isLinux} stealth={stealth} />
    )
    else if (view === 'design-rehearsal') {
      content = <DesignRehearsal key={activeAccountScope() + ':' + (activeKit?.id || 'no-active-kit')} kit={activeKit} leaveGuardRef={rehearsalLeaveGuard}
        profile={activeKit ? profileFromInterviewKit(activeKit, loadProfile()) : loadProfile()}
        onHome={() => setView('ready-room')} />
    }
    else if (view === 'solo') {
      const soloKit = launchKit
      const initialProfile = soloKit ? profileFromInterviewKit(soloKit, loadProfile()) : undefined
      content = <Solo key={soloKit?.id || 'shared-profile'} onHome={goHome} noProviders={noProviders}
        initialProfile={initialProfile} kitId={soloKit?.id} kitName={soloKit?.title} draftScope={soloKit?.id}
        onProfileChange={profile => soloKit && saveKitProfile(soloKit.id, profile)} />
    }
    else if (view === 'duo') content = <Duo onHome={goHome} />
    else if (view === 'jobs') content = (
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <h1 style={shellHeader}>Job Matching</h1>
        <Jobs
          onHome={goHome}
          noProviders={noProviders}
          onSettings={() => setView('settings')}
          onOpenCareer={seed => { setCareerSeed(seed); setView('career') }}
          onUseForInterview={(job, destination) => useJobForInterview({ job }, destination)}
          kits={kits} activeKit={activeKit} onOpenKits={() => setView('kits')}
          embedded
        />
      </div>
    )
    else if (view === 'career') content = (
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <h1 style={shellHeader}>Resume Studio</h1>
        <Career
          onHome={goHome}
          noProviders={noProviders}
          onSettings={() => setView('settings')}
          embedded
          initialJd={careerSeed?.initialJd}
          initialRole={careerSeed?.initialRole}
          initialCompany={careerSeed?.initialCompany}
          initialTab={careerSeed?.initialTab}
          limitedJd={careerSeed?.limitedJd}
          onSeedConsumed={() => setCareerSeed(null)}
          onUseForInterview={(fields, destination) => useJobForInterview(fields, destination)}
        />
      </div>
    )
    else if (view === 'sources') content = <ConnectedSources key={activeAccountScope()} auth={auth} activeKit={activeKit} />
    else if (view === 'operations') content = <OperationsConsole key={activeAccountScope()} />
    else if (view === 'settings') content = (
      <SettingsScreen auth={auth} shellHeader={shellHeader} recheckProviders={recheckProviders}
        onShowWhatsNew={() => setWhatsNewSignal(n => n + 1)} diagnosticStatus={diagnosticStatus}
        exportDiagnostics={exportDiagnostics} clearDiagnostics={clearDiagnostics} />
    )
    else if (view === 'account') content = <div className="mm-settings" style={{ maxWidth: 980, width: '100%', margin: '0 auto' }}><h1 style={shellHeader}>Account</h1><Account auth={auth} noProviders={noProviders} onManageKeys={() => setView('settings')} /></div>
    else if (view === 'history') content = <HistoryScreen history={history} shellHeader={shellHeader} />

    return (
      <>
        {stealthSafety}
        {shellPill && (
          <OverlayPanel minimized
            onMinimize={expandFromPill}
            onStealth={expandFromPill}
            panelSize={panelSize}
          />
        )}
        <div style={shellPill ? { display: 'none' } : undefined} aria-hidden={shellPill || undefined} data-pi-section={view}>
          <AppShell minimized={shellPill} active={view} onNav={handleNav} auth={auth} meetingActive={meetingActive}
            stealth={stealth} onStealth={requestStealthToggle}
            onMinimize={collapseToPill} onClose={async () => {
              if (view !== 'design-rehearsal' || !rehearsalLeaveGuard.current || await rehearsalLeaveGuard.current()) window.close?.()
            }}>
            <WhatsNew openSignal={whatsNewSignal} />
            <Suspense fallback={<p role="status" style={{ color: T.text2, fontSize: 16, margin: '12px 0', fontFamily: T.font }}>Loading workspace…</p>}>
              {content}
            </Suspense>
          </AppShell>
        </div>
      </>
    )
  }

  // Live Interview is the only view that renders as the compact floating overlay — everything
  // else lives in the dashboard shell (handled above).
  if (view === 'companion') return (
    <>
    {stealthSafety}
    <LiveCompanion initialAudioSource={readyAudioSource} key={launchKit?.id || 'shared-profile'}
      initialProfile={launchKit ? profileFromInterviewKit(launchKit, loadProfile()) : undefined}
      initialKit={launchKit ? { id: launchKit.id, name: launchKit.title } : null}
      onProfileChange={profile => launchKit && saveKitProfile(launchKit.id, profile)}
      onHome={goHome} onSetupBack={leaveLiveSetup} onPhaseChange={setCompanionPhase} panelSize={panelSize} stealth={stealth} opacity={opacity} onOpacity={setOverlayOpacity} minimized={minimized}
      onSessionStart={startLiveSessionContext} onSessionEnd={resetLiveSessionContext}
      onStealth={requestStealthToggle}
      onMinimize={() => {
        if (minimized) expandFromPill()
        else collapseToPill()
      }}
      clickThrough={clickThrough} onClickThrough={onClickThrough}
      onResize={startResize} onDrag={startDrag}
      screenAnalysis={screenAnalysis} screenAnalyzing={screenAnalyzing} screenFlowStatus={screenFlowStatus} onDismissScreen={dismissScreenAnalysis}
      codingDetected={codingDetected} onCaptureScreen={capturePreferredScreen}
      onContinueScreen={captureAsContinuation} onNewScreen={captureAsNewQuestion}
      onUndoScreen={screenUndoRef.current ? undoScreenMerge : undefined}
      onReanalyze={reanalyze}
      captureDisplays={captureDisplays} captureDisplayId={captureDisplayId} onCaptureDisplayId={setCaptureDisplayId} />
    </>
  )

  // Fallback: unrecognized view — show a minimal branded panel instead of a black window.
  // This prevents the overlay window from appearing as a blank black rectangle when the
  // saved view is stale or invalid.
  return (
    <OverlayPanel panelSize={panelSize} stealth={stealth} minimized={minimized} opacity={opacity} onOpacity={setOpacity}
      onDrag={startDrag} onResize={startResize}
      onStealth={requestStealthToggle} onMinimize={() => setMinimized(m => !m)} clickThrough={clickThrough} onClickThrough={onClickThrough}
      onClose={goHome} title="MockMate" autoHeight>
      <div style={{ padding: '14px 16px 16px', fontFamily: T.font, textAlign: 'center' }}>
        <div style={{ fontSize: readableTextSize(15), fontWeight: 600, color: T.text1, marginBottom: 8 }}>MockMate</div>
        <div style={{ fontSize: readableTextSize(12), color: T.text2, lineHeight: 1.5, marginBottom: 12 }}>
          Something went wrong. Click below to return to the dashboard.
        </div>
        <button onClick={goHome}
          style={{ width: '100%', height: 36, background: T.accentFrom, color: T.onAccent, border: 'none', borderRadius: T.rCtrl, fontSize: readableTextSize(12), fontWeight: 600, cursor: 'pointer', fontFamily: T.font }}>
          Go to Dashboard
        </button>
      </div>
    </OverlayPanel>
  )
}

export { CodeBlock } from './components/CodeBlock.jsx'
export { OverlayPanel, IconBtn } from './components/OverlayPanel.jsx'
export { ScreenAnalysisPanel } from './components/ScreenAnalysisPanel.jsx'

// ── Root ──────────────────────────────────────────────────────────────────────
export default function App() {
  if (!inElectron) return <BrowserGate />
  // AuthGate can refresh/switch identity without unmounting the ready stage.
  // Force account-owned React state (profile, docs, cached UI, live jobs) to be
  // discarded on a real identity switch, never reused under another account.
  return <AuthGate>{auth => <ElectronShell
    key={String(auth?.user?.id || auth?.user?._id || auth?.user?.email || 'guest')}
    auth={auth}
  />}</AuthGate>
}
