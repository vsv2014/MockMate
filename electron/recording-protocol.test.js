import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { createRecordingProtocolHandler, parseRange } = require('./recording-protocol.cjs')
let directory
let file
const token = 'opaque-capability-token'
const recordingId = 'b30c1c4f-925e-4fc2-938a-03bb4ca12420'

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'mockmate-protocol-'))
  file = path.join(directory, 'source.webm')
  writeFileSync(file, Buffer.from('0123456789'))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

function createHandler({ status = 'complete', expiresAt = 10_000, authorizeScope = () => true } = {}) {
  const store = {
    sourceFile: async ({ scope, id }) => {
      if (scope !== 'guest' || id !== recordingId) throw new Error('not_found')
      return { byteLength: 10, status, id }
    },
    createReadStream: async ({ start, end }) => fs.createReadStream(file, { start, end }),
  }
  return createRecordingProtocolHandler({
    store, now: () => 100, authorizeScope,
    capabilities: new Map([[token, { scope: 'guest', id: recordingId, expiresAt }]]),
  })
}

describe('opaque local media protocol', () => {
  it('serves a completed source as a byte-range stream without disclosing its path', async () => {
    const handler = createHandler()
    const response = await handler(new Request(`mockmate-recording://local/${recordingId}/source?cap=${token}`, {
      headers: { Range: 'bytes=2-5' },
    }))
    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Type')).toBe('video/webm')
    expect(response.headers.get('Content-Range')).toBe('bytes 2-5/10')
    expect(response.headers.get('Accept-Ranges')).toBe('bytes')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('2345')
  })

  it('supports full and HEAD requests, including suffix ranges', async () => {
    const handler = createHandler()
    const url = `mockmate-recording://local/${recordingId}/source?cap=${token}`
    const full = await handler(new Request(url))
    expect(full.status).toBe(200)
    expect(Buffer.from(await full.arrayBuffer()).toString()).toBe('0123456789')

    const suffix = await handler(new Request(url, { headers: { Range: 'bytes=-3' } }))
    expect(suffix.status).toBe(206)
    expect(Buffer.from(await suffix.arrayBuffer()).toString()).toBe('789')

    const head = await handler(new Request(url, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.headers.get('Content-Length')).toBe('10')
    expect(await head.text()).toBe('')
  })

  it('rejects invalid, expired, mismatched, active, and out-of-range capabilities', async () => {
    const handler = createHandler()
    const url = `mockmate-recording://local/${recordingId}/source?cap=${token}`
    expect((await handler(new Request(url.replace(token, 'wrong')))).status).toBe(404)
    expect((await handler(new Request(url.replace('/source', '/other')))).status).toBe(404)
    expect((await handler(new Request(url, { method: 'POST' }))).status).toBe(405)

    const expired = createHandler({ expiresAt: 100 })
    expect((await expired(new Request(url))).status).toBe(404)
    const active = createHandler({ status: 'recording' })
    expect((await active(new Request(url))).status).toBe(404)

    const invalidRange = await handler(new Request(url, { headers: { Range: 'bytes=2-4,6-8' } }))
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('Content-Range')).toBe('bytes */10')
  })

  it('rechecks account-scope authorization before serving a previously issued capability', async () => {
    const handler = createHandler({ authorizeScope: scope => scope === 'another-account' })
    const request = new Request(`mockmate-recording://local/${recordingId}/source?cap=${token}`)
    const response = await handler(request)
    expect(response.status).toBe(404)
  })

  it('parses open-ended and bounded byte ranges safely', () => {
    expect(parseRange(null, 10)).toEqual({ start: 0, end: 9, status: 200 })
    expect(parseRange('bytes=2-', 10)).toEqual({ start: 2, end: 9, status: 206 })
    expect(parseRange('bytes=0-100', 10)).toEqual({ start: 0, end: 9, status: 206 })
    expect(parseRange('bytes=10-', 10)).toBeNull()
    expect(parseRange('bytes=-0', 10)).toBeNull()
    expect(parseRange('bytes=2-1', 10)).toBeNull()
  })
})
