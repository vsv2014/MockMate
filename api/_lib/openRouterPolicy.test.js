import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Records the exact request body every OpenAI-compatible dispatch would send, mirroring the fake
// client in api/_lib/streamReliability.test.js. The policy under test lives in the BODY, so a
// header-level or client-level mock cannot observe it.
const calls = []
let script = () => { throw new Error('no script') }

vi.mock('openai', () => ({
  default: class FakeOpenAI {
    constructor(config = {}) {
      this.chat = { completions: { create: async (params, opts) => {
        calls.push({ baseURL: config.baseURL, params: structuredClone(params) })
        return script(params, opts)
      } } }
    }
  },
}))

const ENV = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY',
  'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL',
  'VISION_API_KEY', 'VISION_MODEL', 'VISION_BASE_URL', 'TAVILY_API_KEY', 'SERPER_API_KEY', 'VERCEL']
const saved = {}

beforeEach(() => {
  for (const key of ENV) { saved[key] = process.env[key]; delete process.env[key] }
  calls.length = 0
  script = () => { throw new Error('no script') }
  vi.resetModules()   // fresh provider cooldown/quarantine state per test
})
afterEach(() => {
  vi.unstubAllGlobals()
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const completion = text => ({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
function sseStream(text) {
  return { async *[Symbol.asyncIterator]() { yield { choices: [{ delta: { content: text }, finish_reason: 'stop' }] } } }
}
const messages = [{ role: 'user', content: 'Explain my ingest service.' }]

describe('OpenRouter data-collection policy on the request body', () => {
  // MockMate sends résumé text, interview transcripts, job descriptions and screen contents to
  // OpenRouter. OpenRouter's per-request default is data_collection:"allow", which keeps endpoints
  // that store inputs non-transiently and may train on them
  // (https://openrouter.ai/docs/guides/routing/provider-selection). These tests are the contract
  // that every request shape pins the opposite policy.

  it('pins deny on the free route for a blocking request', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter'
    script = () => completion('{"a":1}')
    const core = await import('./core.js')
    await core.completeJSON({ messages, provider: 'openrouter::openrouter/free' })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.baseURL).toContain('openrouter.ai')
      expect(call.params.provider).toMatchObject({ data_collection: 'deny' })
    }
  })

  it('pins deny on the streaming Live path', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter'
    script = () => sseStream('kept talking')
    const core = await import('./core.js')
    const out = []
    await core.streamText({ messages, maxTokens: 2400, provider: 'openrouter::openrouter/free', onToken: t => out.push(t) })
    expect(out.join('')).toBe('kept talking')
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call.params.provider).toMatchObject({ data_collection: 'deny' })
  })

  it('pins deny for a pinned OpenRouter model, not only the free router', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter'
    process.env.OPENROUTER_MODEL = 'meta-llama/llama-4.3-scout'
    script = () => completion('{"a":1}')
    const core = await import('./core.js')
    await core.completeJSON({ messages, provider: 'openrouter::meta-llama/llama-4.3-scout' })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.params.model).toBe('meta-llama/llama-4.3-scout')
      expect(call.params.provider).toMatchObject({ data_collection: 'deny' })
    }
  })

  it('keeps the policy on every attempt when a provider fails over', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter'
    let first = true
    script = () => {
      if (first) { first = false; throw Object.assign(new Error('upstream blew up'), { status: 503 }) }
      return completion('{"a":1}')
    }
    const core = await import('./core.js')
    const error = await core.completeJSON({ messages, provider: 'openrouter::openrouter/free' }).then(() => null, e => e)
    // Either the retry absorbed the failure or the caller saw a typed error; what must never
    // happen is a silently relaxed policy on the attempts that did go out.
    if (error) expect(error).toHaveProperty('status')
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call.params.provider).toMatchObject({ data_collection: 'deny' })
  })

  it('does not invent an OpenRouter routing block on other transports', async () => {
    // Groq/OpenAI/Cerebras reject or ignore unknown body fields; sending `provider` there is a
    // correctness bug, not a privacy improvement.
    process.env.GROQ_API_KEY = 'test-groq'
    script = () => completion('{"a":1}')
    const core = await import('./core.js')
    await core.completeJSON({ messages, provider: 'groq' })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.baseURL).not.toContain('openrouter.ai')
      expect(call.params.provider).toBeUndefined()
    }
  })

  it('covers a custom OpenAI-compatible endpoint that points at OpenRouter', async () => {
    // LLM_BASE_URL / VISION_BASE_URL are user overrides; the transport, not the catalog id, decides.
    const { openRouterDataPolicy } = await import('./core.js')
    const openrouter = { id: 'custom_vision', baseURL: 'https://openrouter.ai/api/v1', model: 'any/model' }
    expect(openRouterDataPolicy(openrouter)).toEqual({ provider: { data_collection: 'deny' } })
    expect(openRouterDataPolicy({ id: 'gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'm' })).toEqual({})
    expect(openRouterDataPolicy(undefined)).toEqual({})
  })

  it('never drops an explicit routing preference already on the params', async () => {
    const { withOpenRouterDataPolicy } = await import('./core.js')
    const prov = { id: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', model: 'm' }
    const merged = withOpenRouterDataPolicy({ model: 'm', provider: { order: ['deepinfra'] } }, prov)
    expect(merged.provider).toEqual({ order: ['deepinfra'], data_collection: 'deny' })
    // Untouched when the transport is not OpenRouter.
    const other = withOpenRouterDataPolicy({ model: 'm' }, { id: 'cerebras', baseURL: 'https://api.cerebras.ai/v1', model: 'm' })
    expect(other.provider).toBeUndefined()
  })
})
