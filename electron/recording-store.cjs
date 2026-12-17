// Local-first desktop media store. App-managed media and manifests are encrypted
// at rest with AES-256-GCM and versioned, per-account keys wrapped by Electron
// safeStorage. This module has no network/upload path and never writes plaintext recordings.
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')

const MiB = 1024 * 1024
const RECORDING_SCHEMA_VERSION = 3
const PREVIOUS_RECORDING_SCHEMA_VERSION = 2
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
const RETENTION_CHOICES_DAYS = Object.freeze([7, 30, 90])
const KEY_FILE_NAME = 'recording-key-v1.bin'
const ACCOUNT_KEY_DIRECTORY = 'recording-keyring-v2'
const ACCOUNT_KEY_SUFFIX = '.wrapped-key-v2.bin'
const RETENTION_POLICY_FILE_NAME = 'retention-policy.enc'
const MANIFEST_FILE_NAME = 'manifest.enc'
const LEGACY_MANIFEST_FILE_NAME = 'manifest.json'
const SHARED_MEDIA_FILE_NAME = 'capture.webm.enc'
const SHARED_PART_FILE_NAME = 'capture.webm.enc.part'
const MEDIA_FILE_NAME = 'capture.webm.k2.enc'
const PART_FILE_NAME = 'capture.webm.k2.enc.part'
const LEGACY_MEDIA_FILE_NAME = 'capture.webm'
const LEGACY_PART_FILE_NAME = 'capture.webm.part'
const MIGRATION_LOCK_FILE_NAME = '.recording-migration.lock'
const LEGACY_PROVENANCE_MAX_BYTES = 1024 * 1024
const MANIFEST_MAGIC = Buffer.from('MMRMAN1!')
const RETENTION_MAGIC = Buffer.from('MMRPOL1!')
const CHUNK_MAGIC = Buffer.from('MMRC')
const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16
const CHUNK_HEADER_BYTES = CHUNK_MAGIC.length + 4 + GCM_IV_BYTES
const CHUNK_RECORD_OVERHEAD = CHUNK_HEADER_BYTES + GCM_TAG_BYTES
const VALID_SCOPE = /^[a-zA-Z0-9._-]{1,160}$/
const VALID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VALID_FAILURE_CODE = /^[a-z][a-z0-9_]{0,63}$/
const migrationLocks = new Map()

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

