import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import {
  ClientFrameReader, makeManagedSttGateway, makeServerFrame,
  validatedListenUrl, STT_LEASE_SECONDS,
} from './managedSttGateway.js'

const listen = 'model=nova-3&encoding=linear16&sample_rate=16000&channels=1&interim_results=true&smart_format=true&punctuate=true&utterance_end_ms=1200&vad_events=true&endpointing=300&language=en-US'
const url = '/api/stt-stream?' + listen
const sleep = ms => new Promise(r => setTimeout(r, ms))
const waitFor = async (predicate, timeoutMs = 1_000) => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for test condition')
    await sleep(1)
  }
}
const closeOutcome = (ws, timeoutMs = 250) => Promise.race([
  new Promise(resolve => ws.addEventListener('close', event => resolve(event.code), { once: true })),
  sleep(timeoutMs).then(() => 'timeout'),
])

function maskedFrame(opcode, payload, { fin = true } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const head = data.length < 126 ? 2 : 4
  const out = Buffer.alloc(head + 4 + data.length)
  out[0] = (fin ? 0x80 : 0) | opcode
  if (head === 2) out[1] = 0x80 | data.length
  else { out[1] = 0x80 | 126; out.writeUInt16BE(data.length, 2) }
  const mask = Buffer.from([1, 2, 3, 4])
  mask.copy(out, head)
  for (let i = 0; i < data.length; i++) out[head + 4 + i] = data[i] ^ mask[i & 3]
  return out
}

class StubProvider extends EventTarget {
  bufferedAmount = 0
  sent = []
  closed = false
  closeCalls = 0
  send(frame) { this.sent.push(frame) }
  close() {
    this.closeCalls += 1
    if (this.closed) return
    this.closed = true
    const e = new Event('close')
    Object.defineProperty(e, 'code', { value: 1000 })
    this.dispatchEvent(e)
  }
  open() { this.dispatchEvent(new Event('open')) }
  emitText(text) { this.dispatchEvent(new MessageEvent('message', { data: text })) }
}

