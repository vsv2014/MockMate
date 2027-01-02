// Trusted streaming STT gateway (Node 24 / Express backend).
//
// The browser is NEVER handed the managed Deepgram project key or grant. Each
// WebSocket uses a one-time HTTP-issued ticket, an atomic server-side quota
// reservation, and a bounded 300s/9.6MB capture window. The backend proxies
// only Deepgram transcription messages, not arbitrary URLs.
//
// No npm WebSocket server dependency: Node 24 supplies the upstream WebSocket
// client; this file implements the narrowly scoped RFC 6455 server framing,
// including masking, fragmentation, ping/close, frame caps and backpressure.
import crypto from 'node:crypto'
import { store, currentPeriod } from './store.js'
import { logEvent } from '../../api/_lib/traceContext.js'
import { SPEECH_MODEL_IDS } from '../../shared/modelRegistry.js'
import { effectivePlan, limitFor } from './plans.js'
import { reserveMeteredUsage, settleMeteredUsage } from './usageLeaseExecutor.js'
import { legacyReleaseForReservation, reserveCreditFallback } from './creditMeter.js'

export const STT_LEASE_SECONDS = 300
export const STT_PCM_BYTES_PER_SECOND = 32_000
const MAX_PCM_BYTES = STT_LEASE_SECONDS * STT_PCM_BYTES_PER_SECOND
const MAX_FRAME = 1024 * 1024
const MAX_PENDING_AUDIO = 512 * 1024
const MAX_BACKPRESSURE = 1024 * 1024
const TICKET_TTL_MS = 30_000
const TICKET_LOOKUP_TIMEOUT_MS = 5_000
const MAX_PENDING_TICKET_LOOKUPS = 64
const TICKET_LOOKUP_RATE_WINDOW_MS = 60_000
const MAX_TICKET_LOOKUPS_PER_SOURCE = 120
const MAX_TICKET_LOOKUPS_GLOBAL = 600
const MAX_TICKET_RATE_SOURCES = 1024
const MAX_OPEN_STREAMS_PER_USER = 2
const MAX_OPEN_STREAMS_GLOBAL = 256
export const STT_STREAM_CLAIM_TTL_MS = 30_000
export const STT_STREAM_HEARTBEAT_INTERVAL_MS = 10_000
const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const PROTOCOL = 'mockmate-stt'

export function makeServerFrame(opcode, payload = Buffer.alloc(0)) {
  const bytes = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const len = bytes.length
  const headerSize = len < 126 ? 2 : len < 65536 ? 4 : 10
  const frame = Buffer.allocUnsafe(headerSize + len)
  frame[0] = 0x80 | opcode
  if (len < 126) frame[1] = len
  else if (len < 65536) { frame[1] = 126; frame.writeUInt16BE(len, 2) }
  else { frame[1] = 127; frame.writeBigUInt64BE(BigInt(len), 2) }
  bytes.copy(frame, headerSize)
  return frame
}

export class ClientFrameReader {
  constructor(onMessage) {
    this.onMessage = onMessage
    this.buffer = Buffer.alloc(0)
    this.parts = []
    this.partsSize = 0
    this.partialOpcode = null
  }

  push(chunk) {
    if (chunk.length + this.buffer.length > MAX_FRAME + 32) throw new Error('websocket frame too large')
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0], b1 = this.buffer[1]
      if (b0 & 0x70) throw new Error('unsupported websocket extension')
      const fin = Boolean(b0 & 0x80)
      const opcode = b0 & 0x0f
      const masked = Boolean(b1 & 0x80)
      if (!masked) throw new Error('client websocket frames must be masked')
      if (![0, 1, 2, 8, 9, 10].includes(opcode)) throw new Error('invalid websocket opcode')
      let len = b1 & 0x7f, pos = 2
      if (len === 126) {
        if (this.buffer.length < 4) break
        len = this.buffer.readUInt16BE(2); pos = 4
      } else if (len === 127) {
        if (this.buffer.length < 10) break
        const big = this.buffer.readBigUInt64BE(2)
        if (big > BigInt(MAX_FRAME)) throw new Error('websocket frame too large')
        len = Number(big); pos = 10
      }
      if (len > MAX_FRAME) throw new Error('websocket frame too large')
      if (opcode >= 8 && (!fin || len > 125)) throw new Error('invalid websocket control frame')
      if (this.buffer.length < pos + 4 + len) break
      const mask = this.buffer.subarray(pos, pos + 4)
      pos += 4
      const payload = Buffer.from(this.buffer.subarray(pos, pos + len))
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      this.buffer = this.buffer.subarray(pos + len)

