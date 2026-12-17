import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { RecordingController } = require('./recording-controller.cjs')
const mainSource = readFileSync(new URL('./main.cjs', import.meta.url), 'utf8')

function registerRecordingIpc({ controller, authorize = async () => ({ isCurrent: async () => true }), allowTransition = () => true } = {}) {
  const start = mainSource.indexOf("ipcMain.handle('recordings'")
  const end = mainSource.indexOf('// ── Duo co-pilot window', start)
  if (start < 0 || end < 0) throw new Error('recordings_ipc_source_not_found')

  const mainWindow = controller?.trustedWindow
  if (!mainWindow?.webContents) throw new Error('recording_controller_window_missing')
  const webContents = mainWindow.webContents
  const frame = webContents.mainFrame
  const handlers = new Map()
  const revokeRecordingCapabilities = vi.fn()
  const scope = {
    mainWindow,
    recordingController: controller,
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    getRecordingAuthorizer: () => ({ authorize }),
    authTransitionAllowsRecordingOperation: allowTransition,
    initializeDesktopRecorder: () => controller,
    revokeRecordingCapabilities,
  }
  vm.runInNewContext(mainSource.slice(start, end), scope)
  return {
    event: { sender: webContents, senderFrame: frame },
    frame,
    webContents,
    mainWindow,
    handler: handlers.get('recordings'),
    revokeRecordingCapabilities,
  }
}

function makeController({ store, exportRecording, mp4ExportSupported = false } = {}) {
  const frame = {}
  const webContents = { mainFrame: frame, send: vi.fn(), setBackgroundThrottling: vi.fn() }
  const mainWindow = { webContents, isDestroyed: () => false }
  const controller = new RecordingController({
    platform: 'win32',
    store,
    getMainWindow: () => mainWindow,
    mp4ExportSupported,
    exportRecording,
    drainTimeoutMs: 100,
  })
  return { controller, event: { sender: webContents, senderFrame: frame }, webContents }
}

function extractDialogExporter() {
  const start = mainSource.indexOf('async function exportRecordingFromDialog(')
  const end = mainSource.indexOf('\nfunction initializeDesktopRecorder()', start)
  if (start < 0 || end < 0) throw new Error('recording_dialog_export_source_not_found')

  const context = {
    AbortSignal,
    app: { getPath: () => '/videos' },
    dialog: { showSaveDialog: vi.fn() },
    ensureRecordingStore: vi.fn(),
    exportRecordingToMp4: vi.fn(),
    mainWindow: { isDestroyed: () => false, webContents: { send: vi.fn() } },
    path: require('node:path'),
    recordingFfmpegPath: '/trusted/ffmpeg.exe',
    recordingMp4ExportSupported: true,
  }
  vm.runInNewContext(`${mainSource.slice(start, end)}\nglobalThis.exportRecordingFromDialog = exportRecordingFromDialog`, context)
  return context
}

