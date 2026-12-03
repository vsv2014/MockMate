import React from 'react'
import { useWindowResize } from './lib/useWindowResize'

// The overlay's hit areas leave room for its header and mark click-through targets.
const edges = [
  ['n', 'ns-resize', { top: 0, left: 12, right: 12, height: 10 }, { left: 48, right: 48, height: 6 }],
  ['s', 'ns-resize', { bottom: 0, left: 12, right: 12, height: 10 }, { left: 14, right: 14 }],
  ['w', 'ew-resize', { left: 0, top: 12, bottom: 12, width: 10 }, { top: 36, bottom: 14 }],
  ['e', 'ew-resize', { right: 0, top: 12, bottom: 12, width: 10 }, { top: 36, bottom: 14 }],
  ['nw', 'nwse-resize', { top: 0, left: 0, width: 18, height: 18 }, { width: 14, height: 14 }],
  ['ne', 'nesw-resize', { top: 0, right: 0, width: 18, height: 18 }, { width: 14, height: 14 }],
  ['sw', 'nesw-resize', { bottom: 0, left: 0, width: 18, height: 18 }, { width: 16, height: 16 }],
  ['se', 'nwse-resize', { bottom: 0, right: 0, width: 18, height: 18 }, {
    background: 'linear-gradient(135deg,transparent 50%,rgba(255,255,255,0.18) 50%)', borderRadius: '0 0 12px 0',
  }],
]

export function WindowResizeEdges({ overlay = false, onResize }) {
  const style = overlay
    ? { position: 'absolute', zIndex: 30, pointerEvents: 'all' }
    : { position: 'fixed', zIndex: 2147483646 }
  return edges.map(([edge, cursor, bounds, overlayBounds]) => (
    <div key={edge} aria-hidden="true"
      {...(overlay ? { 'data-mm-hit': '1', title: 'Drag border to resize' }
        : { 'data-window-resize': edge, className: 'mm-nodrag' })}
      onPointerDown={event => {
        event.stopPropagation()
        onResize(event, edge)
      }}
      style={{ ...style, ...bounds, ...(overlay && overlayBounds), cursor, touchAction: 'none' }} />
  ))
}

export default function WindowResizeHandles({ disabled = false }) {
  const enabled = !disabled && typeof window !== 'undefined' && window.electronAPI?.isElectron
  const { startResize } = useWindowResize({
    disabled: !enabled,
    getSize() {
      const native = window.electronAPI?.getWindowSize?.()
      return { w: native?.width || window.innerWidth, h: native?.height || window.innerHeight }
    },
    onResize({ w, h, dx, dy }) {
      window.electronAPI?.windowResize?.(w, h, { dx, dy })
    },
  })
  return enabled ? <WindowResizeEdges onResize={startResize} /> : null
}
