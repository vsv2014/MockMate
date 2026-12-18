import { describe, expect, it, vi } from 'vitest'
import { consumeSseStream, splitSseBuffer, STREAM_IDLE_TIMEOUT_MS } from './stream.js'

function responseFrom(start) {
  return new Response(new ReadableStream({ start }), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

describe('shared SSE framing', () => {
  it.each(['\n', '\r\n', '\r'])('parses %j-delimited events', ending => {
    const frame = ['event: delta', 'data: {"text":"hello"}', '', ''].join(ending)
    const parsed = splitSseBuffer(frame)
    expect(parsed.events).toHaveLength(1)
    expect(parsed.events[0]).toMatchObject({ event: 'delta', data: { text: 'hello' } })
    expect(parsed.rest).toBe('')
  })

  it('preserves a CRLF pair split across reads', () => {
    const first = splitSseBuffer('event: token\r\ndata: "hello"\r')
    expect(first.events).toHaveLength(0)
    expect(splitSseBuffer(first.rest + '\n\r\n').events[0].data).toBe('hello')
  })
})

describe('shared SSE consumption', () => {
  it('returns on a terminal event without waiting for HTTP close', async () => {
    const response = responseFrom(controller => {
      controller.enqueue(new TextEncoder().encode('event: done\ndata: {}\n\n'))
      // Deliberately leave the HTTP body open.
    })
    const events = []
    await expect(consumeSseStream({ response, onEvent: event => events.push(event.event) }))
      .resolves.toEqual({ mode: 'stream' })
    expect(events).toEqual(['done'])
  })

  it('times out a stalled body after the idle deadline and never falls back', async () => {
    vi.useFakeTimers()
    try {
      const response = responseFrom(() => {})
      const onEvent = vi.fn()
      const pending = consumeSseStream({
        response,
        onEvent,
        idleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
      })
      const assertion = expect(pending).resolves.toEqual({ mode: 'incomplete', reason: 'idle_timeout' })
      await vi.advanceTimersByTimeAsync(STREAM_IDLE_TIMEOUT_MS)
      await assertion
      expect(onEvent).toHaveBeenCalledExactlyOnceWith({
        event: 'error',
        data: {
          error: 'The answer stream received no data for 45 seconds. Please retry.',
          code: 'stream_idle_timeout',
        },
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('resets the idle deadline when chunks arrive', async () => {
    vi.useFakeTimers()
    try {
      let controller
      const response = responseFrom(value => { controller = value })
      const pending = consumeSseStream({ response, idleTimeoutMs: 1000, onEvent: () => {} })
      await vi.advanceTimersByTimeAsync(900)
      controller.enqueue(new TextEncoder().encode('event: token\ndata: "a"\n\n'))
      await vi.advanceTimersByTimeAsync(900)
      controller.enqueue(new TextEncoder().encode('event: done\ndata: {}\n\n'))
      await expect(pending).resolves.toEqual({ mode: 'stream' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('fences events and cancellation when a generation becomes stale', async () => {
    let current = true
    let controller
    const response = responseFrom(value => { controller = value })
    const onEvent = vi.fn(() => { current = false })
    const pending = consumeSseStream({
      response,
      isCurrent: () => current,
      onEvent,
    })
    controller.enqueue(new TextEncoder().encode('event: token\ndata: "stale"\n\n'))
    await expect(pending).resolves.toEqual({ mode: 'aborted' })
    expect(onEvent).toHaveBeenCalledTimes(1)
  })

  it('does not emit a disconnect error after caller abort', async () => {
    const abort = new AbortController()
    const response = responseFrom(() => {})
    const onEvent = vi.fn()
    const pending = consumeSseStream({ response, signal: abort.signal, onEvent })
    abort.abort()
    await expect(pending).resolves.toEqual({ mode: 'aborted' })
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('cancels the body when reader acquisition fails', async () => {
    const failure = new Error('reader unavailable')
    const cancel = vi.fn(() => Promise.resolve())
    const response = {
      body: {
        getReader: () => { throw failure },
        cancel,
      },
    }
    await expect(consumeSseStream({ response })).rejects.toBe(failure)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('cancels the body when an event callback throws', async () => {
    const failure = new Error('consumer failed')
    const cancel = vi.fn(() => Promise.resolve())
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: token\ndata: "hello"\n\n'))
      },
      cancel,
    }), { status: 200 })
    await expect(consumeSseStream({
      response,
      onEvent: () => { throw failure },
    })).rejects.toBe(failure)
    expect(cancel).toHaveBeenCalledOnce()
  })
})
