import { describe, expect, it, vi } from 'vitest'
import { requestJSON } from './vendorRequest.js'

describe('bounded partner vendor transport', () => {
  it('rejects a streamed payload beyond the actual byte cap rather than trusting Content-Length', async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1_048_577))
        controller.close()
      },
    })
    const fetchImpl = vi.fn(async () => new Response(stream, { headers: { 'content-length': '1' } }))
    await expect(requestJSON('https://example.invalid', {}, { fetchImpl })).rejects.toThrow('Vendor response too large.')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
  it('redacts transport messages and refuses HTTP errors without reading their contents', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('private transport details') })
    await expect(requestJSON('https://example.invalid', {}, { fetchImpl })).rejects.toThrow('Do not automatically retry')
    const refused = vi.fn(async () => new Response('private response details', { status: 403 }))
    await expect(requestJSON('https://example.invalid', {}, { fetchImpl: refused })).rejects.toThrow(/^Vendor HTTP 403$/)
  })
})
