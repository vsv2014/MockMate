import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listModels, getModelDiscoveryStatus, availableProviders, getFallbackProviders,
  assertProviderConfigured, completeJSON, _resetProviderHealthForTests, _getProviderHealthForTests,
} from './core.js'

const KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY']
const SAVED = Object.fromEntries(KEYS.map(key => [key, process.env[key]]))
const reply = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
})

describe('automatic model retirement across runtime and picker', () => {
  beforeEach(() => {
    _resetProviderHealthForTests()
    for (const key of KEYS) delete process.env[key]
  })
  afterEach(() => {
    for (const key of KEYS) {
      if (SAVED[key] === undefined) delete process.env[key]
      else process.env[key] = SAVED[key]
    }
    _resetProviderHealthForTests()
    vi.unstubAllGlobals()
  })

  it('filters provider-published deprecated and retired records, preserving only active ids', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-claude-key'
    vi.stubGlobal('fetch', vi.fn(async () => reply({ data: [
      { id: 'claude-sonnet-5', lifecycle: 'active', display_name: 'Sonnet 5' },
      { id: 'claude-fable-5', lifecycle: 'deprecated', display_name: 'Fable 5' },
      { id: 'claude-opus-5', lifecycle: 'retired', display_name: 'Opus 5' },
    ] })))
    const models = await listModels()
    expect(models.map(m => m.model)).toEqual(['claude-sonnet-5'])
    expect(getModelDiscoveryStatus().discoveredProviders).toEqual(['claude_sonnet'])
    expect(getFallbackProviders('claude_sonnet::claude-fable-5')).not.toContain('claude_sonnet::claude-fable-5')
    // A successfully checked family stays usable with its newly confirmed active model.
    expect(availableProviders()).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'claude_sonnet' })]))
  })

  it('routes to a provider-discovered future chat model when every curated default is absent', async () => {
    process.env.GEMINI_API_KEY = 'test-key'
    const called = []
    vi.stubGlobal('fetch', vi.fn(async (_url, opts) => {
      if (!opts?.body) return reply({ models: [
        { name: 'models/gemini-4.0-flash', supportedGenerationMethods: ['generateContent'], status: 'active' },
        { name: 'models/gemini-4.0-flash-tts', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4.0-flash-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4.0-pro', supportedGenerationMethods: ['generateContent'], retired: true },
      ] })
      called.push(JSON.parse(opts.body).model)
      return reply({ choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }] })
    }))
    expect((await listModels()).map(m => m.model)).toEqual(['gemini-4.0-flash'])
    expect(availableProviders().some(p => p.id === 'gemini')).toBe(true)
    await expect(completeJSON({ provider: 'gemini', messages: [{ role: 'user', content: 'JSON please' }] })).resolves.toEqual({ ok: true })
    expect(called).toEqual(['gemini-4.0-flash'])
  })

  it('keeps last known active models when provider discovery temporarily fails', async () => {
    process.env.OPENAI_API_KEY = 'test-openai-key'
    let fail = false
    vi.stubGlobal('fetch', vi.fn(async () =>
      fail ? reply({ error: { message: 'unavailable' } }, 503) : reply({ data: [
        { id: 'gpt-6.1-sol', status: 'active' },
        { id: 'gpt-6-luna', status: 'deprecated' },
      ] })))
    expect((await listModels()).map(m => m.model)).toEqual(['gpt-6.1-sol'])
    expect(availableProviders().find(row => row.id === 'gpt_6_astra')).toMatchObject({
      model: 'gpt-6.1-sol',
      label: expect.not.stringMatching(/astra/i),
    })
    fail = true
    expect(await listModels()).toEqual([])
    expect(getModelDiscoveryStatus().discoveredProviders).toEqual([])
    expect(availableProviders().some(p => p.id === 'openai')).toBe(true)
    expect(availableProviders().some(p => p.id === 'openai_mini')).toBe(true)
  })

  it.each([
    { provider: 'openai', key: 'OPENAI_API_KEY', field: 'data', model: { id: 'gpt-6.1-sol' } },
    { provider: 'gemini', key: 'GEMINI_API_KEY', field: 'models', model: { name: 'models/gemini-4.0-flash', supportedGenerationMethods: ['generateContent'] } },
  ])('preserves the $provider catalog when a successful HTTP response has a malformed envelope', async ({ provider, key, field, model }) => {
    process.env[key] = 'test-model-list-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ [field]: [model] }))
      .mockResolvedValueOnce(reply({ error: 'Unexpected gateway response' }))
      .mockResolvedValueOnce(reply({ [field]: null }))
      .mockResolvedValueOnce(reply({ [field]: [] }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await listModels()).toHaveLength(1)
    expect(getModelDiscoveryStatus().discoveredProviders).toEqual([provider])

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await listModels()).toEqual([])
      expect(getModelDiscoveryStatus().discoveredProviders).toEqual([])
      expect(availableProviders().some(row => row.id === provider)).toBe(true)
    }

    expect(await listModels()).toEqual([])
    expect(getModelDiscoveryStatus().discoveredProviders).toEqual([provider])
    expect(availableProviders()).toEqual([])
  })

  it('preserves known models when a successful response contains malformed records', async () => {
    process.env.GROQ_API_KEY = 'test-groq-key'
    const id = 'openai/gpt-oss-120b'
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(reply({ data: [{ id, active: true }] }))
      .mockResolvedValueOnce(reply({ data: [{}] }))
      .mockResolvedValueOnce(reply({ data: [] })))

    const verified = await listModels()
    const malformed = await listModels()
    expect(malformed).toEqual([])
    expect(getModelDiscoveryStatus(malformed).discoveredProviders).toEqual([])
    expect(availableProviders()).toContainEqual(expect.objectContaining({ id: 'groq', model: id }))
    expect(getModelDiscoveryStatus(verified).discoveredProviders).toEqual(['groq'])

    const empty = await listModels()
    expect(empty).toEqual([])
    expect(getModelDiscoveryStatus(empty).discoveredProviders).toEqual(['groq'])
    expect(availableProviders()).toEqual([])
  })

  it('ignores an older refresh after a newer catalog for the same provider is committed', async () => {
    process.env.GROQ_API_KEY = 'test-groq-key'
    const old = Promise.withResolvers()
    const recent = Promise.withResolvers()
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(old.promise).mockReturnValueOnce(recent.promise))

    const pendingOlder = listModels()
    const pendingNewer = listModels()
    recent.resolve(reply({ data: [{ id: 'openai/gpt-oss-20b' }] }))
    const newest = await pendingNewer
    old.resolve(reply({ data: [{ id: 'openai/gpt-oss-120b' }] }))
    const stale = await pendingOlder

    expect(newest.map(m => m.model)).toEqual(['openai/gpt-oss-20b'])
    expect(stale).toEqual([])
    expect(getModelDiscoveryStatus(stale).discoveredProviders).toEqual([])
    expect(getModelDiscoveryStatus(newest).discoveredProviders).toEqual(['groq'])
    expect(availableProviders()).toContainEqual(expect.objectContaining({ id: 'groq', model: 'openai/gpt-oss-20b' }))
  })

  it('walks Gemini pages, deduplicates model IDs and retains the last complete catalog if a later page fails', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const carbon = { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] }
    const neon = { name: 'models/gemini-4-neon', supportedGenerationMethods: ['generateContent'] }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ models: [carbon], nextPageToken: 'next+page' }))
      .mockResolvedValueOnce(reply({ models: [carbon, neon] }))
      .mockResolvedValueOnce(reply({ models: [carbon], nextPageToken: 'broken' }))
      .mockResolvedValueOnce(reply({ error: 'temporarily unavailable' }, 503))
    vi.stubGlobal('fetch', fetchMock)

    const complete = await listModels()
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('pageToken')).toBe('next+page')
    expect(complete.map(row => row.model)).toEqual(['gemini-4-carbon', 'gemini-4-neon'])
    expect(getFallbackProviders('gemini::gemini-4-neon', { primaryOnly: true })).toEqual(['gemini::gemini-4-neon'])

    const failed = await listModels()
    expect(failed).toEqual([])
    expect(getModelDiscoveryStatus(failed)).toMatchObject({
      discoveredProviders: [], cachedModels: complete,
    })
    expect(getFallbackProviders('gemini::gemini-4-neon', { primaryOnly: true })).toEqual(['gemini::gemini-4-neon'])
  })

  it('follows Anthropic cursors and admits a general model with affirmative capability data', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-claude-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ data: [{ id: 'claude-sonnet-5' }], has_more: true, last_id: 'claude-sonnet-5' }))
      .mockResolvedValueOnce(reply({ data: [{
        id: 'claude-wordmark-fixture', type: 'model', line: 'mythos', lifecycle: 'active',
        capabilities: { structured_outputs: { supported: true } },
      }], has_more: false }))
    vi.stubGlobal('fetch', fetchMock)
    expect((await listModels()).map(row => row.model)).toEqual(['claude-sonnet-5', 'claude-wordmark-fixture'])
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('after_id')).toBe('claude-sonnet-5')
  })

  it('never publishes or reuses a catalog fetched with a replaced provider key', async () => {
    process.env.GEMINI_API_KEY = 'test-previous-key'
    const id = 'gemini-4-neon'
    const data = () => reply({ models: [{ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] }] })
    const pending = Promise.withResolvers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(data()).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(reply({ error: 'unavailable' }, 503)))
    await listModels()
    expect(availableProviders().find(row => row.id === 'gemini').model).toBe(id)
    const oldRefresh = listModels()
    process.env.GEMINI_API_KEY = 'test-replacement-key'
    expect(availableProviders().find(row => row.id === 'gemini').model).not.toBe(id)
    pending.resolve(data())
    expect(await oldRefresh).toEqual([])
    expect(getModelDiscoveryStatus(await listModels()).cachedModels || []).toEqual([])
  })

  it('keeps the last complete catalog when pagination exhausts one bounded traversal', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const id = 'gemini-4-neon'
    const record = { name: `models/${id}`, supportedGenerationMethods: ['generateContent'] }
    const fetchMock = vi.fn(async (_url, { signal }) => reply({
      models: [record], nextPageToken: 'page-' + fetchMock.mock.calls.length,
    })).mockResolvedValueOnce(reply({ models: [record] }))
    vi.stubGlobal('fetch', fetchMock)
    const verified = await listModels()
    const capped = await listModels()
    expect(capped).toEqual([])
    expect(getModelDiscoveryStatus(capped)).toMatchObject({ discoveredProviders: [], cachedModels: verified })
    const traversal = fetchMock.mock.calls.slice(1)
    expect(traversal).toHaveLength(5)
    expect(new Set(traversal.map(([, opts]) => opts.signal)).size).toBe(1)
  })

  it('can refresh a verified-empty catalog once the opportunistic refresh interval expires', async () => {
    process.env.GROQ_API_KEY = 'test-groq-key'
    const now = vi.spyOn(Date, 'now').mockReturnValue(100)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ data: [] }))
      .mockResolvedValueOnce(reply({ data: [{ id: 'openai/gpt-oss-120b' }] }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('NODE_ENV', 'production')
    try {
      await listModels()
      expect(() => assertProviderConfigured()).toThrow()
      expect(fetchMock).toHaveBeenCalledOnce()

      now.mockReturnValue(100 + 15 * 60_000)
      expect(() => assertProviderConfigured()).toThrow()
      await new Promise(resolve => setImmediate(resolve))
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(availableProviders()).toContainEqual(expect.objectContaining({ id: 'groq' }))
    } finally {
      now.mockRestore()
      vi.unstubAllEnvs()
    }
  })

  it('quarantines only the rejected model and uses one alternative on the same key immediately', async () => {
    process.env.OPENAI_API_KEY = 'test-openai-key'
    const called = []
    vi.stubGlobal('fetch', vi.fn(async (_url, opts) => {
      const req = JSON.parse(opts.body)
      called.push(req.model)
      if (req.model === 'gpt-6-luna') {
        return reply({ error: { type: 'invalid_request_error', code: 'model_not_found', message: 'The model gpt-6-luna does not exist' } }, 404)
      }
      return reply({ choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }] })
    }))
    const answer = await completeJSON({ provider: 'openai_mini', messages: [{ role: 'user', content: 'JSON please' }] })
    expect(answer).toEqual({ ok: true })
    // The one same-key replacement is the next catalog default for the openai family.
    expect(called).toEqual(['gpt-6-luna', 'gpt-6.2-sol'])
    expect(_getProviderHealthForTests().quarantinedModels['openai::gpt-6-luna']).toBeGreaterThan(Date.now())
    expect(_getProviderHealthForTests().textBannedUntil.openai_mini).toBeUndefined()

    called.length = 0
    await expect(completeJSON({ provider: 'openai_mini', messages: [{ role: 'user', content: 'again' }] })).resolves.toEqual({ ok: true })
    expect(called).toEqual(['gpt-6.2-sol'])
  })
})
