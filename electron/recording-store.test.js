import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync, statSync, openSync, ftruncateSync, closeSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

const require = createRequire(import.meta.url)
const { RecordingStore, MIN_START_FREE_BYTES, DISK_RESERVE_BYTES, RETENTION_MS, scopeHash } = require('./recording-store.cjs')

let directory
const source = {
  scope: 'guest', runId: 'live-run-1', sourceId: 'screen:1:0',
  sourceName: 'Synthetic display', sourceType: 'screen',
  consentAttestation: {
    kind: 'local_user_assertion', statementVersion: 1, assertedAt: '2026-12-17T10:00:00.000Z',
  },
}
const safeStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: value => Buffer.concat([Buffer.from('test-keyring:'), Buffer.from(value)]),
  decryptString: wrapped => {
    const bytes = Buffer.from(wrapped)
    const prefix = Buffer.from('test-keyring:')
    if (!bytes.subarray(0, prefix.length).equals(prefix)) throw new Error('test_keyring_invalid')
    return bytes.subarray(prefix.length).toString()
  },
}
const createStore = overrides => new RecordingStore(directory, {
  safeStorage,
  getFreeBytes: async () => 8 * 1024 ** 3,
  ...overrides,
})

beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mockmate-recordings-')) })
afterEach(() => rmSync(directory, { recursive: true, force: true }))

