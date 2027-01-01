import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'

const mongoUri = String(process.env.MOCKMATE_MONGO_INTEGRATION_URI || '').trim()
const describeMongo = mongoUri ? describe : describe.skip
const sourceDir = fileURLToPath(new URL('.', import.meta.url))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Each child owns an independent store instance and mongoose connection. The
// ready/gate files make the claims start together after all processes connect.
const workerSource = `
import fs from 'node:fs'
import path from 'node:path'
import { initStore, store, closeStore } from './store.js'
const input = JSON.parse(process.env.STT_CLAIM_INPUT)
const dir = process.env.STT_WORKER_DIR
await initStore()
fs.writeFileSync(path.join(dir, String(process.pid) + '.ready'), '')
while (!fs.existsSync(path.join(dir, 'go'))) await new Promise(resolve => setTimeout(resolve, 10))
try {
  if (input.pauseMs) await new Promise(resolve => setTimeout(resolve, input.pauseMs))
  let result
  if (input.operation === 'release') result = await store().releaseSttStream(input)
  else if (input.operation === 'heartbeat') result = await store().heartbeatSttStream(input)
  else if (input.operation === 'reconcile') result = await store().reconcileSttStreams(input)
  else result = await store().acquireSttStream(input)
  console.log('RESULT:' + JSON.stringify({ ok: true, result }))
} catch (error) {
  console.log('RESULT:' + JSON.stringify({ ok: false, code: error.code || null, message: error.message }))
} finally {
  await closeStore()
}
`

