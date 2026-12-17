// Local-first desktop media store. Media bytes never enter the transcript/session
// SQLite tables and this module has no network/upload path.
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const crypto = require('node:crypto')

const MiB = 1024 * 1024
const RECORDING_SCHEMA_VERSION = 1
const MIN_START_FREE_BYTES = 512 * MiB
const DISK_RESERVE_BYTES = 256 * MiB
const MAX_CHUNK_BYTES = 64 * MiB
const MAX_SOURCE_NAME_CHARS = 160
const VALID_SCOPE = /^[a-zA-Z0-9._-]{1,160}$/
const VALID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VALID_FAILURE_CODE = /^[a-z][a-z0-9_]{0,63}$/

const fail = code => Object.assign(new Error(code), { code })
const scopeHash = scope => crypto.createHash('sha256').update(String(scope)).digest('hex')
const isoNow = () => new Date().toISOString()

function validateScope(scope) {
  if (typeof scope !== 'string' || !VALID_SCOPE.test(scope)) throw fail('invalid_scope')
  return scope
}

function validateId(id) {
  if (typeof id !== 'string' || !VALID_ID.test(id)) throw fail('invalid_recording_id')
  return id.toLowerCase()
}

function normalizeChunk(data) {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof ArrayBuffer) return Buffer.from(data)
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  throw fail('invalid_recording_chunk')
}

function safeFilePart(value, fallback) {
  if (typeof value !== 'string') return fallback
  return value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, MAX_SOURCE_NAME_CHARS).trim() || fallback
}

function totalBytes(chunkSizes) {
  return chunkSizes.reduce((sum, size) => sum + size, 0)
}

async function syncDirectory(directory) {
  // Directory fsync is supported on POSIX but not consistently on Windows.
  try {
    const handle = await fsp.open(directory, 'r')
    try { await handle.sync() } finally { await handle.close() }
  } catch {}
}

class RecordingStore {
  constructor(directory, {
    getFreeBytes = async target => {
      const stats = await fsp.statfs(target)
      return Number(stats.bavail) * Number(stats.bsize)
    },
    now = Date.now,
    randomUUID = crypto.randomUUID,
    minStartFreeBytes = MIN_START_FREE_BYTES,
    diskReserveBytes = DISK_RESERVE_BYTES,
    maxChunkBytes = MAX_CHUNK_BYTES,
  } = {}) {
    if (typeof directory !== 'string' || !directory) throw fail('recordings_directory_invalid')
    this.directory = path.resolve(directory)
    this.getFreeBytes = getFreeBytes
    this.now = now
    this.randomUUID = randomUUID
    this.minStartFreeBytes = minStartFreeBytes
    this.diskReserveBytes = diskReserveBytes
    this.maxChunkBytes = maxChunkBytes
    this.locks = new Map()
    this.initialized = false
    this.initializing = null
  }

  async initialize() {
    if (this.initialized) return
    if (this.initializing) return this.initializing
    const initializing = (async () => {
      await fsp.mkdir(this.directory, { recursive: true, mode: 0o700 })
      for (const scopeEntry of await fsp.readdir(this.directory, { withFileTypes: true })) {
        if (!scopeEntry.isDirectory() || !/^[a-f0-9]{64}$/.test(scopeEntry.name)) continue
        const scopeDirectory = path.join(this.directory, scopeEntry.name)
        for (const entry of await fsp.readdir(scopeDirectory, { withFileTypes: true })) {
          if (!entry.isDirectory() || !VALID_ID.test(entry.name)) continue
          await this.recover(path.join(scopeDirectory, entry.name), scopeEntry.name)
        }
      }
      this.initialized = true
    })()
    this.initializing = initializing
    try { await initializing } finally {
      if (this.initializing === initializing) this.initializing = null
    }
  }

  scopeDirectory(scope) {
    return path.join(this.directory, scopeHash(validateScope(scope)))
  }

  recordingDirectory(scope, id) {
    return path.join(this.scopeDirectory(scope), validateId(id))
  }

  manifestPath(scope, id) {
    return path.join(this.recordingDirectory(scope, id), 'manifest.json')
  }

