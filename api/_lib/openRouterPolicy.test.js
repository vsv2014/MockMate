import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { completeJSON, openRouterDataPolicy } from './core.js'
import { withManagedTextRouting } from './traceContext.js'
import { OPENROUTER_FREE_ROUTE } from '../../shared/modelRegistry.js'

// PRIV-FREE: every OpenRouter request must pin
// provider.data_collection='deny' (+ zdr) so candidate content never lands
// on a data-retaining endpoint. These tests capture the serialized body at
// the fetch boundary — the same bytes the provider receives.
const originalFetch = globalThis.fetch
let calls = []

function stubFetch(responder) {
  calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null })
    return responder()
  }
}

const chatOk = () => new Response(
  JSON.stringify({
    choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 2 },
  }),
  { status: 200, headers: { 'content-type': 'application/json' } },
)

const noEndpoints = () => new Response(
  JSON.stringify({ error: { message: 'No endpoints found matching your data collection preferences', code: 400 } }),
  { status: 400, headers: { 'content-type': 'application/json' } },
)

const askFree = () => completeJSON({
  provider: OPENROUTER_FREE_ROUTE,
  messages: [{ role: 'user', content: 'Say {"ok":true}' }],
})

beforeEach(() => { process.env.OPENROUTER_API_KEY = 'test-openrouter-key' })
afterEach(() => {
  globalThis.fetch = originalFetch
  delete process.env.OPENROUTER_API_KEY
})

describe('openRouterDataPolicy helper', () => {
  it('pins deny+zdr for openrouter base URLs only', () => {
    expect(openRouterDataPolicy('https://openrouter.ai/api/v1'))
      .toEqual({ provider: { data_collection: 'deny', zdr: true } })
    expect(openRouterDataPolicy('https://api.groq.com/openai/v1')).toEqual({})
    expect(openRouterDataPolicy('')).toEqual({})
    expect(openRouterDataPolicy(undefined)).toEqual({})
  })
})

describe('PRIV-FREE request bodies', () => {
  it('serializes the data policy on the free route', async () => {
    stubFetch(chatOk)
    await expect(askFree()).resolves.toEqual({ ok: true })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.url).toContain('openrouter.ai')
      expect(call.body.provider).toEqual({ data_collection: 'deny', zdr: true })
      expect(call.body.model).toBe('openrouter/free')
    }
  })

  it('fails closed when no endpoint qualifies — policy never dropped, never rerouted', async () => {
    stubFetch(noEndpoints)
    await expect(askFree()).rejects.toThrow()
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.url).toContain('openrouter.ai')
      expect(call.body.provider).toEqual({ data_collection: 'deny', zdr: true })
    }
  })

  it('pins the same policy on the managed dispatch path (BYOK/managed parity)', async () => {
    stubFetch(chatOk)
    const result = await withManagedTextRouting([OPENROUTER_FREE_ROUTE], askFree)
    expect(result).toEqual({ ok: true })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.body.provider).toEqual({ data_collection: 'deny', zdr: true })
    }
  })
})
