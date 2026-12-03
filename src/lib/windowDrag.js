let endCurrentDrag = null

/** Start one frameless Electron drag and return its cleanup callback. */
export function startWindowDrag(event, { preventDefault = true, onMove, onEnd } = {}) {
  if (event?.button !== 0) return
  const ownerWindow = typeof window !== 'undefined' ? window : null
  const api = ownerWindow?.electronAPI
  if (!api?.isElectron || !api?.windowDrag) return

  endCurrentDrag?.()
  if (preventDefault) event.preventDefault()
  const ownerDocument = document
  let lastX = event.screenX
  let lastY = event.screenY
  const move = pointer => {
    if (!(pointer.buttons & 1)) {
      end()
      return
    }
    const dx = pointer.screenX - lastX
    const dy = pointer.screenY - lastY
    lastX = pointer.screenX
    lastY = pointer.screenY
    if (dx || dy) {
      onMove?.(pointer)
      api.windowDrag(dx, dy)
    }
  }
  const end = () => {
    if (endCurrentDrag !== end) return
    endCurrentDrag = null
    ownerDocument.removeEventListener('mousemove', move)
    ownerDocument.removeEventListener('mouseup', end)
    ownerDocument.removeEventListener('pointercancel', end)
    ownerWindow.removeEventListener('blur', end)
    onEnd?.()
  }
  endCurrentDrag = end
  ownerDocument.addEventListener('mousemove', move)
  ownerDocument.addEventListener('mouseup', end)
  ownerDocument.addEventListener('pointercancel', end)
  ownerWindow.addEventListener('blur', end)
  return end
}
