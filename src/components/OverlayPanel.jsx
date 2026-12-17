import React, { useEffect, useId, useRef, useState } from 'react'
import { WindowResizeEdges } from '../WindowResizeHandles'
import { T, overlayTheme } from '../auth/tokens'
import { inElectron, isLinux } from '../lib/desktopEnvironment.js'
import { readableTextSize } from '../lib/typography.js'
import { startWindowDrag } from '../lib/windowDrag'

// Clean, evenly-sized icon button with a tooltip (shows the shortcut). Big enough
// to hit under interview pressure; no cryptic text labels.
// Inline SVG icons — emoji glyphs render as empty boxes on Linux (no color-emoji
// font is guaranteed), so every header icon is a real vector that draws on any OS.
function Glyph({ name }) {
  const p = { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }
  switch (name) {
    case 'eye':      return <svg {...p}><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" /><circle cx="12" cy="12" r="3" /></svg>
    case 'minimize': return <svg {...p}><line x1="5" y1="12" x2="19" y2="12" /></svg>
    case 'expand':   return <svg {...p}><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
    case 'stop':     return <svg {...p}><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
    case 'close':    return <svg {...p}><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
    case 'shield':   return <svg {...p}><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" /></svg>
    case 'pin':      return <svg {...p}><path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z" /></svg>
    case 'cursor':   return <svg {...p}><path d="M4 4l7.07 17 2.51-7.39L21 11.07z" /><path d="M13.5 13.5L19 19" /></svg>
    case 'options':  return <svg {...p}><path d="M4 7h16M4 17h16M9 4v6M15 14v6" /></svg>
    default:         return <span style={{ fontSize: readableTextSize(14) }}>{name}</span>
  }
}

export function IconBtn({ icon, title, onClick, active, danger, children, ...buttonProps }) {
  const [hover, setHover] = useState(false)
  const base = danger ? '#f87171' : active ? '#4ade80' : T.text2
  const bg = hover ? (danger ? 'rgba(239,68,68,0.18)' : 'rgba(255,255,255,0.1)')
    : active ? 'rgba(34,197,94,0.14)' : 'transparent'
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} aria-pressed={active} {...buttonProps}
      onMouseDown={e => e.stopPropagation()}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{
        width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: bg, color: base, border: 'none', borderRadius: 7, cursor: 'pointer',
        fontSize: readableTextSize(14), lineHeight: 1, transition: 'background 0.12s', flexShrink: 0
      }}>{children || <Glyph name={icon} />}</button>
  )
}