      if (opcode >= 8) {
        this.onMessage(opcode, payload)
        continue
      }
      if (opcode === 0) {
        if (this.partialOpcode === null) throw new Error('unexpected websocket continuation')
      } else {
        if (this.partialOpcode !== null) throw new Error('interleaved websocket messages')
        this.partialOpcode = opcode
      }
      this.parts.push(payload)
      this.partsSize += payload.length
      if (this.partsSize > MAX_FRAME) throw new Error('websocket fragmented message too large')
      if (fin) {
        const result = Buffer.concat(this.parts, this.partsSize)
        const messageOpcode = this.partialOpcode
        this.parts = []
        this.partsSize = 0
        this.partialOpcode = null
        this.onMessage(messageOpcode, result)
      }
    }
  }
}

export function validatedListenUrl(rawUrl) {
  const url = new URL(rawUrl, 'https://mockmate.invalid')
  // The renderer may choose transcription parameters but never an upstream
  // hostname or a paid model outside the known configured compatibility set.
  const allowed = new Set([
    'model', 'encoding', 'sample_rate', 'channels', 'interim_results',
    'smart_format', 'punctuate', 'utterance_end_ms', 'vad_events',
    'endpointing', 'language', 'diarize', 'diarize_model', 'keyterm',
  ])
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) throw new Error('Unsupported STT parameter')
    // Only Nova-3 keyterms may repeat. A second model/encoding/language value
    // would make our validated choice differ from Deepgram's interpretation.
    if (key !== 'keyterm' && url.searchParams.getAll(key).length !== 1) {
      throw new Error('Duplicate STT parameter')
    }
  }
  const model = url.searchParams.get('model')
  if (!SPEECH_MODEL_IDS.includes(model)) throw new Error('Invalid STT model')
  if (url.searchParams.get('encoding') !== 'linear16'
      || url.searchParams.get('sample_rate') !== '16000'
      || url.searchParams.get('channels') !== '1') throw new Error('Invalid PCM format')
  const bools = ['interim_results', 'smart_format', 'punctuate', 'vad_events', 'diarize']
  for (const key of bools) {
    const value = url.searchParams.get(key)
    if (value != null && !['true', 'false'].includes(value)) throw new Error('Invalid STT boolean')
  }
  const diarizer = url.searchParams.get('diarize_model')
  if (diarizer != null && !['v1', 'latest'].includes(diarizer)) throw new Error('Invalid streaming diarizer')
  if (diarizer != null && url.searchParams.has('diarize')) throw new Error('Conflicting diarization parameters')
  for (const key of ['endpointing', 'utterance_end_ms']) {
    const n = Number(url.searchParams.get(key))
    if (url.searchParams.has(key) && (!Number.isInteger(n) || n < 100 || n > 5000)) {
      throw new Error('Invalid STT timing')
    }
  }
  const language = url.searchParams.get('language') || 'en-US'
  if (!/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{2,8})?$/.test(language)) throw new Error('Invalid STT language')
  const terms = url.searchParams.getAll('keyterm')
  if (terms.length > 40 || terms.some(t => t.length > 120)) throw new Error('Too many STT keyterms')
  if (rawUrl.length > 8000) throw new Error('STT URL too large')
  return 'wss://api.deepgram.com/v1/listen?' + url.searchParams.toString()
}

function rejectUpgrade(socket, code = 403) {
  if (!socket.destroyed) socket.end(
    'HTTP/1.1 ' + code + ' Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
  )
}

