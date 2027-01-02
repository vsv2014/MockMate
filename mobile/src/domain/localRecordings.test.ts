import { describe, expect, it } from 'vitest'
import {
  LocalRecordingStore,
  LOCAL_RECORDING_LIMITS,
  type LocalRecordingFileSystem,
} from './localRecordings'

type MemoryFile = { text?: string; size: number }

class MemoryFileSystem implements LocalRecordingFileSystem {
  readonly files = new Map<string, MemoryFile>()
  readonly directories = new Set<string>()

  async ensureDirectory(path: string) { this.directories.add(path) }
  async list(path: string) {
    if (!this.directories.has(path)) throw new Error('missing directory')
    const prefix = `${path}/`
    return [...this.files.keys()]
      .filter(uri => uri.startsWith(prefix) && !uri.slice(prefix.length).includes('/'))
      .map(uri => ({ name: uri.slice(prefix.length), uri, isDirectory: false }))
  }
  async readText(path: string) {
    const file = this.files.get(path)
    if (!file || file.text == null) throw new Error('missing text')
    return file.text
  }
  async writeText(path: string, text: string) { this.files.set(path, { text, size: new TextEncoder().encode(text).length }) }
  async copy(source: string, destination: string) {
    const file = this.files.get(source)
    if (!file) throw new Error('missing source')
    this.files.set(destination, { size: file.size })
  }
  async info(path: string) {
    const file = this.files.get(path)
    return { exists: Boolean(file), size: file?.size || 0 }
  }
  async remove(path: string) {
    this.files.delete(path)
    const prefix = `${path}/`
    for (const file of this.files.keys()) if (file.startsWith(prefix)) this.files.delete(file)
    for (const directory of this.directories) if (directory === path || directory.startsWith(prefix)) this.directories.delete(directory)
  }
  seedAudio(path: string, size: number) { this.files.set(path, { size }) }
}

const ROOT = 'file:///app/Documents/MockMateRecordings'
const SOURCE = 'file:///cache/mockmate-recording.m4a'
const OWNER = 'account-a'
const SESSION = 'session-123'

function setup(now = 1_800_000_000_000) {
  const fs = new MemoryFileSystem()
  fs.seedAudio(SOURCE, 256_000)
  let nextId = 0
  let clock = now
  const store = new LocalRecordingStore(ROOT, fs, () => clock, () => `r-recording-${String(++nextId).padStart(8, '0')}`)
  return { fs, store, setClock: (value: number) => { clock = value } }
}

function save(store: LocalRecordingStore, overrides: Partial<Parameters<LocalRecordingStore['save']>[0]> = {}) {
  return store.save({
    ownerId: OWNER,
    sessionId: SESSION,
    purpose: 'answer',
    sourceUri: SOURCE,
    durationSeconds: 4,
    ...overrides,
  })
}

async function fillArchive(store: LocalRecordingStore, setClock: (value: number) => void) {
  const ids: string[] = []
  for (let index = 0; index < LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount; index += 1) {
    setClock(1_800_000_000_000 + index * 1000)
    ids.push((await save(store)).id)
  }
  return ids
}

