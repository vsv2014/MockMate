import { streamLiveHint } from '../live/hintTransport.js'
import { describe, expect, it, vi } from 'vitest'
import { readyRoomFailureFields, verifyReadyRoomLiveStream } from './readyRoomAiProbe.js'

const mode = vi.hoisted(() => ({ managed: false, provider: '' }))
const fetchApi = vi.hoisted(() => vi.fn())
vi.mock('../lib/aiMode', () => ({ isManaged: () => mode.managed }))
vi.mock('../lib/modelPicker', () => ({ loadModelSelection: () => mode.provider }))
vi.mock('../lib/apiClient', () => ({ apiFetch: fetchApi }))

const body = { question: 'Why does clear communication matter?', autoSkip: false }
const runEvents = (events, mode = 'stream') => vi.fn(async ({ onEvent }) => {
  for (const event of events) await onEvent(event)
  return { mode }
})

describe('Ready Room Live streaming verification', () => {
  it.each([
    [false, 'groq::openai/gpt-oss-120b', 'groq::openai/gpt-oss-120b', true],
    [false, '', 'auto', false],
    [true, 'groq::openai/gpt-oss-120b', '', false],
  ])('tests the appropriate Live route for Managed=%s and saved provider=%s', async (managed, provider, expected, primaryOnly) => {
    mode.managed = managed
    mode.provider = provider
    try {
      const runStream = runEvents([{ event: 'token', data: 'Test answer.' }, { event: 'done', data: {} }])
      await verifyReadyRoomLiveStream({ runStream })
      expect(runStream).toHaveBeenCalledWith(expect.objectContaining({
        body: expect.objectContaining({ provider: expected, primaryOnly, profile: {}, conversationHistory: [] }),
      }))
    } finally {
      mode.managed = false
      mode.provider = ''
    }
  })

  it('keeps a saved model pinned after an inconclusive catalog refresh and reports the successful model', async () => {
    const provider = 'gemini::gemini-4.0-flash'
    mode.provider = provider
    fetchApi.mockRejectedValueOnce(new Error('Catalog unavailable'))
    try {
      const runStream = runEvents([
        { event: 'token', data: 'Test answer.' },
        { event: 'provider', data: { type: 'succeeded', model: 'gemini-4.0-flash' } },
        { event: 'done', data: {} },
      ])
      await expect(verifyReadyRoomLiveStream({ runStream })).resolves.toMatchObject({ model: 'gemini-4.0-flash' })
      expect(fetchApi).toHaveBeenCalledWith('/api/models', expect.objectContaining({ localOnly: true, timeoutMs: 4000 }))
      expect(runStream).toHaveBeenCalledWith(expect.objectContaining({
        body: expect.objectContaining({ provider, primaryOnly: true }),
      }))
    } finally {
      mode.provider = ''
    }
  })

  it('passes only when the Live stream produces visible text and a done event', async () => {
    const runStream = runEvents([
      { event: 'meta', data: { type: 'technical' } },
      { event: 'token', data: 'Clear communication ' },
      { event: 'token', data: 'prevents misunderstandings.' },
      { event: 'done', data: {} },
    ])
    await expect(verifyReadyRoomLiveStream({ body, runStream })).resolves.toEqual({
      ok: true, completed: true,
    })
    expect(runStream).toHaveBeenCalledWith(expect.objectContaining({ body }))
  })

  it('rejects HTTP-200-shaped partial output without a done event', async () => {
    const runStream = runEvents([{ event: 'token', data: 'Partial answer' }])
    await expect(verifyReadyRoomLiveStream({ body, runStream })).rejects.toMatchObject({
      code: 'stream_incomplete',
    })
  })

  it('rejects an error after partial output even if a transport reports stream mode', async () => {
    const runStream = runEvents([
      { event: 'token', data: 'Partial answer' },
      { event: 'error', data: { error: 'Provider disconnected', code: 'provider_error' } },
    ])
    await expect(verifyReadyRoomLiveStream({ body, runStream })).rejects.toMatchObject({
      code: 'provider_error',
    })
  })

  it('does not mistake leaked inline metadata for a visible streaming answer', async () => {
    const runStream = runEvents([
      { event: 'token', data: 'META: {"type":"technical","confidence":"general"}' },
      { event: 'done', data: {} },
    ])
    await expect(verifyReadyRoomLiveStream({ body, runStream })).rejects.toMatchObject({
      code: 'empty_output',
    })
  })

  it('rejects completed streams with no readable answer or only metadata', async () => {
    const runStream = runEvents([
      { event: 'meta', data: { type: 'technical' } },
      { event: 'done', data: {} },
    ])
    await expect(verifyReadyRoomLiveStream({ body, runStream })).rejects.toMatchObject({
      code: 'empty_output',
    })
  })

  it('rejects skipped questions and prevents a blocking paid fallback', async () => {
    await expect(verifyReadyRoomLiveStream({
      body, runStream: runEvents([{ event: 'skip', data: {} }]),
    })).rejects.toMatchObject({ code: 'unexpected_skip' })

    await expect(verifyReadyRoomLiveStream({
      body, runStream: async ({ onFallback }) => onFallback(),
    })).rejects.toMatchObject({ code: 'stream_unavailable' })
  })

  it('never passes if the test was aborted before stream verification', async () => {
    const controller = new AbortController()
    const runStream = async ({ onEvent }) => {
      await onEvent({ event: 'token', data: 'A real answer' })
      await onEvent({ event: 'done', data: {} })
      controller.abort()
      return { mode: 'stream' }
    }
    await expect(verifyReadyRoomLiveStream({
      body, signal: controller.signal, runStream,
    })).rejects.toMatchObject({ code: 'stream_aborted', name: 'AbortError' })
  })
})

it('keeps known failure codes and HTTP status while discarding arbitrary provider data', () => {
  expect(readyRoomFailureFields({ code: 'code_missing', status: 502, message: 'private' }))
    .toEqual({ code: 'code_missing', status: 502 })
  expect(readyRoomFailureFields({ code: 'private', status: '502', message: 'private' }))
    .toEqual({ code: 'unknown', status: undefined })
})

it.each([
  ['limit_reached', 402],
  ['metering_unavailable', 503],
  ['managed_attempt_limit', 503],
  ['managed_route_unavailable', 503],
  ['unauthorized', 401],
])('retains the Managed diagnostic code %s', (code, status) => {
  expect(readyRoomFailureFields({ code, status, message: 'private' })).toEqual({ code, status })
})

it('passes after a complete answer even while the response stays open', async () => {
  const cancel = vi.fn()
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'event: token\ndata: "A complete answer."\n\nevent: done\ndata: {}\n\n',
      ))
    },
    cancel,
  }))
  const probe = verifyReadyRoomLiveStream({
    runStream: options => streamLiveHint({ ...options, response }),
  })
  let timer
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Probe waited after done')), 100)
    })
    await expect(Promise.race([probe, deadline])).resolves.toEqual({ ok: true, completed: true })
    expect(cancel).toHaveBeenCalledOnce()
  } finally {
    clearTimeout(timer)
  }
})
