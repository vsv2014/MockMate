import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startWindowDrag } from './windowDrag.js'

let doc
let win
let windowDrag

function press(screenX = 100, screenY = 100) {
  return { button: 0, screenX, screenY, preventDefault: vi.fn() }
}

function move(screenX, screenY, buttons = 1) {
  doc.dispatchEvent(Object.assign(new Event('mousemove'), { screenX, screenY, buttons }))
}

beforeEach(() => {
  doc = new EventTarget()
  win = new EventTarget()
  windowDrag = vi.fn()
  win.electronAPI = { isElectron: true, windowDrag }
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
})

afterEach(() => {
  doc.dispatchEvent(new Event('mouseup'))
  vi.unstubAllGlobals()
})

describe('desktop window drag', () => {
  it('ends the drag on blur even when the outside mouseup never reaches the document', () => {
    startWindowDrag(press())
    move(105, 102)
    win.dispatchEvent(new Event('blur'))
    move(120, 110)

    expect(windowDrag.mock.calls).toEqual([[5, 2]])
  })

  it('ends the drag if mouse movement resumes without the primary button', () => {
    startWindowDrag(press())
    move(118, 109, 0)
    move(125, 120)

    expect(windowDrag).not.toHaveBeenCalled()
  })

  it('replaces an earlier drag instead of moving the window twice', () => {
    startWindowDrag(press())
    startWindowDrag(press(110, 110))
    move(112, 113)

    expect(windowDrag.mock.calls).toEqual([[2, 3]])
  })

  it('supports badge click suppression without preventing the button from receiving focus', () => {
    const pointer = press()
    const onMove = vi.fn()
    const onEnd = vi.fn()
    startWindowDrag(pointer, { preventDefault: false, onMove, onEnd })
    move(109, 102)
    doc.dispatchEvent(new Event('mouseup'))
    win.dispatchEvent(new Event('blur'))
    move(125, 120)

    expect(pointer.preventDefault).not.toHaveBeenCalled()
    expect(onMove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ screenX: 109, screenY: 102 }))
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(windowDrag.mock.calls).toEqual([[9, 2]])
  })
})
