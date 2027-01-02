import {
  MOBILE_RECORDING_LIMITS,
  isMobileRecordingExpired,
} from '../../../shared/policy/recording.js'

export const LOCAL_RECORDING_LIMITS = MOBILE_RECORDING_LIMITS
const RECORDING_ID = /^r-[a-z0-9-]{8,80}$/
const RECORDING_FILE = /^r-[a-z0-9-]{8,80}\.m4a$/
const RECORDING_MANIFEST = /^r-[a-z0-9-]{8,80}\.json$/

export type LocalRecordingPurpose = 'answer' | 'question'
export type LocalRecording = {
  id: string
  ownerId: string
  sessionId: string
  purpose: LocalRecordingPurpose
  createdAt: string
  durationSeconds: number
  bytes: number
  uri: string
}

type RecordingManifest = Omit<LocalRecording, 'uri'> & {
  schema: 1
  state: 'pending' | 'ready'
}

type ListedFile = { name: string; uri: string; isDirectory: boolean }
type FileInfo = { exists: boolean; size: number }

/**
 * The persistence boundary is intentionally small so recovery, ownership and quota
 * behavior can be tested without a simulator or loading audio into JavaScript memory.
 */
export type LocalRecordingFileSystem = {
  ensureDirectory(path: string): Promise<void>
  list(path: string): Promise<ListedFile[]>
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  copy(source: string, destination: string): Promise<void>
  info(path: string): Promise<FileInfo>
  remove(path: string): Promise<void>
}

export type SaveLocalRecordingOptions = {
  ownerId: string
  sessionId: string
  purpose: LocalRecordingPurpose
  sourceUri: string
  durationSeconds: number
}

function safeOwnerSegment(ownerId: string) {
  const value = String(ownerId || '').trim()
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value) || value === '.' || value === '..') {
    throw new Error('This account cannot be used to scope local recordings.')
  }
  return value
}

function validSessionId(value: unknown) {
  const id = String(value || '').trim()
  if (!id || id.length > 128 || /[\u0000-\u001f]/.test(id)) throw new Error('This session cannot be attached to a local recording.')
  return id
}

function manifestPath(directory: string, id: string) { return `${directory}/${id}.json` }
function audioPath(directory: string, id: string) { return `${directory}/${id}.m4a` }

function defaultId(now: number) {
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0')
  return `r-${now.toString(36)}-${random}`
}

function readManifest(value: unknown, ownerId: string, expectedId: string): RecordingManifest | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Partial<RecordingManifest>
  if (item.schema !== 1 || item.ownerId !== ownerId || item.id !== expectedId || !RECORDING_ID.test(expectedId)) return null
  if (item.purpose !== 'answer' && item.purpose !== 'question') return null
  if (item.state !== 'pending' && item.state !== 'ready') return null
  if (typeof item.sessionId !== 'string' || !item.sessionId || item.sessionId.length > 128) return null
  if (typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) return null
  if (!Number.isFinite(item.durationSeconds) || Number(item.durationSeconds) <= 0 || Number(item.durationSeconds) > LOCAL_RECORDING_LIMITS.maxClipDurationSeconds) return null
  if (!Number.isSafeInteger(item.bytes) || Number(item.bytes) < 0 || Number(item.bytes) > LOCAL_RECORDING_LIMITS.maxClipBytes) return null
  return item as RecordingManifest
}

export class LocalRecordingStore {
  constructor(
    private readonly rootUri: string,
    private readonly fileSystem: LocalRecordingFileSystem,
    private readonly now: () => number = Date.now,
    private readonly idFactory: (now: number) => string = defaultId,
  ) {}

  private ownerDirectory(ownerId: string) {
    return `${this.rootUri.replace(/\/+$/, '')}/${safeOwnerSegment(ownerId)}`
  }

  private async removeRecordingFiles(directory: string, id: string) {
    await this.fileSystem.remove(audioPath(directory, id))
    await this.fileSystem.remove(manifestPath(directory, id))
  }

