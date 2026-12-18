import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const mainSource = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
const bootstrapSource = readFileSync(new URL('./bootstrap.cjs', import.meta.url), 'utf8')
const helperStart = mainSource.indexOf('function isTrustedAppSender(')
const helperEnd = mainSource.indexOf('\nfunction activeDisplayWorkArea', helperStart)
if (helperStart < 0 || helperEnd < 0) throw new Error('trusted IPC sender helper not found')
const helperSource = mainSource.slice(helperStart, helperEnd)

function senderHarness({
  appPath = process.platform === 'win32' ? 'C:\\Mock Mate#1\\setup & test' : '/tmp/Mock Mate#1/setup & test',
  pathImpl = path,
  fileUrl = pathToFileURL,
} = {}) {
  // Use the production URL construction instead of a POSIX-only fixture. This
  // is what made the setup cases fail on Windows CI.
  const setupUrl = fileUrl(pathImpl.join(appPath, 'setup.html')).href
  const wrongSetupUrl = fileUrl(pathImpl.join(appPath, 'other.html')).href
  const trustedFrame = { url: 'http://localhost:5174/' }
  const trustedContents = { mainFrame: trustedFrame, isDestroyed: () => false }
  const trustedWindow = { webContents: trustedContents, isDestroyed: () => false }
  const setupFrame = { url: setupUrl }
  const setupContents = { mainFrame: setupFrame, isDestroyed: () => false }
  const setupWindow = { webContents: setupContents, isDestroyed: () => false }
  const scope = {
    mainWindow: trustedWindow,
    setupWindow,
    isProd: false,
    DEV_URL: 'http://localhost:5174',
    PROD_URL: 'http://localhost:3002',
    app: { getAppPath: () => appPath },
    path: pathImpl,
    pathToFileURL: fileUrl,
    URL,
  }
  vm.runInNewContext(`${helperSource}\nglobalThis.guard = isTrustedAppSender`, scope)
  const trustedEvent = { sender: trustedContents, senderFrame: trustedFrame }
  const setupEvent = { sender: setupContents, senderFrame: setupFrame }
  return {
    guard: scope.guard,
    trustedEvent,
    setupEvent,
    trustedFrame,
    trustedContents,
    trustedWindow,
    setupFrame,
    setupContents,
    setupWindow,
    setupUrl,
    untrustedEvent: { sender: {}, senderFrame: {} },
    subframeEvent: { sender: trustedContents, senderFrame: { ...trustedFrame } },
    wrongOriginEvent: { sender: trustedContents, senderFrame: { ...trustedFrame, url: 'http://localhost:5175/' } },
    foreignSetupEvent: { sender: setupContents, senderFrame: { ...setupFrame, url: 'https://example.test/setup.html' } },
    wrongSetupEvent: { sender: setupContents, senderFrame: { ...setupFrame, url: wrongSetupUrl } },
  }
}

function windowsSenderHarness() {
  // pathToFileURL uses the host platform. On POSIX, convert a win32 path to the
  // equivalent absolute URL path so the same production guard can be exercised
  // with drive letters, spaces, # and & without weakening its exact comparison.
  const windowsFileUrl = value => pathToFileURL(
    path.sep === '\\' ? value : `/${String(value).replaceAll('\\', '/')}`,
  )
  return senderHarness({
    appPath: 'C:\\Mock Mate#1\\setup & test',
    pathImpl: path.win32,
    fileUrl: windowsFileUrl,
  })
}

function bootstrapIpcHarness() {
  const handlers = new Map()
  const listeners = new Map()
  const ipcMain = {
    handle: (name, handler) => handlers.set(name, handler),
    on: (name, handler) => listeners.set(name, handler),
  }
  const scope = {
    ipcMain,
    BrowserWindow: {
      fromWebContents: () => null,
      getFocusedWindow: () => null,
    },
    process: { platform: 'linux' },
    console,
    module: { exports: {} },
    externalNavigationAllowed: () => true,
  }
  // Before the guard exists, evaluate the current wrapper too so the regression
  // demonstrates the unguarded side effect rather than only a missing symbol.
  const guardedStart = bootstrapSource.indexOf('let trustedSenderGuard')
  const start = guardedStart >= 0 ? guardedStart : bootstrapSource.indexOf('const ENV_KEYS')
  const end = bootstrapSource.indexOf('// Every new Win/macOS window', start)
  if (start < 0 || end < 0) throw new Error('bootstrap IPC wrapper not found')
  vm.runInNewContext(bootstrapSource.slice(start, end), scope)
  return { ipcMain, handlers, listeners, scope }
}