async function runCrashedOwner(input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-stt-crash-'))
  const claimFile = path.join(dir, 'claim.json')
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
import fs from 'node:fs'
import path from 'node:path'
import { initStore, store } from './store.js'
await initStore()
try {
  const result = await store().acquireSttStream(JSON.parse(process.env.STT_CLAIM_INPUT))
  fs.writeFileSync(path.join(process.env.STT_WORKER_DIR, 'claim.json'), JSON.stringify({ ok: true, result }))
} catch (error) {
  fs.writeFileSync(path.join(process.env.STT_WORKER_DIR, 'claim.json'), JSON.stringify({ ok: false, code: error.code || null, message: error.message }))
  process.exitCode = 1
}
while (true) await new Promise(resolve => setTimeout(resolve, 1000))
`], {
    cwd: sourceDir,
    env: {
      ...process.env,
      MONGO_URI: mongoUri,
      STT_CLAIM_INPUT: JSON.stringify(input),
      STT_WORKER_DIR: dir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })))
  try {
    const deadline = Date.now() + 15_000
    while (!fs.existsSync(claimFile) && Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`crash worker exited early: ${stderr}`)
      await sleep(20)
    }
    if (!fs.existsSync(claimFile)) throw new Error(`crash worker did not acquire a claim: ${stderr}`)
    const outcome = JSON.parse(fs.readFileSync(claimFile, 'utf8'))
    if (!outcome.ok) throw new Error(`crash worker failed: ${outcome.message}`)
    child.kill('SIGKILL')
    const status = await exited
    if (status.signal !== 'SIGKILL') throw new Error(`crash worker did not die from SIGKILL: ${JSON.stringify(status)}`)
    return outcome.result
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function runWorkers(inputs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-stt-workers-'))
  const children = inputs.map(input => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', workerSource], {
      cwd: sourceDir,
      env: {
        ...process.env,
        MONGO_URI: mongoUri,
        STT_CLAIM_INPUT: JSON.stringify(input),
        STT_WORKER_DIR: dir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const completion = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) => {
        if (code !== 0) return reject(new Error(`worker exited ${code}/${signal}: ${stderr}`))
        const line = stdout.split('\n').find(value => value.startsWith('RESULT:'))
        if (!line) return reject(new Error(`worker returned no result: ${stdout}\n${stderr}`))
        resolve(JSON.parse(line.slice('RESULT:'.length)))
      })
    })
    return { child, completion }
  })
  try {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const ready = fs.readdirSync(dir).filter(name => name.endsWith('.ready')).length
      if (ready === children.length) break
      if (children.some(({ child }) => child.exitCode !== null)) throw new Error('worker exited before readiness')
      await sleep(20)
    }
    if (fs.readdirSync(dir).filter(name => name.endsWith('.ready')).length !== children.length) {
      throw new Error('workers did not become ready')
    }
    fs.writeFileSync(path.join(dir, 'go'), 'go')
    return await Promise.all(children.map(({ completion }) => completion))
  } finally {
    for (const { child } of children) if (child.exitCode === null) child.kill('SIGKILL')
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describeMongo('durable STT stream claims across independent processes', () => {
  let registry

  beforeAll(async () => {
    await mongoose.connect(mongoUri)
    registry = mongoose.connection.db.collection('stt_stream_registry')
  })

  afterEach(async () => { await registry.deleteMany({}) })

  afterAll(async () => { await mongoose.disconnect() })

  it('allows only two same-user and three global claims across processes', async () => {
    const prefix = crypto.randomUUID()
    const perUser = await runWorkers(Array.from({ length: 8 }, (_, index) => ({
      userId: `${prefix}-user`, streamId: `${prefix}-user-${index}`, ownerId: `owner-${index}`,
      now: Date.now(), ttlMs: 60_000, maxStreams: 2, globalMaxStreams: 256,
    })))
    expect(perUser.every(result => result.ok)).toBe(true)
    expect(perUser.filter(result => result.result)).toHaveLength(2)
    await registry.deleteMany({})

    const global = await runWorkers(Array.from({ length: 8 }, (_, index) => ({
      userId: `${prefix}-global-${index % 4}`, streamId: `${prefix}-global-${index}`, ownerId: `owner-${index}`,
      now: Date.now(), ttlMs: 60_000, maxStreams: 2, globalMaxStreams: 3,
    })))
    expect(global.every(result => result.ok)).toBe(true)
    expect(global.filter(result => result.result)).toHaveLength(3)
  }, 60_000)

  it('recovers a SIGKILLed owner and fences its stale operations', async () => {
    const prefix = crypto.randomUUID()
    const base = {
      userId: `${prefix}-user`, streamId: `${prefix}-stream`, ttlMs: 30,
      maxStreams: 2, globalMaxStreams: 256,
    }
    const oldClaim = await runCrashedOwner({ ...base, ownerId: 'old-owner' })
    expect(oldClaim).toMatchObject({ ownerId: 'old-owner' })
    await sleep(60)

    const [replacement] = await runWorkers([{
      ...base, ownerId: 'new-owner', ttlMs: 60_000,
    }])
    expect(replacement.ok).toBe(true)
    expect(replacement.result).toMatchObject({ ownerId: 'new-owner' })

    const [staleRelease, staleHeartbeat] = await runWorkers([
      { operation: 'release', userId: base.userId, streamId: base.streamId, ownerId: 'old-owner' },
      { operation: 'heartbeat', userId: base.userId, streamId: base.streamId, ownerId: 'old-owner', ttlMs: 60_000 },
    ])
    expect(staleRelease).toEqual({ ok: true, result: false })
    expect(staleHeartbeat).toEqual({ ok: true, result: null })

    const [currentHeartbeat] = await runWorkers([{
      operation: 'heartbeat', userId: base.userId, streamId: base.streamId,
      ownerId: 'new-owner', ttlMs: 60_000,
    }])
    expect(currentHeartbeat.ok).toBe(true)
    expect(currentHeartbeat.result).toMatchObject({ ownerId: 'new-owner' })
    expect(currentHeartbeat.result.expiresAt).toBeGreaterThan(Date.now())
    const registryDocument = await registry.findOne({ _id: 'global' })
    expect(registryDocument.claims).toHaveLength(1)
    expect(registryDocument.claims[0]).toMatchObject({ streamId: base.streamId, ownerId: 'new-owner' })
  }, 60_000)

  it('does not let a stale process release a replacement claim', async () => {
    const prefix = crypto.randomUUID()
    const base = {
      userId: `${prefix}-user`, streamId: `${prefix}-stream`, ttlMs: 1,
      maxStreams: 2, globalMaxStreams: 256,
    }
    const [oldClaim] = await runWorkers([{ ...base, ownerId: 'old-owner' }])
    expect(oldClaim.ok).toBe(true)
    expect(oldClaim.result).toBeTruthy()
    await sleep(20)

    const [winner, loser] = await runWorkers([
      { ...base, ownerId: 'new-owner', ttlMs: 60_000 },
      { ...base, ownerId: 'other-owner', ttlMs: 60_000 },
    ])
    expect(winner.ok || loser.ok).toBe(true)
    const successful = winner.ok && winner.result ? winner : loser.ok && loser.result ? loser : null
    expect(successful).not.toBeNull()
    const failed = successful === winner ? loser : winner
    expect(failed.ok).toBe(false)
    expect(failed.code).toBe('STT_STREAM_CONFLICT')

    const [staleRelease] = await runWorkers([{
      operation: 'release', userId: base.userId, streamId: base.streamId,
      ownerId: 'old-owner',
    }])
    expect(staleRelease).toEqual({ ok: true, result: false })
    const [currentHeartbeat] = await runWorkers([{
      operation: 'heartbeat', userId: base.userId, streamId: base.streamId,
      ownerId: successful.result.ownerId, ttlMs: 60_000,
    }])
    expect(currentHeartbeat.ok).toBe(true)
    expect(currentHeartbeat.result).toMatchObject({ ownerId: successful.result.ownerId })
  }, 60_000)

  it('fences paused owners after replacement across independent processes', async () => {
    const prefix = crypto.randomUUID()
    const base = {
      userId: `${prefix}-user`, streamId: `${prefix}-stream`, ttlMs: 30,
      maxStreams: 2, globalMaxStreams: 256,
    }
    const [oldClaim] = await runWorkers([{ ...base, ownerId: 'old-owner' }])
    expect(oldClaim.result).toBeTruthy()

    const [replacement, staleHeartbeat, staleRelease] = await runWorkers([
      { ...base, ownerId: 'new-owner', ttlMs: 60_000, pauseMs: 200 },
      { operation: 'heartbeat', userId: base.userId, streamId: base.streamId,
        ownerId: 'old-owner', ttlMs: 60_000, pauseMs: 500 },
      { operation: 'release', userId: base.userId, streamId: base.streamId,
        ownerId: 'old-owner', pauseMs: 800 },
    ])
    expect(replacement.ok).toBe(true)
    expect(replacement.result).toMatchObject({ ownerId: 'new-owner' })
    expect(staleHeartbeat).toEqual({ ok: true, result: null })
    expect(staleRelease).toEqual({ ok: true, result: false })
    const document = await registry.findOne({ _id: 'global' })
    expect(document.claims).toHaveLength(1)
    expect(document.claims[0]).toMatchObject({ streamId: base.streamId, ownerId: 'new-owner' })
  }, 60_000)
})