  private async enforceRetention(directory: string, records: LocalRecording[], protectedId?: string) {
    let retainedBytes = records.reduce((sum, item) => sum + item.bytes, 0)
    const oldestFirst = [...records].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    while (records.length > LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount || retainedBytes > LOCAL_RECORDING_LIMITS.maxStorageBytesPerAccount) {
      const index = oldestFirst.findIndex(item => item.id !== protectedId)
      if (index < 0) throw new Error('There is not enough on-device space for this recording. Delete a local clip and try again.')
      const [oldest] = oldestFirst.splice(index, 1)
      if (!oldest) throw new Error('Could not determine the oldest local recording.')
      await this.removeRecordingFiles(directory, oldest.id)
      const recordIndex = records.findIndex(item => item.id === oldest.id)
      if (recordIndex !== -1) records.splice(recordIndex, 1)
      retainedBytes -= oldest.bytes
    }
  }

  /** Lists only ready, unexpired files owned by this account; pending writes are recovered. */
  async list(ownerId: string, { enforceRetention = true }: { enforceRetention?: boolean } = {}): Promise<LocalRecording[]> {
    const directory = this.ownerDirectory(ownerId)
    await this.fileSystem.ensureDirectory(directory)
    const entries = await this.fileSystem.list(directory)
    const manifests = entries.filter(entry => !entry.isDirectory && RECORDING_MANIFEST.test(entry.name))
    const now = this.now()
    const records: LocalRecording[] = []
    const knownIds = new Set<string>()

    for (const entry of manifests) {
      const id = entry.name.slice(0, -'.json'.length)
      knownIds.add(id)
      const storedAudioPath = audioPath(directory, id)
      let manifest: RecordingManifest | null = null
      try { manifest = readManifest(JSON.parse(await this.fileSystem.readText(entry.uri)), ownerId, id) }
      catch { /* Invalid or partial metadata is removed below. */ }
      if (!manifest) {
        await this.removeRecordingFiles(directory, id)
        continue
      }

      const createdAt = Date.parse(manifest.createdAt)
      if (isMobileRecordingExpired(createdAt, now)) {
        await this.removeRecordingFiles(directory, id)
        continue
      }

      let fileInfo: FileInfo
      try { fileInfo = await this.fileSystem.info(storedAudioPath) }
      catch { fileInfo = { exists: false, size: 0 } }
      if (!fileInfo.exists || !Number.isSafeInteger(fileInfo.size) || fileInfo.size <= 0 || fileInfo.size > LOCAL_RECORDING_LIMITS.maxClipBytes) {
        await this.removeRecordingFiles(directory, id)
        continue
      }

      // A sidecar is written before copying. If the app exits between copy and the
      // final metadata write, this pending record is safely promoted on next launch.
      const ready: RecordingManifest = { ...manifest, bytes: fileInfo.size, state: 'ready' }
      if (manifest.state !== 'ready' || manifest.bytes !== fileInfo.size) {
        await this.fileSystem.writeText(manifestPath(directory, id), JSON.stringify(ready))
      }
      records.push({
        id: ready.id,
        ownerId: ready.ownerId,
        sessionId: ready.sessionId,
        purpose: ready.purpose,
        createdAt: ready.createdAt,
        durationSeconds: ready.durationSeconds,
        bytes: ready.bytes,
        uri: storedAudioPath,
      })
    }

    // Remove files left behind by a failed/old write that has no recoverable sidecar.
    for (const entry of entries) {
      if (entry.isDirectory || !RECORDING_FILE.test(entry.name)) continue
      const id = entry.name.slice(0, -'.m4a'.length)
      if (!knownIds.has(id)) await this.fileSystem.remove(entry.uri)
    }

    records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    if (enforceRetention) await this.enforceRetention(directory, records)
    return records
  }

