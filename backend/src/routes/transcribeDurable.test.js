import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTestServer } from '../test-utils/createTestServer.js'
import { wav } from '../test-utils/audioFixtures.js'
import { closeStore, currentPeriod, initStore, store } from '../store.js'

const { authState, executeTranscriptionMock } = vi.hoisted(() => ({
  authState: { userId: null }, executeTranscriptionMock: vi.fn(),
}))

vi.mock('../middleware/auth.js', () => ({
  requireAuth: (req, _res, next) => { req.userId = authState.userId; next() },
}))
vi.mock('../arch.js', () => ({
  executeTranscription: (...args) => executeTranscriptionMock(...args),
}))

import router from './transcribe.js'

const withServer = createTestServer('/transcribe', router, { json: false })

async function postAudio(base, buffer) {
  const form = new FormData()
  form.append('language', 'en')
  form.append('audio', new Blob([buffer], { type: 'audio/wav' }), 'clip.wav')
  return fetch(`${base}/transcribe`, { method: 'POST', body: form })
}

function providerResult(duration) {
  return {
    ok: true, degraded: false, provider: 'deepgram',
    result: { transcript: 'hello', duration, typedInputRequired: false },
  }
}

describe('durable upload transcription accounting', () => {
  let dir
  let oldDir
  let oldMongo
  let user
  let period

  beforeEach(async () => {
    oldDir = process.env.MOCKMATE_DATA_DIR
    oldMongo = process.env.MONGO_URI
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-upload-durable-'))
    process.env.MOCKMATE_DATA_DIR = dir
    delete process.env.MONGO_URI
    await initStore()
    user = await store().createUser({ email: `upload-${Date.now()}-${Math.random()}@example.invalid` })
    authState.userId = user.id
    period = currentPeriod()
    process.env.MONGO_URI = 'mongodb://unit-test'
    executeTranscriptionMock.mockReset()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await closeStore()
    fs.rmSync(dir, { recursive: true, force: true })
    authState.userId = null
    if (oldDir === undefined) delete process.env.MOCKMATE_DATA_DIR
    else process.env.MOCKMATE_DATA_DIR = oldDir
    if (oldMongo === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongo
  })

  it('settles the original lease and refunds only the unused margin', async () => {
    executeTranscriptionMock.mockResolvedValue(providerResult(2))
    await withServer(async base => {
      const res = await postAudio(base, wav(2))
      expect(res.status).toBe(200)
    })
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(2)
    expect(usage.leases).toHaveLength(1)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', reservedUnits: 4, refundedUnits: 2, consumedUnits: 2,
    })
  })

  it('does not refund probed media time when provider duration metadata is missing', async () => {
    executeTranscriptionMock.mockResolvedValue(providerResult(0))
    await withServer(async base => {
      const res = await postAudio(base, wav(2))
      expect(res.status).toBe(200)
    })
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(2)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', reservedUnits: 4, refundedUnits: 2, consumedUnits: 2,
    })
  })

  it('refunds the whole lease when provider execution fails', async () => {
    executeTranscriptionMock.mockRejectedValue(Object.assign(new Error('provider down'), { status: 503 }))
    await withServer(async base => {
      const res = await postAudio(base, wav(2))
      expect(res.status).toBe(503)
    })
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(0)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: 4, consumedUnits: 0,
    })
  })

  it('settles original and provider-attempted top-up leases independently', async () => {
    executeTranscriptionMock.mockResolvedValue(providerResult(8))
    await withServer(async base => {
      const res = await postAudio(base, wav(2))
      expect(res.status).toBe(200)
    })
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(8)
    expect(usage.leases).toHaveLength(2)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', reservedUnits: 4, refundedUnits: 0, consumedUnits: 4,
    })
    expect(usage.leases[1]).toMatchObject({
      state: 'settled', reservedUnits: 4, refundedUnits: 0, consumedUnits: 4,
      providerAttempted: true,
    })
  })

  it('keeps the original lease consumed when a durable top-up is rejected', async () => {
    const backend = store()
    const reserve = backend.reserveUsageLease.bind(backend)
    vi.spyOn(backend, 'reserveUsageLease')
      .mockImplementationOnce(reserve)
      .mockResolvedValueOnce(null)
    executeTranscriptionMock.mockResolvedValue(providerResult(8))
    await withServer(async base => {
      const res = await postAudio(base, wav(2))
      expect(res.status).toBe(402)
      expect((await res.json()).code).toBe('stt_quota_exhausted')
    })
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(4)
    expect(usage.leases).toHaveLength(1)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: 0, consumedUnits: 4,
    })
  })
})