export function OverlayPanel({ children, panelSize, stealth, minimized, recordingIndicator = false, onDrag, onResize, onStealth, onMinimize, onClose, title, extra, actions, options, opacity = 0.95, onOpacity, autoHeight, clickThrough, onClickThrough, confirmClose }) {
  const [confirming, setConfirming] = useState(false)
  const [clickThroughError, setClickThroughError] = useState('')
  const [showOptions, setShowOptions] = useState(false)
  const confirmTimer = useRef(null)
  const optionsToggleRef = useRef(null)
  const optionsId = useId()
  const pillDragged = useRef(false)
  const pillDragStop = useRef(null)
  const pillDragReset = useRef(null)
  const hasOptions = inElectron || typeof onOpacity === 'function' || Boolean(options)
  // Preserve the existing preference range and adjust the background only. The
  // lowest tint keeps ordinary foreground text legible over a white window.
  const opacityPercent = Math.round(86 + 14 * (Math.min(1, Math.max(0.35, opacity)) - 0.35) / 0.65)
  useEffect(() => () => clearTimeout(confirmTimer.current), [])
  useEffect(() => () => {
    pillDragStop.current?.()
    clearTimeout(pillDragReset.current)
    pillDragged.current = false
  }, [minimized])
  // Drag the collapsed pill to reposition; a real drag suppresses the expand-click. Uses CUMULATIVE
  // distance from the press (a slow drag has tiny per-event deltas but a large total), and resets the
  // drag flag on the next tick after release so an off-button release can't swallow the next click.
  function startPillDrag(e) {
    if (e.button !== 0 || !inElectron) return
    pillDragStop.current?.()
    clearTimeout(pillDragReset.current)
    pillDragged.current = false
    const startX = e.screenX, startY = e.screenY
    pillDragStop.current = startWindowDrag(e, {
      preventDefault: false,
      onMove: event => {
        if (Math.abs(event.screenX - startX) + Math.abs(event.screenY - startY) > 4) pillDragged.current = true
      },
      onEnd: () => {
        pillDragStop.current = null
        pillDragReset.current = setTimeout(() => { pillDragged.current = false }, 0)
      },
    })
  }
  // 📌 Pin — keep the overlay above full-screen Zoom/Meet. Default ON for Live trust.
  // Persisted so it survives view changes, and re-asserted on mount so the window matches the saved state.
  const [pinned, setPinned] = useState(() => {
    try {
      const v = localStorage.getItem('mm-pinned')
      return v === null ? true : v === '1'
    } catch { return true }
  })
  useEffect(() => { if (inElectron) window.electronAPI?.setPin?.(pinned) }, [pinned])
  useEffect(() => {
    if (!inElectron || typeof window.electronAPI?.setClickThrough !== 'function') return
    let active = true
    const requested = !!clickThrough
    window.electronAPI.setClickThrough(requested).then(result => {
      if (!active) return
      if (result?.ok === false) {
        setClickThroughError(`Could not ${requested ? 'enable' : 'disable'} click-through: ${result.error || 'the overlay window did not accept the change.'}`)
        if (requested) onClickThrough?.(false)
      } else if (requested) {
        setClickThroughError('')
      }
    }).catch(error => {
      if (!active) return
      setClickThroughError(`Could not ${requested ? 'enable' : 'disable'} click-through: ${error?.message || 'IPC request failed.'}`)
      if (requested) onClickThrough?.(false)
    })
    return () => {
      active = false
      if (requested) window.electronAPI?.setClickThrough?.(false)?.catch?.(() => {})
    }
  }, [clickThrough, onClickThrough])
  // Alt+C force-off click-through (global shortcut → renderer)
  useEffect(() => {
    if (!inElectron || !onClickThrough) return
    const off = window.electronAPI?.onShortcutClickThroughOff?.(() => {
      setClickThroughError('')
      if (clickThrough) onClickThrough(false)
    })
    return () => { try { off?.() } catch {} }
  }, [clickThrough, onClickThrough])
  // Region-aware: while click-through is on, accept mouse over interactive chrome only.
  // Keep CSS pointer-events ALL so elementFromPoint can see buttons (pointer-events:none
  // broke the toolbar — clicks never hit buttons → overlay felt "stuck").
  useEffect(() => {
    if (!inElectron || !clickThrough) return
    const root = document.getElementById('mockmate-overlay')
    if (!root) return
    const isInteractive = el => {
      if (!el || !root.contains(el)) return false
      return !!el.closest?.('[data-mm-hit],button,a,input,textarea,select,label,[role="button"]')
    }
    let accepting = false
    let active = true
    const setAccept = on => {
      if (on === accepting) return
      accepting = on
      const pending = window.electronAPI?.setIgnoreMouseEvents?.(!on, { forward: true })
      if (pending && typeof pending.then === 'function') {
        pending.then(result => {
          if (!active) return
          if (result?.ok === false) {
            setClickThroughError(`Mouse forwarding failed: ${result.error || 'the overlay could not update its hit region.'} Click-through has been turned off.`)
            onClickThrough?.(false)
          }
        }).catch(error => {
          if (!active) return
          setClickThroughError(`Mouse forwarding failed: ${error?.message || 'IPC request failed.'} Click-through has been turned off.`)
          onClickThrough?.(false)
        })
      }
    }
    const onMove = e => {
      // Prefer elementFromPoint — e.target is unreliable while ignore+forward is toggling.
      const el = document.elementFromPoint(e.clientX, e.clientY) || e.target
      setAccept(isInteractive(el))
    }
    const onLeave = () => setAccept(false)
    root.addEventListener('mousemove', onMove, true)
    root.addEventListener('mouseleave', onLeave, true)
    setAccept(false)
    return () => {
      active = false
      root.removeEventListener('mousemove', onMove, true)
      root.removeEventListener('mouseleave', onLeave, true)
      // Do NOT re-enable click-through here — the companion setClickThrough(false) effect owns final state.
    }
  }, [clickThrough, onClickThrough])
  function togglePin() {
    setPinned(p => { const v = !p; try { localStorage.setItem('mm-pinned', v ? '1' : '0') } catch {} ; return v })
  }
  function toggleClickThrough() {
    setClickThroughError('')
    onClickThrough?.()
  }
  function handleClose() {
    if (!confirmClose) return onClose?.()
    if (confirming) {
      clearTimeout(confirmTimer.current)
      setConfirming(false)
      onClose?.()
      return
    }
    setConfirming(true)
    confirmTimer.current = setTimeout(() => setConfirming(false), 3000)
  }

  // Collapsed → on-screen logo pill (never a full close). Protection follows the
  // explicit Stealth toggle; collapsing does not silently enable it.
  if (minimized) return (
    <div id="mockmate-overlay" style={{ position: 'fixed', inset: 0, background: 'transparent', pointerEvents: 'none', zIndex: 9999 }}>
        <button type="button" className="mm-overlay-badge" data-mm-hit="1"
          onMouseDown={startPillDrag}
          onClick={() => { if (!pillDragged.current) onMinimize?.() }}
          aria-label={recordingIndicator ? 'Expand MockMate — local recording active; no participant notification is sent' : 'Expand MockMate'}
          title={recordingIndicator ? 'MockMate recording is active; no recording notification is sent to participants · click to expand · drag to move' : 'MockMate — click to expand · drag to move'}
          style={{
            position: 'absolute', top: 8, left: 8, width: 56, height: 56, pointerEvents: 'all', cursor: 'grab',
            background: overlayTheme.surface2,
            border: `2px solid ${recordingIndicator ? '#ef4444' : overlayTheme.accent}`, borderRadius: 16,
            boxShadow: '0 4px 16px rgba(0,0,0,0.45)',
            display: 'grid', placeItems: 'center', padding: 0,
          }}>
          <img src="/icon.png" alt="" width={30} height={30}
            style={{ borderRadius: 8, display: 'block', pointerEvents: 'none' }}
            onError={e => { e.currentTarget.style.display = 'none'; e.currentTarget.nextSibling && (e.currentTarget.nextSibling.style.display = 'grid') }} />
        <span style={{ display: 'none', placeItems: 'center', width: 30, height: 30, borderRadius: 8, background: 'rgba(0,0,0,0.35)', color: '#5eead4', fontWeight: 800, fontSize: readableTextSize(16), fontFamily: T.font, pointerEvents: 'none' }}>M</span>
        {recordingIndicator && <span aria-label="Local recording active; MockMate sends no participant notification" style={{ position: 'absolute', right: -5, top: -5, width: 14, height: 14, borderRadius: 99, background: '#ef4444', border: '2px solid #0b1119', boxShadow: '0 0 9px rgba(239,68,68,.9)', pointerEvents: 'none' }} />}
      </button>
    </div>
  )

  return (
    <div id="mockmate-overlay" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 9999 }}>
      <div className="mm-overlay-frame" style={{
        position: 'absolute', left: 0, top: 0,
        // Electron: fill the OS window so edge-resize matches the real window chrome.
        // Browser: keep the floating CSS panel size.
        width: inElectron ? '100%' : panelSize.w,
        height: inElectron ? '100%' : (autoHeight ? 'auto' : panelSize.h),
        maxWidth: '100vw',
        maxHeight: '100dvh',
        backgroundColor: `color-mix(in srgb, ${overlayTheme.bg} ${opacityPercent}%, transparent)`,
        border: `1px solid ${overlayTheme.border}`,
        borderRadius: 12,
        boxShadow: T.overlayShadow,
        display: 'flex', flexDirection: 'column',
        overflow: autoHeight ? 'auto' : 'hidden',
        // Always 'all' — click-through is handled by Electron setIgnoreMouseEvents + region hover.
        pointerEvents: 'all',
        fontFamily: T.font,
        color: overlayTheme.text1,
        userSelect: 'none',
        boxSizing: 'border-box',
      }}>
        <header className="mm-overlay-header" onMouseDown={onDrag} data-mm-hit="1"
          style={{ background: overlayTheme.rail, borderBottom: `1px solid ${overlayTheme.border}` }}>
          <div className="mm-overlay-title">
            {extra || <span style={{ fontWeight: 650, fontFamily: T.fontDisplay }}>{title || 'MockMate'}</span>}
          </div>
          <div className="mm-overlay-header-actions" onMouseDown={e => e.stopPropagation()} data-mm-hit="1">
            {hasOptions && <IconBtn icon="options" title="Panel options" ref={optionsToggleRef}
              active={showOptions} aria-expanded={showOptions} aria-controls={optionsId}
              onClick={() => setShowOptions(open => !open)} />}
            <IconBtn icon="minimize" onClick={onMinimize} title="Collapse to pill · Alt+H" />
            <IconBtn icon={confirmClose ? 'stop' : 'close'} onClick={handleClose} danger
              title={confirmClose ? confirming ? 'Confirm end interview' : 'End interview' : 'Close'}>
              {confirming && confirmClose && <span className="mm-overlay-end-confirm">End?</span>}
            </IconBtn>
          </div>
          {actions && <div className="mm-overlay-session-tools" onMouseDown={e => e.stopPropagation()}>{actions}</div>}
        {hasOptions && <div id={optionsId} role="group" aria-label="Panel options" hidden={!showOptions}
          className="mm-overlay-settings" data-mm-hit="1" style={{ background: overlayTheme.surface1 }}
          onMouseDown={event => event.stopPropagation()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setShowOptions(false)
              optionsToggleRef.current?.focus()
            }
          }}>
          {typeof onOpacity === 'function' && <label className="mm-overlay-transparency">
            Background opacity
            <input type="range" min="0.35" max="1" step="0.05" value={opacity}
              aria-valuetext={`${opacityPercent}% background opacity`}
              onChange={e => onOpacity(e.target.value)} style={{ accentColor: overlayTheme.accent }} />
          </label>}
          {inElectron && !isLinux && typeof onStealth === 'function' &&
            <button type="button" aria-pressed={!!stealth} onClick={onStealth}>Capture protection</button>}
          {inElectron && <button type="button" onClick={togglePin} aria-pressed={pinned}>Keep panel on top</button>}
          {inElectron && onClickThrough && <button type="button" onClick={toggleClickThrough} aria-pressed={!!clickThrough}>Click-through</button>}
          {options}
        </div>}
        </header>

        {clickThroughError && !minimized && (
          <div role="alert" aria-live="assertive" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: 'rgba(127,29,29,0.92)', borderBottom: '1px solid rgba(248,113,113,0.4)', color: '#fee2e2', fontSize: readableTextSize(11), lineHeight: 1.45 }}>
            <span style={{ flex: 1 }}>
              {clickThroughError}
              {!clickThroughError.includes('Alt+C recovery shortcut is unavailable') && ' Use Alt+C to restore mouse input if the overlay stops responding.'}
            </span>
            <button type="button" onClick={() => setClickThroughError('')} aria-label="Dismiss click-through warning"
              style={{ background: 'transparent', color: 'inherit', border: 'none', cursor: 'pointer', padding: 2, fontSize: readableTextSize(15) }}>×</button>
          </div>
        )}

        {!minimized && children}

        {!minimized && onResize && <WindowResizeEdges overlay onResize={onResize} />}
      </div>

      <style>{`@keyframes blink{0%,100%{opacity:1}50%{opacity:0}}@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.3}}
        #mockmate-overlay *{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,0.18) transparent}
        #mockmate-overlay ::-webkit-scrollbar{width:6px;height:6px}
        #mockmate-overlay ::-webkit-scrollbar-track{background:transparent}
        #mockmate-overlay ::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.16);border-radius:3px}
        #mockmate-overlay ::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,0.3)}
        #mockmate-overlay ::-webkit-scrollbar-corner{background:transparent}`}</style>
    </div>
  )
}