  /**
   * Copies a stopped microphone file into account-scoped app storage before any
   * network upload. Audio remains local unless the user separately requests STT.
   */
  async save(options: SaveLocalRecordingOptions): Promise<LocalRecording> {
    const ownerId = String(options.ownerId || '').trim()
    const directory = this.ownerDirectory(ownerId)
    const sessionId = validSessionId(options.sessionId)
    if (options.purpose !== 'answer' && options.purpose !== 'question') throw new Error('Choose a valid recording purpose.')
    if (!/^file:\/\//i.test(String(options.sourceUri || ''))) throw new Error('The stopped recording is not a local device file.')

    const durationSeconds = Math.ceil(Number(options.durationSeconds))
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > LOCAL_RECORDING_LIMITS.maxClipDurationSeconds) {
      throw new Error(`Recordings must be between 1 and ${LOCAL_RECORDING_LIMITS.maxClipDurationSeconds} seconds.`)
    }
    await this.fileSystem.ensureDirectory(directory)
    const sourceInfo = await this.fileSystem.info(options.sourceUri)
    if (!sourceInfo.exists || !Number.isSafeInteger(sourceInfo.size) || sourceInfo.size <= 0) throw new Error('The stopped recording file is empty or unavailable.')
    if (sourceInfo.size > LOCAL_RECORDING_LIMITS.maxClipBytes) throw new Error('This clip is larger than the on-device recording limit. Record a shorter clip.')

    // Do not let list()'s retention sweep evict valid old clips before the new
    // audio has been copied and verified. Expired/orphan cleanup is still safe.
    const current = await this.list(ownerId, { enforceRetention: false })

    const createdAtMs = this.now()
    const id = this.idFactory(createdAtMs)
    if (!RECORDING_ID.test(id)) throw new Error('Could not create a safe local recording identifier.')
    const destination = audioPath(directory, id)
    const sidecar = manifestPath(directory, id)
    const existing = await this.fileSystem.info(destination)
    const existingSidecar = await this.fileSystem.info(sidecar)
    if (existing.exists || existingSidecar.exists) throw new Error('A recording with this identifier already exists. Try again.')

    const pending: RecordingManifest = {
      schema: 1,
      id,
      ownerId,
      sessionId,
      purpose: options.purpose,
      createdAt: new Date(createdAtMs).toISOString(),
      durationSeconds,
      bytes: 0,
      state: 'pending',
    }
    await this.fileSystem.writeText(sidecar, JSON.stringify(pending))
    try {
      await this.fileSystem.copy(options.sourceUri, destination)
      const savedInfo = await this.fileSystem.info(destination)
      if (!savedInfo.exists || !Number.isSafeInteger(savedInfo.size) || savedInfo.size <= 0
        || savedInfo.size > LOCAL_RECORDING_LIMITS.maxClipBytes || savedInfo.size !== sourceInfo.size) {
        throw new Error('Could not verify the saved recording. Keep this screen open and try again.')
      }
      const ready: RecordingManifest = { ...pending, bytes: savedInfo.size, state: 'ready' }
      await this.fileSystem.writeText(sidecar, JSON.stringify(ready))
      const record = { ...ready, uri: destination }
      // Only now is it safe to apply retention. The new clip is protected from
      // eviction; old clips are removed oldest-first after it is durable.
      await this.enforceRetention(directory, [...current, record], id)
      return record
    } catch (error) {
      // If the copy failed, do not leave a misleading entry. If the process is
      // interrupted before this cleanup, list() either recovers or removes it.
      await this.fileSystem.remove(destination).catch(() => {})
      await this.fileSystem.remove(sidecar).catch(() => {})
      throw error
    }
  }

  async delete(ownerId: string, id: string) {
    if (!RECORDING_ID.test(String(id || ''))) throw new Error('Choose a valid local recording.')
    await this.removeRecordingFiles(this.ownerDirectory(ownerId), id)
  }

  /** Removes audio and manifests only from this account's local namespace. */
  async deleteAll(ownerId: string) {
    const directory = this.ownerDirectory(ownerId)
    await this.fileSystem.ensureDirectory(directory)
    // This account-specific folder is dedicated to recordings. Removing the whole
    // directory also clears partial manifests and unknown future recording files.
    await this.fileSystem.remove(directory)
  }
}
