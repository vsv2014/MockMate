import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchWeb } from './search.js'

const keys = ['TAVILY_API_KEY', 'SERPER_API_KEY']
const saved = {}

beforeEach(() => {
  for (const key of keys) { saved[key] = process.env[key]; delete process.env[key] }
  process.env.TAVILY_API_KEY = 'test-key'
})
afterEach(() => {
  vi.unstubAllGlobals()
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

describe('web search bounded provider responses', () => {
  it('accepts a normal native Response JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ answer: 'Synthetic answer', results: [] })))
    await expect(searchWeb('What is new?')).resolves.toMatchObject({ engine: 'tavily', answer: expect.stringContaining('Synthetic answer') })
  })

  it('rejects an oversized chunked body instead of accumulating it', async () => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('x'.repeat(128 * 1024)))
        controller.enqueue(encoder.encode('x'.repeat(128 * 1024 + 1)))
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })))
    await expect(searchWeb('What is new?')).rejects.toMatchObject({ code: 'response_too_large' })
  })

  it('uses the early content-length bound and cancels the response', async () => {
    const response = new Response('x'.repeat(256 * 1024 + 1), { status: 200 })
    const cancel = vi.spyOn(response.body, 'cancel')
    vi.stubGlobal('fetch', vi.fn(async () => response))
    await expect(searchWeb('What is new?')).rejects.toMatchObject({ code: 'response_too_large' })
    expect(cancel).toHaveBeenCalled()
  })
})
