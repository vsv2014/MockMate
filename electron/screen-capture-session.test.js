import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import credentialStorage from './credential-storage.cjs'
import connectorOwnerModule from './connector-owner.cjs'

const { credentialEncryptionAvailable, requireCredentialEncryption } = credentialStorage
const { createConnectorOwnerResolver } = connectorOwnerModule

const main = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')
const localSecret = 'synthetic-test-secret'
const signedToken = (sub, tv = 0, secret = localSecret) => jwt.sign({ sub, tv }, secret)

// Use the actual capture and IPC handlers with a synthetic display and no native or network I/O.
function harness(platform = 'win32') {
  const send = vi.fn()
  const frame = { url: 'http://localhost:5174/' }
  const webContents = { send, mainFrame: frame, isDestroyed: () => false }
  const window = {
    webContents, isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, getBounds: () => ({}),
  }
  const event = { sender: webContents, senderFrame: frame }
  const image = {
    resize: () => image,
    getSize: () => ({ width: 1440, height: 810 }),
    toJPEG: () => Buffer.from('synthetic screenshot'),
  }
  const sources = [{ id: 'screen:1:0', display_id: '1', name: 'Synthetic screen', thumbnail: image }]
  const getSources = vi.fn().mockResolvedValue(sources)
  const handlers = new Map()
  let storedToken = Buffer.from(signedToken('first-account'))
  const scope = {
    mainWindow: window,
    lastWindowMode: 'overlay',
    DEV_URL: 'http://localhost:5174',
    PROD_URL: 'http://localhost:3002',
    isProd: false,
    quitDrainStarted: false,
    process: { platform },
    screen: { getDisplayMatching: () => ({ id: 1 }), getPrimaryDisplay: () => ({ id: 1 }) },
    desktopCapturer: { getSources },
    Notification: { isSupported: () => false },
    registerGlobalShortcut: vi.fn(() => true),
    globalShortcut: { unregister: vi.fn() },
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    diag: vi.fn(), suppressBlurHide: vi.fn(), lastChosenDisplayId: null,
    URL, console, Buffer, jwt, crypto,
    process: { platform, pid: 1234 },
    recordingAuthRevision: 0,
    currentRecordingScope: 'first-account',
    recordingAuthTransition: null,
    recordingAuthMutation: Promise.resolve(),
    recordingController: null,
    recordingPlaybackCapabilities: new Map(),
    serializeRecordingAuthMutation: operation => Promise.resolve().then(operation),
    activeRecordingScopes: () => new Set([scope.currentRecordingScope].filter(Boolean)),
    drainRecordingScopesForAuthChange: async scopes => new Set(scopes),
    revokeRecordingCapabilities: vi.fn(),
    validIdentity: identity => Boolean(identity && /^[a-zA-Z0-9._-]{1,160}$/.test(identity.scope)),
    verifyLocallySignedRecordingToken: token => {
      try { const decoded = jwt.verify(token, localSecret, { algorithms: ['HS256'] }); return { scope: decoded.sub, kind: 'local' } }
      catch { return null }
    },
    readAuthTokenSnapshot: () => ({ token: storedToken == null ? null : Buffer.from(storedToken).toString('utf8') }),
    getRecordingAuthorizer: () => ({
      resolveToken: async token => scope.verifyLocallySignedRecordingToken(token),
      resolveSnapshot: async snapshot => snapshot?.token == null
        ? { scope: 'guest', kind: 'guest' }
        : scope.verifyLocallySignedRecordingToken(snapshot.token),
      clearCache: vi.fn(),
    }),
    AUTH_TOKEN_FILE: () => '/mock/auth-token.bin',
    path: { dirname: () => '/mock' },
    credentialEncryptionAvailable,
    requireCredentialEncryption,
    safeStorage: {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'generic',
      encryptString: value => Buffer.from(value),
      decryptString: value => value.toString(),
    },
    getJwtSecret: () => localSecret,
    createConnectorOwnerResolver,
    API_BASE: 'https://accounts.invalid',
    fetch: vi.fn(),
    fs: {
      readFileSync: () => storedToken,
      mkdirSync: vi.fn(),
      openSync: vi.fn(() => 7),
      fsyncSync: vi.fn(),
      closeSync: vi.fn(),
      renameSync: vi.fn(),
      writeFileSync: (_, token) => { storedToken = Buffer.from(token) },
      rmSync: () => { storedToken = null },
    },
  }
  const sectionStart = main.includes('const SCREEN_CAPTURE_ACCELERATORS')
    ? main.indexOf('const SCREEN_CAPTURE_ACCELERATORS')
    : main.indexOf('async function captureScreen')
  const section = main.slice(sectionStart, main.indexOf('async function listScreenDisplays'))
  const ipc = main.split('\n').filter(line => /^ipcMain\.handle\('(capture-screen|screen-capture-session)'/.test(line)).join('\n')
  const authStart = main.includes('function readAuthToken(bytes =') ? main.indexOf('function readAuthToken(bytes =') : main.indexOf("ipcMain.handle('auth-get-token'")
  const auth = main.slice(authStart, main.indexOf('// Secure connected-account gateway'))
  const connectorRead = main.slice(main.indexOf('function readSessionToken()'), main.indexOf('function getConnectorGateway()'))
  const connectorOwner = main.slice(main.indexOf('const connectorOwner ='), main.indexOf('function connectorSender'))
  vm.runInNewContext(section + '\n' + ipc + '\n' + auth + '\n' + connectorRead + '\n' + connectorOwner
    + '\nglobalThis.connectorOwner = connectorOwner', scope)

  let captureIdentity
  const update = (state, context = event) => {
    const result = handlers.get('screen-capture-session')?.(context, state)
    if (result?.ok && state.action !== 'stop') {
      captureIdentity = { runId: state.runId, generation: state.generation }
    }
    return result
  }
  const start = (runId = 'run-first', generation = 1, context = event) => (
    update({ action: 'start', runId, generation }, context)
  )
  const invoke = (context = event, opts = captureIdentity) => handlers.get('capture-screen')(context, opts)
  return {
    scope, event, frame, window, send, getSources, sources, update, start, invoke,
    replaceToken: token => handlers.get('auth-set-token')(event, token),
    getToken: () => handlers.get('auth-get-token')(event),
    clearToken: () => handlers.get('auth-clear-token')(event),
  }
}

describe('explicit Live screen capture', () => {
  it('never falls back to plaintext for connector credentials', async () => {
    const h = harness()
    expect(h.scope.readSessionToken()).toBe(h.getToken())
    h.scope.safeStorage.isEncryptionAvailable = () => false
    expect(() => h.scope.readSessionToken()).toThrow(/encryption unavailable/)
    await expect(h.scope.connectorOwner()).rejects.toThrow(/session changed/)
  })

  it('reports credential removal failure if the native token remains readable', async () => {
    const h = harness()
    const before = h.getToken()
    h.scope.fs.rmSync = vi.fn(() => { throw Object.assign(new Error('Synthetic storage failure'), { code: 'EACCES' }) })

    await expect(h.clearToken()).resolves.toMatchObject({ ok: false })
    expect(h.getToken()).toBe(before)
  })

  it('gates both shortcut and IPC capture before a Live session begins', async () => {
    const h = harness()
    await h.scope.captureScreen()
    await h.invoke()
    expect(h.getSources).not.toHaveBeenCalled()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('accepts only the main app frame and publishes its authorized session marker', async () => {
    const h = harness()
    const subframe = { sender: h.event.sender, senderFrame: { url: h.frame.url } }
    expect(h.start('run-unused', 1, subframe)).toEqual({ ok: false })
    expect(h.start()).toEqual({ ok: true })
    await h.invoke(subframe)
    h.frame.url = 'http://localhost:5175/'
    expect(h.start('run-unused')).toEqual({ ok: false })
    await h.invoke()
    expect(h.getSources).not.toHaveBeenCalled()
    h.frame.url = 'http://localhost:5174/'
    expect(await h.invoke()).toEqual({ ok: true })
    expect(h.send).toHaveBeenCalledExactlyOnceWith('screen-captured', expect.objectContaining({
      runId: 'run-first', generation: 1, mime: 'image/jpeg', base64: expect.any(String),
    }))
  })

  it('rejects a destroyed sender frame before acquiring another capture', async () => {
    const h = harness()
    h.start()
    h.frame.isDestroyed = () => true
    expect(h.update({ action: 'invalidate', runId: 'run-first', generation: 2 })).toEqual({ ok: false })
    expect(await h.invoke()).toEqual({ ok: false })
    expect(h.getSources).not.toHaveBeenCalled()
  })

  it('rejects delayed button actions carrying an old run or dismissed generation', async () => {
    const h = harness()
    h.start()
    h.update({ action: 'invalidate', runId: 'run-first', generation: 2 })
    expect(await h.invoke(h.event, { runId: 'run-first', generation: 1 })).toEqual({
      ok: false, error: 'live_session_required',
    })
    h.start('run-next', 3)
    h.update({ action: 'stop', runId: 'run-first' })
    expect(await h.invoke(h.event, { runId: 'run-first', generation: 2 })).toEqual({
      ok: false, error: 'live_session_required',
    })
    expect(h.getSources).not.toHaveBeenCalled()
    expect(await h.invoke()).toEqual({ ok: true })
  })

  it('keeps a delayed Continue action separate from a shortcut captured first', async () => {
    const h = harness()
    h.start()
    const delayed = Promise.withResolvers()
    h.getSources.mockReturnValueOnce(delayed.promise)
    const button = h.invoke(h.event, { runId: 'run-first', generation: 1, continuationMode: 'continue' })

    const [, shortcut] = h.scope.registerGlobalShortcut.mock.calls.find(([key]) => key === 'F7')
    shortcut()
    await vi.waitFor(() => expect(h.send).toHaveBeenCalledTimes(1))
    delayed.resolve(h.sources)
    expect(await button).toEqual({ ok: true })
    expect(h.send.mock.calls.map(([, result]) => result.continuationMode)).toEqual(['auto', 'continue'])
  })

  it('rejects an unsupported renderer capture mode before acquisition', async () => {
    const h = harness()
    h.start()

    expect(await h.invoke(h.event, { runId: 'run-first', generation: 1, continuationMode: 'unsupported' }))
      .toEqual({ ok: false, error: 'invalid_capture_mode' })
    expect(h.getSources).not.toHaveBeenCalled()
    expect(h.send).not.toHaveBeenCalled()
  })

  it('refuses to substitute another display for an unavailable explicit selection', async () => {
    const h = harness()
    h.start()
    expect(await h.invoke(h.event, { runId: 'run-first', generation: 1, displayId: '9' })).toEqual({
      ok: false, error: 'display_unavailable',
    })
    expect(h.send).toHaveBeenCalledExactlyOnceWith('screen-captured', {
      error: 'display_unavailable', runId: 'run-first', generation: 1, continuationMode: 'auto',
    })
    expect(await h.invoke()).toEqual({ ok: true })
  })

  it('preserves a Live session when locally signed renewal keeps the verified account and version', async () => {
    const h = harness()
    h.start()
    const renewed = jwt.sign({ sub: 'first-account', tv: 0, renewed: true }, localSecret)
    const result = await h.replaceToken(renewed)
    expect(result).toEqual({ ok: true })
    expect(await h.invoke()).toEqual({ ok: true })
  })

  it('rejects an unverified replacement and preserves the current account token', async () => {
    const h = harness()
    h.start()
    const previous = h.getToken()
    const result = await h.replaceToken(signedToken('first-account', 0, 'other-key'))
    expect(result).toMatchObject({ ok: false, code: 'auth_identity_unverified' })
    expect(h.getToken()).toBe(previous)
    expect(await h.invoke()).toEqual({ ok: true })
  })

  it.each([
    ['sign-out', h => h.clearToken()],
    ['account replacement', h => h.replaceToken(signedToken('second-account'))],
    ['account-version replacement', h => h.replaceToken(signedToken('first-account', 1))],
  ])('revokes native acquisition and discards pending captures after %s', async (_, changeAccount) => {
    const h = harness()
    h.start()
    let finish
    h.getSources.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const request = h.invoke()
    await expect(changeAccount(h)).resolves.toEqual({ ok: true })
    finish(h.sources)
    expect(await request).toEqual({ ok: false, error: 'capture_cancelled' })
    expect(await h.invoke()).toEqual({ ok: false, error: 'live_session_required' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it.each(['dismiss', 'end', 'replacement session', 'replacement frame', 'dashboard'])(
    'discards pending native results after %s', async changed => {
      const h = harness()
      h.start()
      let finish
      h.getSources.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      const request = h.invoke()
      expect(finish).toBeTypeOf('function')
      if (changed === 'dismiss') h.update({ action: 'invalidate', runId: 'run-first', generation: 2 })
      if (changed === 'end') h.update({ action: 'stop', runId: 'run-first' })
      if (changed === 'replacement session') h.start('run-next', 3)
      if (changed === 'replacement frame') h.window.webContents.mainFrame = { url: h.frame.url }
      if (changed === 'dashboard') h.scope.lastWindowMode = 'app'
      finish(h.sources)
      expect(await request).toMatchObject({ ok: false })
      expect(h.send).not.toHaveBeenCalled()
    },
  )

  it('drops native work when the Live surface is minimized and restored', async () => {
    const h = harness()
    h.start()
    let finish
    h.getSources.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const request = h.invoke()
    h.window.isMinimized = () => true
    h.scope.syncScreenCaptureShortcuts()
    h.window.isMinimized = () => false
    h.scope.syncScreenCaptureShortcuts()
    finish(h.sources)
    expect(await request).toEqual({ ok: false, error: 'capture_cancelled' })
    expect(h.send).not.toHaveBeenCalled()
    expect(await h.invoke()).toEqual({ ok: true })
  })

  it('keeps screen shortcuts out of the dashboard and never opens the Linux capture portal', async () => {
    const h = harness()
    h.scope.lastWindowMode = 'app'
    h.start()
    expect(h.scope.registerGlobalShortcut).not.toHaveBeenCalled()
    await h.scope.captureScreen()
    expect(h.getSources).not.toHaveBeenCalled()
    h.scope.lastWindowMode = 'overlay'
    h.scope.syncScreenCaptureShortcuts()
    expect(h.scope.registerGlobalShortcut.mock.calls.map(([key]) => key)).toEqual(['CommandOrControl+Shift+U', 'F7'])
    h.update({ action: 'stop', runId: 'run-first' })
    expect(h.scope.globalShortcut.unregister.mock.calls.map(([key]) => key)).toEqual(['CommandOrControl+Shift+U', 'F7'])

    const linux = harness('linux')
    linux.start()
    await linux.invoke()
    expect(linux.scope.registerGlobalShortcut).not.toHaveBeenCalled()
    expect(linux.getSources).not.toHaveBeenCalled()
  })
})