describe('trusted local recording IPC and cancellation', () => {
  it('rejects subframes and unverified account scopes before invoking the recorder', async () => {
    const store = { list: vi.fn(async () => []) }
    const { controller, event } = makeController({ store })
    const authorize = vi.fn(async scope => scope === 'account-a' ? { isCurrent: async () => true } : null)
    const ipc = registerRecordingIpc({ controller, authorize })

    await expect(ipc.handler({ sender: ipc.webContents, senderFrame: {} }, { op: 'list', scope: 'account-a' }))
      .resolves.toEqual({ ok: false, code: 'untrusted_sender' })
    await expect(ipc.handler(event, { op: 'list', scope: 'account-b' }))
      .resolves.toEqual({ ok: false, code: 'scope_not_authorized' })
    expect(authorize).toHaveBeenCalledExactlyOnceWith('account-b')
    expect(store.list).not.toHaveBeenCalled()
  })

  it('finalizes only the exact active local recording when hosted authorization is unavailable', async () => {
    const id = 'b30c1c4f-925e-4fc2-938a-03bb4ca12420'
    const store = { stop: vi.fn(async () => ({ id, status: 'complete', byteLength: 128 })) }
    const { controller } = makeController({ store })
    controller.active = { id, scope: 'account-a', frame: controller.trustedWindow.webContents.mainFrame }
    const authorize = vi.fn(async () => null)
    const ipc = registerRecordingIpc({ controller, authorize })

    await expect(ipc.handler(ipc.event, { op: 'stop', scope: 'account-a', id }))
      .resolves.toEqual({ ok: true, value: { id, status: 'complete', byteLength: 128 } })
    expect(store.stop).toHaveBeenCalledExactlyOnceWith({ scope: 'account-a', id, failureCode: null })
    expect(controller.active).toBeNull()
    expect(authorize).not.toHaveBeenCalled()

    await expect(ipc.handler(ipc.event, { op: 'stop', scope: 'account-a', id: 'another-id' }))
      .resolves.toEqual({ ok: false, code: 'scope_not_authorized' })
    await expect(ipc.handler(ipc.event, { op: 'list', scope: 'account-a' }))
      .resolves.toEqual({ ok: false, code: 'scope_not_authorized' })
    expect(store.stop).toHaveBeenCalledOnce()
    expect(authorize).toHaveBeenCalledTimes(2)
  })

  it('runs account deletion through native IPC, keeps the scope held, then releases it only on explicit cancellation', async () => {
    const store = {
      deleteAll: vi.fn(async () => ({ deleted: true, count: 2 })),
      forgetAccountKey: vi.fn(),
      cancelScopeOperations: vi.fn(async () => {}),
    }
    const { controller } = makeController({ store })
    const ipc = registerRecordingIpc({ controller })

    await expect(ipc.handler(ipc.event, { op: 'account-delete-begin', scope: 'account-a' }))
      .resolves.toEqual({ ok: true, value: { deleted: true, count: 2 } })
    expect(store.deleteAll).toHaveBeenCalledExactlyOnceWith({ scope: 'account-a', deleteKey: true })
    expect(store.forgetAccountKey).toHaveBeenCalledExactlyOnceWith('account-a')
    expect(controller.accountDeletionScopes.has('account-a')).toBe(true)
    expect(controller.suspendedScopes.has('account-a')).toBe(true)
    expect(ipc.revokeRecordingCapabilities.mock.calls).toEqual([
      [{ scope: 'account-a' }],
      [{ scope: 'account-a', id: null }],
    ])

    await expect(ipc.handler(ipc.event, { op: 'list', scope: 'account-a' }))
      .resolves.toMatchObject({ ok: false, code: 'recording_scope_suspended' })
    await expect(ipc.handler(ipc.event, { op: 'account-delete-cancel', scope: 'account-a' }))
      .resolves.toEqual({ ok: true, value: { cancelled: true } })
    expect(controller.accountDeletionScopes.has('account-a')).toBe(false)
    expect(controller.suspendedScopes.has('account-a')).toBe(false)
    expect(ipc.revokeRecordingCapabilities).toHaveBeenCalledTimes(2)
  })

  it('cancels an in-flight export through native account-deletion IPC before deleting the scope', async () => {
    const exportStarted = Promise.withResolvers()
    let aborted = false
    const exportRecording = vi.fn(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        aborted = true
        reject(Object.assign(new Error('recording_operation_cancelled'), { code: 'recording_operation_cancelled' }))
      }, { once: true })
      exportStarted.resolve()
    }))
    const store = {
      sourceFile: vi.fn(async ({ id }) => ({ id, status: 'complete', byteLength: 64 })),
      deleteAll: vi.fn(async () => ({ deleted: true, count: 1 })),
      forgetAccountKey: vi.fn(),
      cancelScopeOperations: vi.fn(async () => {}),
    }
    const { controller } = makeController({ store, exportRecording, mp4ExportSupported: true })
    const ipc = registerRecordingIpc({ controller })

    const exporting = ipc.handler(ipc.event, { op: 'export-mp4', scope: 'account-a', id: 'recording-a' })
    await exportStarted.promise
    const deletion = await ipc.handler(ipc.event, { op: 'account-delete-begin', scope: 'account-a' })
    const exportResult = await exporting

    expect(deletion).toEqual({ ok: true, value: { deleted: true, count: 1 } })
    expect(exportResult).toEqual({ ok: false, code: 'recording_operation_cancelled' })
    expect(exportRecording).toHaveBeenCalledOnce()
    expect(aborted).toBe(true)
    expect(store.deleteAll).toHaveBeenCalledExactlyOnceWith({ scope: 'account-a', deleteKey: true })
    expect(controller.exportOperations.size).toBe(0)
  })

  it('races the native save dialog against scope revocation and never opens a media stream after abort', async () => {
    const dialogReply = Promise.withResolvers()
    const store = {
      readManifest: vi.fn(async () => ({ manifest: {
        startedAt: '2026-12-17T10:00:00.000Z', endedAt: '2026-12-17T10:01:00.000Z',
      } })),
      createReadStream: vi.fn(async () => { throw new Error('must_not_read_after_abort') }),
    }
    const context = extractDialogExporter()
    context.ensureRecordingStore.mockReturnValue(store)
    context.dialog.showSaveDialog.mockReturnValue(dialogReply.promise)
    const abort = new AbortController()
    const pending = context.exportRecordingFromDialog({
      scope: 'account-a', id: 'recording-a', media: { byteLength: 64 }, signal: abort.signal,
    })
    await vi.waitFor(() => expect(context.dialog.showSaveDialog).toHaveBeenCalledOnce())
    abort.abort()

    await expect(pending).rejects.toMatchObject({ code: 'recording_operation_cancelled' })
    dialogReply.resolve({ canceled: false, filePath: '/videos/export.mp4' })
    await Promise.resolve()
    expect(store.createReadStream).not.toHaveBeenCalled()
    expect(context.exportRecordingToMp4).not.toHaveBeenCalled()
  })
})
