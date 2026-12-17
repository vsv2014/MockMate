// Local-first desktop media store. App-managed media and manifests are encrypted
// at rest with AES-256-GCM. The data key is wrapped by Electron safeStorage; this
// module has no network/upload path and never writes plaintext recordings.
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')

const MiB = 1024 * 1024
const RECORDING_SCHEMA_VERSION = 2
const LEGACY_RECORDING_SCHEMA_VERSION = 1
const MIN_START_FREE_BYTES = 512 * MiB
const DISK_RESERVE_BYTES = 256 * MiB
const MAX_CHUNK_BYTES = 64 * MiB
const MAX_MANIFEST_BYTES = 16 * MiB
const MAX_MANIFEST_CHUNKS = 1_000_000
const MAX_SOURCE_NAME_CHARS = 160
const LEGACY_FALLBACK_CHUNK_BYTES = 8 * MiB
const RETENTION_DAYS = 30
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000
const RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000
const KEY_FILE_NAME = 'recording-key-v1.bin'
const MANIFEST_FILE_NAME = 'manifest.enc'
const LEGACY_MANIFEST_FILE_NAME = 'manifest.json'
const MEDIA_FILE_NAME = 'capture.webm.enc'
const PART_FILE_NAME = 'capture.webm.enc.part'
const LEGACY_MEDIA_FILE_NAME = 'capture.webm'
const LEGACY_PART_FILE_NAME = 'capture.webm.part'
const MANIFEST_MAGIC = Buffer.from('MMRMAN1!')
const CHUNK_MAGIC = Buffer.from('MMRC')
const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16
const CHUNK_HEADER_BYTES = CHUNK_MAGIC.length + 4 + GCM_IV_BYTES
const CHUNK_RECORD_OVERHEAD = CHUNK_HEADER_BYTES + GCM_TAG_BYTES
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

function isSafeStorageAvailable(safeStorage, platform) {
  try {
    const encryptionAvailable = typeof safeStorage?.isEncryptionAvailable === 'function'
      && safeStorage.isEncryptionAvailable() === true
    // Electron exposes backend selection on Linux; Windows and macOS use their
    // native secure-storage implementations and may not expose this method.
    const backend = platform === 'linux' ? safeStorage?.getSelectedStorageBackend?.() : null
    const secureBackend = platform !== 'linux'
      || (typeof backend === 'string' && backend !== 'basic_text' && backend !== 'unknown')
    return encryptionAvailable
      && secureBackend
      && typeof safeStorage.encryptString === 'function'
      && typeof safeStorage.decryptString === 'function'
  } catch { return false }
}

function plainBytes(chunkSizes) {
  let total = 0
  for (const size of chunkSizes) {
    if (!Number.isSafeInteger(size) || size < 0 || total + size > Number.MAX_SAFE_INTEGER) throw fail('recording_manifest_invalid')
    total += size
  }
  return total
}

function encryptedBytes(chunkSizes) {
  let total = 0
  for (const size of chunkSizes) {
    if (!Number.isSafeInteger(size) || size < 0 || total + size + CHUNK_RECORD_OVERHEAD > Number.MAX_SAFE_INTEGER) {
      throw fail('recording_manifest_invalid')
    }
    total += size + CHUNK_RECORD_OVERHEAD
  }
  return total
}

function chunkOffset(chunkSizes, index = chunkSizes.length) {
  let offset = 0
  for (let i = 0; i < index; i += 1) offset += chunkSizes[i] + CHUNK_RECORD_OVERHEAD
  if (!Number.isSafeInteger(offset)) throw fail('recording_manifest_invalid')
  return offset
}

function splitSizes(byteLength, maxChunkBytes = LEGACY_FALLBACK_CHUNK_BYTES) {
  const sizes = []
  let remaining = Math.max(0, Math.floor(byteLength))
  while (remaining > 0) {
    const next = Math.min(remaining, maxChunkBytes)
    sizes.push(next)
    remaining -= next
  }
  return sizes
}

async function syncDirectory(directory) {
  // Directory fsync is supported on POSIX but not consistently on Windows.
  try {
    const handle = await fsp.open(directory, 'r')
    try { await handle.sync() } finally { await handle.close() }
  } catch {}
}

