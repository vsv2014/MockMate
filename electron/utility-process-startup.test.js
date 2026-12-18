import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const main = fs.readFileSync(path.join(root, 'electron', 'main.cjs'), 'utf8')
const localServer = fs.readFileSync(path.join(root, 'server.js'), 'utf8')
const accountServer = fs.readFileSync(path.join(root, 'backend', 'server.js'), 'utf8')
const require = createRequire(import.meta.url)
const { attachRequiredServiceLifecycle, waitForOptionalServiceReady } = require('./service-lifecycle.cjs')

function fakeService() {
  const child = new EventEmitter()
  child.killCount = 0
  child.kill = () => {
    child.killCount += 1
    child._mockMateIntentionalStop = true
  }
  return child
}

function applyKeysHarness({ ensurePortFree = vi.fn(async () => {}), stopServiceAndWait = vi.fn(async () => ({ type: 'exited' })) } = {}) {
  const child = fakeService()
  const dependencies = {
    path, isProd: false, quitDrainStarted: false, setupWindow: null,
    isTrustedAppSender: () => true,
    diagnostics: null, DEV_URL: 'http://localhost:5174', PROD_URL: 'http://localhost:3002',
    attachRequiredServiceLifecycle, ensurePortFree, stopServiceAndWait,
    makeOwnedLoopbackProbe: () => () => false,
    fork: vi.fn(() => child), diag: vi.fn(), loadEnv: vi.fn(),
    app: { getAppPath: () => root, quit: vi.fn() }, dialog: { showErrorBox: vi.fn() },
    mainWindow: { isDestroyed: () => false, loadURL: vi.fn(), webContents: { reload: vi.fn() } },
  }
  const serviceSource = main.slice(main.indexOf('function startLocalService('), main.indexOf('// Persistent per-install JWT secret'))
  const applyKeysSource = main.slice(main.indexOf('// Apply freshly-saved keys'), main.indexOf('// Kept for compatibility; no longer used by the setup flow.'))
  const compile = new Function(...Object.keys(dependencies), `
    let apiServer = {}, handler
    const ipcMain = { handle(_name, next) { handler = next } }
    ${serviceSource}
    ${applyKeysSource}
    return { apply: handler, beginShutdown() { quitDrainStarted = true } }
  `)
  return { ...dependencies, child, ...compile(...Object.values(dependencies)) }
}