async function readRecording(store, scope, id, range = {}) {
  const stream = await store.createReadStream({ scope, id, ...range })
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function encryptedMediaPath(store, scope, id, partial = true) {
  return path.join(store.recordingDirectory(scope, id), partial ? 'capture.webm.k2.enc.part' : 'capture.webm.k2.enc')
}

function writeSchemaV2Recording(store, { id = crypto.randomUUID(), scope = 'guest', startedAt, media, sharedKey, retentionPolicy, legacyProtection } = {}) {
  const expectedScopeHash = scopeHash(scope)
  const recordDirectory = store.recordingDirectory(scope, id)
  fs.mkdirSync(recordDirectory, { recursive: true })
  if (!fs.existsSync(store.keyFilePath)) {
    writeFileSync(store.keyFilePath, safeStorage.encryptString(sharedKey.toString('base64')))
  }
  const content = Buffer.from(media)
  writeFileSync(path.join(recordDirectory, 'capture.webm.enc'), store.encryptChunkRecord(expectedScopeHash, id, 0, content, sharedKey))
  const manifest = {
    schemaVersion: 2,
    id,
    scopeHash: expectedScopeHash,
    runId: `legacy-${id}`,
    status: 'complete',
    startedAt,
    endedAt: new Date(Date.parse(startedAt) + 5_000).toISOString(),
    recoveredAt: null,
    source: { id: 'screen:1:0', type: 'screen', name: 'Legacy screen' },
    settings: { width: 1280, height: 720, fps: 30 },
    audio: { microphone: true, system: true, webcam: false },
    container: 'webm',
    byteLength: content.length,
    chunkSizes: [content.length],
    failureCode: null,
    consentAttestation: null,
    ...(retentionPolicy ? { retentionPolicy } : {}),
    ...(legacyProtection ? { legacyProtection } : {}),
  }
  const encryptedManifest = store.encryptEnvelope(
    Buffer.from('MMRMAN1!'),
    Buffer.from(JSON.stringify(manifest)),
    Buffer.from(`mockmate:recording:manifest:v2:${expectedScopeHash}:${id}`),
    sharedKey,
  )
  writeFileSync(path.join(recordDirectory, 'manifest.enc'), encryptedManifest)
  return { id, scope, recordDirectory, media: content, manifest }
}

describe('encrypted local desktop recording store', () => {
  it('encrypts the manifest and ordered media chunks and decrypts them only through the store', async () => {
    const store = createStore()
    const created = await store.start(source)
    const manifestFile = readFileSync(store.manifestPath('guest', created.id))
    expect(manifestFile.subarray(0, 8).toString()).toBe('MMRMAN1!')
    expect(manifestFile.toString('utf8')).not.toContain('live-run-1')
    expect(manifestFile.toString('utf8')).not.toContain('Synthetic display')
    expect(fs.existsSync(path.join(store.recordingDirectory('guest', created.id), 'manifest.json'))).toBe(false)

    const { manifest } = await store.readManifest('guest', created.id)
    expect(manifest).toMatchObject({
      schemaVersion: 3,
      keyVersion: 2,
      mediaFileName: 'capture.webm.k2.enc',
      chunkDigests: [],
      runId: 'live-run-1',
      source: { id: 'screen:1:0', type: 'screen', name: 'Synthetic display' },
      settings: { width: 1280, height: 720, fps: 30 },
      audio: { microphone: true, system: true, webcam: false },
      consentAttestation: {
        kind: 'local_user_assertion', statementVersion: 1, assertedAt: source.consentAttestation.assertedAt,
      },
    })
    expect(manifest).not.toHaveProperty('participants')
    expect(manifest).not.toHaveProperty('participantConsent')
    expect(created).toMatchObject({
      status: 'recording', runId: 'live-run-1', container: 'webm',
      settings: { width: 1280, height: 720, fps: 30 },
      audio: { microphone: true, system: true, webcam: false },
      consentAttestation: { kind: 'local_user_assertion', statementVersion: 1 },
      canPlay: false, byteLength: 0,
    })

    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Uint8Array.from([1, 2, 3]) })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: new Uint8Array([4, 5]) })
    const media = await store.sourceFile({ scope: 'guest', id: created.id })
    expect(media).toMatchObject({ byteLength: 5, status: 'recording' })
    expect(media).not.toHaveProperty('path')
    expect(statSync(encryptedMediaPath(store, 'guest', created.id)).size).toBeGreaterThan(5)
    expect(readFileSync(encryptedMediaPath(store, 'guest', created.id)).includes(Buffer.from([1, 2, 3, 4, 5]))).toBe(false)
    await expect(readRecording(store, 'guest', created.id, { start: 1, end: 3 }))
      .rejects.toMatchObject({ code: 'recording_active' })
    await store.stop({ scope: 'guest', id: created.id })
    expect(await readRecording(store, 'guest', created.id, { start: 1, end: 3 })).toEqual(Buffer.from([2, 3, 4]))
    expect(await store.list('guest')).toMatchObject([
      { id: created.id, status: 'complete', chunkCount: 2, byteLength: 5, canPlay: true },
    ])
    await expect(store.list('another-account')).resolves.toEqual([])
  })

  it('rejects invalid order, oversize chunks, and writes after stop without modifying committed bytes', async () => {
    const store = createStore({ maxChunkBytes: 3 })
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('abc') })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('abc') }))
      .resolves.toMatchObject({ accepted: false, duplicate: true, chunkCount: 1, byteLength: 3 })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('x') }))
      .rejects.toMatchObject({ code: 'recording_chunk_conflict' })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 2, data: Buffer.from('x') }))
      .rejects.toMatchObject({ code: 'recording_chunk_out_of_order' })
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('toolong') }))
      .rejects.toMatchObject({ code: 'recording_chunk_too_large' })
    const ended = await store.stop({ scope: 'guest', id: created.id })
    expect(ended.status).toBe('complete')
    await expect(store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('x') }))
      .rejects.toMatchObject({ code: 'recording_not_active' })
    expect(await readRecording(store, 'guest', created.id)).toEqual(Buffer.from('abc'))
    expect(fs.existsSync(encryptedMediaPath(store, 'guest', created.id, false))).toBe(true)
  })

  it('keeps stop retryable when publishing the final encrypted media filename fails', async () => {
    const store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('recoverable-media') })
    const rename = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(Object.assign(new Error('sharing violation'), { code: 'EPERM' }))

    try {
      await expect(store.stop({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_finalize_failed' })
      expect((await store.list('guest'))[0]).toMatchObject({ status: 'recording', canPlay: true })
      expect((await store.sourceFile({ scope: 'guest', id: created.id })).byteLength).toBe(Buffer.byteLength('recoverable-media'))
    } finally { rename.mockRestore() }
    await expect(store.stop({ scope: 'guest', id: created.id })).resolves.toMatchObject({ status: 'complete', canPlay: true })
    expect(await readRecording(store, 'guest', created.id)).toEqual(Buffer.from('recoverable-media'))
  })

  it('keeps manifest publication retryable after the encrypted media file has been renamed', async () => {
    const store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('manifest-retry') })
    const publish = vi.spyOn(store, 'atomicManifest').mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'ENOSPC' }))

    try {
      await expect(store.stop({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_finalize_failed' })
      expect((await store.list('guest'))[0]).toMatchObject({ status: 'recording', canPlay: true })
      expect(fs.existsSync(encryptedMediaPath(store, 'guest', created.id, false))).toBe(true)
    } finally { publish.mockRestore() }
    await expect(store.stop({ scope: 'guest', id: created.id })).resolves.toMatchObject({ status: 'complete', canPlay: true })
  })

  it('recovers committed media when shutdown interrupts finalization after the media rename', async () => {
    let store = createStore()
    const created = await store.start(source)
    const committed = Buffer.from('committed-before-finalize-crash')
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: committed })

    await fs.promises.rename(
      encryptedMediaPath(store, 'guest', created.id),
      encryptedMediaPath(store, 'guest', created.id, false),
    )
    expect((await store.readManifest('guest', created.id)).manifest.status).toBe('recording')
    store = createStore()
    await store.initialize()

    const [recovered] = await store.list('guest')
    expect(recovered).toMatchObject({
      id: created.id,
      status: 'interrupted',
      failureCode: 'app_closed',
      byteLength: committed.length,
      chunkCount: 1,
      canPlay: true,
    })
    expect(await readRecording(store, 'guest', created.id)).toEqual(committed)
    expect(fs.existsSync(encryptedMediaPath(store, 'guest', created.id, false))).toBe(true)
    expect(fs.existsSync(encryptedMediaPath(store, 'guest', created.id))).toBe(false)
  })

  it('recovers a live recording after reopen and keeps only authenticated committed chunks', async () => {
    let store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('first-chunk') })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('second') })

    // Simulate a crash after an uncommitted encrypted tail was appended.
    writeFileSync(encryptedMediaPath(store, 'guest', created.id), Buffer.from('uncommitted'), { flag: 'a' })
    store = createStore()
    await store.initialize()

    const [recovered] = await store.list('guest')
    expect(recovered).toMatchObject({ status: 'interrupted', failureCode: 'app_closed', chunkCount: 2, canPlay: true })
    expect(await readRecording(store, 'guest', created.id)).toEqual(Buffer.from('first-chunksecond'))
    expect(await store.stop({ scope: 'guest', id: created.id })).toMatchObject({ status: 'interrupted' })
  })

  it('drops a damaged authenticated chunk and preserves only the preceding committed prefix', async () => {
    let store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('whole') })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 1, data: Buffer.from('damaged-tail') })
    const fd = openSync(encryptedMediaPath(store, 'guest', created.id), 'r+')
    try { ftruncateSync(fd, statSync(encryptedMediaPath(store, 'guest', created.id)).size - 5) } finally { closeSync(fd) }

    store = createStore()
    await store.initialize()
    const [recovered] = await store.list('guest')
    expect(recovered).toMatchObject({ status: 'interrupted', chunkCount: 1, byteLength: 5 })
    expect(await readRecording(store, 'guest', created.id)).toEqual(Buffer.from('whole'))
  })

  it('migrates v1 plaintext media and manifest before exposing local recording storage', async () => {
    const id = 'b30c1c4f-925e-4fc2-938a-03bb4ca12420'
    const recordDirectory = path.join(directory, scopeHash('guest'), id)
    fs.mkdirSync(recordDirectory, { recursive: true })
    const media = Buffer.from('legacy-webm-media')
    writeFileSync(path.join(recordDirectory, 'capture.webm'), media)
    writeFileSync(path.join(recordDirectory, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      id,
      scopeHash: scopeHash('guest'),
      runId: 'legacy-run',
      status: 'complete',
      startedAt: '2026-12-10T10:00:00.000Z',
      endedAt: '2026-12-10T10:00:05.000Z',
      recoveredAt: null,
      source: { id: 'screen:1:0', type: 'screen', name: 'Legacy display' },
      settings: { width: 1280, height: 720, fps: 30 },
      audio: { microphone: true, system: true, webcam: false },
      container: 'webm',
      byteLength: media.length,
      chunkSizes: [media.length],
      failureCode: null,
    }))

    const store = createStore()
    await store.initialize()
    const { manifest } = await store.readManifest('guest', id)
    expect(manifest).toMatchObject({
      schemaVersion: 3, status: 'complete', consentAttestation: null,
      createdAt: '2026-12-10T10:00:00.000Z', retentionPolicy: { mode: 'legacy-protected' },
      legacyProtection: { protected: true }, chunkDigests: [expect.any(String)],
    })
    expect(await readRecording(store, 'guest', id)).toEqual(media)
    expect(fs.existsSync(path.join(recordDirectory, 'manifest.json'))).toBe(false)
    expect(fs.existsSync(path.join(recordDirectory, 'capture.webm'))).toBe(false)
    expect(fs.existsSync(path.join(recordDirectory, 'manifest.enc'))).toBe(true)
    expect(readFileSync(path.join(recordDirectory, 'capture.webm.k2.enc')).includes(media)).toBe(false)

    await store.setRetentionPolicy({ scope: 'guest', policy: { mode: 'days', days: 7 } })
    const adoption = await store.adoptLegacyRetention('guest')
    expect(adoption).toMatchObject({ adopted: 1, policy: { mode: 'days', days: 7 } })
    const adopted = (await store.readManifest('guest', id)).manifest
    expect(adopted).toMatchObject({
      createdAt: '2026-12-10T10:00:00.000Z',
      retentionPolicy: {
        mode: 'days', days: 7, anchorAt: '2026-12-10T10:00:00.000Z', source: 'explicit-legacy-adoption',
      },
      legacyProtection: { protected: false, adoptedAt: expect.any(String) },
    })
    expect(adopted.startedAt).toBe('2026-12-10T10:00:00.000Z')
    expect(await readRecording(store, 'guest', id)).toEqual(media)
  })

  it.each([31, 91])('protects a %i-day-old schema-v2 recording with no explicit retention during key rotation', async ageDays => {
    const now = Date.parse('2026-12-17T12:00:00.000Z')
    const startedAt = new Date(now - ageDays * 24 * 60 * 60 * 1000).toISOString()
    const sharedKey = crypto.randomBytes(32)
    const media = Buffer.from(`schema-v2-${ageDays}-day-private-media`)
    const legacyStore = createStore({ now: () => now })
    const legacy = writeSchemaV2Recording(legacyStore, { startedAt, media, sharedKey })

    const migratedStore = createStore({ now: () => now })
    const records = await migratedStore.list('guest')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      id: legacy.id,
      status: 'complete',
      byteLength: media.length,
      retentionPolicy: { mode: 'legacy-protected' },
    })
    const { manifest } = await migratedStore.readManifest('guest', legacy.id)
    expect(manifest).toMatchObject({
      schemaVersion: 3,
      keyVersion: 2,
      retentionPolicy: { mode: 'legacy-protected' },
      legacyProtection: { protected: true, sourceSchemaVersion: 2 },
    })
    expect(manifest.createdAt).toBe(startedAt)
    expect(await readRecording(migratedStore, 'guest', legacy.id)).toEqual(media)
    expect(fs.existsSync(path.join(legacy.recordDirectory, 'capture.webm.enc'))).toBe(false)
    expect(fs.existsSync(path.join(legacy.recordDirectory, 'capture.webm.k2.enc'))).toBe(true)
  })

  it('keeps a schema-v2 legacy-protected record beyond 90 days even when it also has an explicit policy', async () => {
    const now = Date.parse('2026-12-17T12:00:00.000Z')
    const startedAt = new Date(now - 91 * 24 * 60 * 60 * 1000).toISOString()
    const sharedKey = crypto.randomBytes(32)
    const legacyProtection = { protected: true, protectedAt: startedAt, sourceSchemaVersion: 2 }
    const media = Buffer.from('already-protected-schema-v2-media')
    const legacyStore = createStore({ now: () => now })
    const legacy = writeSchemaV2Recording(legacyStore, {
      startedAt, media, sharedKey,
      retentionPolicy: { mode: 'days', days: 30, anchorAt: startedAt, source: 'existing-policy' },
      legacyProtection,
    })

    const migratedStore = createStore({ now: () => now })
    const [record] = await migratedStore.list('guest')
    expect(record).toMatchObject({ id: legacy.id, status: 'complete', retentionPolicy: { mode: 'legacy-protected' } })
    const { manifest } = await migratedStore.readManifest('guest', legacy.id)
    expect(manifest.retentionPolicy).toEqual({ mode: 'legacy-protected' })
    expect(manifest.legacyProtection).toEqual(legacyProtection)
    expect(await readRecording(migratedStore, 'guest', legacy.id)).toEqual(media)
  })

  it('keeps existing retention unchanged when the account policy changes and scopes the policy per account', async () => {
    let now = Date.parse('2026-12-17T12:00:00.000Z')
    const store = createStore({ now: () => now })
    const finish = async runId => {
      const created = await store.start({ ...source, runId })
      await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from(runId) })
      await store.stop({ scope: 'guest', id: created.id })
      return created
    }

    expect(await store.getRetentionPolicy('guest')).toEqual({ mode: 'days', days: 30 })
    const defaultRecord = await finish('default-30-day')
    await store.setRetentionPolicy({ scope: 'guest', policy: { mode: 'days', days: 90 } })
    const longerRecord = await finish('longer-90-day')
    expect(await store.getRetentionPolicy('account-b')).toEqual({ mode: 'days', days: 30 })
    await store.setRetentionPolicy({ scope: 'guest', policy: { mode: 'keep-until-deleted' } })
    const retainedRecord = await finish('keep-forever')

    const first = (await store.readManifest('guest', defaultRecord.id)).manifest
    const second = (await store.readManifest('guest', longerRecord.id)).manifest
    const third = (await store.readManifest('guest', retainedRecord.id)).manifest
    expect(first.retentionPolicy).toMatchObject({ mode: 'days', days: 30, source: 'account-setting' })
    expect(second.retentionPolicy).toMatchObject({ mode: 'days', days: 90, source: 'account-setting' })
    expect(third.retentionPolicy).toMatchObject({ mode: 'keep-until-deleted', source: 'account-setting' })
    expect(first.createdAt).toBe(new Date(now).toISOString())
    expect(second.createdAt).toBe(first.createdAt)
    expect(third.createdAt).toBe(first.createdAt)

    now += RETENTION_MS + 1
    expect(await store.cleanupExpired()).toBe(1)
    expect(fs.existsSync(store.recordingDirectory('guest', defaultRecord.id))).toBe(false)
    expect((await store.readManifest('guest', longerRecord.id)).manifest.retentionPolicy.days).toBe(90)
    expect((await store.readManifest('guest', retainedRecord.id)).manifest.retentionPolicy.mode).toBe('keep-until-deleted')
  })

  it('fails closed when secure storage is unavailable or has no recognized OS backend but still permits deletion', async () => {
    for (const insecureStorage of [
      { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' },
      { ...safeStorage, getSelectedStorageBackend: () => 'unknown' },
      { isEncryptionAvailable: () => true, encryptString: safeStorage.encryptString, decryptString: safeStorage.decryptString },
    ]) {
      const store = createStore({ platform: 'linux', safeStorage: insecureStorage })
      await expect(store.start(source)).rejects.toMatchObject({ code: 'recording_secure_storage_unavailable' })
      expect(await store.securityStatus()).toEqual({ available: false, code: 'recording_secure_storage_unavailable' })
      await expect(store.deleteAll({ scope: 'guest' })).resolves.toEqual({ deleted: true, count: 0 })
    }
    const windowsStorage = {
      isEncryptionAvailable: () => true,
      encryptString: safeStorage.encryptString,
      decryptString: safeStorage.decryptString,
    }
    const windowsStore = createStore({ platform: 'win32', safeStorage: windowsStorage })
    await expect(windowsStore.start(source)).resolves.toMatchObject({ status: 'recording' })
  })

  it('fails closed instead of treating an inaccessible legacy manifest as absent', async () => {
    const id = 'b30c1c4f-925e-4fc2-938a-03bb4ca12420'
    const recordDirectory = path.join(directory, scopeHash('guest'), id)
    const manifestPath = path.join(recordDirectory, 'manifest.json')
    fs.mkdirSync(recordDirectory, { recursive: true })
    writeFileSync(path.join(recordDirectory, 'capture.webm'), Buffer.from('legacy'))
    writeFileSync(manifestPath, '{}')
    const originalAccess = fs.promises.access.bind(fs.promises)
    const access = vi.spyOn(fs.promises, 'access').mockImplementation((filename, ...args) => {
      if (String(filename) === manifestPath) return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
      return originalAccess(filename, ...args)
    })
    try {
      await expect(createStore().initialize()).rejects.toMatchObject({ code: 'EACCES' })
    } finally { access.mockRestore() }
    expect(readFileSync(path.join(recordDirectory, 'capture.webm'))).toEqual(Buffer.from('legacy'))
  })

  it('keeps legacy plaintext intact if encrypted output fails post-migration verification', async () => {
    const id = 'b30c1c4f-925e-4fc2-938a-03bb4ca12420'
    const recordDirectory = path.join(directory, scopeHash('guest'), id)
    const media = Buffer.from('verify-before-cleanup')
    fs.mkdirSync(recordDirectory, { recursive: true })
    writeFileSync(path.join(recordDirectory, 'capture.webm'), media)
    writeFileSync(path.join(recordDirectory, 'manifest.json'), JSON.stringify({
      schemaVersion: 1, id, scopeHash: scopeHash('guest'), runId: 'legacy-run', status: 'complete',
      startedAt: '2026-12-10T10:00:00.000Z', endedAt: '2026-12-10T10:00:05.000Z', recoveredAt: null,
      source: { id: 'screen:1:0', type: 'screen', name: 'Legacy display' },
      settings: { width: 1280, height: 720, fps: 30 }, audio: { microphone: true, system: true, webcam: false },
      container: 'webm', byteLength: media.length, chunkSizes: [media.length], failureCode: null,
    }))
    const store = createStore()
    vi.spyOn(store, 'verifyEncryptedMedia').mockRejectedValueOnce(Object.assign(new Error('integrity'), { code: 'recording_media_integrity_error' }))

    await expect(store.initialize()).rejects.toMatchObject({ code: 'recording_media_integrity_error' })
    expect(readFileSync(path.join(recordDirectory, 'capture.webm'))).toEqual(media)
    expect(fs.existsSync(path.join(recordDirectory, 'manifest.json'))).toBe(true)
  })

  it('removes an obsolete shared-key file only after confirming no legacy encrypted recording depends on it', async () => {
    const store = createStore()
    writeFileSync(store.keyFilePath, Buffer.from('obsolete key with no recordings'))
    await expect(store.initialize()).resolves.toBeUndefined()
    expect(fs.existsSync(store.keyFilePath)).toBe(false)
  })

  it('does not silently create a replacement key when encrypted recordings exist without their key', async () => {
    let store = createStore()
    const created = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('private') })
    rmSync(store.accountKeyPath(scopeHash('guest')))
    store = createStore()
    await expect(store.initialize()).rejects.toMatchObject({ code: 'recording_encryption_key_missing' })
    await expect(store.list('guest')).rejects.toMatchObject({ code: 'recording_encryption_key_missing' })
    await expect(store.deleteAll({ scope: 'guest' })).resolves.toEqual({ deleted: true, count: 1 })
    expect(fs.existsSync(store.scopeDirectory('guest'))).toBe(false)
  })

  it('checks free space before start and before each encrypted durable chunk write', async () => {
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

  it('removes an account key and encrypted retention policy only after all scoped media is deleted', async () => {
    const store = createStore()
    const scope = 'account-to-delete'
    const created = await store.start({ ...source, scope })
    await store.appendChunk({ scope, id: created.id, index: 0, data: Buffer.from('private-media') })
    await store.stop({ scope, id: created.id })
    await store.setRetentionPolicy({ scope, policy: { mode: 'keep-until-deleted' } })
    const keyPath = store.accountKeyPath(scopeHash(scope))
    const policyPath = path.join(store.scopeDirectory(scope), 'retention-policy.enc')
    const orphanDirectory = path.join(store.scopeDirectory(scope), 'unrecognized-recovery-leftover')
    fs.mkdirSync(orphanDirectory)
    writeFileSync(path.join(orphanDirectory, 'encrypted-fragment'), Buffer.from('orphaned-ciphertext'))
    expect(fs.existsSync(keyPath)).toBe(true)
    expect(fs.existsSync(policyPath)).toBe(true)

    await expect(store.deleteAll({ scope, deleteKey: true })).resolves.toEqual({ deleted: true, count: 1 })
    expect(fs.existsSync(store.scopeDirectory(scope))).toBe(false)
    expect(fs.existsSync(keyPath)).toBe(false)
    expect(fs.existsSync(policyPath)).toBe(false)
    expect(fs.existsSync(orphanDirectory)).toBe(false)
    expect(store.accountKeys.has(scopeHash(scope))).toBe(false)
  })

  it('retains the account key when scoped media removal fails before account deletion completes', async () => {
    const store = createStore({ beforeRecordingRemove: vi.fn(() => { throw new Error('synthetic removal failure') }) })
    const scope = 'account-removal-failure'
    const created = await store.start({ ...source, scope })
    await store.appendChunk({ scope, id: created.id, index: 0, data: Buffer.from('private-media') })
    await store.stop({ scope, id: created.id })
    const keyPath = store.accountKeyPath(scopeHash(scope))
    const manifestPath = store.manifestPath(scope, created.id)

    await expect(store.deleteAll({ scope, deleteKey: true }))
      .rejects.toMatchObject({ code: 'recordings_delete_all_failed' })
    expect(fs.existsSync(keyPath)).toBe(true)
    expect(fs.existsSync(manifestPath)).toBe(true)
    expect((await store.readManifest(scope, created.id)).manifest.status).toBe('complete')
  })

  it('isolates recordings by scope and refuses traversal-shaped ids/scopes', async () => {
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

  it('deletes only the requested account scope in bulk', async () => {
    const store = createStore()
    const guest = await store.start(source)
    const other = await store.start({ ...source, scope: 'account-2' })
    await store.stop({ scope: 'guest', id: guest.id, failureCode: 'app_closed' })
    await store.stop({ scope: 'account-2', id: other.id, failureCode: 'app_closed' })
    await expect(store.deleteAll({ scope: 'guest' })).resolves.toEqual({ deleted: true, count: 1 })
    await expect(store.list('account-2')).resolves.toHaveLength(1)
    expect(fs.existsSync(store.scopeDirectory('guest'))).toBe(false)
  })

  it('expires completed recordings after 30 days but does not expire an active capture', async () => {
    let now = Date.parse('2026-12-17T12:00:00.000Z') - RETENTION_MS - 1
    const store = createStore({ now: () => now })
    const expired = await store.start(source)
    await store.appendChunk({ scope: 'guest', id: expired.id, index: 0, data: Buffer.from('expired') })
    await store.stop({ scope: 'guest', id: expired.id })

    now += RETENTION_MS + 2
    const fresh = await store.start({ ...source, runId: 'fresh-run' })
    await store.appendChunk({ scope: 'guest', id: fresh.id, index: 0, data: Buffer.from('fresh') })
    expect(await store.cleanupExpired()).toBe(1)
    expect(await store.list('guest')).toMatchObject([
      { id: fresh.id, status: 'recording', canPlay: true },
    ])
    expect(fs.existsSync(store.recordingDirectory('guest', expired.id))).toBe(false)
  })

  it('persists an interrupted stop without falsely setting a completion timestamp', async () => {
    const store = createStore()
    const created = await store.start(source)
    await expect(store.delete({ scope: 'guest', id: created.id })).rejects.toMatchObject({ code: 'recording_active' })
    await expect(store.stop({ scope: 'guest', id: created.id, failureCode: { code: 'bad-shape' } }))
      .rejects.toMatchObject({ code: 'invalid_recording_failure_code' })
    await store.appendChunk({ scope: 'guest', id: created.id, index: 0, data: Buffer.from('partial-video') })
    const stopped = await store.stop({ scope: 'guest', id: created.id, failureCode: 'disk_full' })
    expect(stopped).toMatchObject({ status: 'interrupted', failureCode: 'disk_full', canPlay: true, endedAt: null })
    expect(await readRecording(store, 'guest', created.id)).toEqual(Buffer.from('partial-video'))
  })
})
