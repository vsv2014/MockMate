import { useCallback, useLayoutEffect, useRef } from 'react'
import { windowResizeGeometry } from './windowResizeGeometry'

export function useWindowResize({ disabled, getSize, onResize }) {
  const cleanup = useRef(null)
  const stopResize = useCallback(() => cleanup.current?.(), [])
  useLayoutEffect(() => stopResize, [disabled, stopResize])

  function startResize(event, edge) {
    if (disabled || event.button !== 0 || cleanup.current) return false

    const { w, h } = getSize()
    const { pointerId, currentTarget: handle } = event
    const start = { edge, w, h, x: event.screenX, y: event.screenY, lastX: 0, lastY: 0 }

    function move(pointer) {
      if (pointer.pointerId !== pointerId) return
      const next = windowResizeGeometry(start, { x: pointer.screenX, y: pointer.screenY })
      start.lastX = next.x
      start.lastY = next.y
      onResize(next)
      pointer.preventDefault()
    }

    function finish(pointer) {
      if (pointer.pointerId === pointerId) stopResize()
    }

    cleanup.current = () => {
      cleanup.current = null
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', finish)
      document.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', stopResize)
      handle.removeEventListener('lostpointercapture', finish)
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
    }

    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', finish)
    document.addEventListener('pointercancel', finish)
    window.addEventListener('blur', stopResize)
    handle.addEventListener('lostpointercapture', finish)
    try { handle.setPointerCapture?.(pointerId) } catch {}
    event.preventDefault()
    return true
  }

  return { startResize, stopResize }
}
