import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync, statSync, openSync, ftruncateSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const require = createRequire(import.meta.url)
const { RecordingStore, MIN_START_FREE_BYTES, DISK_RESERVE_BYTES } = require('./recording-store.cjs')

let directory
const source = {
  scope: 'guest', runId: 'live-run-1', sourceId: 'screen:1:0',
  sourceName: 'Synthetic display', sourceType: 'screen',
}
const createStore = overrides => new RecordingStore(directory, {
  getFreeBytes: async () => 8 * 1024 ** 3,
  ...overrides,
})

beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mockmate-recordings-')) })
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe('local desktop recording store', () => {
  it('shares one recovery scan across concurrent initialization requests', async () => {
    const store = createStore()
    const first = store.initialize()
    const initialization = store.initializing
    const second = store.initialize()
    expect(initialization).toBeTruthy()
    expect(store.initializing).toBe(initialization)
    await Promise.all([first, second])
    expect(store.initialized).toBe(true)
  })

  it('creates an account-scoped local manifest and commits ordered media chunks to disk', async () => {
    const store = createStore()
    const created = await store.start({ ...source, webcam: false })
    const manifest = JSON.parse(fs.readFileSync(store.manifestPath('guest', created.id), 'utf8'))
    expect(manifest).toMatchObject({
      runId: 'live-run-1',
      source: { id: 'screen:1:0', type: 'screen', name: 'Synthetic display' },
      settings: { width: 1280, height: 720, fps: 30 },
      audio: { microphone: true, system: true, webcam: false },
    })
    expect(manifest).not.toHaveProperty('consent')
    expect(manifest).not.toHaveProperty('participants')
    expect(manifest).not.toHaveProperty('participantConsent')
    expect(created).toMatchObject({
      status: 'recording', runId: 'live-run-1', container: 'webm',
      settings: { width: 1280, height: 720, fps: 30 },
      audio: { microphone: true, system: true, webcam: false },
      canPlay: false, byteLength: 0,
    })

    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Uint8Array.from([1, 2, 3]) })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: new Uint8Array([4, 5]) })
    const media = await store.sourceFile({ scope: 'guest', id: created.id })
    expect(media.byteLength).toBe(5)
    expect(media.status).toBe('recording')
    expect(statSync(media.path).size).toBe(5)
    expect(await store.list('guest')).toMatchObject([
      { id: created.id, status: 'recording', chunkCount: 2, byteLength: 5, canPlay: true },
    ])
    await expect(store.list('another-account')).resolves.toEqual([])
  })

  it('rejects invalid order, oversize chunks, and writes after stop without modifying committed bytes', async () => {
    const store = createStore({ maxChunkBytes: 3 })
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('abc') })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('x') }))
      .rejects.toMatchObject({ code: 'recording_chunk_out_of_order' })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('toolong') }))
      .rejects.toMatchObject({ code: 'recording_chunk_too_large' })
    const ended = await store.stop({ scope: 'guest', id: created.id })
    expect(ended.status).toBe('complete')
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('x') }))
      .rejects.toMatchObject({ code: 'recording_not_active' })
    expect((await store.sourceFile({ scope: 'guest', id: created.id })).byteLength).toBe(3)
  })

  it('keeps stop retryable when publishing the final media filename fails', async () => {
    const store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('recoverable-media') })
    const rename = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(Object.assign(new Error('sharing violation'), { code: 'EPERM' }))

    try {
      await expect(store.stop({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_finalize_failed' })
      expect((await store.list('guest'))[0]).toMatchObject({ status: 'recording', canPlay: true })
    } finally { rename.mockRestore() }
    await expect(store.stop({ scope: 'guest', id: created.id })).resolves.toMatchObject({ status: 'complete', canPlay: true })
    expect(path.basename((await store.sourceFile({ scope: 'guest', id: created.id })).path)).toBe('capture.webm')
  })

  it('keeps manifest publication retryable after the media file has been renamed', async () => {
    const store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('manifest-retry') })
    const publish = vi.spyOn(store, 'atomicManifest').mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))

    try {
      await expect(store.stop({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_finalize_failed' })
      expect((await store.list('guest'))[0]).toMatchObject({ status: 'recording', canPlay: true })
      expect(path.basename((await store.sourceFile({ scope: 'guest', id: created.id })).path)).toBe('capture.webm')
    } finally { publish.mockRestore() }
    await expect(store.stop({ scope: 'guest', id: created.id })).resolves.toMatchObject({ status: 'complete', canPlay: true })
  })

  it('marks a live session interrupted on reopen and keeps only complete committed chunks', async () => {
    let store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('first-chunk') })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('second') })

    // Simulate a crash after a partial next write but before its manifest commit.
    const media = await store.sourceFile({ scope: 'guest', id: created.id })
    writeFileSync(media.path, Buffer.from('uncommitted'), { flag: 'a' })
    store = createStore()
    await store.initialize()

    const [recovered] = await store.list('guest')
    expect(recovered).toMatchObject({ status: 'interrupted', failureCode: 'app_closed', chunkCount: 2, canPlay: true })
    expect(statSync((await store.sourceFile({ scope: 'guest', id: created.id })).path).size)
      .toBe(Buffer.byteLength('first-chunksecond'))
    expect(await store.stop({ scope: 'guest', id: created.id })).toMatchObject({ status: 'interrupted' })
  })

  it('drops a damaged final chunk and preserves only the preceding fully committed prefix', async () => {
    let store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('whole') })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('damaged-tail') })
    const media = await store.sourceFile({ scope: 'guest', id: created.id })
    const fd = openSync(media.path, 'r+')
    try { ftruncateSync(fd, Buffer.byteLength('whole') + 3) } finally { closeSync(fd) }

    store = createStore()
    await store.initialize()
    const [recovered] = await store.list('guest')
    expect(recovered).toMatchObject({ status: 'interrupted', chunkCount: 1, byteLength: 5 })
    expect(statSync((await store.sourceFile({ scope: 'guest', id: created.id })).path).size).toBe(5)
  })

  it('checks free space before start and before each durable chunk write', async () => {
    const getFreeBytes = vi.fn().mockResolvedValueOnce(MIN_START_FREE_BYTES - 1).mockResolvedValue(8 * 1024 ** 3)
    const store = createStore({ getFreeBytes })
    await expect(store.start(source)).rejects.toMatchObject({ code: 'insufficient_disk_space' })
    expect(await store.list('guest')).toEqual([])

    const created = await store.start(source)
    getFreeBytes.mockResolvedValueOnce(DISK_RESERVE_BYTES)
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('next') }))
      .rejects.toMatchObject({ code: 'insufficient_disk_space' })
    expect((await store.list('guest'))[0].byteLength).toBe(0)
  })

  it('isolates recording metadata by scope and refuses traversal-shaped ids/scopes', async () => {
    const store = createStore()
    const created = await store.start(source)
    expect(await store.list('other')).toEqual([])
    await expect(store.sourceFile({ scope: 'other', id: created.id })).rejects.toMatchObject({ code: 'recording_not_found' })
    await expect(store.list('../guest')).rejects.toMatchObject({ code: 'invalid_scope' })
    await expect(store.sourceFile({ scope: 'guest', id: '../manifest.json' }))
      .rejects.toMatchObject({ code: 'invalid_recording_id' })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('video') })
    await store.stop({ scope: 'guest', id: created.id })
    await expect(store.delete({ scope: 'guest', id: created.id })).resolves.toEqual({ deleted: true, id: created.id })
    await expect(store.sourceFile({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_not_found' })
  })

  it('will not delete an active recording and records a deliberate interrupted stop', async () => {
    const store = createStore()
    const created = await store.start(source)
    await expect(store.delete({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_active' })
    await expect(store.stop({ scope: 'guest', id: created.id, failureCode: { code: 'bad-shape' } }))
      .rejects.toMatchObject({ code: 'invalid_recording_failure_code' })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('partial-video') })
    const stopped = await store.stop({ scope: 'guest', id: created.id, failureCode: 'disk_full' })
    expect(stopped).toMatchObject({ status: 'interrupted', failureCode: 'disk_full', canPlay: true, endedAt: null })
  })
})