async function exists(filename) {
  try { await fsp.access(filename); return true }
  catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function readExactly(handle, length, position) {
  const output = Buffer.alloc(length)
  let read = 0
  while (read < length) {
    const result = await handle.read(output, read, length - read, position + read)
    if (!result.bytesRead) break
    read += result.bytesRead
  }
  return read === length ? output : output.subarray(0, read)
}

async function writeExactly(handle, bytes, position) {
  let written = 0
  while (written < bytes.length) {
    const result = await handle.write(bytes, written, bytes.length - written, position + written)
    if (!result.bytesWritten) throw fail('recording_media_write_failed')
    written += result.bytesWritten
  }
}

class RecordingStore {
  constructor(directory, {
    safeStorage,
    platform = process.platform,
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
    this.safeStorage = safeStorage
    this.platform = platform
    this.getFreeBytes = getFreeBytes
    this.now = now
    this.randomUUID = randomUUID
    this.minStartFreeBytes = minStartFreeBytes
    this.diskReserveBytes = diskReserveBytes
    this.maxChunkBytes = maxChunkBytes
    this.key = null
    this.scopeLocks = new Map()
    this.initialized = false
    this.initializing = null
    this.lastRetentionSweepAt = Number.NEGATIVE_INFINITY
  }

  get keyFilePath() { return path.join(this.directory, KEY_FILE_NAME) }

  async initialize() {
    if (this.initialized) return
    if (this.initializing) return this.initializing
    const initializing = (async () => {
      await fsp.mkdir(this.directory, { recursive: true, mode: 0o700 })
      await this.loadOrCreateKey()
      const recordingDirectories = await this.recordingDirectories()
      for (const item of recordingDirectories) await this.migrateLegacyDirectory(item)
      for (const item of await this.recordingDirectories()) await this.recover(item.directory, item.scopeHash, item.id)
      await this.cleanupExpiredInternal({ force: true })
      this.initialized = true
    })()
    this.initializing = initializing
    try { await initializing } finally {
      if (this.initializing === initializing) this.initializing = null
    }
  }

  async securityStatus() {
    try {
      await this.initialize()
      return { available: true, code: null }
    } catch (error) {
      return { available: false, code: error?.code || 'recording_secure_storage_unavailable' }
    }
  }

  async loadOrCreateKey() {
    if (this.key) return this.key
    if (!isSafeStorageAvailable(this.safeStorage, this.platform)) throw fail('recording_secure_storage_unavailable')

    try {
      const wrapped = await fsp.readFile(this.keyFilePath)
      let encoded
      try { encoded = this.safeStorage.decryptString(wrapped) } catch { throw fail('recording_encryption_key_unavailable') }
      const key = Buffer.from(String(encoded), 'base64')
      if (key.length !== 32) throw fail('recording_encryption_key_unavailable')
      this.key = key
      return key
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        if (error?.code === 'recording_encryption_key_unavailable') throw error
        throw fail('recording_secure_storage_unavailable')
      }
    }

    if (await this.hasEncryptedData()) throw fail('recording_encryption_key_missing')
    const key = crypto.randomBytes(32)
    let wrapped
    try { wrapped = this.safeStorage.encryptString(key.toString('base64')) }
    catch { throw fail('recording_secure_storage_unavailable') }
    try {
      const handle = await fsp.open(this.keyFilePath, 'wx', 0o600)
      try { await handle.writeFile(wrapped); await handle.sync() } finally { await handle.close() }
      await syncDirectory(this.directory)
      this.key = key
      return key
    } catch (error) {
      if (error?.code === 'EEXIST') return this.loadOrCreateKey()
      throw fail(error?.code === 'ENOSPC' ? 'insufficient_disk_space' : 'recording_secure_storage_unavailable')
    }
  }

  async hasEncryptedData() {
    for (const item of await this.recordingDirectories()) {
      let entries
      try { entries = await fsp.readdir(item.directory) }
      catch (error) { if (error?.code === 'ENOENT') continue; throw fail('recordings_store_unavailable') }
      if (entries.some(name => name === MANIFEST_FILE_NAME
        || /^manifest\..+\.tmp$/.test(name)
        || name.startsWith('capture.webm.enc'))) return true
    }
    return false
  }

  async recordingDirectories() {
    let scopes
    try { scopes = await fsp.readdir(this.directory, { withFileTypes: true }) }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error }
    const results = []
    for (const scopeEntry of scopes) {
      if (!scopeEntry.isDirectory() || !/^[a-f0-9]{64}$/.test(scopeEntry.name)) continue
      const scopeDirectory = path.join(this.directory, scopeEntry.name)
      let entries
      try { entries = await fsp.readdir(scopeDirectory, { withFileTypes: true }) }
      catch (error) { if (error?.code === 'ENOENT') continue; throw fail('recordings_store_unavailable') }
      for (const entry of entries) {
        if (!entry.isDirectory() || !VALID_ID.test(entry.name)) continue
        results.push({ scopeHash: scopeEntry.name, id: entry.name.toLowerCase(), directory: path.join(scopeDirectory, entry.name) })
      }
    }
    return results
  }

  scopeDirectory(scope) {
    return path.join(this.directory, scopeHash(validateScope(scope)))
  }

  recordingDirectory(scope, id) {
    return path.join(this.scopeDirectory(scope), validateId(id))
  }

  manifestPath(scope, id) {
    return path.join(this.recordingDirectory(scope, id), MANIFEST_FILE_NAME)
  }

  async assertFreeSpace(target, requiredBytes) {
    let freeBytes
    try { freeBytes = Number(await this.getFreeBytes(target)) } catch { throw fail('disk_space_unavailable') }
    if (!Number.isFinite(freeBytes) || freeBytes < requiredBytes) throw fail('insufficient_disk_space')
    return freeBytes
  }

  manifestAad(manifest) {
    return Buffer.from(`mockmate:recording:manifest:v${RECORDING_SCHEMA_VERSION}:${manifest.scopeHash}:${manifest.id}`)
  }

  chunkAad(expectedScopeHash, id, index, size) {
    return Buffer.from(`mockmate:recording:chunk:v1:${expectedScopeHash}:${id}:${index}:${size}`)
  }

  encryptEnvelope(magic, plaintext, aad) {
    if (!this.key) throw fail('recording_secure_storage_unavailable')
    const iv = crypto.randomBytes(GCM_IV_BYTES)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return Buffer.concat([magic, iv, cipher.getAuthTag(), ciphertext])
  }

  decryptEnvelope(magic, data, aad, errorCode) {
    const minimum = magic.length + GCM_IV_BYTES + GCM_TAG_BYTES
    if (!Buffer.isBuffer(data) || data.length < minimum || !data.subarray(0, magic.length).equals(magic)) throw fail(errorCode)
    const ivStart = magic.length
    const tagStart = ivStart + GCM_IV_BYTES
    const dataStart = tagStart + GCM_TAG_BYTES
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, data.subarray(ivStart, tagStart))
      decipher.setAAD(aad)
      decipher.setAuthTag(data.subarray(tagStart, dataStart))
      return Buffer.concat([decipher.update(data.subarray(dataStart)), decipher.final()])
    } catch { throw fail(errorCode) }
  }

  encryptChunkRecord(expectedScopeHash, id, index, plaintext) {
    if (plaintext.length > 0xffffffff) throw fail('recording_chunk_too_large')
    const iv = crypto.randomBytes(GCM_IV_BYTES)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(this.chunkAad(expectedScopeHash, id, index, plaintext.length))
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const header = Buffer.alloc(CHUNK_HEADER_BYTES)
    CHUNK_MAGIC.copy(header, 0)
    header.writeUInt32BE(plaintext.length, CHUNK_MAGIC.length)
    iv.copy(header, CHUNK_MAGIC.length + 4)
    return Buffer.concat([header, ciphertext, cipher.getAuthTag()])
  }

  async decryptChunkAt(handle, expectedScopeHash, id, index, expectedSize, offset) {
    const header = await readExactly(handle, CHUNK_HEADER_BYTES, offset)
    if (header.length !== CHUNK_HEADER_BYTES
      || !header.subarray(0, CHUNK_MAGIC.length).equals(CHUNK_MAGIC)
      || header.readUInt32BE(CHUNK_MAGIC.length) !== expectedSize) throw fail('recording_media_integrity_error')
    const ivStart = CHUNK_MAGIC.length + 4
    const iv = header.subarray(ivStart, ivStart + GCM_IV_BYTES)
    const ciphertextAndTag = await readExactly(handle, expectedSize + GCM_TAG_BYTES, offset + CHUNK_HEADER_BYTES)
    if (ciphertextAndTag.length !== expectedSize + GCM_TAG_BYTES) throw fail('recording_media_integrity_error')
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv)
      decipher.setAAD(this.chunkAad(expectedScopeHash, id, index, expectedSize))
      decipher.setAuthTag(ciphertextAndTag.subarray(expectedSize))
      const plaintext = Buffer.concat([decipher.update(ciphertextAndTag.subarray(0, expectedSize)), decipher.final()])
      if (plaintext.length !== expectedSize) throw fail('recording_media_integrity_error')
      return plaintext
    } catch (error) {
      if (error?.code === 'recording_media_integrity_error') throw error
      throw fail('recording_media_integrity_error')
    }
  }

  async atomicManifest(directory, manifest) {
    const target = path.join(directory, MANIFEST_FILE_NAME)
    const temporary = path.join(directory, `manifest.${process.pid}.${this.randomUUID()}.tmp`)
    let handle
    try {
      const encrypted = this.encryptEnvelope(MANIFEST_MAGIC, Buffer.from(JSON.stringify(manifest), 'utf8'), this.manifestAad(manifest))
      handle = await fsp.open(temporary, 'wx', 0o600)
      await handle.writeFile(encrypted)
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

  async readManifestFromDirectory(directory, expectedScopeHash, expectedId) {
    const filename = path.join(directory, MANIFEST_FILE_NAME)
    let data
    try {
      const stat = await fsp.stat(filename)
      if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) throw fail('recording_manifest_invalid')
      data = await fsp.readFile(filename)
    } catch (error) {
      if (error?.code === 'ENOENT') throw fail('recording_not_found')
      if (error?.code === 'recording_manifest_invalid') throw error
      throw fail('recording_manifest_invalid')
    }
    const aad = Buffer.from(`mockmate:recording:manifest:v${RECORDING_SCHEMA_VERSION}:${expectedScopeHash}:${expectedId}`)
    const decrypted = this.decryptEnvelope(MANIFEST_MAGIC, data, aad, 'recording_manifest_invalid')
    let manifest
    try { manifest = JSON.parse(decrypted.toString('utf8')) } catch { throw fail('recording_manifest_invalid') }
    if (!this.isValidManifest(manifest, expectedScopeHash, expectedId)) throw fail('recording_manifest_invalid')
    return manifest
  }

  isValidManifest(manifest, expectedScopeHash, expectedId) {
    if (manifest?.schemaVersion !== RECORDING_SCHEMA_VERSION
      || manifest.id !== expectedId
      || manifest.scopeHash !== expectedScopeHash
      || !Array.isArray(manifest.chunkSizes)
      || manifest.chunkSizes.length > MAX_MANIFEST_CHUNKS
      || manifest.chunkSizes.some(size => !Number.isSafeInteger(size) || size < 0 || size > MAX_CHUNK_BYTES)
      || !['recording', 'complete', 'interrupted', 'failed'].includes(manifest.status)) return false
    try {
      if (plainBytes(manifest.chunkSizes) !== manifest.byteLength) return false
      encryptedBytes(manifest.chunkSizes)
    } catch { return false }
    if (!Number.isFinite(Date.parse(manifest.startedAt))) return false
    if (manifest.consentAttestation != null) {
      if (manifest.consentAttestation?.kind !== 'local_user_assertion'
        || manifest.consentAttestation?.statementVersion !== 1
        || !Number.isFinite(Date.parse(manifest.consentAttestation?.assertedAt))) return false
    }
    return true
  }

  async readManifest(scope, id) {
    await this.initialize()
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    const directory = this.recordingDirectory(normalizedScope, normalizedId)
    const manifest = await this.readManifestFromDirectory(directory, scopeHash(normalizedScope), normalizedId)
    return { manifest, directory }
  }

  async withScopeLock(scope, operation) {
    return this.withScopeHashLock(scopeHash(validateScope(scope)), operation)
  }

  async withScopeHashLock(hash, operation) {
    const previous = this.scopeLocks.get(hash) || Promise.resolve()
    const next = previous.then(operation, operation)
    this.scopeLocks.set(hash, next)
    try { return await next } finally { if (this.scopeLocks.get(hash) === next) this.scopeLocks.delete(hash) }
  }

  async start({ scope, runId, sourceId, sourceName, sourceType, width = 1280, height = 720, fps = 30, webcam = false, consentAttestation } = {}) {
    await this.initialize()
    validateScope(scope)
    if (typeof runId !== 'string' || !runId.trim() || runId.length > 180) throw fail('invalid_run_id')
    if (typeof sourceId !== 'string' || !sourceId || sourceId.length > 512) throw fail('recording_source_invalid')
    if (!['screen', 'window'].includes(sourceType)) throw fail('recording_source_invalid')
    if (![1280, 1920].includes(width) || ![720, 1080].includes(height) || (width === 1280) !== (height === 720)) throw fail('recording_resolution_invalid')
    if (fps !== 30) throw fail('recording_fps_invalid')
    if (consentAttestation?.kind !== 'local_user_assertion'
      || consentAttestation?.statementVersion !== 1
      || !Number.isFinite(Date.parse(consentAttestation?.assertedAt))) throw fail('recording_consent_required')

    return this.withScopeLock(scope, async () => {
      await this.assertFreeSpace(this.directory, this.minStartFreeBytes)
      const id = String(this.randomUUID()).toLowerCase()
      validateId(id)
      const expectedScopeHash = scopeHash(scope)
      const scopeDirectory = this.scopeDirectory(scope)
      await fsp.mkdir(scopeDirectory, { recursive: true, mode: 0o700 })
      const directory = this.recordingDirectory(scope, id)
      await fsp.mkdir(directory, { recursive: false, mode: 0o700 })
      const partPath = path.join(directory, PART_FILE_NAME)
      try {
        const media = await fsp.open(partPath, 'wx', 0o600)
        try { await media.sync() } finally { await media.close() }
        const manifest = {
          schemaVersion: RECORDING_SCHEMA_VERSION,
          id,
          scopeHash: expectedScopeHash,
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
          consentAttestation: {
            kind: 'local_user_assertion',
            statementVersion: 1,
            assertedAt: new Date(Date.parse(consentAttestation.assertedAt)).toISOString(),
          },
        }
        await this.atomicManifest(directory, manifest)
        await syncDirectory(path.dirname(directory))
        return this.toSummary(manifest)
      } catch (error) {
        try { await fsp.rm(directory, { recursive: true, force: true }) } catch {}
        if (error?.code === 'ENOSPC') throw fail('insufficient_disk_space')
        throw error
      }
    })
  }

  async appendChunk({ scope, id, index, data } = {}) {
    await this.initialize()
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    return this.withScopeLock(normalizedScope, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, scopeHash(normalizedScope), normalizedId)
      if (manifest.status !== 'recording') throw fail('recording_not_active')
      const bytes = normalizeChunk(data)
      if (!bytes.length) return { accepted: false, chunkCount: manifest.chunkSizes.length, byteLength: manifest.byteLength }
      if (bytes.length > this.maxChunkBytes) throw fail('recording_chunk_too_large')
      if (!Number.isInteger(index) || index !== manifest.chunkSizes.length) throw fail('recording_chunk_out_of_order')
      await this.assertFreeSpace(this.directory, this.diskReserveBytes + bytes.length + CHUNK_RECORD_OVERHEAD)

      const partPath = path.join(directory, PART_FILE_NAME)
      const offset = chunkOffset(manifest.chunkSizes)
      let handle
      try {
        handle = await fsp.open(partPath, 'r+')
        const stat = await handle.stat()
        if (stat.size !== offset) throw fail('recording_media_integrity_error')
        await writeExactly(handle, this.encryptChunkRecord(manifest.scopeHash, manifest.id, index, bytes), offset)
        await handle.sync()
        const next = {
          ...manifest,
          byteLength: manifest.byteLength + bytes.length,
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
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    return this.withScopeLock(normalizedScope, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, scopeHash(normalizedScope), normalizedId)
      if (manifest.status !== 'recording') return this.toSummary(manifest)
      const partPath = path.join(directory, PART_FILE_NAME)
      const sourcePath = path.join(directory, MEDIA_FILE_NAME)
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
        if (!await exists(sourcePath)) throw fail('recording_finalize_failed')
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

  async migrateLegacyDirectory(item) {
    const { directory, scopeHash: expectedScopeHash, id } = item
    const encryptedManifestPath = path.join(directory, MANIFEST_FILE_NAME)
    const legacyManifestPath = path.join(directory, LEGACY_MANIFEST_FILE_NAME)
    const finalPlainPath = path.join(directory, LEGACY_MEDIA_FILE_NAME)
    const partPlainPath = path.join(directory, LEGACY_PART_FILE_NAME)
    const hasEncryptedManifest = await exists(encryptedManifestPath)
    const legacyFiles = await Promise.all([legacyManifestPath, finalPlainPath, partPlainPath].map(exists))
    const hasLegacyFiles = legacyFiles.some(Boolean)
    let staleManifestTemps = []
    try {
      staleManifestTemps = (await fsp.readdir(directory)).filter(name => /^manifest\..+\.tmp$/.test(name))
    } catch (error) {
      if (error?.code !== 'ENOENT') throw fail('recording_legacy_cleanup_failed')
    }

    if (hasEncryptedManifest) {
      if (hasLegacyFiles || staleManifestTemps.length) {
        const manifest = await this.readManifestFromDirectory(directory, expectedScopeHash, id)
        await this.verifyEncryptedMedia(directory, manifest)
        await this.removeLegacyFiles(directory)
      }
      return
    }
    if (!hasLegacyFiles) {
      // An uncommitted manifest temp is not a recording receipt. No valid legacy
      // manifest/media exists to migrate, so remove the orphan temp (which may be
      // plaintext from schema v1) rather than leaving it at rest.
      for (const name of staleManifestTemps) await fsp.rm(path.join(directory, name), { force: true })
      return
    }

    let legacyManifest = null
    try { legacyManifest = JSON.parse(await fsp.readFile(legacyManifestPath, 'utf8')) } catch {}
    let plainPath = await exists(finalPlainPath) ? finalPlainPath : await exists(partPlainPath) ? partPlainPath : null
    let actualBytes = 0
    let mediaMtime = this.now()
    if (plainPath) {
      try {
        const stat = await fsp.stat(plainPath)
        actualBytes = stat.size
        mediaMtime = stat.mtimeMs
      } catch { plainPath = null }
    }
    const manifest = this.buildMigratedManifest(legacyManifest, expectedScopeHash, id, actualBytes, mediaMtime)
    const temporaryMedia = path.join(directory, `capture.webm.enc.${process.pid}.${this.randomUUID()}.migrate.tmp`)
    const encryptedMediaPath = path.join(directory, MEDIA_FILE_NAME)
    let input
    let output
    try {
      output = await fsp.open(temporaryMedia, 'wx', 0o600)
      if (manifest.byteLength > 0) {
        if (!plainPath) throw fail('recording_media_unavailable')
        input = await fsp.open(plainPath, 'r')
      }
      let plainOffset = 0
      let cipherOffset = 0
      for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
        const size = manifest.chunkSizes[index]
        const bytes = await readExactly(input, size, plainOffset)
        if (bytes.length !== size) throw fail('recording_media_integrity_error')
        const record = this.encryptChunkRecord(expectedScopeHash, id, index, bytes)
        await writeExactly(output, record, cipherOffset)
        plainOffset += size
        cipherOffset += record.length
      }
      await output.sync()
      await output.close()
      output = null
      await input?.close()
      input = null
      await fsp.rm(encryptedMediaPath, { force: true })
      await fsp.rename(temporaryMedia, encryptedMediaPath)
      await syncDirectory(directory)
      await this.atomicManifest(directory, manifest)
      const migratedManifest = await this.readManifestFromDirectory(directory, expectedScopeHash, id)
      await this.verifyEncryptedMedia(directory, migratedManifest)
      await this.removeLegacyFiles(directory)
    } catch (error) {
      try { await input?.close() } catch {}
      try { await output?.close() } catch {}
      try { await fsp.rm(temporaryMedia, { force: true }) } catch {}
      if (error?.code === 'ENOSPC') throw fail('insufficient_disk_space')
      throw error
    }
  }

  buildMigratedManifest(legacy, expectedScopeHash, id, actualBytes, mediaMtime) {
    const legacyValid = legacy?.schemaVersion === LEGACY_RECORDING_SCHEMA_VERSION
      && legacy.id === id
      && legacy.scopeHash === expectedScopeHash
      && Array.isArray(legacy.chunkSizes)
      && legacy.chunkSizes.length <= MAX_MANIFEST_CHUNKS
      && ['recording', 'complete', 'interrupted', 'failed'].includes(legacy.status)
    let sizes = []
    let failureCode = null
    let status = 'interrupted'
    let endedAt = null
    let recoveredAt = null

    if (legacyValid) {
      let total = 0
      for (const size of legacy.chunkSizes) {
        if (!Number.isSafeInteger(size) || size <= 0 || size > this.maxChunkBytes || total + size > actualBytes) break
        sizes.push(size)
        total += size
      }
      const declared = legacy.chunkSizes.reduce((sum, size) => Number.isSafeInteger(size) && size >= 0 ? sum + size : sum, 0)
      status = legacy.status
      endedAt = typeof legacy.endedAt === 'string' && Number.isFinite(Date.parse(legacy.endedAt)) ? legacy.endedAt : null
      recoveredAt = typeof legacy.recoveredAt === 'string' && Number.isFinite(Date.parse(legacy.recoveredAt)) ? legacy.recoveredAt : null
      failureCode = typeof legacy.failureCode === 'string' && VALID_FAILURE_CODE.test(legacy.failureCode) ? legacy.failureCode : null
      if (legacy.status === 'recording') {
        status = total > 0 ? 'interrupted' : 'failed'
        endedAt = null
        recoveredAt = isoNow()
        failureCode = total > 0 ? 'app_closed' : 'no_media_recovered'
      } else if (total < declared || total < Number(legacy.byteLength || 0) || (actualBytes > 0 && !sizes.length)) {
        status = total > 0 ? 'interrupted' : 'failed'
        endedAt = null
        recoveredAt = isoNow()
        failureCode = total > 0 ? 'legacy_media_truncated' : 'legacy_media_missing'
      }
      if (!actualBytes && total === 0 && status === 'complete') {
        status = 'failed'
        endedAt = null
        recoveredAt = isoNow()
        failureCode = 'legacy_media_missing'
      }
    } else {
      sizes = actualBytes > 0 ? splitSizes(actualBytes) : []
      status = actualBytes > 0 ? 'interrupted' : 'failed'
      failureCode = legacy ? 'legacy_manifest_invalid' : 'legacy_manifest_missing'
      recoveredAt = isoNow()
    }

    const started = legacyValid && typeof legacy.startedAt === 'string' && Number.isFinite(Date.parse(legacy.startedAt))
      ? legacy.startedAt
      : new Date(Number.isFinite(mediaMtime) ? mediaMtime : this.now()).toISOString()
    const sourceType = legacyValid && ['screen', 'window'].includes(legacy.source?.type) ? legacy.source.type : 'window'
    const width = legacyValid && [1280, 1920].includes(legacy.settings?.width) ? legacy.settings.width : 1280
    const height = width === 1920 ? 1080 : 720
    return {
      schemaVersion: RECORDING_SCHEMA_VERSION,
      id,
      scopeHash: expectedScopeHash,
      runId: legacyValid && typeof legacy.runId === 'string' && legacy.runId.trim() ? legacy.runId.trim().slice(0, 180) : 'legacy-unknown',
      status,
      startedAt: started,
      endedAt,
      recoveredAt,
      source: {
        id: legacyValid && typeof legacy.source?.id === 'string' ? legacy.source.id.slice(0, 512) : 'legacy-unknown',
        type: sourceType,
        name: safeFilePart(legacyValid ? legacy.source?.name : '', 'Recovered local recording'),
      },
      settings: { width, height, fps: 30 },
      audio: {
        microphone: legacyValid && legacy.audio?.microphone === true,
        system: legacyValid && legacy.audio?.system === true,
        webcam: legacyValid && legacy.audio?.webcam === true,
      },
      container: 'webm',
      byteLength: plainBytes(sizes),
      chunkSizes: sizes,
      failureCode,
      // The legacy consent checkbox was not persisted. Never infer an attestation
      // for a recording created before the explicit local-user receipt existed.
      consentAttestation: null,
    }
  }

  async verifyEncryptedMedia(directory, manifest) {
    const sourcePath = await exists(path.join(directory, MEDIA_FILE_NAME))
      ? path.join(directory, MEDIA_FILE_NAME)
      : path.join(directory, PART_FILE_NAME)
    let handle
    try {
      handle = await fsp.open(sourcePath, 'r')
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size < encryptedBytes(manifest.chunkSizes)) throw fail('recording_media_integrity_error')
      let offset = 0
      for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
        const size = manifest.chunkSizes[index]
        await this.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, offset)
        offset += size + CHUNK_RECORD_OVERHEAD
      }
    } catch (error) {
      if (error?.code === 'recording_media_integrity_error') throw error
      throw fail('recording_media_integrity_error')
    } finally { try { await handle?.close() } catch {} }
  }

  async removeLegacyFiles(directory) {
    let names = [LEGACY_MANIFEST_FILE_NAME, LEGACY_MEDIA_FILE_NAME, LEGACY_PART_FILE_NAME]
    try {
      const entries = await fsp.readdir(directory)
      names = [...new Set([...names, ...entries.filter(name => /^manifest\..+\.tmp$/.test(name))])]
    } catch { throw fail('recording_legacy_cleanup_failed') }
    for (const name of names) {
      try { await fsp.rm(path.join(directory, name), { force: true }) }
      catch { throw fail('recording_legacy_cleanup_failed') }
    }
    await syncDirectory(directory)
  }

  async recover(itemDirectory, expectedScopeHash, expectedId) {
    const directory = typeof itemDirectory === 'string' ? itemDirectory : itemDirectory.directory
    const id = expectedId || path.basename(directory).toLowerCase()
    const scopeHashValue = expectedScopeHash || path.basename(path.dirname(directory))
    let manifest
    try { manifest = await this.readManifestFromDirectory(directory, scopeHashValue, id) }
    catch { return }
    if (manifest.status !== 'recording') return

    const finalPath = path.join(directory, MEDIA_FILE_NAME)
    const partPath = path.join(directory, PART_FILE_NAME)
    const mediaPath = await exists(finalPath) ? finalPath : partPath
    let handle
    let fileSize = 0
    try {
      handle = await fsp.open(mediaPath, 'r+')
      fileSize = (await handle.stat()).size
    } catch (error) {
      if (error?.code !== 'ENOENT') return
    }
    const retainedSizes = []
    let retainedEncryptedBytes = 0
    for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
      const size = manifest.chunkSizes[index]
      const recordBytes = size + CHUNK_RECORD_OVERHEAD
      if (!handle || retainedEncryptedBytes + recordBytes > fileSize) break
      try { await this.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, retainedEncryptedBytes) }
      catch { break }
      retainedSizes.push(size)
      retainedEncryptedBytes += recordBytes
    }
    try {
      if (handle) {
        await handle.truncate(retainedEncryptedBytes)
        await handle.sync()
      }
      await handle?.close()
      handle = null
      if (mediaPath === partPath && await exists(partPath)) {
        await fsp.rename(partPath, finalPath)
        await syncDirectory(directory)
      }
    } catch (error) {
      try { await handle?.close() } catch {}
      if (error?.code !== 'ENOENT') return
    }
    const retainedBytes = plainBytes(retainedSizes)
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
      consentAttestation: manifest.consentAttestation ? { ...manifest.consentAttestation } : null,
      canPlay: manifest.byteLength > 0,
    }
  }

  async sourceFile({ scope, id } = {}) {
    const { manifest, directory } = await this.readManifest(scope, id)
    if (manifest.byteLength <= 0) throw fail('recording_media_unavailable')
    const sourcePath = await exists(path.join(directory, MEDIA_FILE_NAME))
      ? path.join(directory, MEDIA_FILE_NAME)
      : path.join(directory, PART_FILE_NAME)
    let stat
    try { stat = await fsp.stat(sourcePath) } catch { throw fail('recording_media_unavailable') }
    if (!stat.isFile() || stat.size < encryptedBytes(manifest.chunkSizes)) throw fail('recording_media_integrity_error')
    return {
      byteLength: manifest.byteLength,
      status: manifest.status,
      id: manifest.id,
      scopeHash: manifest.scopeHash,
      chunkCount: manifest.chunkSizes.length,
    }
  }

  async createReadStream({ scope, id, start = 0, end = null } = {}) {
    const { manifest, directory } = await this.readManifest(scope, id)
    if (manifest.status === 'recording') throw fail('recording_active')
    if (manifest.byteLength <= 0) throw fail('recording_media_unavailable')
    const finalPath = path.join(directory, MEDIA_FILE_NAME)
    const partPath = path.join(directory, PART_FILE_NAME)
    const mediaPath = await exists(finalPath) ? finalPath : partPath
    const rangeStart = Number(start)
    const rangeEnd = end == null ? manifest.byteLength - 1 : Number(end)
    if (!Number.isSafeInteger(rangeStart) || !Number.isSafeInteger(rangeEnd)
      || rangeStart < 0 || rangeEnd < rangeStart || rangeEnd >= manifest.byteLength) throw fail('recording_media_range_invalid')
    const store = this
    return Readable.from((async function * readDecryptedRange() {
      let handle
      try {
        handle = await fsp.open(mediaPath, 'r')
        const stat = await handle.stat()
        if (!stat.isFile() || stat.size < encryptedBytes(manifest.chunkSizes)) throw fail('recording_media_integrity_error')
        let plainOffset = 0
        let encryptedOffset = 0
        for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
          const size = manifest.chunkSizes[index]
          const chunkStart = plainOffset
          const chunkEnd = chunkStart + size - 1
          if (size > 0 && rangeEnd >= chunkStart && rangeStart <= chunkEnd) {
            const bytes = await store.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, encryptedOffset)
            const from = Math.max(0, rangeStart - chunkStart)
            const through = Math.min(size - 1, rangeEnd - chunkStart)
            yield bytes.subarray(from, through + 1)
          }
          plainOffset += size
          encryptedOffset += size + CHUNK_RECORD_OVERHEAD
        }
      } finally { try { await handle?.close() } catch {} }
    })())
  }

  async cleanupExpiredInternal({ force = false } = {}) {
    const currentTime = Number(this.now())
    if (!force && currentTime - this.lastRetentionSweepAt < RETENTION_SWEEP_INTERVAL_MS) return 0
    this.lastRetentionSweepAt = currentTime
    let removed = 0
    for (const item of await this.recordingDirectories()) {
      const expired = await this.withScopeHashLock(item.scopeHash, async () => {
        let manifest
        try { manifest = await this.readManifestFromDirectory(item.directory, item.scopeHash, item.id) } catch { return false }
        if (manifest.status === 'recording') return false
        const startedAt = Date.parse(manifest.startedAt)
        if (!Number.isFinite(startedAt) || currentTime - startedAt < RETENTION_MS) return false
        try {
          await fsp.rm(item.directory, { recursive: true, force: false })
          await syncDirectory(path.dirname(item.directory))
          return true
        } catch { return false }
      })
      if (expired) removed += 1
    }
    return removed
  }

  async cleanupExpired() {
    await this.initialize()
    return this.cleanupExpiredInternal({ force: true })
  }

  async list(scope) {
    await this.initialize()
    const normalizedScope = validateScope(scope)
    await this.cleanupExpiredInternal()
    const directory = this.scopeDirectory(normalizedScope)
    let entries = []
    try { entries = await fsp.readdir(directory, { withFileTypes: true }) }
    catch (error) { if (error?.code !== 'ENOENT') throw fail('recordings_list_failed') }
    const records = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !VALID_ID.test(entry.name)) continue
      try {
        const manifest = await this.readManifestFromDirectory(path.join(directory, entry.name), scopeHash(normalizedScope), entry.name.toLowerCase())
        records.push(this.toSummary(manifest))
      } catch {}
    }
    records.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    return records
  }

  async delete({ scope, id } = {}) {
    await this.initialize()
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    return this.withScopeLock(normalizedScope, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, scopeHash(normalizedScope), normalizedId)
      if (manifest.status === 'recording') throw fail('recording_active')
      await fsp.rm(directory, { recursive: true, force: false })
      await syncDirectory(path.dirname(directory))
      try { await fsp.rmdir(path.dirname(directory)) } catch {}
      return { deleted: true, id: manifest.id }
    })
  }

  async deleteAll({ scope } = {}) {
    const normalizedScope = validateScope(scope)
    if (this.initializing) await this.initializing.catch(() => {})
    return this.withScopeLock(normalizedScope, async () => {
      const directory = this.scopeDirectory(normalizedScope)
      let count = 0
      let entries = []
      try { entries = await fsp.readdir(directory, { withFileTypes: true }) }
      catch (error) { if (error?.code !== 'ENOENT') throw fail('recordings_delete_all_failed') }
      count = entries.filter(entry => entry.isDirectory() && VALID_ID.test(entry.name)).length
      try {
        await fsp.rm(directory, { recursive: true, force: true })
        await syncDirectory(this.directory)
        // If decryption had failed and this removed the last encrypted data,
        // discard an unusable wrapped key so the next initialization can create
        // a fresh key without risking other account recordings.
        if (!this.key && !(await this.hasEncryptedData())) {
          await fsp.rm(this.keyFilePath, { force: true })
          await syncDirectory(this.directory)
        }
      } catch { throw fail('recordings_delete_all_failed') }
      return { deleted: true, count }
    })
  }
}

module.exports = {
  RecordingStore,
  RECORDING_SCHEMA_VERSION,
  MIN_START_FREE_BYTES,
  DISK_RESERVE_BYTES,
  MAX_CHUNK_BYTES,
  RETENTION_DAYS,
  RETENTION_MS,
  scopeHash,
}
