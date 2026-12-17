const { Readable } = require('node:stream')

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
const fail = code => Object.assign(new Error(code), { code })

function parseRange(header, byteLength) {
  if (!header) return { start: 0, end: byteLength - 1, status: 200 }
  if (typeof header !== 'string' || header.includes(',')) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2]) || byteLength <= 0) return null
  let start
  let end
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    start = Math.max(0, byteLength - suffix)
    end = byteLength - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : byteLength - 1
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= byteLength || start > end) return null
    end = Math.min(end, byteLength - 1)
  }
  return { start, end, status: 206 }
}

async function authorizationIsCurrent(authorization) {
  if (!authorization) return false
  if (typeof authorization.isCurrent !== 'function') return authorization === true
  try { return await authorization.isCurrent() === true } catch { return false }
}

function trackStream(capability, stream) {
  if (!(capability.streams instanceof Set)) capability.streams = new Set()
  capability.streams.add(stream)
  // Some store streams also register their own error listener. Keep protocol test doubles
  // and future stream implementations safe when a capability is revoked mid-read.
  stream.on('error', () => {})
  const release = () => capability.streams.delete(stream)
  stream.once('close', release)
  stream.once('end', release)
  return release
}

function createRecordingProtocolHandler({ store, capabilities, authorizeScope = () => true, now = Date.now } = {}) {
  if (!store || !(capabilities instanceof Map) || typeof authorizeScope !== 'function') {
    throw new Error('recording_protocol_configuration_invalid')
  }
  return async function handleRecordingRequest(request) {
    let stream = null
    try {
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 })
      const url = new URL(request.url)
      const parts = url.pathname.split('/').filter(Boolean)
      const id = parts[0]
      const token = url.searchParams.get('cap')
      const capability = token ? capabilities.get(token) : null
      if (url.hostname !== 'local' || parts.length !== 2 || parts[1] !== 'source'
        || !capability || capability.id !== id || capability.expiresAt <= now()
        || !await authorizationIsCurrent(await authorizeScope(capability.scope))) return notFound()

      const media = await store.sourceFile({ scope: capability.scope, id })
      if (capabilities.get(token) !== capability || capability.expiresAt <= now()
        || !await authorizationIsCurrent(await authorizeScope(capability.scope))) return notFound()
      if (media.status === 'recording' || media.byteLength <= 0) return notFound()
      const range = parseRange(request.headers.get('range'), media.byteLength)
      if (!range) {
        return new Response(null, {
          status: 416,
          headers: {
            'Content-Range': `bytes */${media.byteLength}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          },
        })
      }

      const length = range.end - range.start + 1
      const headers = {
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'Content-Length': String(length),
        'Content-Type': 'video/webm',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        ...(range.status === 206 ? { 'Content-Range': `bytes ${range.start}-${range.end}/${media.byteLength}` } : {}),
      }
      if (request.method === 'HEAD') return new Response(null, { status: range.status, headers })
      stream = await store.createReadStream({
        scope: capability.scope, id, start: range.start, end: range.end,
      })
      const release = trackStream(capability, stream)
      if (capabilities.get(token) !== capability || capability.expiresAt <= now()
        || !await authorizationIsCurrent(await authorizeScope(capability.scope))) {
        stream.destroy(fail('recording_capability_revoked'))
        release()
        return notFound()
      }
      return new Response(Readable.toWeb(stream), { status: range.status, headers })
    } catch {
      try { stream?.destroy?.() } catch {}
      return notFound()
    }
  }
}

module.exports = { createRecordingProtocolHandler, parseRange }