  async assertFreeSpace(target, requiredBytes) {
    let freeBytes
    try { freeBytes = Number(await this.getFreeBytes(target)) } catch { throw fail('disk_space_unavailable') }
    if (!Number.isFinite(freeBytes) || freeBytes < requiredBytes) throw fail('insufficient_disk_space')
    return freeBytes
  }

  async atomicManifest(directory, manifest) {
    const target = path.join(directory, 'manifest.json')
    const temporary = path.join(directory, `manifest.${process.pid}.${this.randomUUID()}.tmp`)
    let handle
    try {
      handle = await fsp.open(temporary, 'wx', 0o600)
      await handle.writeFile(JSON.stringify(manifest), 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      await fsp.rename(temporary, target)
      await syncDirectory(directory)
    } catch (error) {
      try { await handle?.close() } catch {}
      try { await fsp.rm(temporary, { force: true }) } catch {}
      throw error
    }
  }

  async readManifest(scope, id) {
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    const directory = this.recordingDirectory(normalizedScope, normalizedId)
    let manifest
    try { manifest = JSON.parse(await fsp.readFile(path.join(directory, 'manifest.json'), 'utf8')) }
    catch (error) {
      if (error?.code === 'ENOENT') throw fail('recording_not_found')
      throw fail('recording_manifest_invalid')
    }
    if (manifest?.schemaVersion !== RECORDING_SCHEMA_VERSION
      || manifest.id !== normalizedId
      || manifest.scopeHash !== scopeHash(normalizedScope)
      || !Array.isArray(manifest.chunkSizes)
      || !['recording', 'complete', 'interrupted', 'failed'].includes(manifest.status)) {
      throw fail('recording_manifest_invalid')
    }
    return { manifest, directory }
  }

  async withLock(scope, id, operation) {
    const key = `${scopeHash(validateScope(scope))}:${validateId(id)}`
    const previous = this.locks.get(key) || Promise.resolve()
    const next = previous.then(operation, operation)
    this.locks.set(key, next)
    try { return await next } finally { if (this.locks.get(key) === next) this.locks.delete(key) }
  }

  async start({ scope, runId, sourceId, sourceName, sourceType, width = 1280, height = 720, fps = 30, webcam = false } = {}) {
    await this.initialize()
    validateScope(scope)
    if (typeof runId !== 'string' || !runId.trim() || runId.length > 180) throw fail('invalid_run_id')
    if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 512) throw fail('recording_source_invalid')
    if (!['screen', 'window'].includes(sourceType)) throw fail('recording_source_invalid')
    if (![1280, 1920].includes(width) || ![720, 1080].includes(height) || (width === 1280) !== (height === 720)) throw fail('recording_resolution_invalid')
    if (fps !== 30) throw fail('recording_fps_invalid')
    await this.assertFreeSpace(this.directory, this.minStartFreeBytes)

    const id = String(this.randomUUID()).toLowerCase()
    validateId(id)
    const scopeDirectory = this.scopeDirectory(scope)
    await fsp.mkdir(scopeDirectory, { recursive: true, mode: 0o700 })
    const directory = this.recordingDirectory(scope, id)
    await fsp.mkdir(directory, { recursive: false, mode: 0o700 })
    const partPath = path.join(directory, 'capture.webm.part')
    try {
      const media = await fsp.open(partPath, 'wx', 0o600)
      try { await media.sync() } finally { await media.close() }
      const manifest = {
        schemaVersion: RECORDING_SCHEMA_VERSION,
        id,
        scopeHash: scopeHash(scope),
        runId: runId.trim(),
        status: 'recording',
        startedAt: new Date(this.now()).toISOString(),
        endedAt: null,
        recoveredAt: null,
        source: { id: sourceId, type: sourceType, name: safeFilePart(sourceName, sourceType === 'screen' ? 'Screen' : 'Window') },
        settings: { width, height, fps },
        audio: { microphone: true, system: true, webcam: webcam === true },
        container: 'webm',
        byteLength: 0,
        chunkSizes: [],
        failureCode: null,
      }
      await this.atomicManifest(directory, manifest)
      await syncDirectory(path.dirname(directory))
      return this.toSummary(manifest)
    } catch (error) {
      try { await fsp.rm(directory, { recursive: true, force: true }) } catch {}
      if (error?.code === 'ENOSPC') throw fail('insufficient_disk_space')
      throw error
    }
  }

