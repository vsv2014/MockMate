import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { closeStore, initStore, store } from './store.js'
import { useTemporaryFileStore } from './test-utils/fileStoreFixture.js'

const acquire = (streamId, ownerId, overrides = {}) => store().acquireSttStream({
  userId: 'user-1', streamId, ownerId, now: 1_000, ttlMs: 100,
  maxStreams: 2, globalMaxStreams: 256, ...overrides,
})

const identity = (streamId, ownerId, overrides = {}) => ({
  userId: 'user-1', streamId, ownerId, now: 1_050, ...overrides,
})

describe('durable STT stream claims with the file adapter', () => {
  let fixture
  let dir

  beforeEach(async () => {
    fixture = await useTemporaryFileStore('mockmate-stt-streams-')
    dir = fixture.dir
  })

  afterEach(async () => { await fixture.cleanup() })

  it('enforces the per-user cap atomically and makes retries idempotent', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      acquire(`stream-${index}`, `owner-${index}`)))
    expect(results.filter(Boolean)).toHaveLength(2)
    const first = results.find(Boolean)
    const retry = await acquire(first.streamId, first.ownerId, { now: 1_010 })
    expect(retry).toMatchObject({ streamId: first.streamId, ownerId: first.ownerId })
    await expect(acquire(first.streamId, 'different-owner')).rejects.toMatchObject({
      code: 'STT_STREAM_CONFLICT',
    })
    expect(await acquire('over-cap', 'owner-over-cap')).toBeNull()
  })

  it('enforces the global cap across users', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      acquire(`stream-${index}`, `owner-${index}`, {
        userId: `user-${index}`, globalMaxStreams: 3,
      })))
    expect(results.filter(Boolean)).toHaveLength(3)
  })

  it('persists claims across restart and releases only the owning identity', async () => {
    await acquire('stream-1', 'owner-1')
    await closeStore()
    await initStore()
    await expect(store().heartbeatSttStream(identity('stream-1', 'wrong-owner'))).resolves.toBeNull()
    await expect(store().heartbeatSttStream(identity('stream-1', 'owner-1', { ttlMs: 100 })))
      .resolves.toMatchObject({ expiresAt: 1_150 })
    expect(await store().releaseSttStream(identity('stream-1', 'wrong-owner'))).toBe(false)
    expect(await store().releaseSttStream(identity('stream-1', 'owner-1'))).toBe(true)
    const disk = JSON.parse(fs.readFileSync(path.join(dir, 'auth-db.json'), 'utf8'))
    expect(disk.sttStreamSlots).toEqual([])
  })

  it('reclaims expiry without allowing a stale owner to release the replacement', async () => {
    await acquire('stream-1', 'old-owner', { ttlMs: 10 })
    const replacement = await acquire('stream-1', 'new-owner', { now: 1_010, ttlMs: 100 })
    expect(replacement).toMatchObject({ ownerId: 'new-owner' })
    expect(await store().releaseSttStream(identity('stream-1', 'old-owner', { now: 1_011 }))).toBe(false)
    await expect(store().heartbeatSttStream(identity('stream-1', 'old-owner', { now: 1_011 }))).resolves.toBeNull()
    expect(await store().releaseSttStream(identity('stream-1', 'new-owner', { now: 1_011 }))).toBe(true)
  })

  it('reconciles a bounded set of expired claims', async () => {
    await acquire('stream-1', 'owner-1', { ttlMs: 10 })
    await acquire('stream-2', 'owner-2', { ttlMs: 10 })
    await expect(store().reconcileSttStreams({ now: 1_010, maxCandidates: 1 }))
      .resolves.toEqual({ candidates: 1, released: 1 })
    await expect(store().reconcileSttStreams({ now: 1_010, maxCandidates: 10 }))
      .resolves.toEqual({ candidates: 1, released: 1 })
  })
})