describe('account-scoped local recordings', () => {
  it('copies a stopped clip to local app storage before any network action', async () => {
    const { fs, store } = setup()
    const saved = await save(store)
    expect(saved).toMatchObject({ ownerId: OWNER, sessionId: SESSION, purpose: 'answer', durationSeconds: 4, bytes: 256_000 })
    expect(saved.uri).toBe(`${ROOT}/${OWNER}/${saved.id}.m4a`)
    expect(fs.files.has(saved.uri)).toBe(true)
    const sidecar = JSON.parse(await fs.readText(`${ROOT}/${OWNER}/${saved.id}.json`))
    expect(sidecar).toMatchObject({ schema: 1, state: 'ready', ownerId: OWNER, id: saved.id, bytes: 256_000 })
    expect(sidecar).not.toHaveProperty('transcript')
    expect(sidecar).not.toHaveProperty('audioData')
  })

  it('lists only the matching account and never deletes another account’s recordings', async () => {
    const { store } = setup()
    const saved = await save(store)
    expect(await store.list('account-b')).toEqual([])
    await store.deleteAll('account-b')
    expect((await store.list(OWNER)).map(item => item.id)).toEqual([saved.id])
  })

  it('recovers a complete file whose manifest was left pending by process interruption', async () => {
    const { fs, store } = setup()
    const id = 'r-recovery-00000001'
    const directory = `${ROOT}/${OWNER}`
    const manifest = {
      schema: 1, id, ownerId: OWNER, sessionId: SESSION, purpose: 'question',
      createdAt: new Date(1_800_000_000_000).toISOString(), durationSeconds: 8, bytes: 0, state: 'pending',
    }
    await fs.ensureDirectory(directory)
    await fs.writeText(`${directory}/${id}.json`, JSON.stringify(manifest))
    fs.seedAudio(`${directory}/${id}.m4a`, 480_000)

    const [recovered] = await store.list(OWNER)
    expect(recovered).toMatchObject({ id, ownerId: OWNER, purpose: 'question', bytes: 480_000 })
    expect(JSON.parse(await fs.readText(`${directory}/${id}.json`))).toMatchObject({ state: 'ready', bytes: 480_000 })
  })

  it('removes expired and orphaned files during recovery', async () => {
    const now = 1_800_000_000_000
    const { fs, store } = setup(now)
    const directory = `${ROOT}/${OWNER}`
    const expiredId = 'r-expired-00000001'
    await fs.ensureDirectory(directory)
    await fs.writeText(`${directory}/${expiredId}.json`, JSON.stringify({
      schema: 1, id: expiredId, ownerId: OWNER, sessionId: SESSION, purpose: 'answer',
      createdAt: new Date(now - (LOCAL_RECORDING_LIMITS.retentionDays + 1) * 24 * 60 * 60 * 1000).toISOString(),
      durationSeconds: 3, bytes: 100, state: 'ready',
    }))
    fs.seedAudio(`${directory}/${expiredId}.m4a`, 100)
    fs.seedAudio(`${directory}/r-orphan-00000001.m4a`, 80)

    expect(await store.list(OWNER)).toEqual([])
    expect(fs.files.has(`${directory}/${expiredId}.m4a`)).toBe(false)
    expect(fs.files.has(`${directory}/${expiredId}.json`)).toBe(false)
    expect(fs.files.has(`${directory}/r-orphan-00000001.m4a`)).toBe(false)
  })

  it('does not evict old clips when the new copy fails', async () => {
    const { fs, store, setClock } = setup()
    const ids = await fillArchive(store, setClock)
    setClock(1_800_000_100_000)
    fs.copy = async () => { throw new Error('injected copy failure') }
    await expect(save(store)).rejects.toThrow('injected copy failure')
    expect((await store.list(OWNER)).map(item => item.id)).toHaveLength(LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount)
    expect(fs.files.has(`${ROOT}/${OWNER}/${ids[0]}.m4a`)).toBe(true)
  })

  it('does not evict old clips when post-copy verification or ready metadata fails', async () => {
    const { fs, store, setClock } = setup()
    const ids = await fillArchive(store, setClock)
    setClock(1_800_000_100_000)
    const originalCopy = fs.copy.bind(fs)
    const originalInfo = fs.info.bind(fs)
    let copied = false
    fs.copy = async (source, destination) => { await originalCopy(source, destination); copied = true }
    fs.info = async path => {
      if (copied && path.includes('00000021') && path.endsWith('.m4a')) throw new Error('injected info failure')
      return originalInfo(path)
    }
    await expect(save(store)).rejects.toThrow('injected info failure')
    expect(fs.files.has(`${ROOT}/${OWNER}/${ids[0]}.m4a`)).toBe(true)

    // Use a fresh archive for a manifest failure so the previous injected info
    // failure cannot mask the write under test.
    const fresh = setup()
    const freshIds = await fillArchive(fresh.store, fresh.setClock)
    fresh.setClock(1_800_000_100_000)
    const originalWrite = fresh.fs.writeText.bind(fresh.fs)
    fresh.fs.writeText = async (path, text) => {
      if (path.includes('00000021') && text.includes('"state":"ready"')) throw new Error('injected manifest failure')
      return originalWrite(path, text)
    }
    await expect(save(fresh.store)).rejects.toThrow('injected manifest failure')
    expect(fresh.fs.files.has(`${ROOT}/${OWNER}/${freshIds[0]}.m4a`)).toBe(true)
  })

  it('cleans up the new clip when oldest-clip eviction cannot be completed', async () => {
    const { fs, store, setClock } = setup()
    const ids = await fillArchive(store, setClock)
    setClock(1_800_000_100_000)
    const originalRemove = fs.remove.bind(fs)
    fs.remove = async path => {
      if (path === `${ROOT}/${OWNER}/${ids[0]}.m4a`) throw new Error('injected remove failure')
      return originalRemove(path)
    }
    await expect(save(store)).rejects.toThrow('injected remove failure')
    expect(fs.files.has(`${ROOT}/${OWNER}/${ids[0]}.m4a`)).toBe(true)
    expect((await store.list(OWNER)).some(item => item.id === 'r-recording-00000021')).toBe(false)
  })

  it('keeps the archive bounded by clip count and bytes, evicting the oldest first', async () => {
    const { fs, store, setClock } = setup()
    fs.seedAudio(SOURCE, LOCAL_RECORDING_LIMITS.maxClipBytes)
    const saved: string[] = []
    for (let index = 0; index < LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount + 1; index += 1) {
      setClock(1_800_000_000_000 + index * 1000)
      saved.push((await save(store)).id)
    }
    const retained = await store.list(OWNER)
    expect(retained).toHaveLength(LOCAL_RECORDING_LIMITS.maxRecordingsPerAccount)
    expect(retained.some(item => item.id === saved[0])).toBe(false)
    expect(fs.files.has(`${ROOT}/${OWNER}/${saved[0]}.m4a`)).toBe(false)
    expect(retained.reduce((sum, item) => sum + item.bytes, 0)).toBe(LOCAL_RECORDING_LIMITS.maxStorageBytesPerAccount)
  })

  it('rejects clips above duration or file-size bounds without copying them', async () => {
    const { fs, store } = setup()
    await expect(save(store, { durationSeconds: LOCAL_RECORDING_LIMITS.maxClipDurationSeconds + 1 })).rejects.toThrow(/between 1 and 120 seconds/)
    fs.seedAudio('file:///cache/oversized.m4a', LOCAL_RECORDING_LIMITS.maxClipBytes + 1)
    await expect(save(store, { sourceUri: 'file:///cache/oversized.m4a' })).rejects.toThrow(/larger than the on-device recording limit/)
    expect((await store.list(OWNER)).length).toBe(0)
  })

  it('rejects non-local inputs and unsafe account identifiers', async () => {
    const { store } = setup()
    await expect(save(store, { sourceUri: 'https://example.test/audio.m4a' })).rejects.toThrow(/not a local device file/)
    await expect(store.list('../account-b')).rejects.toThrow(/scope local recordings/)
  })

  it('deletes every clip and manifest for one account only', async () => {
    const { fs, store } = setup()
    const first = await save(store)
    const other = await save(store, { ownerId: 'account-b' })
    await store.deleteAll(OWNER)
    expect(await store.list(OWNER)).toEqual([])
    expect((await store.list('account-b')).map(item => item.id)).toEqual([other.id])
    expect(fs.files.has(first.uri)).toBe(false)
  })
})