  async appendChunk({ scope, id, index, data } = {}) {
    await this.initialize()
    return this.withLock(scope, id, async () => {
      const { manifest, directory } = await this.readManifest(scope, id)
      if (manifest.status !== 'recording') throw fail('recording_not_active')
      const bytes = normalizeChunk(data)
      if (!bytes.length) return { accepted: false, chunkCount: manifest.chunkSizes.length, byteLength: manifest.byteLength }
      if (bytes.length > this.maxChunkBytes) throw fail('recording_chunk_too_large')
      if (!Number.isInteger(index) || index !== manifest.chunkSizes.length) throw fail('recording_chunk_out_of_order')
      await this.assertFreeSpace(this.directory, this.diskReserveBytes + bytes.length)

      const partPath = path.join(directory, 'capture.webm.part')
      const offset = totalBytes(manifest.chunkSizes)
      let handle
      try {
        handle = await fsp.open(partPath, 'r+')
        const stat = await handle.stat()
        if (stat.size !== offset) throw fail('recording_media_integrity_error')
        let written = 0
        while (written < bytes.length) {
          const result = await handle.write(bytes, written, bytes.length - written, offset + written)
          if (!result.bytesWritten) throw fail('recording_media_write_failed')
          written += result.bytesWritten
        }
        await handle.sync()
        const next = {
          ...manifest,
          byteLength: offset + bytes.length,
          chunkSizes: [...manifest.chunkSizes, bytes.length],
        }
        try { await this.atomicManifest(directory, next) }
        catch (error) {
          await handle.truncate(offset)
          await handle.sync()
          throw error
        }
        return { accepted: true, chunkCount: next.chunkSizes.length, byteLength: next.byteLength }
      } catch (error) {
        if (handle) {
          try { await handle.truncate(offset); await handle.sync() } catch {}
        }
        if (error?.code === 'ENOSPC') throw fail('disk_full')
        if (error?.code) throw error
        throw fail('recording_media_write_failed')
      } finally {
        try { await handle?.close() } catch {}
      }
    })
  }