async function testRig({ maxSeconds = STT_LEASE_SECONDS, originAllowed = () => true, limit = 5000, reserveSucceeds = true, reserveDelayMs = 0, providerOpenDelayMs = 0, providerConstructGate = null, initialUsage = 0, refundDelayMs = 0, refundFails = false, ticketRegistry = new Map(), streamClaimRegistry = new Map(), ticketConsumeFails = false, ticketConsumeGate = null, ticketIssueGate = null, identityGate = null, streamHeartbeatGate = null, sharedAccount = null, now = Date.now, maxPendingTicketLookups, ticketLookupTimeoutMs, maxTicketLookupsPerSource, durableLeases = false, dispatchGate = null, leaseTtlMs = 60_000, maxStreamsPerUser = 2, maxGlobalStreams = 256, streamClaimTtlMs = 30_000, streamHeartbeatIntervalMs = 10_000 } = {}) {
  const calls = { reserves: [], refunds: [], provider: [], sends: [], ticketIssues: [], ticketConsumes: [], dispatches: [], identities: [], heartbeats: [] }
  let balance = initialUsage
  const account = sharedAccount || { exists: true }
  const fakeStore = {
    async issueSttTicket(tokenHash, userId, expiresAt) {
      calls.ticketIssues.push({ tokenHash, userId, expiresAt })
      if (ticketIssueGate) await ticketIssueGate
      ticketRegistry.set(tokenHash, { userId, expiresAt })
    },
    async consumeSttTicket(tokenHash, at) {
      calls.ticketConsumes.push({ tokenHash, at })
      if (ticketConsumeGate) await ticketConsumeGate
      if (ticketConsumeFails) throw new Error('ticket store unavailable')
      const record = ticketRegistry.get(tokenHash)
      ticketRegistry.delete(tokenHash)
      return record && record.expiresAt > at ? record : null
    },
    async getUsage(userId, period) { return { userId, period, sttSeconds: balance } },
    async findUserById(id) {
      calls.identities.push(id)
      // Capture the identity before the gate, as a database query can do when
      // account deletion races the lookup's response.
      const identity = account.exists && id === 'u1' ? { plan: 'free' } : null
      if (identityGate) await identityGate
      return identity
    },
    async deleteUser(id) {
      if (String(id) !== 'u1') return false
      account.exists = false
      for (const [key, claim] of streamClaims) {
        if (claim.userId === id) streamClaims.delete(key)
      }
      return true
    },
    async revokeStreamClaims(userId) {
      let revoked = false
      for (const [key, claim] of streamClaims) {
        if (claim.userId === userId) {
          streamClaims.delete(key)
          revoked = true
        }
      }
      return revoked
    },
    async expireStreamClaims(userId) {
      let expired = false
      for (const claim of streamClaims.values()) {
        if (claim.userId === userId) {
          claim.expiresAt = 0
          expired = true
        }
      }
      return expired
    },
    async reserveSttUsage(userId, period, cap, seconds) {
      if (reserveDelayMs) await sleep(reserveDelayMs)
      calls.reserves.push({ userId, period, cap, seconds })
      if (!reserveSucceeds || balance + seconds > cap) return false
      balance += seconds
      return true
    },
    async releaseSttUsage(userId, period, seconds) {
      if (refundDelayMs) await sleep(refundDelayMs)
      if (refundFails) throw new Error('Mongo settlement unavailable')
      calls.refunds.push({ userId, period, seconds })
      balance = Math.max(0, balance - seconds)
    },
  }
  const streamClaims = streamClaimRegistry
  fakeStore.acquireSttStream = async input => {
    for (const [id, claim] of streamClaims) {
      if (claim.expiresAt <= input.now) streamClaims.delete(id)
    }
    const existing = streamClaims.get(input.streamId)
    if (existing) {
      if (existing.userId !== input.userId || existing.ownerId !== input.ownerId) {
        const error = new Error('stream conflict')
        error.code = 'STT_STREAM_CONFLICT'
        throw error
      }
      return existing
    }
    const userClaims = [...streamClaims.values()].filter(claim => claim.userId === input.userId)
    if (userClaims.length >= input.maxStreams || streamClaims.size >= input.globalMaxStreams) return null
    const claim = { ...input, expiresAt: input.expiresAt ?? input.now + input.ttlMs }
    streamClaims.set(input.streamId, claim)
    return claim
  }
  fakeStore.heartbeatSttStream = async input => {
    calls.heartbeats.push(input)
    const claim = streamClaims.get(input.streamId)
    const current = claim && claim.userId === input.userId && claim.ownerId === input.ownerId
      && claim.expiresAt > input.now ? claim : null
    // Capture the database result before the gate so a deletion can race a
    // stale heartbeat response just as it can race a real Mongo response.
    if (streamHeartbeatGate) await streamHeartbeatGate
    // If the row still exists, expiry and ownership are checked at commit
    // time. A deleted row retains the captured response to model an in-flight
    // stale read; the following account/claim check must revalidate it.
    const latest = streamClaims.get(input.streamId)
    if (latest && (latest.userId !== input.userId || latest.ownerId !== input.ownerId
        || latest.expiresAt <= input.now)) return null
    if (!current) return null
    claim.expiresAt = Math.max(claim.expiresAt, input.now + input.ttlMs)
    return claim
  }
  fakeStore.releaseSttStream = async input => {
    const claim = streamClaims.get(input.streamId)
    if (!claim || claim.userId !== input.userId || claim.ownerId !== input.ownerId) return false
    streamClaims.delete(input.streamId)
    return true
  }
  fakeStore.reconcileSttStreams = async input => {
    let released = 0
    for (const [id, claim] of streamClaims) {
      if (claim.expiresAt <= input.now) {
        streamClaims.delete(id)
        released += 1
      }
    }
    return { candidates: released, released }
  }
  const leases = new Map()
  if (durableLeases) {
    fakeStore.reserveUsageLease = async input => {
      if (reserveDelayMs) await sleep(reserveDelayMs)
      calls.reserves.push({ userId: input.userId, period: input.period, cap: input.limit, seconds: input.units, leaseId: input.leaseId, ownerId: input.ownerId })
      if (!reserveSucceeds || balance + input.units > input.limit) return null
      const lease = {
        ...input, state: 'reserved', reservedUnits: input.units,
        refundedUnits: 0, consumedUnits: 0, expiresAt: input.now + input.ttlMs,
      }
      leases.set(input.leaseId, lease)
      balance += input.units
      return lease
    }
    fakeStore.markUsageLeaseDispatched = async input => {
      const lease = leases.get(input.leaseId)
      if (!lease || lease.ownerId !== input.ownerId || lease.state !== 'reserved' || lease.expiresAt <= input.now) return null
      lease.state = 'dispatched'
      lease.expiresAt = input.expiresAt ?? lease.expiresAt
      calls.dispatches.push({ leaseId: input.leaseId, ownerId: input.ownerId, expiresAt: input.expiresAt })
      if (dispatchGate) await dispatchGate
      return lease
    }
    fakeStore.heartbeatUsageLease = async input => {
      const lease = leases.get(input.leaseId)
      if (!lease || lease.ownerId !== input.ownerId || lease.state !== 'dispatched' || lease.expiresAt <= input.now) return null
      lease.expiresAt = Math.max(lease.expiresAt, input.now + input.ttlMs)
      return lease
    }
    fakeStore.requestUsageLeaseSettlement = async input => {
      const lease = leases.get(input.leaseId)
      if (!lease || lease.ownerId !== input.ownerId) return null
      if (lease.state === 'settled' || lease.state === 'closing') return lease
      lease.state = 'closing'
      lease.refundUnits = input.refundUnits
      return lease
    }
    fakeStore.settleUsageLease = async input => {
      const lease = leases.get(input.leaseId)
      if (!lease || lease.ownerId !== input.ownerId) return null
      if (lease.state === 'settled') return { status: 'already_settled', lease }
      if (lease.state !== 'closing') return null
      balance = Math.max(0, balance - lease.refundUnits)
      lease.state = 'settled'
      lease.refundedUnits = lease.refundUnits
      lease.consumedUnits = lease.reservedUnits - lease.refundUnits
      calls.refunds.push({ userId: input.userId, period: input.period, seconds: lease.refundUnits })
      return { status: 'settled', lease }
    }
  }
  let provider = null
  const gateway = makeManagedSttGateway({
    getStore: () => fakeStore,
    getProviderKey: () => 'server-only-key',
    getPeriod: () => '2026-10',
    getPlan: u => u.plan,
    getLimit: () => ({ sttSeconds: limit }),
    originAllowed,
    now,
    maxSeconds,
    leaseTtlMs,
    maxStreamsPerUser,
    maxGlobalStreams,
    streamClaimTtlMs,
    streamHeartbeatIntervalMs,
    ...(maxPendingTicketLookups == null ? {} : { maxPendingTicketLookups }),
    ...(ticketLookupTimeoutMs == null ? {} : { ticketLookupTimeoutMs }),
    ...(maxTicketLookupsPerSource == null ? {} : { maxTicketLookupsPerSource }),
    connectProvider: (addr, key) => {
      calls.provider.push({ addr, key })
      const construct = () => {
        provider = new StubProvider()
        if (providerOpenDelayMs) setTimeout(() => provider.open(), providerOpenDelayMs)
        else queueMicrotask(() => provider.open())
        return provider
      }
      return providerConstructGate ? providerConstructGate.then(construct) : construct()
    },
  })
  const server = createServer((_req, res) => res.end('ok'))
  server.on('upgrade', (req, socket, head) => gateway.handleUpgrade(req, socket, head))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const open = async ({ ticket, path = url } = {}) => {
    const t = ticket || (await gateway.issueTicket({ userId: 'u1' })).gateway_ticket
    const ws = new WebSocket('ws://127.0.0.1:' + addr.port + path, ['mockmate-stt', t]);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })
    return ws
  }
  return {
    calls, gateway, open, leases, fakeStore, port: addr.port, get provider() { return provider }, get balance() { return balance },
    close: async () => {
      await gateway.closeAll()
      await new Promise(resolve => server.close(resolve))
    },
  }
}

