import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiveSetup from './LiveSetup.jsx'
import { apiFetch } from '../lib/apiClient'

const hooks = vi.hoisted(() => ({ slots: [], index: 0, pending: [], buttons: new Map(), checkboxes: [] }))
vi.mock('react', async importOriginal => {
  const react = await importOriginal()
  return { ...react,
    useState(initial) {
      const index = hooks.index++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial
      return [hooks.slots[index], value => {
        hooks.slots[index] = typeof value === 'function' ? value(hooks.slots[index]) : value
      }]
    },
    useEffect(fn, deps) {
      const index = hooks.index++
      const last = hooks.slots[index]
      if (!last || !deps || deps.some((dep, i) => !Object.is(dep, last.deps[i]))) {
        hooks.pending.push(() => {
          last?.dispose?.()
          hooks.slots[index] = { deps, dispose: fn() }
        })
      }
    },
  }
})
vi.mock('react/jsx-dev-runtime', async importOriginal => {
  const runtime = await importOriginal()
  return { ...runtime, jsxDEV(type, props, ...rest) {
    if (type === 'button' && typeof props.children === 'string') hooks.buttons.set(props.children, props)
    if (type === 'input' && props.type === 'checkbox') hooks.checkboxes.push(props)
    return runtime.jsxDEV(type, props, ...rest)
  } }
})
vi.mock('../components/OverlayPanel.jsx', () => ({ OverlayPanel: ({ children }) => children }))
vi.mock('../components/CustomPromptStudio', () => ({ default: () => null }))
vi.mock('../lib/apiClient', () => ({ apiFetch: vi.fn() }))
vi.mock('../lib/productIntelligence', () => ({ trackProductEvent: vi.fn() }))
vi.mock('../pdf', () => ({ extractPdfText: vi.fn() }))

function render(props = {}) {
  hooks.index = 0
  hooks.buttons.clear()
  hooks.checkboxes = []
  const html = renderToStaticMarkup(<LiveSetup {...props} />)
  for (const effect of hooks.pending.splice(0)) effect()
  return html
}

const flush = () => new Promise(resolve => setImmediate(resolve))
const providerResponse = (deepgram = false, providers = []) => ({ ok: true, json: async () => ({
  providers, deepgram,
}) })

describe('Live setup readiness', () => {
  beforeEach(() => {
    hooks.slots = []
    vi.mocked(apiFetch).mockReset()
    vi.stubGlobal('window', { electronAPI: { platform: 'win32', getAudioSources: vi.fn(async () => []) } })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('distinguishes checking, a failed service response and confirmed missing configuration after Retry', async () => {
    const waiting = Promise.withResolvers()
    vi.mocked(apiFetch).mockImplementation(path => path === '/api/providers' ? waiting.promise : Promise.resolve({ ok: false }))
    expect(render()).toContain('Checking AI and voice readiness')
    expect(render()).not.toContain('Add Voice (Deepgram) in Settings')
    expect(render()).not.toContain('Voice missing')
    waiting.resolve({ ok: false, status: 503 })
    await flush()
    const failed = render()
    expect(failed).toContain('Could not check AI and voice readiness')
    expect(failed).not.toContain('Add Voice (Deepgram) in Settings')
    expect(failed).not.toContain('Voice missing')

    vi.mocked(apiFetch).mockImplementation(path => Promise.resolve(path === '/api/providers' ? providerResponse() : { ok: false }))
    hooks.buttons.get('Retry readiness check').onClick()
    expect(render()).toContain('Checking AI and voice readiness')
    await flush()
    expect(render()).toContain('Add Voice (Deepgram) in Settings')
    expect(apiFetch.mock.calls.filter(([path]) => path === '/api/providers')).toHaveLength(2)
  })

  it('does not offer a no-op audio choice while discovery is pending or failed', async () => {
    const waiting = Promise.withResolvers()
    const getAudioSources = window.electronAPI.getAudioSources
    getAudioSources.mockReturnValueOnce(waiting.promise).mockResolvedValueOnce([{ id: 'screen:1:0', name: 'Monitor 1' }])
    vi.mocked(apiFetch).mockResolvedValue(providerResponse())
    const pending = render()
    expect(pending).toContain('Checking for system audio')
    expect(pending).not.toContain('Use System Audio')
    waiting.reject(new Error('synthetic IPC failure'))
    await flush()
    const failed = render()
    expect(failed).toContain('Could not check for system audio')
    expect(failed).not.toContain('Use System Audio')

    hooks.buttons.get('Retry system audio check').onClick()
    render()
    await flush()
    expect(render()).toContain('Use System Audio')
    hooks.buttons.get('Use System Audio').onClick()
    expect(render()).toContain('Use microphone instead')
  })

  it('places the Start action outside the scroll pane and still requires Linux acknowledgement', async () => {
    window.electronAPI.platform = 'linux'
    vi.mocked(apiFetch).mockResolvedValue(providerResponse(true, [{ id: 'openai' }]))
    const onStart = vi.fn()
    render({ onStart })
    await flush()
    const before = render({ onStart })
    expect(before).toMatch(/<\/div><\/div><footer\b[^>]*aria-label="Start Live"/)
    expect(hooks.buttons.get('Start Live →').disabled).toBe(true)
    expect(window.electronAPI.getAudioSources).not.toHaveBeenCalled()
    hooks.checkboxes[0].onChange({ target: { checked: true } })
    render({ onStart })
    expect(hooks.buttons.get('Start Live →').disabled).toBe(false)
    hooks.buttons.get('Start Live →').onClick()
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'microphone' }))
  })
})
