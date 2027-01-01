import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { RecordingController } = require('./recording-controller.cjs')

function setup(platform = 'win32', now = Date.now, extra = {}) {
  const frame = {}
  const setBackgroundThrottling = vi.fn()
  const webContents = { mainFrame: frame, setBackgroundThrottling }
  const window = { webContents, isDestroyed: () => false }
  const event = { sender: webContents, senderFrame: frame }
  const screenSource = { id: 'screen:1:0', name: 'Desktop', display_id: '1', thumbnail: { toDataURL: () => 'data:image/png;base64,thumbnail' } }
  const windowSource = { id: 'window:22:1', name: 'Interview window', display_id: '1', thumbnail: { toDataURL: () => 'data:image/png;base64,window' } }
  const enumerateSources = vi.fn(async () => [screenSource, windowSource])
  const store = {
    start: vi.fn(async args => ({ id: 'b30c1c4f-925e-4fc2-938a-03bb4ca12420', status: 'recording', ...args })),
    appendChunk: vi.fn(async args => ({ accepted: true, index: args.index })),
    stop: vi.fn(async args => ({ id: args.id, status: 'complete' })),
    list: vi.fn(async () => []),
    sourceFile: vi.fn(async args => ({ byteLength: 10, status: 'complete', id: args.id })),
    delete: vi.fn(async args => ({ deleted: true, id: args.id })),
    deleteAll: vi.fn(async () => ({ deleted: true, count: 2 })),
  }
  const controller = new RecordingController({
    platform, store, getMainWindow: () => window, enumerateSources,
    issuePlaybackUrl: async ({ id }) => `mockmate-recording://local/${id}/source?cap=opaque`,
    exportRecording: async ({ id }) => ({ exported: true, id }),
    now,
    drainTimeoutMs: 10,
    ...extra,
  })
  return { controller, event, frame, webContents, setBackgroundThrottling, store, enumerateSources, screenSource, windowSource }
}

const startRun = 'run-123'