  async stop({ scope, id, failureCode = null } = {}) {
    if (failureCode !== null && (typeof failureCode !== 'string' || !VALID_FAILURE_CODE.test(failureCode))) {
      throw fail('invalid_recording_failure_code')
    }
    await this.initialize()
    return this.withLock(scope, id, async () => {
      const { manifest, directory } = await this.readManifest(scope, id)
      if (manifest.status !== 'recording') return this.toSummary(manifest)
      const partPath = path.join(directory, 'capture.webm.part')
      const sourcePath = path.join(directory, 'capture.webm')
      try {
        const media = await fsp.open(partPath, 'r+')
        try { await media.sync() } finally { await media.close() }
        await fsp.rename(partPath, sourcePath)
        await syncDirectory(directory)
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          // Keep the manifest in recording state until the media rename succeeds.
          // Marking it interrupted here would make the controller's retry a no-op.
          throw fail('recording_finalize_failed')
        }
      }
      const next = {
        ...manifest,
        status: failureCode ? 'interrupted' : manifest.byteLength > 0 ? 'complete' : 'interrupted',
        endedAt: failureCode ? null : new Date(this.now()).toISOString(),
        recoveredAt: null,
        failureCode: failureCode || (manifest.byteLength > 0 ? null : 'empty_recording'),
      }
      try { await this.atomicManifest(directory, next) }
      catch { throw fail('recording_finalize_failed') }
      return this.toSummary(next)
    })
  }

  async recover(directory, expectedScopeHash) {
    let manifest
    try { manifest = JSON.parse(await fsp.readFile(path.join(directory, 'manifest.json'), 'utf8')) }
    catch { return }
    if (manifest?.schemaVersion !== RECORDING_SCHEMA_VERSION
      || !VALID_ID.test(manifest.id || '')
      || path.basename(directory) !== manifest.id
      || manifest.scopeHash !== expectedScopeHash
      || !Array.isArray(manifest.chunkSizes)
      || !['recording', 'complete', 'interrupted', 'failed'].includes(manifest.status)) return

    const partPath = path.join(directory, 'capture.webm.part')
    const sourcePath = path.join(directory, 'capture.webm')
    if (manifest.status !== 'recording') return
    let mediaPath = await fsp.access(sourcePath).then(() => sourcePath, () => partPath)
    let actualBytes = 0
    try { actualBytes = (await fsp.stat(mediaPath)).size } catch {}
    let retainedSizes = []
    let retainedBytes = 0
    for (const size of manifest.chunkSizes) {
      if (!Number.isSafeInteger(size) || size < 0 || retainedBytes + size > actualBytes) break
      retainedSizes.push(size)
      retainedBytes += size
    }
    try {
      const media = await fsp.open(mediaPath, 'r+')
      try { await media.truncate(retainedBytes); await media.sync() } finally { await media.close() }
      if (mediaPath === partPath) {
        await fsp.rename(partPath, sourcePath)
        await syncDirectory(directory)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') return
      mediaPath = sourcePath
    }
    const recovered = {
      ...manifest,
      status: retainedBytes > 0 ? 'interrupted' : 'failed',
      endedAt: null,
      recoveredAt: isoNow(),
      byteLength: retainedBytes,
      chunkSizes: retainedSizes,
      failureCode: retainedBytes > 0 ? 'app_closed' : 'no_media_recovered',
    }
    await this.atomicManifest(directory, recovered).catch(() => {})
  }

  toSummary(manifest) {
    const started = Date.parse(manifest.startedAt)
    const ended = Date.parse(manifest.endedAt)
    return {
      id: manifest.id,
      runId: manifest.runId,
      status: manifest.status,
      startedAt: manifest.startedAt,
      endedAt: manifest.endedAt,
      recoveredAt: manifest.recoveredAt,
      durationMs: Number.isFinite(started) && Number.isFinite(ended) ? Math.max(0, ended - started) : null,
      source: { type: manifest.source?.type, name: manifest.source?.name },
      settings: { ...manifest.settings },
      audio: { ...manifest.audio },
      container: manifest.container,
      byteLength: manifest.byteLength,
      chunkCount: manifest.chunkSizes?.length || 0,
      failureCode: manifest.failureCode || null,
      canPlay: manifest.byteLength > 0,
    }
  }

  async list(scope) {
    await this.initialize()
    validateScope(scope)
    const directory = this.scopeDirectory(scope)
    let entries = []
    try { entries = await fsp.readdir(directory, { withFileTypes: true }) }
    catch (error) { if (error?.code !== 'ENOENT') throw fail('recordings_list_failed') }
    const records = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !VALID_ID.test(entry.name)) continue
      try {
        const { manifest } = await this.readManifest(scope, entry.name)
        records.push(this.toSummary(manifest))
      } catch {}
    }
    records.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    return records
  }

  async sourceFile({ scope, id } = {}) {
    await this.initialize()
    const { manifest, directory } = await this.readManifest(scope, id)
    if (manifest.byteLength <= 0) throw fail('recording_media_unavailable')
    const sourcePath = path.join(directory, 'capture.webm')
    const partPath = path.join(directory, 'capture.webm.part')
    const mediaPath = await fsp.access(sourcePath).then(() => sourcePath, () => partPath)
    let stat
    try { stat = await fsp.stat(mediaPath) } catch { throw fail('recording_media_unavailable') }
    if (!stat.isFile() || stat.size < manifest.byteLength) throw fail('recording_media_integrity_error')
    return { path: mediaPath, byteLength: manifest.byteLength, status: manifest.status, id: manifest.id }
  }

  async delete({ scope, id } = {}) {
    await this.initialize()
    return this.withLock(scope, id, async () => {
      const { manifest, directory } = await this.readManifest(scope, id)
      if (manifest.status === 'recording') throw fail('recording_active')
      await fsp.rm(directory, { recursive: true, force: false })
      await syncDirectory(path.dirname(directory))
      return { deleted: true, id: manifest.id }
    })
  }
}

module.exports = {
  RecordingStore,
  RECORDING_SCHEMA_VERSION,
  MIN_START_FREE_BYTES,
  DISK_RESERVE_BYTES,
  MAX_CHUNK_BYTES,
  scopeHash,
}
