import { afterEach, describe, expect, it, vi } from 'vitest'
import { observeStreamTermination } from './streamTermination.js'

const encode = value => new TextEncoder().encode(value)

function responseFrom(chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encode(chunk))
      controller.close()
    },
  }), { headers: { 'content-type': 'text/event-stream' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('provider SSE terminal marker', () => {
  it('reads a fragmented marker after a large event without changing bytes or starting a second fetch', async () => {
    const chunks = [`data: ${'x'.repeat(65_536)}\r`, '\n\r\n: comment\r\n', 'da', 'ta: [D', 'ONE]\r', '\n\r', '\n']
    const fetchMock = vi.fn(async () => responseFrom(chunks))
    vi.stubGlobal('fetch', fetchMock)
    const observed = observeStreamTermination()
    const signal = new AbortController().signal
    const body = await observed.fetch('https://example.test/', { signal })

    expect(await body.text()).toBe(chunks.join(''))
    expect(observed.done).toBe(true)
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://example.test/', { signal })
  })

  it.each([
    ': data: [DONE]\n\n',
    'data: {"content":"[DONE]"}\n\n',
    'data: [DONE]-extra\n\n',
    'data: [DONE]\ndata: other\n\n',
    'data: [DONE]\n',
  ])('ignores marker text outside a complete terminal event (%j)', async value => {
    vi.stubGlobal('fetch', vi.fn(async () => responseFrom([value])))
    const observed = observeStreamTermination()
    expect(await (await observed.fetch('https://example.test/')).text()).toBe(value)
    expect(observed.done).toBe(false)
  })

  it('passes cancellation through to the underlying response body', async () => {
    const cancelled = Promise.withResolvers()
    const source = new ReadableStream({
      start(controller) { controller.enqueue(encode('data: one\n\n')) },
      cancel: reason => { cancelled.resolve(reason) },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(source)))
    const observed = observeStreamTermination()
    const response = await observed.fetch('https://example.test/')
    const reader = response.body.getReader()
    expect((await reader.read()).done).toBe(false)
    await reader.cancel('consumer stopped')
    expect(await cancelled.promise).toBe('consumer stopped')
    expect(observed.done).toBe(false)
  })

  it('accepts DONE-only completion through the installed SDK for Live', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-groq')
    const text = { choices: [{ delta: { content: 'Complete answer' }, finish_reason: null }] }
    const fetchMock = vi.fn(async () => responseFrom([`data: ${JSON.stringify(text)}\r\n\r\n`, 'data:[DO', 'NE]\r\n\r\n']))
    vi.stubGlobal('fetch', fetchMock)
    const { streamText } = await import('./core.js')
    const onToken = vi.fn(), onProviderEvent = vi.fn()

    await streamText({ provider: 'groq', messages: [{ role: 'user', content: 'Synthetic question' }], onToken, onProviderEvent })
    expect(onToken).toHaveBeenCalledExactlyOnceWith('Complete answer')
    expect(onProviderEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'succeeded' }))
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('preserves client cancellation when the stream already contains a terminal frame', async () => {
    vi.stubEnv('GROQ_API_KEY', 'test-groq')
    const text = { choices: [{ delta: { content: 'Visible answer' }, finish_reason: 'stop' }] }
    const fetchMock = vi.fn(async () => responseFrom([`data: ${JSON.stringify(text)}\n\ndata: [DONE]\n\n`]))
    vi.stubGlobal('fetch', fetchMock)
    const { streamText } = await import('./core.js')
    const controller = new AbortController()
    const onProviderEvent = vi.fn()

    await expect(streamText({
      provider: 'groq', messages: [{ role: 'user', content: 'Synthetic question' }], signal: controller.signal,
      onToken: () => controller.abort(), onProviderEvent,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(onProviderEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'cancelled', emitted: true }))
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})

describe('observeStreamTermination onResponse', () => {
  function quotaResponse() {
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(encode('data: [DONE]\n\n')); controller.close() },
    }), { headers: {
      'content-type': 'text/event-stream',
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '45s',
    } })
  }

  it('reports the raw response (and its quota headers) to the observer once', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => quotaResponse()))
    const seen = []
    const observed = observeStreamTermination({ onResponse: response => seen.push(response) })
    const body = await observed.fetch('https://example.test/')
    expect(await body.text()).toBe('data: [DONE]\n\n')
    expect(seen).toHaveLength(1)
    expect(seen[0].headers.get('x-ratelimit-remaining-requests')).toBe('0')
    expect(seen[0].headers.get('x-ratelimit-reset-requests')).toBe('45s')
  })

  it('never breaks the stream when the observer throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => quotaResponse()))
    const observed = observeStreamTermination({ onResponse: () => { throw new Error('observer boom') } })
    const body = await observed.fetch('https://example.test/')
    expect(await body.text()).toBe('data: [DONE]\n\n')
    expect(observed.done).toBe(true)
  })
})
