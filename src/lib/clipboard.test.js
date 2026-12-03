import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { copyText, downloadTextFile } from './clipboard.js'

describe('copyText', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn(async () => {}) },
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('uses clipboard.writeText when available', async () => {
    const ok = await copyText('hello')
    expect(ok).toBe(true)
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('hello')
  })

  it('returns false for empty text', async () => {
    expect(await copyText('')).toBe(false)
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
  })
})

describe('downloadTextFile', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('downloads the supplied contents and releases the object URL after the click', async () => {
    vi.useFakeTimers()
    const anchor = { click: vi.fn(), remove: vi.fn() }
    const appendChild = vi.fn()
    const createElement = vi.fn(() => anchor)
    vi.stubGlobal('document', { body: { appendChild }, createElement })
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fixture')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    downloadTextFile('fixture.json', '{"id":1}', 'application/json')

    const [[blob]] = createUrl.mock.calls
    expect(await blob.text()).toBe('{"id":1}')
    expect(blob.type).toBe('application/json')
    expect(createElement).toHaveBeenCalledExactlyOnceWith('a')
    expect(appendChild).toHaveBeenCalledExactlyOnceWith(anchor)
    expect(anchor).toMatchObject({ href: 'blob:fixture', download: 'fixture.json', rel: 'noopener' })
    expect(anchor.click).toHaveBeenCalledBefore(anchor.remove)
    expect(revokeUrl).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:fixture')
  })
})