describe('packaged desktop service startup', () => {
  it('uses Electron utility processes instead of respawning MockMate.exe', () => {
    expect(main).toContain('utilityProcess.fork(modulePath')
    expect(main).toContain("'MockMate Local UI and AI'")
    expect(main).toContain("'MockMate Local Account Service'")
    expect(main).toContain("typeof utilityProcess?.fork !== 'function'")
  })

  it('supports utility-process readiness messages in both local services', () => {
    expect(localServer).toContain('process.parentPort?.postMessage(message)')
    expect(accountServer).toContain('process.parentPort?.postMessage(message)')
  })

  it('never leaves a blank single instance waiting forever for the UI service', () => {
    expect(main).toContain('did not become ready within 45 seconds')
    expect(main).toContain("makeOwnedLoopbackProbe(service, { port: 3002, service: 'mockmate-local-ui' })")
    expect(main).toContain("makeOwnedLoopbackProbe(service, { port, service: 'mockmate-backend' })")
    expect(main).toContain('attachRequiredServiceLifecycle(service')
    expect(main).toContain("dialog.showErrorBox('MockMate could not start'")
    expect(main).toContain("dialog.showErrorBox('MockMate could not load'")
    expect(main).toContain("app.quit()")
  })

  it('treats an unexpected post-ready service exit as fatal', () => {
    const child = fakeService()
    const events = []
    attachRequiredServiceLifecycle(child, {
      timeoutMs: 1000,
      timeoutMessage: 'timeout',
      exitBeforeReadyMessage: () => 'before ready',
      exitAfterReadyMessage: code => `after ready ${code}`,
      serverErrorMessage: message => message.message,
      onReady: () => events.push('ready'),
      onFatal: error => events.push(error.message),
    })

    child.emit('message', { type: 'ready' })
    child.emit('exit', 9)
    expect(events).toEqual(['ready', 'after ready 9'])
  })

  it('ignores an intentional service exit during restart or app shutdown', () => {
    const child = fakeService()
    const events = []
    attachRequiredServiceLifecycle(child, {
      timeoutMs: 1000,
      timeoutMessage: 'timeout',
      exitBeforeReadyMessage: () => 'before ready',
      exitAfterReadyMessage: () => 'after ready',
      serverErrorMessage: message => message.message,
      onReady: () => events.push('ready'),
      onFatal: error => events.push(error.message),
    })

    child.emit('message', { type: 'ready' })
    child.kill()
    child.emit('exit', 0)
    expect(events).toEqual(['ready'])
  })

  it('kills an optional backend that times out before readiness', async () => {
    vi.useFakeTimers()
    try {
      const child = fakeService()
      const waiting = waitForOptionalServiceReady(child, {
        timeoutMs: 10_000,
        timeoutMessage: 'backend timeout',
        serverErrorMessage: message => message.message,
      })
      const assertion = expect(waiting).rejects.toThrow('backend timeout')
      await vi.advanceTimersByTimeAsync(10_000)
      await assertion
      expect(child.killCount).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('acknowledges changed keys only after the replacement responds, keeping the renderer mounted', async () => {
    const h = applyKeysHarness()
    let acknowledged = false
    const pending = h.apply().then(result => { acknowledged = true; return result })
    await new Promise(setImmediate)
    expect(h.fork).toHaveBeenCalledOnce()
    const acknowledgedTooEarly = acknowledged
    h.child.emit('message', { type: 'ready' })

    await expect(pending).resolves.toEqual({ ok: true })
    expect(acknowledgedTooEarly).toBe(false)
    expect(h.mainWindow.loadURL).not.toHaveBeenCalled()
    expect(h.mainWindow.webContents.reload).not.toHaveBeenCalled()
  })

  it('returns a recoverable start error to the key form if the replacement cannot bind', async () => {
    const ensurePortFree = vi.fn(async () => {}).mockRejectedValueOnce(
      Object.assign(new Error('API port is occupied'), { code: 'EADDRINUSE' }),
    )
    const h = applyKeysHarness({ ensurePortFree })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await h.apply()
      await new Promise(setImmediate)
      expect(result).toEqual({ ok: false, error: 'API port is occupied' })
      expect(h.fork).not.toHaveBeenCalled()
      expect(h.app.quit).not.toHaveBeenCalled()

      const retried = h.apply()
      await new Promise(setImmediate)
      expect(h.fork).toHaveBeenCalledOnce()
      h.child.emit('message', { type: 'ready' })
      await expect(retried).resolves.toEqual({ ok: true })
    } finally { errorLog.mockRestore() }
  })

  it('settles without spawning a replacement when shutdown begins during its port check', async () => {
    const probing = Promise.withResolvers()
    const h = applyKeysHarness({ ensurePortFree: vi.fn(() => probing.promise) })
    const pending = h.apply()
    await new Promise(setImmediate)
    expect(h.ensurePortFree).toHaveBeenCalledOnce()
    h.beginShutdown()
    probing.resolve()

    await expect(pending).resolves.toEqual({ ok: false, error: 'MockMate is closing.' })
    expect(h.fork).not.toHaveBeenCalled()
  })

  it('does not probe or spawn a replacement while the previous service may still own the port', async () => {
    const h = applyKeysHarness({ stopServiceAndWait: vi.fn(async () => ({ type: 'timeout' })) })

    await expect(h.apply()).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/did not stop cleanly/) })
    expect(h.ensurePortFree).not.toHaveBeenCalled()
    expect(h.fork).not.toHaveBeenCalled()
    expect(h.app.quit).not.toHaveBeenCalled()
  })
})
