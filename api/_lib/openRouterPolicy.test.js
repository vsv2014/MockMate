import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { completeJSON, completeTextQuick, streamText, testProviderConnection, withOpenRouterPrivacy } from './core.js'
import { OPENROUTER_FREE_ROUTE } from '../../shared/modelRegistry.js'

describe('OpenRouter request privacy policy', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('OPENROUTER_API_KEY', 'synthetic-openrouter-key')
    // Other provider keys must not make this fixture select an unexpected route.
    for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'LLM_API_KEY']) {
      vi.stubEnv(key, '')
    }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('pins data_collection=deny on blocking OpenRouter requests', async () => {
    const fetchMock = vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      expect(body.provider).toEqual({ data_collection: 'deny', zdr: true })
      return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(completeJSON({
      messages: [{ role: 'user', content: 'Synthetic question' }],
      provider: OPENROUTER_FREE_ROUTE,
    })).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('pins data_collection=deny on streaming OpenRouter requests', async () => {
    const fetchMock = vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      expect(body.provider).toEqual({ data_collection: 'deny', zdr: true })
      expect(body.stream).toBe(true)
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const tokens = []

    await streamText({
      messages: [{ role: 'user', content: 'Synthetic question' }],
      provider: OPENROUTER_FREE_ROUTE,
      onToken: token => tokens.push(token),
    })
    expect(tokens.join('')).toBe('ok')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('pins data_collection=deny on text-repair requests too', async () => {
    const fetchMock = vi.fn(async (_url, options) => {
      expect(JSON.parse(options.body).provider).toEqual({ data_collection: 'deny', zdr: true })
      return Response.json({ choices: [{ message: { content: 'Repaired answer' }, finish_reason: 'stop' }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(completeTextQuick({ prompt: 'Synthetic repair prompt' })).resolves.toBe('Repaired answer')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('pins data_collection=deny on explicit blocking and streaming provider probes', async () => {
    const bodies = []
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      const body = JSON.parse(options.body)
      bodies.push(body)
      if (!body.stream) {
        return Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] })
      }
      return new Response('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    }))

    await expect(testProviderConnection('openrouter')).resolves.toMatchObject({
      ok: true,
      checked: ['blocking', 'streaming'],
    })
    expect(bodies).toHaveLength(2)
    expect(bodies.map(body => body.provider)).toEqual([
      { data_collection: 'deny', zdr: true },
      { data_collection: 'deny', zdr: true },
    ])
  })

  it('preserves existing routing fields and leaves other providers unchanged', () => {
    const openRouter = { baseURL: 'https://openrouter.ai/api/v1' }
    const original = { model: 'openrouter/free', provider: { order: ['free'] }, messages: [] }
    const pinned = withOpenRouterPrivacy(openRouter, original)
    expect(pinned.provider).toEqual({ order: ['free'], data_collection: 'deny', zdr: true })
    expect(original.provider).toEqual({ order: ['free'] })

    const other = { baseURL: 'https://api.groq.com/openai/v1' }
    expect(withOpenRouterPrivacy(other, original)).toBe(original)
  })

  it('preserves an explicit caller privacy choice', () => {
    const openRouter = { baseURL: 'https://openrouter.ai/api/v1' }
    const original = {
      model: 'openrouter/free',
      provider: { data_collection: 'allow', order: ['free'] },
      messages: [],
    }
    const result = withOpenRouterPrivacy(openRouter, original)
    expect(result.provider).toEqual({ data_collection: 'allow', order: ['free'] })
    expect(result.provider).toBe(original.provider)
    expect(original.provider).toEqual({ data_collection: 'allow', order: ['free'] })
  })
})