describe('managed streaming WebSocket policy', () => {
  it('accepts only fixed Deepgram host, PCM format and permitted parameters', () => {
    expect(validatedListenUrl(url)).toContain('wss://api.deepgram.com/v1/listen?')
    expect(() => validatedListenUrl(url.replace('nova-3', 'whisper'))).toThrow('Invalid STT model')
    expect(() => validatedListenUrl(url + '&model=nova-expensive')).toThrow('Duplicate STT parameter')
    expect(() => validatedListenUrl(url + '&sample_rate=48000')).toThrow('Duplicate STT parameter')
    expect(() => validatedListenUrl(url + '&callback=https://attacker.invalid')).toThrow('Unsupported STT parameter')
    expect(() => validatedListenUrl(url.replace('16000', '48000'))).toThrow('Invalid PCM format')
    expect(() => validatedListenUrl(url + '&keyterm=' + 'x'.repeat(121))).toThrow('Too many STT keyterms')
  })

  it('parses masked fragmented audio and ping control frames', () => {
    const output = []
    const reader = new ClientFrameReader((op, data) => output.push([op, data.toString('utf8')]))
    const first = maskedFrame(1, 'hel', { fin: false })
    const ping = maskedFrame(9, 'p')
    const second = maskedFrame(0, 'lo')
    reader.push(first.subarray(0, 3))
    reader.push(first.subarray(3))
    reader.push(ping)
    reader.push(second)
    expect(output).toEqual([[9, 'p'], [1, 'hello']])
    expect(() => reader.push(Buffer.from([0x82, 0x01, 0xff]))).toThrow('masked')
  })

  it('creates unmasked server frames for text and close messages', () => {
    const text = makeServerFrame(1, Buffer.from('hello'))
    expect(text[0]).toBe(0x81)
    expect(text[1]).toBe(5)
    expect(text.subarray(2).toString()).toBe('hello')
    const huge = makeServerFrame(2, Buffer.alloc(70_000))
    expect(huge[1]).toBe(127)
  })

  it('enforces one authenticated, one-use ticket and proxies only approved audio', async () => {
    const rig = await testRig()
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      expect(ticket.gateway).toBe(true)
      expect(ticket).not.toHaveProperty('access_token')
      const ws = await rig.open({ ticket: ticket.gateway_ticket })
      await sleep(50)
      expect(rig.calls.reserves).toHaveLength(1)
      expect(rig.calls.reserves[0].seconds).toBe(300)
      expect(rig.calls.provider[0].key).toBe('server-only-key')
      ws.send(new Uint8Array([0, 1, 2, 3]))
      const text = await new Promise(resolve => {
        ws.addEventListener('message', e => resolve(e.data), { once: true })
        rig.provider.emitText('{"channel":{"alternatives":[]}}')
      })
      expect(String(text)).toContain('channel')
      await sleep(20)
      expect(rig.provider.sent.some(x => x.byteLength === 4)).toBe(true)
      ws.close()
      await sleep(40)
      expect(rig.balance).toBeLessThan(300)
      expect(rig.calls.refunds.length).toBe(1)
      // A previously consumed ticket cannot authorize a second connection.
      const second = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      const replay = await new Promise(resolve => {
        second.addEventListener('error', () => resolve('rejected'), { once: true })
        second.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(replay).toBe('rejected')
    } finally { await rig.close() }
  })

  it('uses durable dispatch ownership and settles the stream lease once', async () => {
    const rig = await testRig({ durableLeases: true, now: () => 1_000 })
    try {
      const ws = await rig.open()
      await sleep(40)
      expect(rig.calls.reserves).toHaveLength(1)
      expect(rig.calls.reserves[0]).toMatchObject({ seconds: STT_LEASE_SECONDS, leaseId: expect.any(String), ownerId: expect.any(String) })
      expect(rig.calls.dispatches).toHaveLength(1)
      expect(rig.calls.dispatches[0].expiresAt).toBe(1_000 + STT_LEASE_SECONDS * 1000 + 60_000)
      const leaseId = rig.calls.reserves[0].leaseId
      ws.close()
      await sleep(60)
      expect(rig.calls.refunds).toHaveLength(1)
      expect(rig.leases.get(leaseId)).toMatchObject({ state: 'settled', refundedUnits: STT_LEASE_SECONDS })
      expect(rig.balance).toBe(0)
    } finally { await rig.close() }
  })

  it('does not spend provider quota when a durable reservation expires before dispatch', async () => {
    let clock = 1_000
    const rig = await testRig({ durableLeases: true, now: () => clock, leaseTtlMs: 10, reserveDelayMs: 60 })
    try {
      const ws = await rig.open()
      await sleep(10)
      clock += 20
      await sleep(90)
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.calls.dispatches).toHaveLength(0)
      expect(rig.balance).toBe(0)
      expect([...rig.leases.values()][0]).toMatchObject({ state: 'settled', refundedUnits: STT_LEASE_SECONDS })
      ws.close()
    } finally { await rig.close() }
  })

  it('does not start the provider when shutdown races durable dispatch', async () => {
    let releaseDispatch
    const dispatchGate = new Promise(resolve => { releaseDispatch = resolve })
    const rig = await testRig({ durableLeases: true, dispatchGate })
    try {
      const ws = await rig.open()
      const deadline = Date.now() + 1_000
      while (!rig.calls.dispatches.length && Date.now() < deadline) await sleep(5)
      expect(rig.calls.dispatches).toHaveLength(1)
      ws.close()
      while (!rig.calls.refunds.length && Date.now() < deadline) await sleep(5)
      expect(rig.calls.refunds).toHaveLength(1)
      releaseDispatch()
      await sleep(60)
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.balance).toBe(0)
    } finally {
      releaseDispatch()
      await rig.close()
    }
  })

  it('accepts a one-use ticket on a different gateway instance through shared storage', async () => {
    const ticketRegistry = new Map()
    const issuer = await testRig({ ticketRegistry })
    const consumer = await testRig({ ticketRegistry })
    try {
      const ticket = await issuer.gateway.issueTicket({ userId: 'u1' })
      expect(ticketRegistry.has(ticket.gateway_ticket)).toBe(false)
      expect([...ticketRegistry.keys()]).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/)])
      const ws = await consumer.open({ ticket: ticket.gateway_ticket })
      await sleep(30)
      expect(consumer.calls.reserves).toHaveLength(1)
      expect(consumer.calls.provider).toHaveLength(1)
      expect(ticketRegistry.size).toBe(0)
      ws.close()
    } finally {
      await issuer.close()
      await consumer.close()
    }
  })

  it('enforces the stream cap across gateway instances sharing durable claims', async () => {
    const streamClaimRegistry = new Map()
    const ticketRegistry = new Map()
    const first = await testRig({ streamClaimRegistry, ticketRegistry })
    const second = await testRig({ streamClaimRegistry, ticketRegistry })
    try {
      const a = await first.open()
      const b = await second.open()
      const ticket = (await first.gateway.issueTicket({ userId: 'u1' })).gateway_ticket
      const c = new WebSocket('ws://127.0.0.1:' + second.port + url, ['mockmate-stt', ticket])
      const outcome = await new Promise(resolve => {
        c.addEventListener('error', () => resolve('rejected'), { once: true })
        c.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(outcome).toBe('rejected')
      expect(streamClaimRegistry.size).toBe(2)
      a.close()
      b.close()
    } finally {
      await first.close()
      await second.close()
    }
  })

  it('fails closed when a rolling-upgrade store lacks stream claims', async () => {
    const rig = await testRig()
    try {
      delete rig.fakeStore.acquireSttStream
      await expect(rig.open()).rejects.toThrow()
      expect(rig.calls.reserves).toHaveLength(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally { await rig.close() }
  })

  it('fails closed before quota or provider spend when shared ticket consumption is unavailable', async () => {
    const rig = await testRig({ ticketConsumeFails: true })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      const outcome = await new Promise(resolve => {
        ws.addEventListener('error', () => resolve('rejected'), { once: true })
        ws.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(outcome).toBe('rejected')
      expect(rig.calls.reserves).toHaveLength(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally { await rig.close() }
  })

  it('rejects malformed tickets without querying shared storage', async () => {
    const rig = await testRig()
    try {
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', 'not-a-ticket'])
      const outcome = await new Promise(resolve => {
        ws.addEventListener('error', () => resolve('rejected'), { once: true })
        ws.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(outcome).toBe('rejected')
      expect(rig.calls.ticketConsumes).toHaveLength(0)
    } finally { await rig.close() }
  })

  it('bounds concurrent unauthenticated ticket lookups before querying storage', async () => {
    let releaseConsume
    const ticketConsumeGate = new Promise(resolve => { releaseConsume = resolve })
    const rig = await testRig({ ticketConsumeGate, maxPendingTicketLookups: 1 })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      const first = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      first.addEventListener('error', () => {}, { once: true })
      while (rig.calls.ticketConsumes.length === 0) await sleep(1)
      const second = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', 'A'.repeat(43)])
      second.addEventListener('error', () => {}, { once: true })
      await sleep(20)
      expect(rig.calls.ticketConsumes).toHaveLength(1)
      releaseConsume()
      await sleep(10)
      first.close()
      second.close()
    } finally {
      releaseConsume()
      await rig.close()
    }
  })

  it('rate-limits repeated well-formed invalid tickets before querying storage', async () => {
    const rig = await testRig({ maxTicketLookupsPerSource: 2 })
    const attempt = ticket => new Promise(resolve => {
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket])
      ws.addEventListener('error', () => resolve('rejected'), { once: true })
      ws.addEventListener('open', () => resolve('opened'), { once: true })
    })
    try {
      expect(await attempt('A'.repeat(43))).toBe('rejected')
      expect(await attempt('B'.repeat(43))).toBe('rejected')
      expect(await attempt('C'.repeat(43))).toBe('rejected')
      expect(rig.calls.ticketConsumes).toHaveLength(2)
    } finally { await rig.close() }
  })

  it('times out a stalled ticket lookup before quota or provider spend', async () => {
    let releaseConsume
    const ticketConsumeGate = new Promise(resolve => { releaseConsume = resolve })
    const rig = await testRig({ ticketConsumeGate, ticketLookupTimeoutMs: 10 })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      const outcome = await new Promise(resolve => {
        ws.addEventListener('error', () => resolve('rejected'), { once: true })
        ws.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(outcome).toBe('rejected')
      expect(rig.calls.reserves).toHaveLength(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally {
      releaseConsume()
      await rig.close()
    }
  })

  it('rechecks expiry after a delayed shared-store consume', async () => {
    let releaseConsume
    const ticketConsumeGate = new Promise(resolve => { releaseConsume = resolve })
    let clock = 1_000
    const rig = await testRig({ ticketConsumeGate, now: () => clock })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      const outcome = new Promise(resolve => {
        ws.addEventListener('error', () => resolve('rejected'), { once: true })
        ws.addEventListener('open', () => resolve('opened'), { once: true })
      })
      while (rig.calls.ticketConsumes.length === 0) await sleep(1)
      clock += 30_001
      releaseConsume()
      expect(await outcome).toBe('rejected')
      expect(rig.calls.reserves).toHaveLength(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally {
      releaseConsume()
      await rig.close()
    }
  })

  it('owns and drains an upgrade while ticket consumption is pending', async () => {
    let releaseConsume
    const ticketConsumeGate = new Promise(resolve => { releaseConsume = resolve })
    const rig = await testRig({ ticketConsumeGate })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      const ws = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket.gateway_ticket])
      ws.addEventListener('error', () => {}, { once: true })
      while (rig.calls.ticketConsumes.length === 0) await sleep(1)
      let drained = false
      const shutdown = rig.gateway.closeAll().then(() => { drained = true })
      await sleep(10)
      try { expect(drained).toBe(false) } finally { releaseConsume() }
      await shutdown
      await sleep(10)
      expect(ws.readyState).not.toBe(WebSocket.OPEN)
      expect(rig.calls.reserves).toHaveLength(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally {
      releaseConsume()
      await rig.close()
    }
  })

  it('waits for durable ticket issuance before shutdown completes', async () => {
    let releaseIssue
    const ticketIssueGate = new Promise(resolve => { releaseIssue = resolve })
    const rig = await testRig({ ticketIssueGate })
    try {
      const issuance = rig.gateway.issueTicket({ userId: 'u1' })
      while (rig.calls.ticketIssues.length === 0) await sleep(1)
      let drained = false
      const shutdown = rig.gateway.closeAll().then(() => { drained = true })
      await sleep(10)
      try { expect(drained).toBe(false) } finally { releaseIssue() }
      await expect(issuance).rejects.toThrow('shutting down')
      await shutdown
    } finally {
      releaseIssue()
      await rig.close()
    }
  })

  it('buffers initial speech before the database reservation finishes', async () => {
    const rig = await testRig({ reserveDelayMs: 70 })
    try {
      const ws = await rig.open()
      ws.send(new Uint8Array([4, 5, 6, 7])) // React emits immediately on socket open
      expect(rig.calls.reserves).toHaveLength(0)
      await sleep(110)
      expect(rig.calls.reserves).toHaveLength(1)
      expect(rig.provider.sent.some(data => data.byteLength === 4)).toBe(true)
      ws.close()
    } finally { await rig.close() }
  })

  it('replays Finalize after buffered first-turn speech in correct order', async () => {
    const rig = await testRig({ providerOpenDelayMs: 90 })
    try {
      const ws = await rig.open()
      ws.send(new Uint8Array([11, 12, 13]))
      ws.send(JSON.stringify({ type: 'Finalize' }))
      await sleep(140)
      expect(rig.provider.sent).toHaveLength(2)
      expect([...rig.provider.sent[0]]).toEqual([11, 12, 13])
      expect(JSON.parse(rig.provider.sent[1])).toEqual({ type: 'Finalize' })
      ws.close()
    } finally { await rig.close() }
  })

  it('refunds a reservation completed after the interviewer has stopped', async () => {
    const rig = await testRig({ reserveDelayMs: 75 })
    try {
      const ws = await rig.open()
      ws.close()
      await sleep(140)
      expect(rig.calls.reserves).toHaveLength(1)
      expect(rig.calls.refunds).toEqual([
        { userId: 'u1', period: '2026-10', seconds: STT_LEASE_SECONDS },
      ])
      expect(rig.balance).toBe(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally { await rig.close() }
  })

  it('rejects depleted quotas with fatal 4008 and never starts Deepgram', async () => {
    const rig = await testRig({ reserveSucceeds: false })
    try {
      const ws = await rig.open()
      const code = await new Promise(resolve => ws.addEventListener('close', e => resolve(e.code), { once: true }))
      expect(code).toBe(4008)
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.calls.reserves).toHaveLength(1)
    } finally { await rig.close() }
  })

  it('uses and settles the last partial monthly quota instead of denying it', async () => {
    const rig = await testRig({ maxSeconds: 300, limit: 500, initialUsage: 425 })
    try {
      const ws = await rig.open()
      await sleep(25)
      expect(rig.calls.reserves.map(row => row.seconds)).toEqual([300, 75])
      expect(rig.calls.provider).toHaveLength(1)
      const closed = new Promise(resolve => ws.addEventListener('close', ev => resolve(ev.code), { once: true }))
      // Send 76 seconds in 32 KB PCM chunks to cross the smaller lease.
      for (let i = 0; i < 76; i++) {
        try { ws.send(new Uint8Array(32_000)) } catch { break }
      }
      expect(await closed).toBe(4009)
      expect(rig.balance).toBeLessThanOrEqual(500)
    } finally { await rig.close() }
  })

  it('rejects buffered audio beyond a reduced quota lease before starting the provider', async () => {
    const rig = await testRig({ reserveDelayMs: 40, limit: 500, initialUsage: 499 })
    try {
      const ws = await rig.open()
      const closed = new Promise(resolve => ws.addEventListener('close', event => resolve(event.code), { once: true }))
      ws.send(new Uint8Array(32_000))
      ws.send(new Uint8Array(32_000))
      expect(await closed).toBe(4009)
      expect(rig.calls.reserves.map(row => row.seconds)).toEqual([300, 1])
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.calls.refunds).toEqual([{ userId: 'u1', period: '2026-10', seconds: 1 }])
      expect(rig.balance).toBe(499)
    } finally { await rig.close() }
  })

  it('stops after a bounded capture duration, and prevents unbounded provider spend', async () => {
    const rig = await testRig({ maxSeconds: 1 })
    try {
      const ws = await rig.open()
      await sleep(25)
      const closed = new Promise(resolve => ws.addEventListener('close', e => resolve(e.code), { once: true }))
      ws.send(new Uint8Array(32000))
      ws.send(new Uint8Array(1)) // exceeds the reserved 1 second
      expect(await closed).toBe(4009)
      expect(rig.calls.reserves[0].seconds).toBe(1)
      expect(rig.calls.provider).toHaveLength(1)
    } finally { await rig.close() }
  })

  it('propagates fatal upstream auth rejection instead of endlessly retrying', async () => {
    const rig = await testRig()
    try {
      const ws = await rig.open()
      await sleep(25)
      const closed = new Promise(resolve => ws.addEventListener('close', ev => resolve(ev.code), { once: true }))
      const event = new Event('close')
      Object.defineProperty(event, 'code', { value: 4003 })
      rig.provider.dispatchEvent(event)
      expect(await closed).toBe(4003)
      expect(rig.calls.reserves).toHaveLength(1)
      await sleep(10)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally { await rig.close() }
  })

  it('drains sockets and waits for committed usage refunds before returning from shutdown', async () => {
    const rig = await testRig({ refundDelayMs: 90 })
    try {
      const ws = await rig.open()
      await sleep(30)
      expect(rig.calls.reserves).toHaveLength(1)
      let drained = false
      const pending = rig.gateway.closeAll().then(() => { drained = true })
      await sleep(20)
      expect(drained).toBe(false) // the Mongo refund is deliberately still pending
      await pending
      expect(drained).toBe(true)
      expect(rig.calls.refunds).toHaveLength(1)
      expect(rig.balance).toBeLessThan(300)
      await expect(rig.gateway.issueTicket({ userId: 'u1' })).rejects.toThrow('shutting down')
      expect(ws.readyState).not.toBe(WebSocket.OPEN)
    } finally { await rig.close() }
  })

  it('waits for a late quota reservation and fully refunds if shutdown won the race', async () => {
    const rig = await testRig({ reserveDelayMs: 85, refundDelayMs: 15 })
    try {
      await rig.open()
      await rig.gateway.closeAll()
      expect(rig.calls.reserves).toHaveLength(1)
      expect(rig.calls.refunds).toEqual([
        { userId: 'u1', period: '2026-10', seconds: STT_LEASE_SECONDS },
      ])
      expect(rig.balance).toBe(0)
      expect(rig.calls.provider).toHaveLength(0)
    } finally { await rig.close() }
  })

  it('fails shutdown rather than reporting success when quota reconciliation fails', async () => {
    const rig = await testRig({ refundFails: true })
    try {
      await rig.open()
      await sleep(25)
      await expect(rig.gateway.closeAll()).rejects.toThrow('usage settlement failed')
    } finally {
      try { await rig.close() } catch {} // expected fake Mongo failure
    }
  })

  it.each([false, true])('does not start a provider when account deletion races startup identity lookup (durable leases: %s)', async durableLeases => {
    let releaseIdentity
    const identityGate = new Promise(resolve => { releaseIdentity = resolve })
    const rig = await testRig({ identityGate, durableLeases })
    try {
      const ws = await rig.open()
      while (!rig.calls.identities.length) await sleep(1)
      expect(await rig.fakeStore.deleteUser('u1')).toBe(true)
      const closed = new Promise(resolve => ws.addEventListener('close', event => resolve(event.code), { once: true }))
      releaseIdentity()
      const outcome = await Promise.race([closed, sleep(120).then(() => 'timeout')])
      expect(outcome).toBe(4001)
      expect(rig.calls.provider).toHaveLength(0)
      await sleep(20)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally {
      releaseIdentity()
      await rig.close()
    }
  })

  it.each([false, true])('rejects startup when the account was deleted before identity lookup (durable leases: %s)', async durableLeases => {
    const rig = await testRig({ durableLeases })
    try {
      const ticket = await rig.gateway.issueTicket({ userId: 'u1' })
      expect(await rig.fakeStore.deleteUser('u1')).toBe(true)
      const ws = await rig.open({ ticket: ticket.gateway_ticket })
      expect(await closeOutcome(ws)).toBe(4001)
      await rig.gateway.closeAll()
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.calls.refunds).toHaveLength(0)
    } finally { await rig.close() }
  })

  it.each([false, true])('closes and refunds once when deletion races the final claim check (durable leases: %s)', async durableLeases => {
    let releaseHeartbeat
    const streamHeartbeatGate = new Promise(resolve => { releaseHeartbeat = resolve })
    const rig = await testRig({ streamHeartbeatGate, streamHeartbeatIntervalMs: 60_000, durableLeases })
    try {
      const ws = await rig.open()
      await waitFor(() => rig.calls.heartbeats.length === 1)
      const closed = closeOutcome(ws)
      expect(await rig.fakeStore.deleteUser('u1')).toBe(true)
      releaseHeartbeat()
      expect(await closed).toBe(4001)
      await rig.gateway.closeAll()
      expect(rig.calls.provider).toHaveLength(1)
      expect(rig.provider.closed).toBe(true)
      expect(rig.provider.closeCalls).toBe(1)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally {
      releaseHeartbeat()
      await rig.close()
    }
  })

  it.each([false, true])('closes and refunds once when deletion races asynchronous provider construction (durable leases: %s)', async durableLeases => {
    let releaseConstruction
    const providerConstructGate = new Promise(resolve => { releaseConstruction = resolve })
    const rig = await testRig({ providerConstructGate, streamHeartbeatIntervalMs: 60_000, durableLeases })
    try {
      const ws = await rig.open()
      ws.send(new Uint8Array([9, 8, 7]))
      await waitFor(() => rig.calls.provider.length === 1)
      const closed = closeOutcome(ws)
      expect(await rig.fakeStore.deleteUser('u1')).toBe(true)
      releaseConstruction()
      expect(await closed).toBe(4001)
      await rig.gateway.closeAll()
      expect(rig.provider.closed).toBe(true)
      expect(rig.provider.closeCalls).toBe(1)
      expect(rig.provider.sent).toHaveLength(0)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally {
      releaseConstruction()
      await rig.close()
    }
  })

  it.each([false, true])('revokes an already-active stream and cleans up its provider once (durable leases: %s)', async durableLeases => {
    const rig = await testRig({ durableLeases, streamHeartbeatIntervalMs: 10 })
    try {
      const ws = await rig.open()
      await waitFor(() => rig.calls.provider.length === 1 && rig.provider)
      const closed = closeOutcome(ws, 500)
      expect(await rig.fakeStore.deleteUser('u1')).toBe(true)
      expect(await closed).toBe(4001)
      await rig.gateway.closeAll()
      expect(rig.provider.closed).toBe(true)
      expect(rig.provider.closeCalls).toBe(1)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally { await rig.close() }
  })

  it.each([false, true])('revokes an active stream through a second gateway instance (durable leases: %s)', async durableLeases => {
    const sharedAccount = { exists: true }
    const streamClaimRegistry = new Map()
    const first = await testRig({ sharedAccount, streamClaimRegistry, durableLeases, streamHeartbeatIntervalMs: 60_000 })
    const second = await testRig({ sharedAccount, streamClaimRegistry, durableLeases, streamHeartbeatIntervalMs: 10 })
    try {
      const ws = await second.open()
      await waitFor(() => second.calls.provider.length === 1 && second.provider)
      const closed = closeOutcome(ws, 500)
      expect(await first.fakeStore.deleteUser('u1')).toBe(true)
      expect(await closed).toBe(4001)
      await second.gateway.closeAll()
      expect(second.provider.closed).toBe(true)
      expect(second.provider.closeCalls).toBe(1)
      expect(second.calls.refunds).toHaveLength(1)
      expect(first.calls.refunds).toHaveLength(0)
    } finally {
      await first.close()
      await second.close()
    }
  })

  it.each([false, true])('closes an active stream with 1013 when only its claim is removed (durable leases: %s)', async durableLeases => {
    const rig = await testRig({ durableLeases, streamHeartbeatIntervalMs: 10 })
    try {
      const ws = await rig.open()
      await waitFor(() => rig.calls.provider.length === 1 && rig.provider && rig.calls.heartbeats.length >= 2)
      const closed = closeOutcome(ws, 500)
      expect(await rig.fakeStore.revokeStreamClaims('u1')).toBe(true)
      expect(await closed).toBe(1013)
      await rig.gateway.closeAll()
      expect(rig.provider.closed).toBe(true)
      expect(rig.provider.closeCalls).toBe(1)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally { await rig.close() }
  })

  it.each([false, true])('closes startup with 1013 when the owned claim expires during the final check (durable leases: %s)', async durableLeases => {
    let releaseHeartbeat
    const streamHeartbeatGate = new Promise(resolve => { releaseHeartbeat = resolve })
    const rig = await testRig({ durableLeases, streamHeartbeatGate, streamHeartbeatIntervalMs: 60_000 })
    try {
      const ws = await rig.open()
      await waitFor(() => rig.calls.heartbeats.length === 1)
      const closed = closeOutcome(ws)
      expect(await rig.fakeStore.expireStreamClaims('u1')).toBe(true)
      releaseHeartbeat()
      expect(await closed).toBe(1013)
      await rig.gateway.closeAll()
      expect(rig.calls.provider).toHaveLength(0)
      expect(rig.calls.refunds).toHaveLength(1)
    } finally {
      releaseHeartbeat()
      await rig.close()
    }
  })

  it('caps simultaneous streams to protect provider spend', async () => {
    const rig = await testRig()
    try {
      const a = await rig.open()
      const b = await rig.open()
      const ticket = (await rig.gateway.issueTicket({ userId: 'u1' })).gateway_ticket
      const c = new WebSocket('ws://127.0.0.1:' + rig.port + url, ['mockmate-stt', ticket])
      const outcome = await new Promise(resolve => {
        c.addEventListener('error', () => resolve('rejected'), { once: true })
        c.addEventListener('open', () => resolve('opened'), { once: true })
      })
      expect(outcome).toBe('rejected')
      expect(rig.calls.reserves).toHaveLength(2)
      a.close()
      b.close()
    } finally { await rig.close() }
  })
})

 describe('streaming diarizer validation', () => {
  it('accepts supported diarizer versions and rejects mixed, duplicate or batch-only settings', () => {
    expect(validatedListenUrl(url + '&diarize_model=v1')).toContain('diarize_model=v1')
    expect(validatedListenUrl(url + '&diarize_model=latest')).toContain('diarize_model=latest')
    for (const suffix of ['&diarize_model=v2', '&diarize_model=v1&diarize=true', '&diarize_model=v1&diarize_model=latest']) {
      expect(() => validatedListenUrl(url + suffix)).toThrow()
    }
  })
})
