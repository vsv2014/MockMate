import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkCap, recordLlm, releaseLlm, reserveSttLease, settleSttLease, STT_GRANT_LEASE_SECONDS } from './middleware/meter.js'
import { closeStore, currentPeriod, initStore, store } from './store.js'
import { stopUsageLeaseHeartbeat } from './usageLeaseExecutor.js'

function response() {
  const res = new EventEmitter()
  res.status = code => { res.statusCode = code; return res }
  res.json = body => { res.body = body; return res }
  return res
}

describe('durable metering adapters with the real file store', () => {
  let dir
  let oldDir
  let oldMongo
  let user
  let period
  const requests = []

  beforeEach(async () => {
    oldDir = process.env.MOCKMATE_DATA_DIR
    oldMongo = process.env.MONGO_URI
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockmate-metering-durable-'))
    process.env.MOCKMATE_DATA_DIR = dir
    delete process.env.MONGO_URI
    await initStore()
    user = await store().createUser({ email: `durable-${Date.now()}-${Math.random()}@example.invalid` })
    period = currentPeriod()
    // The initialized backend remains the file adapter; this flag enables the
    // same hosted middleware branch without requiring a Mongo server.
    process.env.MONGO_URI = 'mongodb://unit-test'
  })

  afterEach(async () => {
    for (const req of requests) {
      stopUsageLeaseHeartbeat(req._llmLeaseReservation)
      stopUsageLeaseHeartbeat(req._sttLeaseReservation)
    }
    requests.length = 0
    await closeStore()
    fs.rmSync(dir, { recursive: true, force: true })
    if (oldDir === undefined) delete process.env.MOCKMATE_DATA_DIR
    else process.env.MOCKMATE_DATA_DIR = oldDir
    if (oldMongo === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = oldMongo
  })

  function llmRequest() {
    const req = { userId: user.id, path: '/api/hint', body: { text: 'hello' } }
    requests.push(req)
    return req
  }

  it('settles consumed LLM work with zero refund and never double charges it', async () => {
    const req = llmRequest()
    await checkCap(req, response(), () => {})
    expect(req._llmLeaseReservation.durable).toBe(true)
    const units = req._llmUnits
    await recordLlm(req)
    await recordLlm(req)
    const usage = await store().getUsage(user.id, period)
    expect(usage.llmCalls).toBe(units)
    expect(usage.leases).toHaveLength(1)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', reservedUnits: units, refundedUnits: 0, consumedUnits: units,
    })
  })

  it('refunds a cancelled LLM reservation exactly once', async () => {
    const req = llmRequest()
    await checkCap(req, response(), () => {})
    const units = req._llmUnits
    await Promise.all([releaseLlm(req), releaseLlm(req), recordLlm(req)])
    const usage = await store().getUsage(user.id, period)
    expect(usage.llmCalls).toBe(0)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: units, consumedUnits: 0,
    })
  })

  it('keeps a successfully minted grant charged and settles its durable lease', async () => {
    const req = { userId: user.id }
    requests.push(req)
    await reserveSttLease(req, response(), () => {})
    expect(req._sttLeaseReservation.durable).toBe(true)
    await settleSttLease(req, 0, 'stt_grant_minted')
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(STT_GRANT_LEASE_SECONDS)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: 0, consumedUnits: STT_GRANT_LEASE_SECONDS,
    })
  })

  it('refunds a grant reservation when minting fails', async () => {
    const req = { userId: user.id }
    requests.push(req)
    await reserveSttLease(req, response(), () => {})
    await settleSttLease(req, STT_GRANT_LEASE_SECONDS, 'stt_grant_mint_failed')
    const usage = await store().getUsage(user.id, period)
    expect(usage.sttSeconds).toBe(0)
    expect(usage.leases[0]).toMatchObject({
      state: 'settled', refundedUnits: STT_GRANT_LEASE_SECONDS, consumedUnits: 0,
    })
  })
})