describe('Windows local recording controller', () => {
  it('rejects untrusted frames and subframes before touching recording state', async () => {
    const h = setup()
    expect(await h.controller.handle({ sender: h.event.sender, senderFrame: {} }, { op: 'status', scope: 'guest' }))
      .toEqual({ ok: false, code: 'untrusted_sender' })
    expect(await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0' }))
      .toEqual({ ok: false, code: 'recording_consent_required' })
    expect(await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 }))
      .toEqual({ ok: true, value: { prepared: true } })

    const callback = vi.fn()
    await h.controller.handleDisplayMediaRequest({
      frame: {}, videoRequested: true, audioRequested: true,
    }, callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(h.store.start).not.toHaveBeenCalled()
  })

  it('lists only display/window source metadata and rejects non-Windows P0 recording', async () => {
    const h = setup('darwin')
    expect(await h.controller.handle(h.event, { op: 'status', scope: 'guest' })).toMatchObject({
      ok: true, value: { supported: false, platform: 'darwin', systemAudio: false },
    })
    expect(await h.controller.handle(h.event, { op: 'list-sources', scope: 'guest' }))
      .toMatchObject({ ok: false, code: 'recording_windows_p0_only' })
    expect(h.enumerateSources).not.toHaveBeenCalled()
  })

  it('disables new recording and MP4 export in the preview profile without disabling existing-data deletion', async () => {
    const h = setup('win32', Date.now, { captureDisabled: true, mp4ExportSupported: true })
    expect(await h.controller.handle(h.event, { op: 'status', scope: 'guest' })).toMatchObject({
      ok: true, value: { captureDisabled: true, supported: false, video: false, microphone: false, systemAudio: false, mp4Export: false },
    })
    for (const op of ['list-sources', 'prepare', 'start', 'append-chunk', 'stop', 'export-mp4']) {
      expect(await h.controller.handle(h.event, { op, scope: 'guest' })).toEqual({ ok: false, code: 'recording_disabled_in_build' })
    }
    const callback = vi.fn()
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(h.enumerateSources).not.toHaveBeenCalled()
    expect(h.store.start).not.toHaveBeenCalled()
    expect(await h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' })).toMatchObject({ ok: true })
    expect(h.store.deleteAll).toHaveBeenCalledWith({ scope: 'guest' })
  })

  it('requires a fresh source grant tied to this run, account scope, and trusted main frame', async () => {
    const h = setup()
    const prepared = await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    expect(prepared).toEqual({ ok: true, value: { prepared: true } })
    expect(h.enumerateSources).toHaveBeenCalledTimes(1)

    const grant = vi.fn()
    await h.controller.handleDisplayMediaRequest({
      frame: h.frame, videoRequested: true, audioRequested: true,
    }, grant)
    expect(grant).toHaveBeenCalledExactlyOnceWith({ video: h.screenSource, audio: 'loopback' })
    expect(h.enumerateSources).toHaveBeenCalledTimes(2)

    expect(await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: 'different-run', sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })).toMatchObject({ ok: false, code: 'recording_capture_not_authorized' })
    expect(h.store.start).not.toHaveBeenCalled()

    expect(await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '1080p', webcam: true, consent: true, consentStatementVersion: 1,
    })).toMatchObject({ ok: true, value: { status: 'recording' } })
    expect(h.store.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      scope: 'guest', runId: startRun, sourceId: 'screen:1:0', sourceType: 'screen',
      width: 1920, height: 1080, fps: 30, webcam: true,
      consentAttestation: expect.objectContaining({
        kind: 'local_user_assertion', statementVersion: 1, assertedAt: expect.any(String),
      }),
    }))
    expect(h.setBackgroundThrottling).toHaveBeenCalledExactlyOnceWith(false)
    expect(await h.controller.handle(h.event, { op: 'append-chunk', scope: 'guest', id: 'wrong', index: 0, data: new ArrayBuffer(1) }))
      .toMatchObject({ ok: false, code: 'recording_not_active' })
  })

  it('revalidates trusted account authorization after asynchronous source enumeration before granting capture', async () => {
    const h = setup()
    let current = true
    const authorization = { isCurrent: vi.fn(async () => current) }
    await h.controller.handle(h.event, {
      op: 'prepare', scope: 'account-a', runId: startRun, sourceId: 'screen:1:0',
      consent: true, consentStatementVersion: 1,
    }, authorization)
    let finishEnumeration
    h.enumerateSources.mockImplementationOnce(() => new Promise(resolve => { finishEnumeration = resolve }))
    const callback = vi.fn()
    const granting = h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, callback)
    await vi.waitFor(() => expect(finishEnumeration).toBeTypeOf('function'))
    current = false
    finishEnumeration([h.screenSource])
    await granting

    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(h.controller.granted).toBeNull()
    expect(authorization.isCurrent).toHaveBeenCalledTimes(5)
  })

  it('expires a consent-bound capture grant after the bounded start window', async () => {
    let now = 25_000
    const h = setup('win32', () => now)
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})
    expect(h.controller.granted.expiresAt).toBe(now + 10 * 60_000)

    now += 10 * 60_000 + 1
    expect(await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })).toMatchObject({ ok: false, code: 'recording_capture_not_authorized' })
    expect(h.store.start).not.toHaveBeenCalled()
  })

  it('uses a single loopback capture, serializes active writes through the store, and restores throttling at stop', async () => {
    const h = setup()
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'window:22:1', consent: true, consentStatementVersion: 1 })
    await new Promise(resolve => h.controller.handleDisplayMediaRequest({
      frame: h.frame, videoRequested: true, audioRequested: true,
    }, () => resolve()))
    const started = await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'window:22:1', quality: '720p', webcam: false, consent: true, consentStatementVersion: 1,
    })
    const id = started.value.id
    expect(await h.controller.handle(h.event, {
      op: 'append-chunk', scope: 'guest', id, index: 0, data: new Uint8Array([1, 2]).buffer,
    })).toEqual({ ok: true, value: { accepted: true, index: 0 } })
    expect(h.store.appendChunk).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scope: 'guest', id, index: 0 }))
    expect(await h.controller.handle(h.event, { op: 'stop', scope: 'guest', id }))
      .toEqual({ ok: true, value: { id, status: 'complete' } })
    expect(h.store.stop).toHaveBeenCalledExactlyOnceWith({ scope: 'guest', id, failureCode: null })
    expect(h.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
    expect(await h.controller.handle(h.event, { op: 'append-chunk', scope: 'guest', id, index: 1, data: new ArrayBuffer(1) }))
      .toMatchObject({ ok: false, code: 'recording_not_active' })
  })

  it('keeps a failed finalization retryable and restores renderer throttling', async () => {
    const h = setup()
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})
    const started = await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })
    const id = started.value.id
    h.store.stop.mockRejectedValueOnce(Object.assign(new Error('finalize'), { code: 'recording_finalize_failed' }))

    expect(await h.controller.handle(h.event, { op: 'stop', scope: 'guest', id }))
      .toEqual({ ok: false, code: 'recording_finalize_failed' })
    expect(h.controller.active).toMatchObject({ id, scope: 'guest' })
    expect(h.setBackgroundThrottling).toHaveBeenLastCalledWith(true)

    h.store.stop.mockResolvedValueOnce({ id, status: 'complete' })
    expect(await h.controller.handle(h.event, { op: 'stop', scope: 'guest', id }))
      .toEqual({ ok: true, value: { id, status: 'complete' } })
    expect(h.controller.active).toBeNull()
  })

  it('drains an in-flight store start before shutdown finalizes its recording', async () => {
    const h = setup()
    const { promise, resolve } = Promise.withResolvers()
    h.store.start.mockReturnValueOnce(promise)
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})
    const starting = h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })
    expect(h.controller.starting).toBe(true)
    const closing = h.controller.close()
    expect(h.store.stop).not.toHaveBeenCalled()

    const summary = { id: 'b30c1c4f-925e-4fc2-938a-03bb4ca12420', status: 'recording' }
    resolve(summary)
    await expect(starting).resolves.toEqual({ ok: true, value: summary })
    await closing
    expect(h.store.stop).toHaveBeenCalledExactlyOnceWith({ scope: 'guest', id: summary.id, failureCode: 'app_closed' })
    expect(h.controller.active).toBeNull()
  })

  it('lists, authorizes playback only after stop, and exposes export/delete as explicit actions', async () => {
    const h = setup()
    h.store.list.mockResolvedValue([{ id: 'recording-1' }])
    expect(await h.controller.handle(h.event, { op: 'list', scope: 'guest' }))
      .toEqual({ ok: true, value: [{ id: 'recording-1' }] })
    expect(await h.controller.handle(h.event, { op: 'playback-url', scope: 'guest', id: 'recording-1' }))
      .toEqual({ ok: true, value: { url: 'mockmate-recording://local/recording-1/source?cap=opaque' } })
    expect(await h.controller.handle(h.event, { op: 'export-mp4', scope: 'guest', id: 'recording-1' }))
      .toEqual({ ok: true, value: { exported: true, id: 'recording-1' } })
    expect(await h.controller.handle(h.event, { op: 'delete', scope: 'guest', id: 'recording-1' }))
      .toEqual({ ok: true, value: { deleted: true, id: 'recording-1' } })
    expect(h.store.delete).toHaveBeenCalledExactlyOnceWith({ scope: 'guest', id: 'recording-1' })
    expect(await h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' }))
      .toEqual({ ok: true, value: { deleted: true, count: 2 } })
    expect(h.store.deleteAll).toHaveBeenCalledExactlyOnceWith({ scope: 'guest' })
  })

  it('aborts an in-flight export and waits for its lease before deleting the recording', async () => {
    const h = setup()
    let aborted = false
    h.controller.exportRecording = vi.fn(({ signal }) => new Promise(resolve => {
      signal.addEventListener('abort', () => {
        aborted = true
        resolve({ cancelled: true })
      }, { once: true })
    }))
    const exporting = h.controller.handle(h.event, { op: 'export-mp4', scope: 'guest', id: 'recording-race' })
    await vi.waitFor(() => expect(h.controller.exportOperations.size).toBe(1))

    const deleted = await h.controller.handle(h.event, { op: 'delete', scope: 'guest', id: 'recording-race' })
    await expect(exporting).resolves.toMatchObject({ ok: false, code: 'recording_operation_cancelled' })
    expect(aborted).toBe(true)
    expect(deleted).toEqual({ ok: true, value: { deleted: true, id: 'recording-race' } })
    expect(h.store.delete).toHaveBeenCalledExactlyOnceWith({ scope: 'guest', id: 'recording-race' })
    expect(h.controller.exportOperations.size).toBe(0)
  })

  it('drains an active recording and deletes its account key before account deletion continues', async () => {
    const h = setup()
    await h.controller.handle(h.event, {
      op: 'prepare', scope: 'account-a', runId: startRun, sourceId: 'screen:1:0',
      consent: true, consentStatementVersion: 1,
    })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})
    const started = await h.controller.handle(h.event, {
      op: 'start', scope: 'account-a', runId: startRun, sourceId: 'screen:1:0', quality: '720p',
      consent: true, consentStatementVersion: 1,
    })

    const result = await h.controller.handle(h.event, { op: 'account-delete-begin', scope: 'account-a' })
    expect(result).toEqual({ ok: true, value: { deleted: true, count: 2 } })
    expect(h.store.stop).toHaveBeenCalledExactlyOnceWith({ scope: 'account-a', id: started.value.id, failureCode: 'account_deleted' })
    expect(h.store.deleteAll).toHaveBeenCalledExactlyOnceWith({ scope: 'account-a', deleteKey: true })
    expect(h.controller.suspendedScopes.has('account-a')).toBe(true)
    expect(h.controller.accountDeletionScopes.has('account-a')).toBe(true)
    expect(await h.controller.handle(h.event, { op: 'list', scope: 'account-a' }))
      .toMatchObject({ ok: false, code: 'recording_scope_suspended' })
  })

  it('waits for in-flight scoped mutations before account deletion and refuses cancellation mid-purge', async () => {
    const h = setup()
    h.controller.drainTimeoutMs = 1_000
    const finishRetentionWrite = Promise.withResolvers()
    const retentionWriteStarted = Promise.withResolvers()
    h.store.setRetentionPolicy = vi.fn(() => {
      retentionWriteStarted.resolve()
      return finishRetentionWrite.promise
    })
    const savingRetention = h.controller.handle(h.event, {
      op: 'set-retention', scope: 'account-a', policy: { mode: 'keep-until-deleted' },
    })
    await retentionWriteStarted.promise

    const finishDelete = Promise.withResolvers()
    const deleteStarted = Promise.withResolvers()
    h.store.deleteAll.mockImplementationOnce(args => {
      deleteStarted.resolve(args)
      return finishDelete.promise
    })
    const deleting = h.controller.handle(h.event, { op: 'account-delete-begin', scope: 'account-a' })
    await vi.waitFor(() => expect(h.controller.accountDeletionScopes.has('account-a')).toBe(true))
    expect(h.store.deleteAll).not.toHaveBeenCalled()

    finishRetentionWrite.resolve({ mode: 'keep-until-deleted', days: null })
    await expect(savingRetention).resolves.toMatchObject({ ok: true })
    await expect(deleteStarted.promise).resolves.toEqual({ scope: 'account-a', deleteKey: true })
    await expect(h.controller.handle(h.event, { op: 'account-delete-cancel', scope: 'account-a' }))
      .resolves.toMatchObject({ ok: false, code: 'recording_scope_deleting' })
    expect(h.controller.accountDeletionScopes.has('account-a')).toBe(true)

    finishDelete.resolve({ deleted: true, count: 0 })
    await expect(deleting).resolves.toEqual({ ok: true, value: { deleted: true, count: 0 } })
    expect(h.controller.accountDeletionInProgress.has('account-a')).toBe(false)
  })

  it('cancels preparation that is still waiting for secure-store initialization before bulk deletion', async () => {
    const h = setup()
    let finishInitialization
    h.store.initialize = vi.fn(() => new Promise(resolve => { finishInitialization = resolve }))
    const preparing = h.controller.handle(h.event, {
      op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1,
    })
    expect(h.controller.preparingScope).toBe('guest')

    await expect(h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' }))
      .resolves.toMatchObject({ ok: true, value: { deleted: true } })
    finishInitialization()
    await expect(preparing).resolves.toMatchObject({ ok: false, code: 'recording_prepare_superseded' })
    expect(h.enumerateSources).not.toHaveBeenCalled()
    expect(h.store.start).not.toHaveBeenCalled()
  })

  it('cancels a capture grant that is still being enumerated when bulk deletion starts', async () => {
    const h = setup()
    await h.controller.handle(h.event, {
      op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1,
    })
    let finishEnumeration
    h.enumerateSources.mockImplementationOnce(() => new Promise(resolve => { finishEnumeration = resolve }))
    const callback = vi.fn()
    const granting = h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, callback)
    expect(h.controller.grantingScope).toBe('guest')

    await expect(h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' }))
      .resolves.toMatchObject({ ok: true, value: { deleted: true } })
    finishEnumeration([h.screenSource, h.windowSource])
    await granting
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(h.controller.granted).toBeNull()
    await expect(h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })).resolves.toMatchObject({ ok: false, code: 'recording_capture_not_authorized' })
    expect(h.store.start).not.toHaveBeenCalled()
  })

  it('revokes an unused capture grant when an account-scoped bulk delete runs', async () => {
    const h = setup()
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})

    expect(await h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' }))
      .toMatchObject({ ok: true, value: { deleted: true } })
    expect(await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })).toMatchObject({ ok: false, code: 'recording_capture_not_authorized' })
    expect(h.store.start).not.toHaveBeenCalled()
  })

  it('refuses bulk deletion while that account has an active or starting recording', async () => {
    const h = setup()
    await h.controller.handle(h.event, { op: 'prepare', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', consent: true, consentStatementVersion: 1 })
    await h.controller.handleDisplayMediaRequest({ frame: h.frame, videoRequested: true, audioRequested: true }, () => {})
    await h.controller.handle(h.event, {
      op: 'start', scope: 'guest', runId: startRun, sourceId: 'screen:1:0', quality: '720p', consent: true, consentStatementVersion: 1,
    })
    expect(await h.controller.handle(h.event, { op: 'delete-all', scope: 'guest' }))
      .toMatchObject({ ok: false, code: 'recording_active' })
    expect(h.store.deleteAll).not.toHaveBeenCalled()
  })
})
