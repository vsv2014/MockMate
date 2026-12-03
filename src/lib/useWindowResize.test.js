import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWindowResize } from './useWindowResize'

const { cleanups } = vi.hoisted(() => ({ cleanups: [] }))
vi.mock('react', () => ({
  useCallback: callback => callback,
  useLayoutEffect: setup => cleanups.push(setup()),
  useRef: current => ({ current }),
}))

let doc
let win
let handle

function press(pointerId, button = 0) {
  return { pointerId, button, currentTarget: handle, screenX: 200, screenY: 300, preventDefault: vi.fn() }
}

function dispatch(target, type, pointerId, screenX, screenY) {
  const event = Object.assign(new Event(type, { cancelable: true }), { pointerId, screenX, screenY })
  target.dispatchEvent(event)
  return event
}

function setup(disabled = false) {
  const onResize = vi.fn()
  const getSize = vi.fn(() => ({ w: 600, h: 720 }))
  return { ...useWindowResize({ disabled, getSize, onResize }), getSize, onResize }
}

beforeEach(() => {
  doc = new EventTarget()
  win = new EventTarget()
  handle = Object.assign(new EventTarget(), {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
  })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.unstubAllGlobals()
})

describe('shared renderer window resize', () => {
  it('ignores other pointers while retaining incremental deltas for the owner', () => {
    const { startResize, onResize } = setup()
    expect(startResize(press(11), 'nw')).toBe(true)
    expect(handle.setPointerCapture).toHaveBeenCalledExactlyOnceWith(11)
    expect(startResize(press(22), 'se')).toBe(false)
    expect(dispatch(doc, 'pointermove', 22, 500, 570).defaultPrevented).toBe(false)
    dispatch(doc, 'pointerup', 22)
    dispatch(doc, 'pointercancel', 22)
    expect(onResize).not.toHaveBeenCalled()

    expect(dispatch(doc, 'pointermove', 11, 180, 270).defaultPrevented).toBe(true)
    dispatch(doc, 'pointermove', 11, 175, 260)
    expect(onResize.mock.calls.map(([next]) => [next.w, next.h, next.dx, next.dy]))
      .toEqual([[620, 750, -20, -30], [625, 760, -5, -10]])

    dispatch(doc, 'pointerup', 11)
    dispatch(doc, 'pointermove', 11, 166, 250)
    expect(onResize).toHaveBeenCalledTimes(2)
    expect(handle.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(11)
  })

  it.each(['pointercancel', 'blur', 'lostpointercapture', 'stop', 'unmount'])('removes active listeners on %s', termination => {
    const { startResize, stopResize, onResize } = setup()
    expect(startResize(press(11), 'se')).toBe(true)
    if (termination === 'blur') win.dispatchEvent(new Event('blur'))
    else if (termination === 'lostpointercapture') dispatch(handle, termination, 11)
    else if (termination === 'stop') stopResize()
    else if (termination === 'unmount') cleanups.pop()()
    else dispatch(doc, termination, 11)

    dispatch(doc, 'pointermove', 11, 260, 390)
    expect(onResize).not.toHaveBeenCalled()
    expect(handle.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(11)
    if (termination !== 'unmount') {
      expect(startResize(press(22), 'se')).toBe(true)
      stopResize()
    }
  })

  it('does no work until an enabled handle receives a primary press', () => {
    const listen = vi.spyOn(doc, 'addEventListener')
    const disabled = setup(true)
    const enabled = setup()
    expect(disabled.startResize(press(11), 'se')).toBe(false)
    expect(enabled.startResize(press(11, 2), 'se')).toBe(false)
    expect(disabled.getSize).not.toHaveBeenCalled()
    expect(enabled.getSize).not.toHaveBeenCalled()
    expect(listen).not.toHaveBeenCalled()
  })
})