function normalizeRetentionPolicy(policy) {
  if (policy?.mode === 'keep-until-deleted') return { mode: 'keep-until-deleted', days: null }
  if (policy?.mode === 'days' && RETENTION_CHOICES_DAYS.includes(Number(policy.days))) {
    return { mode: 'days', days: Number(policy.days) }
  }
  throw fail('recording_retention_policy_invalid')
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
    beforeRecordingRemove = null,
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
    this.accountKeys = new Map()
    this.accountKeyLoads = new Map()
    this.legacyKey = null
    this.scopeLocks = new Map()
    this.operationLeases = new Map()
    this.beforeRecordingRemove = typeof beforeRecordingRemove === 'function' ? beforeRecordingRemove : null
    this.initialized = false
    this.initializing = null
    this.lastRetentionSweepAt = Number.NEGATIVE_INFINITY
  }

  get keyFilePath() { return path.join(this.directory, KEY_FILE_NAME) }
  get accountKeyDirectoryPath() { return path.join(this.directory, ACCOUNT_KEY_DIRECTORY) }
  accountKeyPath(hash) { return path.join(this.accountKeyDirectoryPath, `${hash}${ACCOUNT_KEY_SUFFIX}`) }

  async initialize() {
    if (this.initialized) return
    if (this.initializing) return this.initializing
    const initializing = (async () => {
      await fsp.mkdir(this.directory, { recursive: true, mode: 0o700 })
      await fsp.mkdir(this.accountKeyDirectoryPath, { recursive: true, mode: 0o700 })
      const recordingDirectories = await this.recordingDirectories()
      for (const item of recordingDirectories) {
        await this.withMigrationLock(item, async () => {
          await this.migrateLegacyDirectoryUnlocked(item)
          await this.recover(item.directory, item.scopeHash, item.id)
        })
      }
      await this.cleanupExpiredInternal({ force: true })
      await this.removeLegacyKeyIfMigrated()
      this.initialized = true
    })()
    this.initializing = initializing
    try { await initializing } finally {
      if (this.initializing === initializing) this.initializing = null
    }
  }

  async securityStatus(scope = 'guest') {
    try {
      validateScope(scope)
      await this.initialize()
      await this.loadAccountKey(scopeHash(scope), { create: true })
      return { available: true, code: null }
    } catch (error) {
      return { available: false, code: error?.code || 'recording_secure_storage_unavailable' }
    }
  }

  async loadLegacySharedKey({ required = false } = {}) {
    if (this.legacyKey) return this.legacyKey
    if (!isSafeStorageAvailable(this.safeStorage, this.platform)) {
      if (required) throw fail('recording_secure_storage_unavailable')
      return null
    }
    let wrapped
    try { wrapped = await fsp.readFile(this.keyFilePath) }
    catch (error) {
      if (error?.code === 'ENOENT') {
        if (required) throw fail('recording_encryption_key_missing')
        return null
      }
      throw fail('recording_secure_storage_unavailable')
    }
    let encoded
    try { encoded = this.safeStorage.decryptString(wrapped) }
    catch { throw fail('recording_encryption_key_unavailable') }
    const key = Buffer.from(String(encoded), 'base64')
    if (key.length !== 32) throw fail('recording_encryption_key_unavailable')
    this.legacyKey = key
    return key
  }

  async loadAccountKey(expectedScopeHash, { create = false, allowLegacyMigration = false } = {}) {
    if (!/^[a-f0-9]{64}$/.test(expectedScopeHash)) throw fail('invalid_scope')
    if (this.accountKeys.has(expectedScopeHash)) return this.accountKeys.get(expectedScopeHash)
    const existing = this.accountKeyLoads.get(expectedScopeHash)
    if (existing) {
      const key = await existing
      if (key || !create) return key
    }
    const loading = this.loadAccountKeyUnlocked(expectedScopeHash, { create, allowLegacyMigration })
    this.accountKeyLoads.set(expectedScopeHash, loading)
    try { return await loading }
    finally { if (this.accountKeyLoads.get(expectedScopeHash) === loading) this.accountKeyLoads.delete(expectedScopeHash) }
  }

  async loadAccountKeyUnlocked(expectedScopeHash, { create = false, allowLegacyMigration = false } = {}) {
    if (this.accountKeys.has(expectedScopeHash)) return this.accountKeys.get(expectedScopeHash)
    if (!isSafeStorageAvailable(this.safeStorage, this.platform)) throw fail('recording_secure_storage_unavailable')
    const keyPath = this.accountKeyPath(expectedScopeHash)
    let wrapped
    try { wrapped = await fsp.readFile(keyPath) }
    catch (error) {
      if (error?.code !== 'ENOENT') throw fail('recording_secure_storage_unavailable')
      if (!create) return null
      if (!allowLegacyMigration && (await this.hasEncryptedDataForScope(expectedScopeHash)
        || await exists(path.join(this.directory, expectedScopeHash, RETENTION_POLICY_FILE_NAME)))) {
        throw fail('recording_encryption_key_missing')
      }
      const key = crypto.randomBytes(32)
      const envelope = JSON.stringify({ version: 2, scopeHash: expectedScopeHash, key: key.toString('base64') })
      let encrypted
      try { encrypted = this.safeStorage.encryptString(envelope) }
      catch { throw fail('recording_secure_storage_unavailable') }
      const temporary = path.join(this.accountKeyDirectoryPath,
        `.${expectedScopeHash}.${process.pid}.${this.randomUUID()}.tmp`)
      let handle
      try {
        handle = await fsp.open(temporary, 'wx', 0o600)
        await handle.writeFile(encrypted)
        await handle.sync()
        await handle.close()
        handle = null
        try { await fsp.link(temporary, keyPath) }
        catch (linkError) {
          if (linkError?.code !== 'EEXIST') throw linkError
          return this.loadAccountKeyUnlocked(expectedScopeHash)
        }
        await syncDirectory(this.accountKeyDirectoryPath)
        this.accountKeys.set(expectedScopeHash, key)
        return key
      } catch (writeError) {
        try { await handle?.close() } catch {}
        throw fail(writeError?.code === 'ENOSPC' ? 'insufficient_disk_space' : 'recording_secure_storage_unavailable')
      } finally {
        try { await fsp.rm(temporary, { force: true }) } catch {}
      }
    }

    let decoded
    try { decoded = JSON.parse(this.safeStorage.decryptString(wrapped)) }
    catch { throw fail('recording_encryption_key_unavailable') }
    if (decoded?.version !== 2 || decoded.scopeHash !== expectedScopeHash) throw fail('recording_encryption_key_unavailable')
    const key = Buffer.from(String(decoded.key || ''), 'base64')
    if (key.length !== 32) throw fail('recording_encryption_key_unavailable')
    this.accountKeys.set(expectedScopeHash, key)
    return key
  }

  async keyForManifest(manifest) {
    if (manifest?.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION || manifest?.keyVersion === 1) {
      return this.loadLegacySharedKey({ required: true })
    }
    const key = await this.loadAccountKey(manifest.scopeHash)
    if (!key) throw fail('recording_encryption_key_missing')
    return key
  }

  async hasEncryptedDataForScope(expectedScopeHash) {
    for (const item of await this.recordingDirectories()) {
      if (item.scopeHash !== expectedScopeHash) continue
      let entries
      try { entries = await fsp.readdir(item.directory) }
      catch (error) { if (error?.code === 'ENOENT') continue; throw fail('recordings_store_unavailable') }
      if (entries.some(name => name === MANIFEST_FILE_NAME || name.startsWith('capture.webm.'))) return true
    }
    return false
  }

  async loadAccountKeyForLegacyMigration(expectedScopeHash) {
    const existing = await this.loadAccountKey(expectedScopeHash)
    if (existing) return existing
    await this.assertOnlySharedKeyEncryptedRecords(expectedScopeHash)
    return this.loadAccountKey(expectedScopeHash, { create: true, allowLegacyMigration: true })
  }

  async assertOnlySharedKeyEncryptedRecords(expectedScopeHash) {
    const scopeDirectory = path.join(this.directory, expectedScopeHash)
    if (await exists(path.join(scopeDirectory, RETENTION_POLICY_FILE_NAME))) {
      throw fail('recording_encryption_key_missing')
    }
    for (const item of await this.recordingDirectories()) {
      if (item.scopeHash !== expectedScopeHash) continue
      let entries
      try { entries = await fsp.readdir(item.directory) }
      catch (error) { if (error?.code === 'ENOENT') continue; throw fail('recordings_store_unavailable') }

      const hasSharedMedia = entries.includes(SHARED_MEDIA_FILE_NAME) || entries.includes(SHARED_PART_FILE_NAME)
      const hasVersion3Media = entries.some(name => name.startsWith('capture.webm.k2.'))
      const hasMigrationArtifacts = entries.some(name => name === 'manifest.shared-key-v1.bak' || /^manifest\..+\.tmp$/.test(name))
      if (hasVersion3Media || hasMigrationArtifacts) throw fail('recording_encryption_key_missing')

      if (!entries.includes(MANIFEST_FILE_NAME)) {
        if (hasSharedMedia) throw fail('recording_encryption_key_missing')
        continue
      }
      const manifest = await this.readManifestFromDirectory(item.directory, expectedScopeHash, item.id)
      if (manifest.schemaVersion !== PREVIOUS_RECORDING_SCHEMA_VERSION) throw fail('recording_encryption_key_missing')
      if (manifest.byteLength > 0 && !hasSharedMedia) throw fail('recording_encryption_key_missing')
    }
  }

  async hasLegacyEncryptedData() {
    for (const item of await this.recordingDirectories()) {
      let entries
      try { entries = await fsp.readdir(item.directory) }
      catch (error) { if (error?.code === 'ENOENT') continue; throw fail('recordings_store_unavailable') }
      if (entries.includes(MANIFEST_FILE_NAME) && entries.includes(SHARED_MEDIA_FILE_NAME)) {
        try {
          const manifest = await this.readManifestFromDirectory(item.directory, item.scopeHash, item.id)
          if (manifest.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION) return true
        } catch { return true }
      }
    }
    return false
  }

  async removeLegacyKeyIfMigrated() {
    let hasSharedManifest = false
    for (const item of await this.recordingDirectories()) {
      try {
        const manifest = await this.readManifestFromDirectory(item.directory, item.scopeHash, item.id)
        if (manifest.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION) { hasSharedManifest = true; break }
      } catch { hasSharedManifest = true; break }
    }
    if (hasSharedManifest) return false
    try {
      await fsp.rm(this.keyFilePath, { force: true })
      await syncDirectory(this.directory)
      this.legacyKey = null
      return true
    } catch { throw fail('recording_legacy_key_cleanup_failed') }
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

  operationKey(expectedScopeHash, id) { return `${expectedScopeHash}:${id}` }

  registerStreamLease(expectedScopeHash, id, stream) {
    const key = this.operationKey(expectedScopeHash, id)
    let leases = this.operationLeases.get(key)
    if (!leases) { leases = new Set(); this.operationLeases.set(key, leases) }
    leases.add(stream)
    stream.on('error', () => {})
    const release = () => {
      leases.delete(stream)
      if (leases.size === 0 && this.operationLeases.get(key) === leases) this.operationLeases.delete(key)
    }
    stream.once('close', release)
    return stream
  }

  async cancelRecordingOperationsByHash(expectedScopeHash, id, timeoutMs = 5_000) {
    const leases = this.operationLeases.get(this.operationKey(expectedScopeHash, id))
    if (!leases?.size) return
    const pending = [...leases]
    for (const stream of pending) {
      try { stream.destroy(fail('recording_operation_cancelled')) } catch {}
    }
    const deadline = Date.now() + timeoutMs
    while (this.operationLeases.has(this.operationKey(expectedScopeHash, id)) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    if (this.operationLeases.has(this.operationKey(expectedScopeHash, id))) throw fail('recording_operation_busy')
  }

  async cancelScopeOperations(scope, timeoutMs = 5_000) {
    const expectedScopeHash = scopeHash(validateScope(scope))
    const keys = [...this.operationLeases.keys()].filter(key => key.startsWith(`${expectedScopeHash}:`))
    for (const key of keys) {
      const id = key.slice(expectedScopeHash.length + 1)
      await this.cancelRecordingOperationsByHash(expectedScopeHash, id, timeoutMs)
    }
  }

  forgetAccountKey(scope) { this.accountKeys.delete(scopeHash(validateScope(scope))) }

  async removeRecordingDirectory(item) {
    await this.beforeRecordingRemove?.({ scopeHash: item.scopeHash, id: item.id })
    await this.cancelRecordingOperationsByHash(item.scopeHash, item.id)
    try { await fsp.rm(item.directory, { recursive: true, force: false }) }
    catch (error) { if (error?.code !== 'ENOENT') throw error }
    await syncDirectory(path.dirname(item.directory))
  }

  manifestPath(scope, id) {
    return path.join(this.recordingDirectory(scope, id), MANIFEST_FILE_NAME)
  }

  mediaName(manifest) {
    return manifest?.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION
      ? SHARED_MEDIA_FILE_NAME
      : manifest?.mediaFileName || MEDIA_FILE_NAME
  }

  partName(manifest) {
    return manifest?.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION
      ? SHARED_PART_FILE_NAME
      : `${this.mediaName(manifest)}.part`
  }

  async assertFreeSpace(target, requiredBytes) {
    let freeBytes
    try { freeBytes = Number(await this.getFreeBytes(target)) } catch { throw fail('disk_space_unavailable') }
    if (!Number.isFinite(freeBytes) || freeBytes < requiredBytes) throw fail('insufficient_disk_space')
    return freeBytes
  }

  defaultRetentionPolicy() { return { mode: 'days', days: RETENTION_DAYS } }

  async readRetentionPolicyForHash(expectedScopeHash) {
    const filename = path.join(this.directory, expectedScopeHash, RETENTION_POLICY_FILE_NAME)
    let wrapped
    try { wrapped = await fsp.readFile(filename) }
    catch (error) {
      if (error?.code === 'ENOENT') return this.defaultRetentionPolicy()
      throw fail('recording_retention_unavailable')
    }
    const key = await this.loadAccountKey(expectedScopeHash)
    if (!key) throw fail('recording_encryption_key_missing')
    let decoded
    try {
      decoded = this.decryptEnvelope(
        RETENTION_MAGIC,
        wrapped,
        Buffer.from(`mockmate:recording:retention:v1:${expectedScopeHash}`),
        'recording_retention_invalid',
        key,
      )
    } catch (error) { throw error }
    let stored
    try { stored = JSON.parse(decoded.toString('utf8')) } catch { throw fail('recording_retention_invalid') }
    if (stored?.version !== 1) throw fail('recording_retention_invalid')
    return normalizeRetentionPolicy(stored.policy)
  }

  async writeRetentionPolicyForHash(expectedScopeHash, policy) {
    const normalized = normalizeRetentionPolicy(policy)
    const key = await this.loadAccountKey(expectedScopeHash, { create: true })
    const directory = path.join(this.directory, expectedScopeHash)
    await fsp.mkdir(directory, { recursive: true, mode: 0o700 })
    const target = path.join(directory, RETENTION_POLICY_FILE_NAME)
    const temporary = path.join(directory, `retention.${process.pid}.${this.randomUUID()}.tmp`)
    let handle
    try {
      const encrypted = this.encryptEnvelope(
        RETENTION_MAGIC,
        Buffer.from(JSON.stringify({ version: 1, policy: normalized }), 'utf8'),
        Buffer.from(`mockmate:recording:retention:v1:${expectedScopeHash}`),
        key,
      )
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
      if (error?.code === 'ENOSPC') throw fail('insufficient_disk_space')
      throw error
    }
    return normalized
  }

  async getRetentionPolicy(scope) {
    validateScope(scope)
    await this.initialize()
    const hash = scopeHash(scope)
    await this.loadAccountKey(hash, { create: true })
    return this.readRetentionPolicyForHash(hash)
  }

  async setRetentionPolicy({ scope, policy } = {}) {
    validateScope(scope)
    const normalized = normalizeRetentionPolicy(policy)
    await this.initialize()
    const hash = scopeHash(scope)
    return this.withScopeHashLock(hash, () => this.writeRetentionPolicyForHash(hash, normalized))
  }

  async adoptLegacyRetention(scope) {
    validateScope(scope)
    await this.initialize()
    const hash = scopeHash(scope)
    return this.withScopeHashLock(hash, async () => {
      const policy = await this.readRetentionPolicyForHash(hash)
      const adoptedAt = new Date(this.now()).toISOString()
      let adopted = 0
      let entries = []
      try { entries = await fsp.readdir(path.join(this.directory, hash), { withFileTypes: true }) }
      catch (error) { if (error?.code !== 'ENOENT') throw fail('recordings_store_unavailable') }
      for (const entry of entries) {
        if (!entry.isDirectory() || !VALID_ID.test(entry.name)) continue
        const recordDirectory = path.join(this.directory, hash, entry.name)
        const manifest = await this.readManifestFromDirectory(recordDirectory, hash, entry.name.toLowerCase())
        if (manifest.retentionPolicy?.mode !== 'legacy-protected') continue
        const next = {
          ...manifest,
          retentionPolicy: policy.mode === 'days'
            ? { mode: 'days', days: policy.days, anchorAt: manifest.createdAt || manifest.startedAt, source: 'explicit-legacy-adoption' }
            : { mode: 'keep-until-deleted', days: null, anchorAt: null, source: 'explicit-legacy-adoption' },
          legacyProtection: { protected: false, adoptedAt },
        }
        await this.atomicManifest(recordDirectory, next)
        adopted += 1
      }
      return { adopted, policy, adoptedAt }
    })
  }

  manifestAad(manifest, version = manifest.schemaVersion) {
    return Buffer.from(`mockmate:recording:manifest:v${version}:${manifest.scopeHash}:${manifest.id}`)
  }

  chunkAad(expectedScopeHash, id, index, size) {
    return Buffer.from(`mockmate:recording:chunk:v1:${expectedScopeHash}:${id}:${index}:${size}`)
  }

  encryptEnvelope(magic, plaintext, aad, key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw fail('recording_secure_storage_unavailable')
    const iv = crypto.randomBytes(GCM_IV_BYTES)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return Buffer.concat([magic, iv, cipher.getAuthTag(), ciphertext])
  }

  decryptEnvelope(magic, data, aad, errorCode, key) {
    const minimum = magic.length + GCM_IV_BYTES + GCM_TAG_BYTES
    if (!Buffer.isBuffer(key) || key.length !== 32
      || !Buffer.isBuffer(data) || data.length < minimum || !data.subarray(0, magic.length).equals(magic)) throw fail(errorCode)
    const ivStart = magic.length
    const tagStart = ivStart + GCM_IV_BYTES
    const dataStart = tagStart + GCM_TAG_BYTES
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(ivStart, tagStart))
      decipher.setAAD(aad)
      decipher.setAuthTag(data.subarray(tagStart, dataStart))
      return Buffer.concat([decipher.update(data.subarray(dataStart)), decipher.final()])
    } catch { throw fail(errorCode) }
  }

  encryptChunkRecord(expectedScopeHash, id, index, plaintext, key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw fail('recording_secure_storage_unavailable')
    if (plaintext.length > 0xffffffff) throw fail('recording_chunk_too_large')
    const iv = crypto.randomBytes(GCM_IV_BYTES)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(this.chunkAad(expectedScopeHash, id, index, plaintext.length))
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const header = Buffer.alloc(CHUNK_HEADER_BYTES)
    CHUNK_MAGIC.copy(header, 0)
    header.writeUInt32BE(plaintext.length, CHUNK_MAGIC.length)
    iv.copy(header, CHUNK_MAGIC.length + 4)
    return Buffer.concat([header, ciphertext, cipher.getAuthTag()])
  }

  async decryptChunkAt(handle, expectedScopeHash, id, index, expectedSize, offset, key) {
    const header = await readExactly(handle, CHUNK_HEADER_BYTES, offset)
    if (header.length !== CHUNK_HEADER_BYTES
      || !header.subarray(0, CHUNK_MAGIC.length).equals(CHUNK_MAGIC)
      || header.readUInt32BE(CHUNK_MAGIC.length) !== expectedSize) throw fail('recording_media_integrity_error')
    const ivStart = CHUNK_MAGIC.length + 4
    const iv = header.subarray(ivStart, ivStart + GCM_IV_BYTES)
    const ciphertextAndTag = await readExactly(handle, expectedSize + GCM_TAG_BYTES, offset + CHUNK_HEADER_BYTES)
    if (ciphertextAndTag.length !== expectedSize + GCM_TAG_BYTES) throw fail('recording_media_integrity_error')
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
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
    const key = await this.keyForManifest(manifest)
    let handle
    try {
      const encrypted = this.encryptEnvelope(
        MANIFEST_MAGIC,
        Buffer.from(JSON.stringify(manifest), 'utf8'),
        this.manifestAad(manifest),
        key,
      )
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
      throw fail('recording_manifest_unavailable')
    }

    const candidates = []
    const accountKey = await this.loadAccountKey(expectedScopeHash)
    if (accountKey) candidates.push({ key: accountKey, version: RECORDING_SCHEMA_VERSION })
    let sharedKey = null
    try { sharedKey = await this.loadLegacySharedKey() }
    catch (error) { if (!accountKey) throw error }
    if (sharedKey) candidates.push({ key: sharedKey, version: PREVIOUS_RECORDING_SCHEMA_VERSION })
    if (!candidates.length) throw fail('recording_encryption_key_missing')

    for (const candidate of candidates) {
      let decoded
      try {
        decoded = this.decryptEnvelope(
          MANIFEST_MAGIC,
          data,
          Buffer.from(`mockmate:recording:manifest:v${candidate.version}:${expectedScopeHash}:${expectedId}`),
          'recording_manifest_invalid',
          candidate.key,
        )
      } catch { continue }
      let manifest
      try { manifest = JSON.parse(decoded.toString('utf8')) } catch { throw fail('recording_manifest_invalid') }
      if (!this.isValidManifest(manifest, expectedScopeHash, expectedId)) throw fail('recording_manifest_invalid')
      if ((candidate.version === RECORDING_SCHEMA_VERSION && manifest.schemaVersion !== RECORDING_SCHEMA_VERSION)
        || (candidate.version === PREVIOUS_RECORDING_SCHEMA_VERSION && manifest.schemaVersion !== PREVIOUS_RECORDING_SCHEMA_VERSION)) {
        throw fail('recording_manifest_invalid')
      }
      return manifest
    }
    throw fail('recording_manifest_invalid')
  }

  isValidManifest(manifest, expectedScopeHash, expectedId) {
    if (![PREVIOUS_RECORDING_SCHEMA_VERSION, RECORDING_SCHEMA_VERSION].includes(manifest?.schemaVersion)
      || manifest.id !== expectedId
      || manifest.scopeHash !== expectedScopeHash
      || !Array.isArray(manifest.chunkSizes)
      || manifest.chunkSizes.length > MAX_MANIFEST_CHUNKS
      || manifest.chunkSizes.some(size => !Number.isSafeInteger(size) || size < 0 || size > MAX_CHUNK_BYTES)
      || !['recording', 'complete', 'interrupted', 'failed'].includes(manifest.status)) return false
    if (manifest.schemaVersion === RECORDING_SCHEMA_VERSION) {
      if (manifest.keyVersion !== 2 || manifest.mediaFileName !== MEDIA_FILE_NAME
        || !Array.isArray(manifest.chunkDigests)
        || manifest.chunkDigests.length !== manifest.chunkSizes.length
        || manifest.chunkDigests.some(digest => typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))) return false
      const policy = manifest.retentionPolicy
      if (!policy || !['days', 'keep-until-deleted', 'legacy-protected'].includes(policy.mode)) return false
      if (policy.mode === 'days'
        && (!RETENTION_CHOICES_DAYS.includes(policy.days) || !Number.isFinite(Date.parse(policy.anchorAt)))) return false
      if (policy.mode === 'keep-until-deleted' && policy.days != null) return false
      if (policy.mode === 'legacy-protected' && manifest.legacyProtection?.protected !== true) return false
      if (manifest.createdAt != null && !Number.isFinite(Date.parse(manifest.createdAt))) return false
    }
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
    if (manifest.legacyManifestBase64 != null) {
      if (typeof manifest.legacyManifestBase64 !== 'string' || Buffer.byteLength(manifest.legacyManifestBase64, 'base64') > LEGACY_PROVENANCE_MAX_BYTES) return false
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

  async withMigrationLock(item, operation) {
    const lockPath = path.join(item.directory, MIGRATION_LOCK_FILE_NAME)
    const previous = migrationLocks.get(lockPath) || Promise.resolve()
    const next = previous.catch(() => {}).then(async () => {
      const token = crypto.randomBytes(16).toString('hex')
      const deadline = Date.now() + 5 * 60_000
      let handle
      while (!handle) {
        try {
          handle = await fsp.open(lockPath, 'wx', 0o600)
          await handle.writeFile(JSON.stringify({ pid: process.pid, token, startedAt: Date.now() }))
          await handle.sync()
          await syncDirectory(item.directory)
        } catch (error) {
          if (handle) {
            try { await handle.close() } catch {}
            handle = null
            try { await fsp.rm(lockPath, { force: true }) } catch {}
          }
          if (error?.code !== 'EEXIST') throw error
          let owner = null
          try { owner = JSON.parse(await fsp.readFile(lockPath, 'utf8')) } catch {}
          let ownerAlive = true
          if (Number.isInteger(owner?.pid) && owner.pid > 0) {
            try { process.kill(owner.pid, 0) }
            catch (killError) { ownerAlive = killError?.code !== 'ESRCH' }
          }
          if (owner?.pid && !ownerAlive) {
            try { await fsp.rm(lockPath, { force: true }) } catch {}
            continue
          }
          if (Date.now() >= deadline) throw fail('recording_migration_busy')
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      }
      try { return await operation() }
      finally {
        try { await handle.close() } catch {}
        let current
        try { current = JSON.parse(await fsp.readFile(lockPath, 'utf8')) } catch {}
        if (current?.token === token) {
          try { await fsp.rm(lockPath, { force: true }); await syncDirectory(item.directory) } catch {}
        }
      }
    })
    migrationLocks.set(lockPath, next)
    try { return await next } finally { if (migrationLocks.get(lockPath) === next) migrationLocks.delete(lockPath) }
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
      await this.loadAccountKey(expectedScopeHash, { create: true })
      const accountRetention = await this.readRetentionPolicyForHash(expectedScopeHash)
      const scopeDirectory = this.scopeDirectory(scope)
      await fsp.mkdir(scopeDirectory, { recursive: true, mode: 0o700 })
      const directory = this.recordingDirectory(scope, id)
      await fsp.mkdir(directory, { recursive: false, mode: 0o700 })
      const partPath = path.join(directory, PART_FILE_NAME)
      try {
        const media = await fsp.open(partPath, 'wx', 0o600)
        try { await media.sync() } finally { await media.close() }
        const startedAt = new Date(this.now()).toISOString()
        const manifest = {
          schemaVersion: RECORDING_SCHEMA_VERSION,
          keyVersion: 2,
          mediaFileName: MEDIA_FILE_NAME,
          id,
          scopeHash: expectedScopeHash,
          runId: runId.trim(),
          status: 'recording',
          createdAt: startedAt,
          startedAt,
          retentionPolicy: accountRetention.mode === 'days'
            ? { mode: 'days', days: accountRetention.days, anchorAt: startedAt, source: 'account-setting' }
            : { mode: 'keep-until-deleted', days: null, anchorAt: null, source: 'account-setting' },
          legacyProtection: null,
          endedAt: null,
          recoveredAt: null,
          source: { id: sourceId, type: sourceType, name: safeFilePart(sourceName, sourceType === 'screen' ? 'Screen' : 'Window') },
          settings: { width, height, fps },
          audio: { microphone: true, system: true, webcam: webcam === true },
          container: 'webm',
          byteLength: 0,
          chunkSizes: [],
          chunkDigests: [],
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
      if (!Number.isInteger(index) || index < 0 || index > manifest.chunkSizes.length) throw fail('recording_chunk_out_of_order')
      const digest = crypto.createHash('sha256').update(bytes).digest('hex')
      const partPath = path.join(directory, this.partName(manifest))
      const key = await this.keyForManifest(manifest)
      if (index < manifest.chunkSizes.length) {
        if (manifest.chunkSizes[index] !== bytes.length || manifest.chunkDigests?.[index] !== digest) {
          throw fail('recording_chunk_conflict')
        }
        let existing
        try {
          const handle = await fsp.open(partPath, 'r')
          try { existing = await this.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, bytes.length, chunkOffset(manifest.chunkSizes, index), key) }
          finally { await handle.close() }
        } catch { throw fail('recording_media_integrity_error') }
        if (crypto.createHash('sha256').update(existing).digest('hex') !== digest) throw fail('recording_media_integrity_error')
        return { accepted: false, duplicate: true, chunkCount: manifest.chunkSizes.length, byteLength: manifest.byteLength }
      }
      await this.assertFreeSpace(this.directory, this.diskReserveBytes + bytes.length + CHUNK_RECORD_OVERHEAD)

      const offset = chunkOffset(manifest.chunkSizes)
      let handle
      try {
        handle = await fsp.open(partPath, 'r+')
        const stat = await handle.stat()
        if (stat.size < offset) throw fail('recording_media_integrity_error')
        if (stat.size > offset) { await handle.truncate(offset); await handle.sync() }
        await writeExactly(handle, this.encryptChunkRecord(manifest.scopeHash, manifest.id, index, bytes, key), offset)
        await handle.sync()
        const next = {
          ...manifest,
          byteLength: manifest.byteLength + bytes.length,
          chunkSizes: [...manifest.chunkSizes, bytes.length],
          chunkDigests: [...manifest.chunkDigests, digest],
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
      const partPath = path.join(directory, this.partName(manifest))
      const sourcePath = path.join(directory, this.mediaName(manifest))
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
    return this.withMigrationLock(item, () => this.migrateLegacyDirectoryUnlocked(item))
  }

  async migrateLegacyDirectoryUnlocked(item) {
    const { directory, scopeHash: expectedScopeHash, id } = item
    const encryptedManifestPath = path.join(directory, MANIFEST_FILE_NAME)
    const legacyManifestPath = path.join(directory, LEGACY_MANIFEST_FILE_NAME)
    const finalPlainPath = path.join(directory, LEGACY_MEDIA_FILE_NAME)
    const partPlainPath = path.join(directory, LEGACY_PART_FILE_NAME)
    const hasEncryptedManifest = await exists(encryptedManifestPath)
    const [hasLegacyManifest, hasFinalPlain, hasPartPlain] = await Promise.all([
      legacyManifestPath, finalPlainPath, partPlainPath,
    ].map(exists))
    const hasLegacyFiles = hasLegacyManifest || hasFinalPlain || hasPartPlain

    if (hasEncryptedManifest) {
      let manifest
      try { manifest = await this.readManifestFromDirectory(directory, expectedScopeHash, id) }
      catch (error) {
        manifest = await this.restoreSharedKeyManifestBackup(item, error)
      }
      if (manifest.schemaVersion === PREVIOUS_RECORDING_SCHEMA_VERSION) {
        manifest = await this.rotateSharedKeyDirectory(item, manifest)
      }
      const sharedFilesRemain = await Promise.all([
        path.join(directory, SHARED_MEDIA_FILE_NAME),
        path.join(directory, SHARED_PART_FILE_NAME),
        path.join(directory, 'manifest.shared-key-v1.bak'),
      ].map(exists)).then(values => values.some(Boolean))
      if (hasLegacyFiles || sharedFilesRemain) await this.verifyEncryptedMedia(directory, manifest)
      if (manifest.schemaVersion === RECORDING_SCHEMA_VERSION && sharedFilesRemain) {
        await this.removeSharedKeyMedia(directory)
      }
      if (hasLegacyFiles) await this.removeLegacyFiles(directory)
      await this.removeOrphanMigrationFiles(directory, manifest)
      return
    }

    if (!hasLegacyFiles) {
      // A crash may leave encrypted media or manifest temps without a committed
      // manifest. Preserve them for diagnosis/recovery; never guess they are safe
      // to delete or treat them as a completed recording.
      return
    }

    if (hasFinalPlain && hasPartPlain) throw fail('recording_legacy_media_ambiguous')
    const plainPath = hasFinalPlain ? finalPlainPath : hasPartPlain ? partPlainPath : null
    let legacyRaw = null
    let legacy = null
    if (hasLegacyManifest) {
      let rawBytes
      try {
        const stat = await fsp.stat(legacyManifestPath)
        if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) throw fail('recording_legacy_manifest_invalid')
        rawBytes = await fsp.readFile(legacyManifestPath)
      } catch (error) {
        if (error?.code === 'recording_legacy_manifest_invalid') throw error
        if (error?.code === 'ENOENT') throw fail('recording_legacy_manifest_unavailable')
        throw fail('recording_legacy_manifest_unavailable')
      }
      legacyRaw = rawBytes
      try { legacy = JSON.parse(rawBytes.toString('utf8')) } catch { legacy = null }
    }

    let actualBytes = 0
    let mediaMtime = this.now()
    let initialStat = null
    if (plainPath) {
      try {
        initialStat = await fsp.stat(plainPath)
        if (!initialStat.isFile()) throw fail('recording_media_unavailable')
        actualBytes = initialStat.size
        mediaMtime = initialStat.mtimeMs
      } catch (error) {
        if (error?.code === 'recording_media_unavailable') throw error
        throw fail('recording_media_unavailable')
      }
    }
    let manifest = this.buildMigratedManifest(legacy, legacyRaw, expectedScopeHash, id, actualBytes, mediaMtime)
    const key = await this.loadAccountKey(expectedScopeHash, { create: true })
    const chunkOverhead = manifest.chunkSizes.length * CHUNK_RECORD_OVERHEAD
    await this.assertFreeSpace(directory, actualBytes + chunkOverhead + this.diskReserveBytes)
    const temporaryMedia = path.join(directory, `capture.webm.k2.${process.pid}.${this.randomUUID()}.migrate.tmp`)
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
      const chunkDigests = []
      for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
        const size = manifest.chunkSizes[index]
        const bytes = await readExactly(input, size, plainOffset)
        if (bytes.length !== size) throw fail('recording_media_integrity_error')
        chunkDigests.push(crypto.createHash('sha256').update(bytes).digest('hex'))
        const record = this.encryptChunkRecord(expectedScopeHash, id, index, bytes, key)
        await writeExactly(output, record, cipherOffset)
        plainOffset += size
        cipherOffset += record.length
      }
      if (plainOffset !== actualBytes) throw fail('recording_media_integrity_error')
      manifest = { ...manifest, chunkDigests }
      if (input) {
        const currentStat = await input.stat()
        if (currentStat.size !== initialStat.size || currentStat.mtimeMs !== initialStat.mtimeMs) {
          throw fail('recording_legacy_source_changed')
        }
      }
      await output.sync()
      await output.close()
      output = null
      await input?.close()
      input = null
      await this.verifyEncryptedMedia(directory, manifest, { sourcePath: temporaryMedia, key })
      // The plaintext source remains intact until the committed encrypted manifest
      // has been re-read and the encrypted bytes have authenticated successfully.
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

  async restoreSharedKeyManifestBackup(item, originalError) {
    if (originalError?.code !== 'recording_manifest_invalid') throw originalError
    const { directory, scopeHash: expectedScopeHash, id } = item
    const backupPath = path.join(directory, 'manifest.shared-key-v1.bak')
    if (!await exists(backupPath)) throw originalError
    let bytes
    try { bytes = await fsp.readFile(backupPath) } catch { throw originalError }
    const sharedKey = await this.loadLegacySharedKey({ required: true })
    const decoded = this.decryptEnvelope(
      MANIFEST_MAGIC,
      bytes,
      Buffer.from(`mockmate:recording:manifest:v${PREVIOUS_RECORDING_SCHEMA_VERSION}:${expectedScopeHash}:${id}`),
      'recording_manifest_invalid',
      sharedKey,
    )
    let manifest
    try { manifest = JSON.parse(decoded.toString('utf8')) } catch { throw originalError }
    if (!this.isValidManifest(manifest, expectedScopeHash, id)
      || manifest.schemaVersion !== PREVIOUS_RECORDING_SCHEMA_VERSION) throw originalError
    await this.verifyEncryptedMedia(directory, manifest, { key: sharedKey })
    const temporary = path.join(directory, `manifest.restore.${process.pid}.${this.randomUUID()}.tmp`)
    let handle
    try {
      handle = await fsp.open(temporary, 'wx', 0o600)
      await handle.writeFile(bytes)
      await handle.sync()
      await handle.close()
      handle = null
      await fsp.rename(temporary, path.join(directory, MANIFEST_FILE_NAME))
      await syncDirectory(directory)
      return manifest
    } catch (error) {
      try { await handle?.close() } catch {}
      try { await fsp.rm(temporary, { force: true }) } catch {}
      throw error
    }
  }

  async rotateSharedKeyDirectory(item, oldManifest) {
    const { directory, scopeHash: expectedScopeHash, id } = item
    const oldKey = await this.keyForManifest(oldManifest)
    await this.verifyEncryptedMedia(directory, oldManifest, { key: oldKey })
    const sharedFinalPath = path.join(directory, SHARED_MEDIA_FILE_NAME)
    const sharedPartPath = path.join(directory, SHARED_PART_FILE_NAME)
    const hasSharedFinal = await exists(sharedFinalPath)
    const hasSharedPart = await exists(sharedPartPath)
    if (hasSharedFinal && hasSharedPart) throw fail('recording_migration_media_ambiguous')
    const sourcePath = hasSharedFinal ? sharedFinalPath : sharedPartPath
    const stat = hasSharedFinal || hasSharedPart ? await fsp.stat(sourcePath) : { size: 0 }
    await this.assertFreeSpace(directory, stat.size + this.diskReserveBytes)
    const key = await this.loadAccountKeyForLegacyMigration(expectedScopeHash)
    const previousPolicy = oldManifest.retentionPolicy
    const hasExplicitDaysPolicy = previousPolicy?.mode === 'days'
      && RETENTION_CHOICES_DAYS.includes(Number(previousPolicy.days))
      && Number.isFinite(Date.parse(previousPolicy.anchorAt))
    const hasExplicitKeepPolicy = previousPolicy?.mode === 'keep-until-deleted'
      && previousPolicy.days == null
    const hasExplicitPolicy = hasExplicitDaysPolicy || hasExplicitKeepPolicy
    const isAlreadyProtected = previousPolicy?.mode === 'legacy-protected'
      || oldManifest.legacyProtection?.protected === true
    const preserveLegacy = isAlreadyProtected || !hasExplicitPolicy
    const legacyProtection = preserveLegacy
      ? oldManifest.legacyProtection?.protected === true
        ? oldManifest.legacyProtection
        : { protected: true, protectedAt: new Date(this.now()).toISOString(), sourceSchemaVersion: PREVIOUS_RECORDING_SCHEMA_VERSION }
      : oldManifest.legacyProtection || null
    const retentionPolicy = preserveLegacy
      ? { mode: 'legacy-protected' }
      : hasExplicitDaysPolicy
        ? { mode: 'days', days: Number(previousPolicy.days), anchorAt: previousPolicy.anchorAt, source: 'existing-policy' }
        : { mode: 'keep-until-deleted', days: null, anchorAt: null, source: 'existing-policy' }
    const manifest = {
      ...oldManifest,
      schemaVersion: RECORDING_SCHEMA_VERSION,
      keyVersion: 2,
      mediaFileName: MEDIA_FILE_NAME,
      createdAt: oldManifest.createdAt || oldManifest.startedAt,
      retentionPolicy,
      legacyProtection,
    }
    const temporaryMedia = path.join(directory, `capture.webm.k2.${process.pid}.${this.randomUUID()}.rotate.tmp`)
    const targetName = manifest.status === 'recording' ? this.partName(manifest) : this.mediaName(manifest)
    const targetPath = path.join(directory, targetName)
    const backupManifest = path.join(directory, 'manifest.shared-key-v1.bak')
    let input
    let output
    try {
      output = await fsp.open(temporaryMedia, 'wx', 0o600)
      if (manifest.byteLength > 0) input = await fsp.open(sourcePath, 'r')
      let inputOffset = 0
      let outputOffset = 0
      const chunkDigests = []
      for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
        const size = manifest.chunkSizes[index]
        const plain = await this.decryptChunkAt(input, expectedScopeHash, id, index, size, inputOffset, oldKey)
        chunkDigests.push(crypto.createHash('sha256').update(plain).digest('hex'))
        const encrypted = this.encryptChunkRecord(expectedScopeHash, id, index, plain, key)
        await writeExactly(output, encrypted, outputOffset)
        inputOffset += size + CHUNK_RECORD_OVERHEAD
        outputOffset += encrypted.length
      }
      Object.assign(manifest, { chunkDigests })
      await output.sync()
      await output.close()
      output = null
      await input?.close()
      input = null
      await this.verifyEncryptedMedia(directory, manifest, { sourcePath: temporaryMedia, key })
      const oldManifestBytes = await fsp.readFile(path.join(directory, MANIFEST_FILE_NAME))
      if (!await exists(backupManifest)) {
        const backup = await fsp.open(backupManifest, 'wx', 0o600)
        try { await backup.writeFile(oldManifestBytes); await backup.sync() } finally { await backup.close() }
        await syncDirectory(directory)
      }
      await fsp.rm(targetPath, { force: true })
      await fsp.rename(temporaryMedia, targetPath)
      await syncDirectory(directory)
      await this.atomicManifest(directory, manifest)
      const migrated = await this.readManifestFromDirectory(directory, expectedScopeHash, id)
      await this.verifyEncryptedMedia(directory, migrated)
      await this.removeSharedKeyMedia(directory)
      await fsp.rm(backupManifest, { force: true })
      await syncDirectory(directory)
      return migrated
    } catch (error) {
      try { await input?.close() } catch {}
      try { await output?.close() } catch {}
      try { await fsp.rm(temporaryMedia, { force: true }) } catch {}
      if (error?.code === 'ENOSPC') throw fail('insufficient_disk_space')
      throw error
    }
  }

  buildMigratedManifest(legacy, legacyRaw, expectedScopeHash, id, actualBytes, mediaMtime) {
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
    let chunkMetadataMismatch = false

    if (legacyValid) {
      let total = 0
      for (const declaredSize of legacy.chunkSizes) {
        if (!Number.isSafeInteger(declaredSize) || declaredSize <= 0 || declaredSize > this.maxChunkBytes) {
          chunkMetadataMismatch = true
          break
        }
        if (total >= actualBytes) { chunkMetadataMismatch = true; break }
        const retainedSize = Math.min(declaredSize, actualBytes - total)
        sizes.push(retainedSize)
        total += retainedSize
        if (retainedSize !== declaredSize) { chunkMetadataMismatch = true; break }
      }
      if (total < actualBytes) {
        sizes.push(...splitSizes(actualBytes - total, this.maxChunkBytes))
        chunkMetadataMismatch = true
      }
      const declared = legacy.chunkSizes.reduce((sum, size) => Number.isSafeInteger(size) && size >= 0 ? sum + size : sum, 0)
      status = legacy.status
      endedAt = typeof legacy.endedAt === 'string' && Number.isFinite(Date.parse(legacy.endedAt)) ? legacy.endedAt : null
      recoveredAt = typeof legacy.recoveredAt === 'string' && Number.isFinite(Date.parse(legacy.recoveredAt)) ? legacy.recoveredAt : null
      failureCode = typeof legacy.failureCode === 'string' && VALID_FAILURE_CODE.test(legacy.failureCode) ? legacy.failureCode : null
      if (legacy.status === 'recording') {
        status = actualBytes > 0 ? 'interrupted' : 'failed'
        recoveredAt ||= new Date(this.now()).toISOString()
        failureCode = actualBytes > 0 ? (chunkMetadataMismatch ? 'legacy_media_tail_recovered' : 'app_closed') : 'no_media_recovered'
      } else if (chunkMetadataMismatch || total < declared || (Number.isFinite(legacy.byteLength) && actualBytes < legacy.byteLength)) {
        status = actualBytes > 0 ? 'interrupted' : 'failed'
        recoveredAt ||= new Date(this.now()).toISOString()
        failureCode = actualBytes > 0 ? 'legacy_media_tail_recovered' : 'legacy_media_missing'
      }
      if (!actualBytes && status === 'complete') {
        status = 'failed'
        recoveredAt ||= new Date(this.now()).toISOString()
        failureCode = 'legacy_media_missing'
      }
    } else {
      sizes = actualBytes > 0 ? splitSizes(actualBytes, this.maxChunkBytes) : []
      status = actualBytes > 0 ? 'interrupted' : 'failed'
      failureCode = legacy ? 'legacy_manifest_invalid' : 'legacy_manifest_missing'
      recoveredAt = new Date(this.now()).toISOString()
    }

    const started = legacyValid && typeof legacy.startedAt === 'string' && Number.isFinite(Date.parse(legacy.startedAt))
      ? legacy.startedAt
      : new Date(Number.isFinite(mediaMtime) ? mediaMtime : this.now()).toISOString()
    const createdAt = legacyValid && typeof legacy.createdAt === 'string' && Number.isFinite(Date.parse(legacy.createdAt))
      ? legacy.createdAt
      : started
    const sourceType = legacyValid && ['screen', 'window'].includes(legacy.source?.type) ? legacy.source.type : 'window'
    const width = legacyValid && [1280, 1920].includes(legacy.settings?.width) ? legacy.settings.width : 1280
    const height = width === 1920 ? 1080 : 720
    const consentAttestation = legacy?.consentAttestation?.kind === 'local_user_assertion'
      && legacy.consentAttestation?.statementVersion === 1
      && Number.isFinite(Date.parse(legacy.consentAttestation?.assertedAt))
      ? { kind: 'local_user_assertion', statementVersion: 1, assertedAt: legacy.consentAttestation.assertedAt }
      : null
    return {
      schemaVersion: RECORDING_SCHEMA_VERSION,
      keyVersion: 2,
      mediaFileName: MEDIA_FILE_NAME,
      id,
      scopeHash: expectedScopeHash,
      runId: legacyValid && typeof legacy.runId === 'string' && legacy.runId.trim() ? legacy.runId.trim().slice(0, 180) : 'legacy-unknown',
      status,
      createdAt,
      startedAt: started,
      endedAt,
      recoveredAt,
      retentionPolicy: { mode: 'legacy-protected' },
      legacyProtection: { protected: true, protectedAt: new Date(this.now()).toISOString(), sourceSchemaVersion: LEGACY_RECORDING_SCHEMA_VERSION },
      ...(legacyRaw && !legacyValid && legacyRaw.length <= LEGACY_PROVENANCE_MAX_BYTES
        ? { legacyManifestBase64: legacyRaw.toString('base64') } : {}),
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
      chunkDigests: [],
      failureCode,
      consentAttestation,
    }
  }

  async verifyEncryptedMedia(directory, manifest, { sourcePath, key } = {}) {
    const activeKey = key || await this.keyForManifest(manifest)
    const candidate = sourcePath || await this.resolveMediaPath(directory, manifest)
    let handle
    try {
      handle = await fsp.open(candidate, 'r')
      const stat = await handle.stat()
      const expectedSize = encryptedBytes(manifest.chunkSizes)
      if (!stat.isFile() || stat.size < expectedSize) throw fail('recording_media_integrity_error')
      let offset = 0
      for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
        const size = manifest.chunkSizes[index]
        await this.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, offset, activeKey)
        offset += size + CHUNK_RECORD_OVERHEAD
      }
      if (manifest.status !== 'recording' && stat.size !== expectedSize) throw fail('recording_media_integrity_error')
    } catch (error) {
      if (error?.code === 'recording_media_integrity_error') throw error
      throw fail('recording_media_integrity_error')
    } finally { try { await handle?.close() } catch {} }
  }

  async resolveMediaPath(directory, manifest, { allowPart = true } = {}) {
    const finalPath = path.join(directory, this.mediaName(manifest))
    const partPath = path.join(directory, this.partName(manifest))
    if (await exists(finalPath)) return finalPath
    if (allowPart && await exists(partPath)) return partPath
    throw fail('recording_media_unavailable')
  }

  async removeLegacyFiles(directory) {
    await this.removeNamesSafely(directory, [LEGACY_MANIFEST_FILE_NAME, LEGACY_MEDIA_FILE_NAME, LEGACY_PART_FILE_NAME])
    await this.removeOrphanManifestTemps(directory)
  }

  async removeSharedKeyMedia(directory) {
    await this.removeNamesSafely(directory, [SHARED_MEDIA_FILE_NAME, SHARED_PART_FILE_NAME, 'manifest.shared-key-v1.bak'])
  }

  async removeNamesSafely(directory, names) {
    let entries
    try { entries = await fsp.readdir(directory) }
    catch { throw fail('recording_legacy_cleanup_failed') }
    const selected = [...new Set(names)].filter(name => entries.includes(name))
    for (const name of selected) {
      try { await fsp.rm(path.join(directory, name), { force: false }) }
      catch (error) { if (error?.code !== 'ENOENT') throw fail('recording_legacy_cleanup_failed') }
    }
    await syncDirectory(directory)
  }

  async removeOrphanManifestTemps(directory) {
    let entries
    try { entries = await fsp.readdir(directory) }
    catch { throw fail('recording_legacy_cleanup_failed') }
    for (const name of entries.filter(entry => /^manifest\..+\.tmp$/.test(entry))) {
      try { await fsp.rm(path.join(directory, name), { force: false }) }
      catch (error) { if (error?.code !== 'ENOENT') throw fail('recording_legacy_cleanup_failed') }
    }
    await syncDirectory(directory)
  }

  async removeOrphanMigrationFiles(directory, manifest) {
    if (manifest.schemaVersion !== RECORDING_SCHEMA_VERSION) return
    let entries
    try { entries = await fsp.readdir(directory) }
    catch { throw fail('recording_legacy_cleanup_failed') }
    const active = new Set([MANIFEST_FILE_NAME, manifest.mediaFileName, this.partName(manifest)])
    const orphaned = entries.filter(name => name.startsWith('capture.webm.k2.') && name.endsWith('.tmp') && !active.has(name))
    await this.removeNamesSafely(directory, orphaned)
  }
  async recover(itemDirectory, expectedScopeHash, expectedId) {
    const directory = typeof itemDirectory === 'string' ? itemDirectory : itemDirectory.directory
    const id = expectedId || path.basename(directory).toLowerCase()
    const scopeHashValue = expectedScopeHash || path.basename(path.dirname(directory))
    let manifest
    try { manifest = await this.readManifestFromDirectory(directory, scopeHashValue, id) }
    catch { return }
    if (manifest.status !== 'recording') return

    const finalPath = path.join(directory, this.mediaName(manifest))
    const partPath = path.join(directory, this.partName(manifest))
    const hasFinal = await exists(finalPath)
    const hasPart = await exists(partPath)
    if (hasFinal && hasPart) return
    const mediaPath = hasFinal ? finalPath : partPath
    let key
    try { key = await this.keyForManifest(manifest) } catch { return }
    let handle
    let fileSize = 0
    try {
      handle = await fsp.open(mediaPath, 'r+')
      fileSize = (await handle.stat()).size
    } catch (error) {
      if (error?.code !== 'ENOENT') return
    }
    const retainedSizes = []
    const retainedDigests = []
    let retainedEncryptedBytes = 0
    for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
      const size = manifest.chunkSizes[index]
      const recordBytes = size + CHUNK_RECORD_OVERHEAD
      if (!handle || retainedEncryptedBytes + recordBytes > fileSize) break
      try {
        const bytes = await this.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, retainedEncryptedBytes, key)
        const digest = crypto.createHash('sha256').update(bytes).digest('hex')
        if (manifest.chunkDigests?.[index] && manifest.chunkDigests[index] !== digest) break
        retainedSizes.push(size)
        retainedDigests.push(digest)
        retainedEncryptedBytes += recordBytes
      } catch { break }
    }
    try {
      if (handle) {
        await handle.truncate(retainedEncryptedBytes)
        await handle.sync()
      }
      await handle?.close()
      handle = null
      if (mediaPath === partPath && hasPart) {
        await fsp.rename(partPath, finalPath)
        await syncDirectory(directory)
      }
    } catch (error) {
      try { await handle?.close() } catch {}
      if (error?.code !== 'ENOENT') throw error
    }
    const retainedBytes = plainBytes(retainedSizes)
    const recovered = {
      ...manifest,
      status: retainedBytes > 0 ? 'interrupted' : 'failed',
      endedAt: null,
      recoveredAt: isoNow(),
      byteLength: retainedBytes,
      chunkSizes: retainedSizes,
      chunkDigests: retainedDigests,
      failureCode: retainedBytes > 0 ? 'app_closed' : 'no_media_recovered',
    }
    await this.atomicManifest(directory, recovered)
  }

  toSummary(manifest) {
    const started = Date.parse(manifest.startedAt)
    const ended = Date.parse(manifest.endedAt)
    return {
      id: manifest.id,
      runId: manifest.runId,
      status: manifest.status,
      createdAt: manifest.createdAt || manifest.startedAt,
      startedAt: manifest.startedAt,
      endedAt: manifest.endedAt,
      recoveredAt: manifest.recoveredAt,
      retentionPolicy: manifest.retentionPolicy ? { ...manifest.retentionPolicy } : null,
      retentionExpiresAt: manifest.retentionPolicy?.mode === 'days'
        ? new Date(Date.parse(manifest.retentionPolicy.anchorAt) + manifest.retentionPolicy.days * 24 * 60 * 60 * 1000).toISOString()
        : null,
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
    await this.initialize()
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    const expectedScopeHash = scopeHash(normalizedScope)
    return this.withScopeHashLock(expectedScopeHash, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, expectedScopeHash, normalizedId)
      if (manifest.byteLength <= 0) throw fail('recording_media_unavailable')
      const sourcePath = await this.resolveMediaPath(directory, manifest)
      let stat
      try { stat = await fsp.stat(sourcePath) } catch { throw fail('recording_media_unavailable') }
      const expectedBytes = encryptedBytes(manifest.chunkSizes)
      if (!stat.isFile() || stat.size < expectedBytes
        || (manifest.status !== 'recording' && stat.size !== expectedBytes)) throw fail('recording_media_integrity_error')
      return {
        byteLength: manifest.byteLength,
        status: manifest.status,
        id: manifest.id,
        scopeHash: manifest.scopeHash,
        chunkCount: manifest.chunkSizes.length,
      }
    })
  }

  async createReadStream({ scope, id, start = 0, end = null } = {}) {
    await this.initialize()
    const normalizedScope = validateScope(scope)
    const normalizedId = validateId(id)
    const expectedScopeHash = scopeHash(normalizedScope)
    return this.withScopeHashLock(expectedScopeHash, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, expectedScopeHash, normalizedId)
      if (manifest.status === 'recording') throw fail('recording_active')
      if (manifest.byteLength <= 0) throw fail('recording_media_unavailable')
      const mediaPath = await this.resolveMediaPath(directory, manifest, { allowPart: false })
      const rangeStart = Number(start)
      const rangeEnd = end == null ? manifest.byteLength - 1 : Number(end)
      if (!Number.isSafeInteger(rangeStart) || !Number.isSafeInteger(rangeEnd)
        || rangeStart < 0 || rangeEnd < rangeStart || rangeEnd >= manifest.byteLength) throw fail('recording_media_range_invalid')
      const key = await this.keyForManifest(manifest)
      const store = this
      const stream = Readable.from((async function * readDecryptedRange() {
        let handle
        try {
          handle = await fsp.open(mediaPath, 'r')
          const stat = await handle.stat()
          const expectedBytes = encryptedBytes(manifest.chunkSizes)
          if (!stat.isFile() || stat.size !== expectedBytes) throw fail('recording_media_integrity_error')
          let plainOffset = 0
          let encryptedOffset = 0
          for (let index = 0; index < manifest.chunkSizes.length; index += 1) {
            const size = manifest.chunkSizes[index]
            const chunkStart = plainOffset
            const chunkEnd = chunkStart + size - 1
            if (size > 0 && rangeEnd >= chunkStart && rangeStart <= chunkEnd) {
              const bytes = await store.decryptChunkAt(handle, manifest.scopeHash, manifest.id, index, size, encryptedOffset, key)
              const digest = crypto.createHash('sha256').update(bytes).digest('hex')
              if (manifest.chunkDigests?.[index] && manifest.chunkDigests[index] !== digest) {
                throw fail('recording_media_integrity_error')
              }
              const from = Math.max(0, rangeStart - chunkStart)
              const through = Math.min(size - 1, rangeEnd - chunkStart)
              yield bytes.subarray(from, through + 1)
            }
            plainOffset += size
            encryptedOffset += size + CHUNK_RECORD_OVERHEAD
          }
        } finally { try { await handle?.close() } catch {} }
      })())
      return this.registerStreamLease(expectedScopeHash, normalizedId, stream)
    })
  }

  async cleanupExpiredInternal({ force = false } = {}) {
    const currentTime = Number(this.now())
    if (!force && currentTime - this.lastRetentionSweepAt < RETENTION_SWEEP_INTERVAL_MS) return 0
    const items = await this.recordingDirectories()
    let removed = 0
    for (const item of items) {
      const expired = await this.withScopeHashLock(item.scopeHash, async () => {
        let manifest
        try { manifest = await this.readManifestFromDirectory(item.directory, item.scopeHash, item.id) } catch { return false }
        if (manifest.status === 'recording' || manifest.retentionPolicy?.mode !== 'days') return false
        const anchor = Date.parse(manifest.retentionPolicy.anchorAt)
        const days = Number(manifest.retentionPolicy.days)
        if (!Number.isFinite(anchor) || !RETENTION_CHOICES_DAYS.includes(days)) return false
        const expiresAt = anchor + days * 24 * 60 * 60 * 1000
        if (currentTime < expiresAt) return false
        try {
          await this.removeRecordingDirectory(item)
          return true
        } catch { return false }
      })
      if (expired) removed += 1
    }
    this.lastRetentionSweepAt = currentTime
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
    const expectedScopeHash = scopeHash(normalizedScope)
    return this.withScopeHashLock(expectedScopeHash, async () => {
      const directory = this.recordingDirectory(normalizedScope, normalizedId)
      const manifest = await this.readManifestFromDirectory(directory, expectedScopeHash, normalizedId)
      if (manifest.status === 'recording') throw fail('recording_active')
      await this.removeRecordingDirectory({ scopeHash: expectedScopeHash, id: normalizedId, directory })
      try { await fsp.rmdir(path.dirname(directory)) } catch {}
      return { deleted: true, id: manifest.id }
    })
  }

  async deleteAll({ scope, deleteKey = false } = {}) {
    const normalizedScope = validateScope(scope)
    if (this.initializing) await this.initializing.catch(() => {})
    const expectedScopeHash = scopeHash(normalizedScope)
    return this.withScopeHashLock(expectedScopeHash, async () => {
      const directory = this.scopeDirectory(normalizedScope)
      let entries = []
      try {
        const stat = await fsp.lstat(directory)
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw fail('recordings_delete_all_failed')
        entries = await fsp.readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (error?.code !== 'ENOENT') throw fail('recordings_delete_all_failed')
      }
      const recordings = entries.filter(entry => entry.isDirectory() && VALID_ID.test(entry.name))
      let count = 0
      try {
        for (const entry of recordings) {
          await this.removeRecordingDirectory({
            scopeHash: expectedScopeHash,
            id: entry.name.toLowerCase(),
            directory: path.join(directory, entry.name),
          })
          count += 1
        }
        if (deleteKey) {
          // Account deletion owns this hashed scope directory. Remove any stale or
          // malformed scoped leftovers before destroying the only key that could
          // recover their contents; fs.rm unlinks nested symlinks rather than
          // following them outside the recording store.
          await fsp.rm(directory, { recursive: true, force: true })
          await syncDirectory(path.dirname(directory))
          await fsp.rm(this.accountKeyPath(expectedScopeHash), { force: true })
          await syncDirectory(this.accountKeyDirectoryPath)
          this.accountKeys.delete(expectedScopeHash)
          await this.removeLegacyKeyIfMigrated()
        } else {
          try { await fsp.rmdir(directory); await syncDirectory(path.dirname(directory)) }
          catch (error) { if (error?.code !== 'ENOENT' && error?.code !== 'ENOTEMPTY') throw error }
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
