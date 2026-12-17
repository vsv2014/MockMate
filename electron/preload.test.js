import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const preload = new vm.Script(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'))

function bridge(invoke = async () => null) {
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn(invoke) })
  const contextBridge = { exposeInMainWorld: vi.fn() }
  preload.runInNewContext({
    require(name) {
      expect(name).toBe('electron')
      return { contextBridge, ipcRenderer }
    },
    process: { platform: 'win32' },
  })
  const [[name, api]] = contextBridge.exposeInMainWorld.mock.calls
  expect(name).toBe('electronAPI')
  return { api, ipcRenderer }
}

describe('sandboxed preload subscriptions', () => {
  it('routes explicit local recording actions through the narrow recordings IPC bridge', async () => {
    const { api, ipcRenderer } = bridge(async (_channel, payload) => ({ ok: true, value: payload }))
    const request = { op: 'list', scope: 'guest' }
    await expect(api.recordings.request(request)).resolves.toEqual({ ok: true, value: request })
    expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('recordings', request)
  })

  it.each([
    ['onScreenCaptured', 'screen-captured'],
    ['onMeetingDetected', 'meeting-detected'],
    ['onCodingDetected', 'coding-detected'],
    ['connectors.onSync', 'connector-sync'],
    ['recordings.onExportProgress', 'recording-export-progress'],
    ['onPowerEvent', 'power-event'],
    ['onDisplayChanged', 'display-changed'],
    ['onOverlayCommand', 'overlay-command'],
  ])('delivers exactly one payload through %s', (method, channel) => {
    const { api, ipcRenderer } = bridge()
    const subscribe = method.split('.').reduce((value, key) => value[key], api)
    const callback = vi.fn()
    const unsubscribe = subscribe(callback)
    const payload = { sample: true }
    ipcRenderer.emit(channel, { privileged: true }, payload, 'extra')
    ipcRenderer.emit(channel, { privileged: true })
    unsubscribe()
    ipcRenderer.emit(channel, { privileged: true }, payload)
    expect(callback.mock.calls).toEqual([[payload], [undefined]])
  })

  it.each([
    ['onShortcutStealth', 'shortcut-stealth'],
    ['onBlurCollapse', 'blur-collapse'],
    ['onShortcutClickThroughOff', 'shortcut-clickthrough-off'],
  ])('delivers zero arguments through %s', (method, channel) => {
    const { api, ipcRenderer } = bridge()
    const callback = vi.fn()
    const unsubscribe = api[method](callback)
    ipcRenderer.emit(channel, { privileged: true }, 'extra')
    unsubscribe()
    ipcRenderer.emit(channel, { privileged: true })
    expect(callback.mock.calls).toEqual([[]])
  })

  it('removes only the registration associated with each unsubscribe', () => {
    const { api, ipcRenderer } = bridge()
    const callback = vi.fn()
    const unsubscribeFirst = api.onScreenCaptured(callback)
    const unsubscribeSecond = api.onScreenCaptured(callback)
    const [first, second] = ipcRenderer.listeners('screen-captured')
    expect(first).not.toBe(second)

    unsubscribeFirst()
    unsubscribeFirst()
    expect(ipcRenderer.listeners('screen-captured')).toEqual([second])
    ipcRenderer.emit('screen-captured', {}, 'still subscribed')
    expect(callback.mock.calls).toEqual([['still subscribed']])
    unsubscribeSecond()
    expect(ipcRenderer.listeners('screen-captured')).toEqual([])
  })

  it('subscribes live before requesting updater replay and keeps the live status over an older replay', async () => {
    const { promise, resolve } = Promise.withResolvers()
    const { api, ipcRenderer } = bridge(() => {
      ipcRenderer.emit('update-status', {}, 'live during request', 'extra')
      return promise
    })
    const callback = vi.fn()
    const unsubscribe = api.onUpdateStatus(callback)
    expect(ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('get-update-status')
    expect(callback.mock.calls).toEqual([['live during request']])

    resolve('pending replay')
    await promise
    unsubscribe()
    ipcRenderer.emit('update-status', {}, 'removed live registration')
    expect(callback.mock.calls).toEqual([['live during request']])
  })

  it('replays the initial status when no live update has arrived', async () => {
    const status = { state: 'ready', version: '9.0.0' }
    const replay = Promise.resolve(status)
    const { api } = bridge(() => replay)
    const callback = vi.fn()
    const unsubscribe = api.onUpdateStatus(callback)
    await replay
    expect(callback).toHaveBeenCalledExactlyOnceWith(status)
    unsubscribe()
  })

  it('discards a replay that resolves after its subscription is removed', async () => {
    const { promise, resolve } = Promise.withResolvers()
    const { api, ipcRenderer } = bridge(() => promise)
    const callback = vi.fn()
    const unsubscribe = api.onUpdateStatus(callback)
    unsubscribe()
    ipcRenderer.emit('update-status', {}, { state: 'current' })
    resolve({ state: 'ready' })
    await promise
    expect(callback).not.toHaveBeenCalled()
  })

  it.each([null, false, ''])('ignores a falsy updater replay (%j)', async value => {
    const replay = Promise.resolve(value)
    const { api } = bridge(() => replay)
    const callback = vi.fn()
    api.onUpdateStatus(callback)
    await replay
    expect(callback).not.toHaveBeenCalled()
  })

  it('swallows an asynchronous updater replay failure without removing the live listener', async () => {
    const { promise, reject } = Promise.withResolvers()
    const { api, ipcRenderer } = bridge(() => promise)
    const callback = vi.fn()
    const unsubscribe = api.onUpdateStatus(callback)
    reject(new Error('replay unavailable'))
    await promise.catch(() => {})
    expect(callback).not.toHaveBeenCalled()
    ipcRenderer.emit('update-status', {}, 'live status')
    expect(callback.mock.calls).toEqual([['live status']])
    unsubscribe()
  })

  it('propagates a synchronous updater query failure and removes its listener', () => {
    const failure = new Error('updater IPC unavailable')
    const { api, ipcRenderer } = bridge(() => { throw failure })
    expect(() => api.onUpdateStatus(vi.fn())).toThrow(failure)
    expect(ipcRenderer.listenerCount('update-status')).toBe(0)
  })
})