function loadHandler(channel, nextMarker, context) {
  const start = mainSource.indexOf(`ipcMain.handle('${channel}'`)
  const end = mainSource.indexOf(nextMarker, start)
  if (start < 0 || end < 0) throw new Error(`missing IPC source: ${channel}`)
  const handlers = new Map()
  vm.runInNewContext(mainSource.slice(start, end), {
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    ...context,
  })
  return handlers.get(channel)
}

describe('privileged desktop IPC sender boundaries', () => {
  it('accepts only the owning main frame or exact setup surface', () => {
    const h = senderHarness()
    expect(h.guard(h.trustedEvent)).toBe(true)
    expect(h.guard(h.setupEvent, { allowSetup: true })).toBe(true)
    expect(h.guard(h.setupEvent)).toBe(false)
    expect(h.guard(h.untrustedEvent)).toBe(false)
    expect(h.guard(h.subframeEvent)).toBe(false)
    expect(h.guard(h.wrongOriginEvent)).toBe(false)
    expect(h.guard(h.wrongSetupEvent, { allowSetup: true })).toBe(false)
  })

  it('uses production-equivalent setup URLs for host and Windows paths', () => {
    for (const h of [senderHarness(), windowsSenderHarness()]) {
      expect(h.setupUrl).toContain('%20')
      expect(h.setupUrl).toContain('%23')
      expect(h.setupUrl).not.toContain(' ')
      expect(h.guard(h.setupEvent, { allowSetup: true })).toBe(true)
      expect(h.guard(h.wrongSetupEvent, { allowSetup: true })).toBe(false)
      expect(h.guard(h.foreignSetupEvent, { allowSetup: true })).toBe(false)
    }
    expect(windowsSenderHarness().setupUrl).toMatch(/^file:\/\/\/C:\/Mock%20Mate%231\//)
  })

  it('rejects destroyed windows, contents and frames without weakening trust', () => {
    const h = senderHarness()
    h.trustedWindow.isDestroyed = () => true
    expect(h.guard(h.trustedEvent)).toBe(false)
    h.trustedWindow.isDestroyed = () => false
    h.trustedContents.isDestroyed = () => true
    expect(h.guard(h.trustedEvent)).toBe(false)
    h.trustedContents.isDestroyed = () => false
    h.trustedFrame.isDestroyed = () => true
    expect(h.guard(h.trustedEvent)).toBe(false)
    delete h.trustedFrame.isDestroyed
    h.setupWindow.isDestroyed = () => true
    expect(h.guard(h.setupEvent, { allowSetup: true })).toBe(false)
    h.setupWindow.isDestroyed = () => false
    h.setupFrame.isDestroyed = () => true
    expect(h.guard(h.setupEvent, { allowSetup: true })).toBe(false)
  })

  it('does not let an untrusted renderer relaunch the app', () => {
    const h = senderHarness()
    const app = { relaunch: vi.fn(), exit: vi.fn() }
    const handler = loadHandler('relaunch-app', '// Open a billing URL', {
      app,
      isTrustedAppSender: h.guard,
    })

    const result = handler(h.untrustedEvent)
    expect(app.relaunch).not.toHaveBeenCalled()
    expect(app.exit).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, code: 'untrusted_sender' })

    handler(h.trustedEvent)
    handler(h.setupEvent)
    expect(app.relaunch).toHaveBeenCalledTimes(2)
    expect(app.exit).toHaveBeenCalledTimes(2)
  })

  it('rejects untrusted provider-key writes but preserves setup-window access', async () => {
    const h = senderHarness()
    const writeUserEnvText = vi.fn(() => ({ encrypted: true }))
    const handler = loadHandler('write-env', "ipcMain.handle('remove-provider-key'", {
      isTrustedAppSender: h.guard,
      parseEnvText: text => Object.fromEntries(String(text || '').split(/\r?\n/).filter(Boolean).map(line => {
        const index = line.indexOf('=')
        return [line.slice(0, index), line.slice(index + 1)]
      })),
      readUserEnvText: () => '',
      writeUserEnvText,
      process: { env: {} },
    })

    const result = await handler(h.untrustedEvent, 'OPENAI_API_KEY=secret\n')
    expect(writeUserEnvText).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, code: 'untrusted_sender' })

    expect(await handler(h.setupEvent, 'OPENAI_API_KEY=secret\n')).toEqual({ ok: true, encrypted: true })
    expect(writeUserEnvText).toHaveBeenCalledOnce()
  })

  it('allows setup to apply saved keys without exposing the operation to other renderers', async () => {
    const h = senderHarness()
    const applySavedKeys = vi.fn(async () => ({ ok: true }))
    const handler = loadHandler('apply-keys', '// Kept for compatibility', {
      isTrustedAppSender: h.guard,
      keyApplyQueue: Promise.resolve(),
      applySavedKeys,
    })

    expect(await handler(h.untrustedEvent)).toEqual({ ok: false, code: 'untrusted_sender' })
    expect(applySavedKeys).not.toHaveBeenCalled()
    expect(await handler(h.setupEvent)).toEqual({ ok: true })
    expect(applySavedKeys).toHaveBeenCalledOnce()
  })

  it('guards every registered invoke handler at the bootstrap boundary', async () => {
    const h = senderHarness()
    const b = bootstrapIpcHarness()
    b.scope.setTrustedSenderGuard?.(h.guard)
    const install = vi.fn(() => ({ ok: true }))
    b.ipcMain.handle('install-update', install)

    expect(await b.handlers.get('install-update')(h.untrustedEvent)).toEqual({ ok: false, code: 'untrusted_sender' })
    expect(install).not.toHaveBeenCalled()
    expect(await b.handlers.get('install-update')(h.trustedEvent)).toEqual({ ok: true })
    expect(install).toHaveBeenCalledOnce()
  })

  it('keeps renderer-only operations away from setup and untrusted frames', async () => {
    const h = senderHarness()
    const b = bootstrapIpcHarness()
    b.scope.setTrustedSenderGuard?.(h.guard)
    for (const channel of [
      'install-update', 'download-update', 'get-update-status', 'check-updates-now',
      'recordings', 'session-store', 'auth-get-token', 'auth-set-token', 'auth-clear-token',
      'connector-request', 'connector-set-live', 'open-external', 'open-key-setup',
    ]) {
      const operation = vi.fn(() => ({ ok: true }))
      b.ipcMain.handle(channel, operation)
      expect(await b.handlers.get(channel)(h.untrustedEvent)).toEqual({ ok: false, code: 'untrusted_sender' })
      expect(await b.handlers.get(channel)(h.setupEvent)).toEqual({ ok: false, code: 'untrusted_sender' })
      expect(await b.handlers.get(channel)(h.trustedEvent)).toEqual({ ok: true })
      expect(operation).toHaveBeenCalledOnce()
    }
  })

  it('guards window-lifecycle listeners without exposing them to setup or untrusted frames', () => {
    const h = senderHarness()
    const b = bootstrapIpcHarness()
    b.scope.setTrustedSenderGuard?.(h.guard)
    for (const channel of ['hide-window', 'set-pin', 'set-window-mode', 'window-drag', 'window-resize', 'get-window-size']) {
      const operation = vi.fn(event => { event.returnValue = { ok: true } })
      b.ipcMain.on(channel, operation)
      for (const event of [h.untrustedEvent, h.setupEvent]) {
        const denied = { ...event }
        b.listeners.get(channel)(denied)
        expect(denied.returnValue).toBeNull()
      }
      const trusted = { ...h.trustedEvent }
      b.listeners.get(channel)(trusted)
      expect(trusted.returnValue).toEqual({ ok: true })
      expect(operation).toHaveBeenCalledOnce()
    }
  })

  it('guards synchronous listeners and preserves the exact setup key surface', async () => {
    const h = senderHarness()
    const b = bootstrapIpcHarness()
    b.scope.setTrustedSenderGuard?.(h.guard)
    const readPath = vi.fn(event => { event.returnValue = '/private/user-data' })
    b.ipcMain.on('get-userdata-path', readPath)
    const untrusted = { ...h.untrustedEvent }
    b.listeners.get('get-userdata-path')(untrusted)
    expect(readPath).not.toHaveBeenCalled()
    expect(untrusted.returnValue).toBeNull()

    b.ipcMain.handle('write-env', (_event, content) => ({ ok: true, content }))
    expect(await b.handlers.get('write-env')(h.untrustedEvent, 'OPENAI_API_KEY=secret')).toEqual({ ok: false, code: 'untrusted_sender' })
    expect(await b.handlers.get('write-env')(h.setupEvent, 'OPENAI_API_KEY=secret\nNOT_ALLOWED=value')).toEqual({
      ok: true,
      content: 'OPENAI_API_KEY=secret\n',
    })
  })
})