export function makeManagedSttGateway({
  getStore = store,
  getPeriod = currentPeriod,
  getPlan = effectivePlan,
  getLimit = limitFor,
  getProviderKey = () => process.env.DEEPGRAM_API_KEY,
  connectProvider = (url, key) => new WebSocket(url, ['token', key]),
  now = Date.now,
  originAllowed = () => true,
  maxSeconds = STT_LEASE_SECONDS,
  leaseTtlMs = 60_000,
  maxStreamsPerUser = MAX_OPEN_STREAMS_PER_USER,
  maxGlobalStreams = MAX_OPEN_STREAMS_GLOBAL,
  streamClaimTtlMs = STT_STREAM_CLAIM_TTL_MS,
  streamHeartbeatIntervalMs = STT_STREAM_HEARTBEAT_INTERVAL_MS,
  ticketLookupTimeoutMs = TICKET_LOOKUP_TIMEOUT_MS,
  maxPendingTicketLookups = MAX_PENDING_TICKET_LOOKUPS,
  ticketLookupRateWindowMs = TICKET_LOOKUP_RATE_WINDOW_MS,
  maxTicketLookupsPerSource = MAX_TICKET_LOOKUPS_PER_SOURCE,
  maxTicketLookupsGlobal = MAX_TICKET_LOOKUPS_GLOBAL,
  getLookupSource = (_req, socket) => socket.remoteAddress || 'unknown',
} = {}) {
  const sockets = new Set()
  const socketClosers = new Map()
  const pendingStartups = new Set()
  const pendingSettlements = new Set()
  const pendingTicketOperations = new Set()
  const pendingTicketLookups = new Set()
  const preAuthClosers = new Map()
  const ticketLookupRates = new Map()
  let globalTicketLookupRate = { count: 0, resetAt: 0 }
  let settlementFailures = 0
  let draining = false

  function trackSettlement(promise) {
    const operation = Promise.resolve(promise).catch(() => {
      settlementFailures += 1
      console.error('[stt-gateway] usage settlement failed')
    })
    pendingSettlements.add(operation)
    void operation.finally(() => pendingSettlements.delete(operation))
  }

  function trackTicketOperation(promise) {
    const operation = Promise.resolve(promise)
    pendingTicketOperations.add(operation)
    operation.then(
      () => pendingTicketOperations.delete(operation),
      () => pendingTicketOperations.delete(operation),
    )
    return operation
  }

  function releaseStreamClaim(claim) {
    if (!claim) return Promise.resolve(false)
    return trackTicketOperation(Promise.resolve().then(() => getStore().releaseSttStream({
      userId: claim.userId,
      streamId: claim.streamId,
      ownerId: claim.ownerId,
      now: now(),
    })).catch(error => {
      console.error('[stt-gateway] stream claim release failed')
      return false
    }))
  }

  function allowTicketLookup(req, socket) {
    const at = now()
    let source = String(getLookupSource(req, socket) || 'unknown').slice(0, 200)
    if (globalTicketLookupRate.resetAt <= at) {
      globalTicketLookupRate = { count: 0, resetAt: at + ticketLookupRateWindowMs }
    }
    if (globalTicketLookupRate.count >= maxTicketLookupsGlobal) return false
    let rate = ticketLookupRates.get(source)
    if (!rate && ticketLookupRates.size >= MAX_TICKET_RATE_SOURCES) {
      for (const [key, value] of ticketLookupRates) {
        if (value.resetAt <= at) ticketLookupRates.delete(key)
      }
      if (ticketLookupRates.size >= MAX_TICKET_RATE_SOURCES) source = 'overflow'
      rate = ticketLookupRates.get(source)
    }
    if (!rate || rate.resetAt <= at) rate = { count: 0, resetAt: at + ticketLookupRateWindowMs }
    if (rate.count >= maxTicketLookupsPerSource) return false
    rate.count += 1
    globalTicketLookupRate.count += 1
    ticketLookupRates.set(source, rate)
    return true
  }

  async function issueTicket(req) {
    if (draining) {
      const e = new Error('Managed transcription is shutting down')
      e.status = 503
      throw e
    }
    if (!req.userId) throw new Error('Authenticated identity required')
    if (!getProviderKey()) {
      const e = new Error('Managed transcription provider is unavailable')
      e.status = 503
      throw e
    }
    const ticket = crypto.randomBytes(32).toString('base64url')
    const expiresAt = now() + TICKET_TTL_MS
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex')
    await trackTicketOperation(
      Promise.resolve().then(() => getStore().issueSttTicket(tokenHash, String(req.userId), expiresAt)),
    )
    if (draining) {
      const e = new Error('Managed transcription is shutting down')
      e.status = 503
      throw e
    }
    return { gateway: true, gateway_ticket: ticket, expires_in: TICKET_TTL_MS / 1000 }
  }

  async function handleUpgrade(req, socket, head) {
    if (draining) return rejectUpgrade(socket, 503)
    const pathname = (() => { try { return new URL(req.url, 'http://localhost').pathname } catch { return '' } })()
    if (pathname !== '/api/stt-stream') return rejectUpgrade(socket, 404)
    if (!originAllowed(req.headers.origin || '')) return rejectUpgrade(socket, 403)

    const parts = String(req.headers['sec-websocket-protocol'] || '').split(',').map(v => v.trim())
    const ticket = parts.length === 2 && parts[0] === PROTOCOL ? parts[1] : ''
    if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return rejectUpgrade(socket, 401)
    const key = String(req.headers['sec-websocket-key'] || '')
    if (String(req.headers.upgrade || '').toLowerCase() !== 'websocket'
        || !String(req.headers.connection || '').toLowerCase().split(',').some(v => v.trim() === 'upgrade')
        || req.headers['sec-websocket-version'] !== '13'
        || !/^[A-Za-z0-9+/]{22}==$/.test(key)
        || Buffer.from(key, 'base64').length !== 16) return rejectUpgrade(socket, 400)
    let upstreamUrl
    try { upstreamUrl = validatedListenUrl(req.url) } catch { return rejectUpgrade(socket, 400) }

    if (!allowTicketLookup(req, socket)) return rejectUpgrade(socket, 429)
    if (pendingTicketLookups.size >= maxPendingTicketLookups) return rejectUpgrade(socket, 503)
    socket.pause()
    // Own the socket throughout the asynchronous storage lookup, including
    // disconnects before the normal stream lifecycle is installed.
    let abandoned = false
    const abandon = () => { abandoned = true }
    socket.once('error', abandon)
    socket.once('close', abandon)
    preAuthClosers.set(socket, () => {
      abandoned = true
      rejectUpgrade(socket, 503)
      try { socket.destroy() } catch {}
    })
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex')
    let record
    let timer = null
    const lookupStartedAt = now()
    const lookup = trackTicketOperation(
      Promise.resolve().then(() => getStore().consumeSttTicket(tokenHash, lookupStartedAt)),
    )
    pendingTicketLookups.add(lookup)
    lookup.then(
      () => pendingTicketLookups.delete(lookup),
      () => pendingTicketLookups.delete(lookup),
    )
    try {
      record = await Promise.race([
        lookup,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('ticket lookup timeout')), ticketLookupTimeoutMs)
          timer.unref?.()
        }),
      ])
    } catch {
      console.error('[stt-gateway] ticket consumption failed')
      return rejectUpgrade(socket, 503)
    } finally {
      clearTimeout(timer)
      preAuthClosers.delete(socket)
      socket.removeListener('error', abandon)
      socket.removeListener('close', abandon)
    }
    if (abandoned || socket.destroyed) return
    if (!record || Number(record.expiresAt) <= now()) return rejectUpgrade(socket, 401)
    if (draining) return rejectUpgrade(socket, 503)

    const userId = record.userId
    if (!getProviderKey()) return rejectUpgrade(socket, 503)
    const streamId = crypto.randomUUID()
    const ownerId = crypto.randomUUID()
    let streamClaim = null
    // Keep ownership of the socket through the asynchronous durable claim too.
    // A shutdown or disconnect during this write must not leave a leaked slot.
    socket.once('error', abandon)
    socket.once('close', abandon)
    preAuthClosers.set(socket, () => {
      abandoned = true
      rejectUpgrade(socket, 503)
      try { socket.destroy() } catch {}
    })
    try {
      const claim = await trackTicketOperation(Promise.resolve().then(() => getStore().acquireSttStream({
        userId, streamId, ownerId, now: now(), ttlMs: streamClaimTtlMs,
        maxStreams: maxStreamsPerUser, globalMaxStreams: maxGlobalStreams,
      })))
      if (claim) streamClaim = { ...claim, userId, streamId, ownerId }
    } catch {
      console.error('[stt-gateway] durable stream claim failed')
      return rejectUpgrade(socket, 503)
    } finally {
      preAuthClosers.delete(socket)
      socket.removeListener('error', abandon)
      socket.removeListener('close', abandon)
    }
    if (!streamClaim) return rejectUpgrade(socket, 429)
    if (abandoned || socket.destroyed || draining) {
      await releaseStreamClaim(streamClaim)
      streamClaim = null
      return
    }
    sockets.add(socket)
    const accept = crypto.createHash('sha1').update(key + MAGIC).digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\nConnection: Upgrade\r\n'
      + 'Sec-WebSocket-Accept: ' + accept + '\r\n'
      + 'Sec-WebSocket-Protocol: ' + PROTOCOL + '\r\n\r\n')

    let closed = false
    let reserved = false
    let settled = false
    let reservation = null
    let period = null
    let reservedSeconds = maxSeconds
    let provider = null
    let providerReady = false
    let connectedAt = null
    let audioBytes = 0
    let audioSent = 0
    let pendingBytes = 0
    let pending = []
    let pendingFinalize = false
    let leaseTimer = null
    let connectTimer = null
    let streamHeartbeatTimer = null
    let streamHeartbeatPending = false

    function write(opcode, payload) {
      if (closed || socket.destroyed || socket.writableLength > MAX_BACKPRESSURE) return false
      try { socket.write(makeServerFrame(opcode, payload)); return true } catch { return false }
    }

    function close(code = 1000, reason = '') {
      if (closed) return
      const bytes = Buffer.from(String(reason).slice(0, 90))
      const payload = Buffer.allocUnsafe(2 + bytes.length)
      payload.writeUInt16BE(code, 0)
      bytes.copy(payload, 2)
      write(8, payload)
      try { socket.end() } catch {}
      cleanup()
    }

    function streamHeartbeatInput(claim) {
      return {
        userId: claim.userId, streamId: claim.streamId, ownerId: claim.ownerId,
        now: now(), ttlMs: streamClaimTtlMs,
      }
    }

    function sameStreamClaim(claim) {
      return streamClaim && streamClaim.userId === claim.userId
        && streamClaim.streamId === claim.streamId && streamClaim.ownerId === claim.ownerId
    }

    async function revalidateStream(claim) {
      if (closed || !sameStreamClaim(claim)) return 'closed'
      const identity = await getStore().findUserById(claim.userId)
      if (!identity) return 'account'
      if (closed || !sameStreamClaim(claim)) return 'closed'
      const currentClaim = await getStore().heartbeatSttStream(streamHeartbeatInput(claim))
      if (!currentClaim) return 'claim'
      if (closed || !sameStreamClaim(claim)) return 'closed'
      return 'ok'
    }

    function heartbeatStream() {
      if (closed || !streamClaim || draining || streamHeartbeatPending) return
      const claim = streamClaim
      streamHeartbeatPending = true
      const operation = (async () => {
        const result = await revalidateStream(claim)
        if (result === 'account') close(4001, 'Account expired')
        else if (result === 'claim') close(1013, 'STT stream lease expired')
      })().catch(error => {
        logEvent('warn', 'stt-gateway', 'stream_heartbeat_failed', { message: String(error?.message || error).slice(0, 200) })
        if (!closed) close(1013, 'STT stream registry unavailable')
      }).finally(() => { streamHeartbeatPending = false })
      trackTicketOperation(operation)
    }

    async function reserveQuota(seconds, limit) {
      const backend = getStore()
      let lease = await reserveMeteredUsage(backend, {
        userId, period, kind: 'stt', limit, units: seconds,
        ttlMs: leaseTtlMs, now: now(),
      }, input => backend.reserveSttUsage(input.userId, input.period, input.limit, input.units))
      if (!lease) {
        lease = await reserveCreditFallback(backend, {
          userId, kind: 'stt', units: seconds, ttlMs: leaseTtlMs, now: now(),
        })
      }
      if (!lease || (lease.durable && lease.state !== 'reserved')) return false
      // Keep the plan period unchanged for the smaller-quota retry. Credit
      // leases carry their own lifetime period on the reservation itself.
      reservation = lease
      reserved = true
      reservedSeconds = Number(lease.reservedUnits)
      return true
    }

    function settleQuota(refund, reason) {
      if (settled) return Promise.resolve(null)
      settled = true
      if (!reservation) return Promise.resolve(null)
      const backend = getStore()
      // The durable helper persists refund intent before applying it. If this
      // process crashes between those writes, reconciliation finishes the same
      // refund once. Legacy stores retain their counter-only compatibility.
      return settleMeteredUsage(backend, reservation, {
        refundUnits: refund, reason, now,
        legacyRelease: legacyReleaseForReservation(backend, reservation,
          seconds => backend.releaseSttUsage(userId, reservation.period || period, seconds)),
      })
    }

    function trackQuotaSettlement(refund, reason) {
      trackSettlement(settleQuota(refund, reason))
    }

    function cleanup() {
      if (closed) return
      closed = true
      clearTimeout(leaseTimer)
      clearTimeout(connectTimer)
      clearInterval(streamHeartbeatTimer)
      streamHeartbeatTimer = null
      const claim = streamClaim
      streamClaim = null
      sockets.delete(socket)
      socketClosers.delete(socket)
      if (claim) void releaseStreamClaim(claim)
      pending = []
      pendingFinalize = false
      pendingBytes = 0
      try { provider?.close() } catch {}
      if (reserved && !settled) {
        const elapsed = connectedAt == null ? 0 : Math.max(0, (now() - connectedAt) / 1000)
        const seconds = Math.min(reservedSeconds, Math.ceil(Math.max(elapsed, audioSent / STT_PCM_BYTES_PER_SECOND)))
        const refund = reservedSeconds - seconds
        // Durable leases need a zero-refund settlement too; otherwise a full
        // consumption would remain permanently visible as an active lease.
        trackQuotaSettlement(refund, 'stream_closed')
      }
    }

    function sendAudio(bytes) {
      // The WebSocket handshake can finish before the DB reservation and
      // upstream Deepgram handshake. Queue this first audio instead of silently
      // discarding the interviewer's first words.
      if (closed) return
      audioBytes += bytes.length
      if (audioBytes > reservedSeconds * STT_PCM_BYTES_PER_SECOND) {
        return close(4009, 'STT segment elapsed: reconnect to continue')
      }
      if (!reserved || !providerReady) {
        pending.push(bytes)
        pendingBytes += bytes.length
        if (pendingBytes > MAX_PENDING_AUDIO) return close(1013, 'Audio provider starting too slowly')
        return
      }
      if (provider.bufferedAmount > MAX_BACKPRESSURE) return close(1013, 'Audio provider congested')
      try {
        provider.send(bytes)
        audioSent += bytes.length
      } catch { close(1011, 'Audio provider disconnected') }
    }

    function message(opcode, bytes) {
      if (closed) return
      if (opcode === 8) return close(1000)
      if (opcode === 9) return void write(10, bytes)
      if (opcode === 10) return
      if (opcode === 2) return sendAudio(bytes)
      if (opcode !== 1) return close(1008, 'Unsupported audio message')
      let parsed
      try { parsed = JSON.parse(bytes.toString('utf8')) } catch { return close(1008, 'Invalid audio control') }
      if (!['KeepAlive', 'Finalize', 'CloseStream'].includes(parsed?.type)) {
        return close(1008, 'Unsupported audio control')
      }
      if (parsed.type === 'CloseStream') return close(1000)
      if (!providerReady) {
        // A first-turn Finalize can arrive before Deepgram's upstream socket
        // connects. Replay it after buffered PCM instead of losing the turn.
        if (parsed.type === 'Finalize') pendingFinalize = true
        return
      }
      if (providerReady && provider.bufferedAmount < MAX_BACKPRESSURE) {
        try { provider.send(JSON.stringify({ type: parsed.type })) } catch { close(1011) }
      }
    }

    socketClosers.set(socket, () => {
      close(1001, 'Service shutting down')
      try { socket.destroy() } catch {}
    })
    const reader = new ClientFrameReader(message)
    socket.on('data', data => {
      try { reader.push(data) }
      catch { close(1002, 'Invalid websocket frame') }
    })
    socket.once('error', cleanup)
    socket.once('close', cleanup)
    streamHeartbeatTimer = setInterval(heartbeatStream, streamHeartbeatIntervalMs)
    streamHeartbeatTimer.unref?.()
    if (head?.length) {
      try { reader.push(head) } catch { close(1002, 'Invalid websocket frame') }
    }

    const startup = (async () => {
      try {
        const identity = await getStore().findUserById(userId)
        if (!identity) return close(4001, 'Account expired')
        const limit = getLimit(getPlan(identity)).sttSeconds
        period = getPeriod()
        reserved = await reserveQuota(maxSeconds, limit)
        if (!reserved) {
          // Preserve remaining monthly quota even when below a full segment.
          // The smaller retry is still an atomic, capped reservation.
          const usage = await getStore().getUsage(userId, period)
          const remaining = Math.max(0, Math.floor(limit - Number(usage?.sttSeconds || 0)))
          if (remaining > 0 && remaining < maxSeconds) {
            reserved = await reserveQuota(remaining, limit)
          }
        }
        if (!reserved) return close(4008, 'STT allowance exhausted')
        if (closed) {
          // A disconnect may race with the database reservation. A completed
          // reservation must be refunded even when cleanup ran earlier.
          try {
            await settleQuota(reservedSeconds, 'startup_closed')
          } catch (err) {
            settlementFailures += 1
            throw err
          }
          return
        }
        // Audio can arrive while quota reservation is pending. The fallback
        // reservation may be smaller than the initial segment allowance, so
        // recheck queued PCM against the actual lease before any provider spend.
        if (audioBytes > reservedSeconds * STT_PCM_BYTES_PER_SECOND) {
          return close(4009, 'STT segment elapsed: reconnect to continue')
        }
        if (reservation?.durable) {
          // Dispatch intent is durable BEFORE any provider connection. A crash
          // after this write remains charged; a crash before it can be refunded
          // safely by the expired-reservation reconciler.
          const dispatchedAt = now()
          const dispatched = await getStore().markUsageLeaseDispatched({
            userId, period: reservation.period, leaseId: reservation.leaseId, ownerId: reservation.ownerId,
            now: dispatchedAt,
            // Keep the lease alive for the entire permitted stream plus a
            // grace period. A crashed owner is then conservatively settled as
            // fully consumed; an active owner can close and refund normally.
            expiresAt: dispatchedAt + reservedSeconds * 1000 + leaseTtlMs,
          })
          if (!dispatched) {
            try { await settleQuota(reservedSeconds, 'dispatch_rejected') }
            catch { settlementFailures += 1 }
            return close(1013, 'STT usage lease expired')
          }
        }
        // The socket may have closed while dispatch was in flight. Cleanup has
        // already started settlement; never construct a provider for that socket.
        if (closed) {
          if (reserved && !settled) trackQuotaSettlement(reservedSeconds, 'startup_closed')
          return
        }
        // Account deletion can remove the durable claim while any startup
        // lookup is in flight. Revalidate both the account and the owned claim
        // immediately before provider construction. A stale identity snapshot
        // must not authorize a new provider connection.
        const claim = streamClaim
        if (!claim) return
        const preConstruction = await revalidateStream(claim)
        if (preConstruction === 'account') return close(4001, 'Account expired')
        if (preConstruction === 'claim') return close(1013, 'STT stream lease expired')
        if (preConstruction === 'closed' || closed) return
        leaseTimer = setTimeout(() => close(4009, 'STT segment elapsed: reconnect to continue'), reservedSeconds * 1000)
        // Provider construction is synchronous for the normal WebSocket
        // adapter, but accepting a thenable keeps the race boundary explicit
        // for adapters that construct asynchronously.
        const constructed = connectProvider(upstreamUrl, getProviderKey())
        const upstream = constructed && typeof constructed.then === 'function'
          ? await constructed
          : constructed
        if (closed) {
          try { upstream?.close() } catch {}
          return
        }
        provider = upstream
        connectTimer = setTimeout(() => close(1013, 'STT provider connection timeout'), 15_000)
        let providerOpened = upstream.readyState === 1
        let providerAuthorized = false
        const activateProvider = () => {
          if (closed || !providerAuthorized || providerReady || !providerOpened) return
          clearTimeout(connectTimer)
          connectedAt = now()
          providerReady = true
          for (const bytes of pending) {
            if (upstream.bufferedAmount > MAX_BACKPRESSURE) return close(1013, 'STT provider congested')
            try { upstream.send(bytes); audioSent += bytes.length }
            catch { return close(1011, 'STT provider disconnected') }
          }
          pending = []
          pendingBytes = 0
          if (pendingFinalize) {
            pendingFinalize = false
            try { upstream.send(JSON.stringify({ type: 'Finalize' })) }
            catch { close(1011, 'STT provider disconnected') }
          }
        }
        upstream.addEventListener('open', () => {
          if (closed) return
          providerOpened = true
          activateProvider()
        })
        upstream.addEventListener('message', ev => {
          if (closed || !providerAuthorized || !providerReady) return
          const bytes = typeof ev.data === 'string' ? Buffer.from(ev.data) : Buffer.from(ev.data)
          if (bytes.length > MAX_FRAME || !write(typeof ev.data === 'string' ? 1 : 2, bytes)) {
            close(1013, 'STT client is too slow')
          }
        })
        upstream.addEventListener('error', event => { logEvent('warn', 'stt-gateway', 'upstream_error', { message: String(event?.message || event?.error?.message || 'provider socket error').slice(0, 200) }); close(1011, 'STT provider error') })
        upstream.addEventListener('close', ev => {
          if (closed) return
          // Provider auth/policy denials are fatal: retrying them repeatedly
          // burns quota and can leave the interviewer without transcription.
          // Preserve only application-level codes that the renderer knows to
          // handle; transient failures still use 1012 for bounded reconnect.
          const code = [1008, 4001, 4003, 4008].includes(ev.code) ? ev.code : 1012
          close(code, code === 1012 ? 'STT provider connection closed' : 'STT provider rejected the stream')
        })
        // Construction can race account deletion too. Do not activate the
        // provider or forward buffered audio until this second check passes.
        const postConstruction = await revalidateStream(claim)
        if (postConstruction === 'account') return close(4001, 'Account expired')
        if (postConstruction === 'claim') return close(1013, 'STT stream lease expired')
        if (postConstruction === 'closed' || closed) return
        providerAuthorized = true
        activateProvider()
      } catch {
        console.error('[stt-gateway] session establishment failed')
        close(1011, 'STT provider temporarily unavailable')
      }
    })()
    pendingStartups.add(startup)
    void startup.finally(() => pendingStartups.delete(startup))
    socket.resume()
  }

  async function closeAll() {
    // Close sockets synchronously before waiting for the database. This also
    // covers connections for which the initial quota reservation is in flight.
    draining = true
    for (const disconnect of [...preAuthClosers.values()]) {
      try { disconnect() } catch {
        console.error('[stt-gateway] pending socket drain failed')
      }
    }
    for (const disconnect of [...socketClosers.values()]) {
      try { disconnect() } catch {
        console.error('[stt-gateway] socket drain failed')
      }
    }
    await Promise.allSettled([...pendingTicketOperations])
    // A reservation may finish after the WebSocket has already been closed.
    // Its startup task performs the matching refund; do not close Mongo first.
    await Promise.allSettled([...pendingStartups])
    await Promise.allSettled([...pendingSettlements])
    // Cleanup can release a claim while an earlier startup/heartbeat finishes.
    // Drain those late registry writes before reporting shutdown complete.
    await Promise.allSettled([...pendingTicketOperations])
    if (settlementFailures > 0) {
      throw new Error('Managed STT usage settlement failed during shutdown')
    }
  }

  return { issueTicket, handleUpgrade, closeAll }
}
