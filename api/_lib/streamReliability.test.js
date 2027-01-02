import { EventEmitter } from 'node:events'
import express from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fake OpenAI-compatible client: every test supplies `script(params, opts)`, which
// returns an async-iterable stream (or a completion object) or throws.
const calls = []
let script = () => { throw new Error('no script') }

vi.mock('openai', () => ({
  default: class FakeOpenAI {
    constructor(config = {}) {
      this.chat = { completions: { create: async (params, opts) => {
        calls.push({ baseURL: config.baseURL, params: { ...params }, maxRetries: opts?.maxRetries })
        return script(params, opts)
      } } }
    }
  },
}))

// Fake official Anthropic SDK for native claude_* routes: records the
// translated Messages API body and delegates to a per-test script returning
// Anthropic-shaped completions/streams.
const anthropicCalls = []
let anthropicScript = () => { throw new Error('no anthropic script') }

vi.mock('@anthropic-ai/sdk', () => ({
  default: class FakeAnthropic {
    constructor(config = {}) {
      this.messages = { create: async (body, opts) => {
        anthropicCalls.push({ body, options: opts, hasApiKey: !!config.apiKey })
        return anthropicScript(body, opts)
      } }
    }
  },
}))

function anthropicTokenStream(tokens) {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: 'message_start', message: { model: 'claude-test', usage: { input_tokens: 10, output_tokens: 1 } } }
      for (const t of tokens) yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } }
      yield { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }
      yield { type: 'message_stop' }
    },
  }
}

function anthropicCompletion(text) {
  return {
    model: 'claude-test', stop_reason: 'end_turn',
    content: [{ type: 'text', text }],
    usage: { input_tokens: 10, output_tokens: 3 },
  }
}

const ENV = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'CEREBRAS_API_KEY', 'LLM_API_KEY', 'LLM_STREAM_TIMEOUT_MS', 'LLM_STREAM_STALL_TIMEOUT_MS', 'TAVILY_API_KEY', 'SERPER_API_KEY', 'VERCEL', 'MOCKMATE_ALLOW_PUBLIC_API']
const saved = {}

beforeEach(() => {
  for (const key of ENV) { saved[key] = process.env[key]; delete process.env[key] }
  calls.length = 0
  anthropicCalls.length = 0
  anthropicScript = () => { throw new Error('no anthropic script') }
  vi.resetModules()   // fresh provider cooldown/quarantine state per test
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const aborted = () => Object.assign(new Error('Request was aborted.'), { name: 'AbortError' })

function tokenStream(tokens, opts, { gapMs = 0, firstDelayMs = 0, stallBefore = -1, stallMs = 0, finishReason = 'stop' } = {}) {
  const signal = opts?.signal
  return {
    async *[Symbol.asyncIterator]() {
      if (firstDelayMs) { await sleep(firstDelayMs); if (signal?.aborted) throw aborted() }
      for (let i = 0; i < tokens.length; i++) {
        if (i === stallBefore) { await sleep(stallMs); if (signal?.aborted) throw aborted() }
        if (gapMs) { await sleep(gapMs); if (signal?.aborted) throw aborted() }
        yield { choices: [{ delta: { content: tokens[i] } }] }
      }
      if (finishReason) yield { choices: [{ delta: {}, finish_reason: finishReason }] }
    },
  }
}

async function runStream(core, args = {}) {
  const tokens = []
  let error = null
  try {
    await core.streamText({ messages: [{ role: 'user', content: 'Q' }], maxTokens: 2400, onToken: t => tokens.push(t), ...args })
  } catch (e) { error = e }
  return { tokens, error }
}

describe('Duo report cancellation', () => {
  const transcript = [{ role: 'candidate', text: 'Synthetic typed answer.' }]

  it('does not contact the provider for a cancelled report', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    script = () => ({ choices: [{ message: { content: '{"overallScore":70}' } }] })
    const { makeReport } = await import('./core.js')
    const signal = AbortSignal.abort()

    await expect(makeReport({ transcript, signal })).rejects.toBe(signal.reason)
    expect(calls).toHaveLength(0)
  })

  it.each(['Express', 'serverless'])('cancels provider work when the %s response closes', async transport => {
    process.env.OPENAI_API_KEY = 'test-openai'
    vi.stubEnv('MOCKMATE_ALLOW_PUBLIC_API', '1')
    const started = Promise.withResolvers()
    const provider = Promise.withResolvers()
    script = (_, opts) => {
      started.resolve(opts?.signal)
      return provider.promise
    }
    const path = '/api/report'
    const app = express()
    const { registerApiRoutes } = await import('./apiRoutes.js')
    const consume = vi.fn()
    const release = vi.fn()
    registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
    const layer = app.router.stack.find(item => item.route?.path === path)
    const handle = transport === 'Express' ? layer.route.stack.at(-1).handle : (await import('../report.js')).default
    const res = Object.assign(new EventEmitter(), { status: vi.fn().mockReturnThis(), json: vi.fn() })
    try {
      const done = handle({ method: 'POST', url: path, body: { transcript } }, res)
      const signal = await started.promise
      res.emit('close')
      provider.reject(aborted())
      await done

      expect(signal?.aborted).toBe(true)
      expect(res.json).not.toHaveBeenCalled()
      expect(consume).not.toHaveBeenCalled()
      if (transport === 'Express') expect(release).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('Live stream deadline', () => {
  it('keeps streaming a long, healthy answer past the first-token budget', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.LLM_STREAM_TIMEOUT_MS = '200'
    process.env.LLM_STREAM_STALL_TIMEOUT_MS = '200'
    const words = Array.from({ length: 30 }, (_, i) => `w${i} `)
    script = (params, opts) => tokenStream(words, opts, { gapMs: 20 })   // ~600 ms in total
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core)
    expect(error).toBeNull()
    expect(tokens).toHaveLength(30)
  })

  it('abandons a provider that never starts answering so failover can run', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.OPENAI_API_KEY = 'test-openai'
    process.env.LLM_STREAM_TIMEOUT_MS = '150'
    let attempt = 0
    script = (params, opts) => (attempt++ === 0
      ? tokenStream(['late'], opts, { firstDelayMs: 400 })
      : tokenStream(['backup answer'], opts))
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core)
    expect(error).toBeNull()
    expect(tokens).toEqual(['backup answer'])
    expect(calls.length).toBeGreaterThanOrEqual(2)
  })

  it('lets the Live router switch providers on a 503 without SDK retries', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => {
      if (params.model.startsWith('gemini')) throw Object.assign(new Error('Unavailable'), { status: 503 })
      return tokenStream(['fallback answer'], opts)
    }
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core, { provider: 'gemini_flash_lite' })
    expect(error).toBeNull()
    expect(tokens).toEqual(['fallback answer'])
    expect(calls).toHaveLength(2)
    expect(calls.map(call => call.maxRetries)).toEqual([0, 0])
  })

  it('does not extend the answer stall deadline on metadata-only chunks', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.LLM_STREAM_STALL_TIMEOUT_MS = '200'
    script = (_params, { signal }) => ({
      async *[Symbol.asyncIterator]() {
        yield { choices: [{ delta: { content: 'Partial answer' } }] }
        for (let i = 0; i < 6; i++) {
          await sleep(50)
          if (signal.aborted) throw aborted()
          yield { choices: [] }
        }
      },
    })
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core)
    expect(tokens).toEqual(['Partial answer'])
    expect(error?.message).toMatch(/Part of the answer was already shown/i)
    expect(calls).toHaveLength(1)
  })

  it('ends a stream that stalls after partial output and keeps the partial answer', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.LLM_STREAM_TIMEOUT_MS = '1000'
    process.env.LLM_STREAM_STALL_TIMEOUT_MS = '150'
    script = (params, opts) => tokenStream(['a ', 'b ', 'c ', 'd '], opts, { stallBefore: 2, stallMs: 450 })
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core)
    expect(tokens).toEqual(['a ', 'b '])
    expect(error).toBeTruthy()
    expect(String(error.message)).toMatch(/Part of the answer was already shown/i)
    expect(calls).toHaveLength(1)   // never restarts a paid generation after output
  })
})

describe('Claude thinking settings for Live answers', () => {
  it('turns off up-front thinking on Claude Sonnet 5.5 and thinking on Claude Haiku 5.5', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    anthropicScript = body => body.stream ? anthropicTokenStream(['ok']) : anthropicCompletion('ok')
    const core = await import('./core.js')
    await runStream(core, { provider: 'claude_sonnet' })
    await runStream(core, { provider: 'claude_haiku' })
    // Claude routes now use the native Anthropic SDK: the thinking policy
    // core.js applies must survive translation into the Messages API body.
    expect(anthropicCalls[0].body).toMatchObject({ model: 'claude-sonnet-5-5', thinking: { type: 'between_tools' } })
    expect(anthropicCalls[1].body).toMatchObject({ model: 'claude-haiku-5-5', thinking: { type: 'disabled' } })
    expect(anthropicCalls[0].body.max_tokens).toBe(2400)
    expect(calls).toHaveLength(0)   // native path never touches the OpenAI client
  })

  it('does not send the Anthropic thinking field to other providers', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    script = (params, opts) => tokenStream(['ok'], opts)
    const core = await import('./core.js')
    await runStream(core, { provider: 'gemini_3_flash' })
    expect(calls[0].params.thinking).toBeUndefined()
    expect(calls[0].params.reasoning_effort).toBeUndefined()
  })

  it('retries once without the thinking field if Anthropic rejects it', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    anthropicScript = body => {
      if (body.thinking) throw Object.assign(new Error('thinking type is not supported for this model'), { status: 400 })
      return body.stream ? anthropicTokenStream(['ok']) : anthropicCompletion('ok')
    }
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core, { provider: 'claude_sonnet' })
    expect(error).toBeNull()
    expect(tokens).toEqual(['ok'])
    expect(anthropicCalls).toHaveLength(2)
    expect(anthropicCalls[0].body.thinking).toEqual({ type: 'between_tools' })
    expect(anthropicCalls[1].body.thinking).toBeUndefined()
  })

  it('applies the same setting to blocking JSON answers and connection tests', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    anthropicScript = body => body.stream
      ? anthropicTokenStream(['ok'])
      : anthropicCompletion('{"ok":true}')
    const core = await import('./core.js')
    await expect(core.completeJSON({ messages: [{ role: 'user', content: 'Q' }], provider: 'claude_sonnet' })).resolves.toEqual({ ok: true })
    await expect(core.testProviderConnection('claude_haiku')).resolves.toMatchObject({ ok: true, model: 'claude-haiku-5-5' })
    expect(anthropicCalls[0].body.thinking).toEqual({ type: 'between_tools' })
    expect(anthropicCalls[1].body.thinking).toEqual({ type: 'disabled' })
  })
})

describe('provider streaming recovery and answer-content integrity', () => {
  it('keeps Live text from a stream that reaches EOF without a terminal signal and does not fail over', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => params.model.startsWith('gemini')
      ? tokenStream(['Partial answer'], opts, { finishReason: null })
      : tokenStream(['Unexpected fallback'], opts)
    const core = await import('./core.js')
    const onProviderEvent = vi.fn()
    const { tokens, error } = await runStream(core, { provider: 'gemini_flash_lite', onProviderEvent })

    expect(tokens).toEqual(['Partial answer'])
    expect(calls).toHaveLength(1)
    expect(error).toMatchObject({ message: expect.stringMatching(/Part of the answer was already shown/i) })
    expect(onProviderEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'succeeded' }))
  })

  it('does not incur a Gemini 400 probe when streaming a normal answer', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    script = (params, opts) => {
      if (params.reasoning_effort) throw Object.assign(new Error('unsupported reasoning_effort'), { status: 400 })
      return tokenStream(['answer'], opts)
    }
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core, { provider: 'gemini_flash_lite' })
    expect(error).toBeNull()
    expect(tokens).toEqual(['answer'])
    expect(calls).toHaveLength(1)
    expect(calls[0].params.reasoning_effort).toBeUndefined()
  })

  it('never labels an empty stream successful; falls back before any content is shown', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => params.model.startsWith('gemini')
      ? tokenStream([], opts)
      : tokenStream(['Groq answered'], opts)
    const core = await import('./core.js')
    const { tokens, error } = await runStream(core, { provider: 'gemini_flash_lite' })
    expect(error).toBeNull()
    expect(tokens).toEqual(['Groq answered'])
    expect(calls.some(call => call.params.model === 'openai/gpt-oss-120b')).toBe(true)
  })
})

describe('describeAutomaticRouting', () => {
  it('reports the current Claude generation for an Anthropic-only setup', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    const core = await import('./core.js')
    expect(core.describeAutomaticRouting()).toEqual({
      fast: { id: 'claude_haiku', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      strong: { id: 'claude_sonnet', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    })
  })

  it('keeps Gemini for quick answers and Claude for coding/design when both keys exist', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    const core = await import('./core.js')
    const routing = core.describeAutomaticRouting()
    expect(routing.fast).toMatchObject({ model: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' })
    expect(routing.strong).toMatchObject({ model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' })
  })

  it('reports nothing when no AI key is configured', async () => {
    const core = await import('./core.js')
    expect(core.describeAutomaticRouting()).toEqual({ fast: null, strong: null })
  })
})

describe('resolved model budgets and safe rejection diagnostics', () => {
  it('applies headroom to the fallback model, not just the requested provider', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => {
      if (params.model.includes('gemini')) throw Object.assign(new Error('unavailable'), { status: 503 })
      return tokenStream(['answer'], opts)
    }
    const core = await import('./core.js')
    const result = await runStream(core, { provider: 'gemini', maxTokens: 380, thinkingTokenFloor: 800 })
    expect(result.error).toBeNull()
    expect(calls[0].params.max_tokens).toBe(380)
    expect(calls.find(c => c.params.model.includes('gpt-oss')).params.max_tokens).toBe(800)
    expect(core.completionBudget({ model: 'plain-model' }, 380, 800)).toEqual({ max_tokens: 380 })
  })
  it('keeps actionable field categories without retaining raw upstream content', async () => {
    const { thinkingRejectionDetails } = await import('./core.js')
    const details = thinkingRejectionDetails({ status: 400, error: { error: { message: 'thinking budget_tokens not supported; private resume Alice sk-example', type: 'invalid_request_error' } } })
    expect(details).toEqual({ status: 400, rejectedFields: ['thinking', 'budget_tokens'], rejectionKind: 'unsupported_setting' })
    expect(JSON.stringify(details)).not.toMatch(/Alice|resume|sk-example/)
  })
})


describe('JSON evaluator cancellation', () => {
  it('does not call a provider for an already aborted request', async () => {
    process.env.GROQ_API_KEY = 'test-groq'
    const core = await import('./core.js')
    const ac = new AbortController(); ac.abort()
    await expect(core.completeJSON({ messages: [], signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(0)
  })
  it('passes cancellation to SDK and never fails over or retries cancelled evaluation', async () => {
    process.env.GROQ_API_KEY = 'test-groq'; process.env.OPENAI_API_KEY = 'test-openai'
    const ac = new AbortController()
    script = (_params, opts) => new Promise((_resolve, reject) => {
      expect(opts.signal).toBe(ac.signal)
      opts.signal.addEventListener('abort', () => reject(aborted()), { once: true })
      ac.abort()
    })
    const { evaluateSolo } = await import('./interview.js')
    await expect(evaluateSolo({ transcript: [{ role: 'candidate', text: 'Answer' }], provider: 'groq', signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(1)
  })
  it('cancels retry backoff without issuing a second request', async () => {
    process.env.GROQ_API_KEY = 'test-groq'
    const ac = new AbortController()
    script = () => { setTimeout(() => ac.abort(), 10); throw Object.assign(new Error('busy'), { status: 503 }) }
    const core = await import('./core.js')
    await expect(core.completeJSON({ messages: [], provider: 'groq', signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(1)
  })
})

describe('Hint cancellation', () => {
  const companyQuestion = 'What do you know about our company?'
  const hint = { choices: [{ message: { content: JSON.stringify({ fullAnswer: 'A synthetic answer.' }) } }] }

  it('skips grounding and inference when the blocking hint is already cancelled', async () => {
    process.env.TAVILY_API_KEY = 'test-tavily'
    process.env.GROQ_API_KEY = 'test-groq'
    script = () => hint
    const search = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', search)
    const { generateHint } = await import('./interview.js')
    const ac = new AbortController()
    ac.abort()

    await expect(generateHint({ question: companyQuestion, provider: 'groq', signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(search).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  it.each(['Express', 'Vercel'])('cancels pending grounding when the %s client disconnects', async platform => {
    process.env.TAVILY_API_KEY = 'test-tavily'
    process.env.GROQ_API_KEY = 'test-groq'
    process.env.MOCKMATE_ALLOW_PUBLIC_API = '1'
    if (platform === 'Vercel') process.env.VERCEL = '1'
    script = () => hint
    const ready = Promise.withResolvers()
    const lookup = Promise.withResolvers()
    vi.stubGlobal('fetch', vi.fn((_url, options) => {
      ready.resolve(options.signal)
      return lookup.promise
    }))
    const consume = vi.fn(), release = vi.fn()
    let handle
    if (platform === 'Express') {
      const { default: express } = await import('express')
      const { registerApiRoutes } = await import('./apiRoutes.js')
      const app = express()
      registerApiRoutes(app, { onLlm: consume, onLlmFailure: release })
      handle = app.router.stack.find(layer => layer.route?.path === '/api/hint').route.stack.at(-1).handle
    } else {
      handle = (await import('../hint.js')).default
    }
    const res = Object.assign(new EventEmitter(), { status: vi.fn().mockReturnThis(), json: vi.fn() })
    const request = handle({ method: 'POST', url: '/api/hint', body: { question: companyQuestion, provider: 'groq' } }, res)
    let settled = false
    request.then(() => { settled = true })
    const searchSignal = await ready.promise
    res.emit('close')
    await new Promise(setImmediate)
    const settledBeforeLookup = settled
    lookup.resolve(Response.json({ results: [] }))
    await request

    expect(searchSignal.aborted).toBe(true)
    expect(settledBeforeLookup).toBe(true)
    expect(calls).toHaveLength(0)
    expect(res.json).not.toHaveBeenCalled()
    expect(consume).not.toHaveBeenCalled()
    if (platform === 'Express') expect(release).toHaveBeenCalledOnce()
  })

  it('cancels the active fallback provider and discards a late completion', async () => {
    process.env.GROQ_API_KEY = 'test-groq'
    process.env.OPENAI_API_KEY = 'test-openai'
    const startedFallback = Promise.withResolvers()
    const completion = Promise.withResolvers()
    script = (_params, options) => {
      if (calls.length === 1) throw Object.assign(new Error('Rate limit'), { status: 429, headers: { 'retry-after': '60' } })
      startedFallback.resolve(options.signal)
      return completion.promise
    }
    const { generateHint } = await import('./interview.js')
    const ac = new AbortController()
    const question = 'How would you monitor a slow API?'
    const result = generateHint({ question, provider: 'groq', signal: ac.signal })
    const fallbackSignal = await startedFallback.promise
    ac.abort()
    completion.resolve(hint)

    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(fallbackSignal).toBe(ac.signal)
    expect(calls).toHaveLength(2)
  })

  it.each([['blocking', 2500], ['streaming', 1200]])('starts an ungrounded %s hint at its grounding deadline', async (transport, budgetMs) => {
    process.env.SERPER_API_KEY = 'test-serper'
    process.env.GROQ_API_KEY = 'test-groq'
    const { generateHint, streamHint } = await import('./interview.js')
    vi.useFakeTimers()
    script = (_params, opts) => transport === 'blocking' ? hint : tokenStream(['A synthetic answer.'], opts)
    const lookup = Promise.withResolvers()
    const fetchSearch = vi.fn(async () => {
      let cancelled = false
      const body = new ReadableStream({
        start(controller) {
          lookup.promise.then(value => {
            if (cancelled) return
            controller.enqueue(new TextEncoder().encode(JSON.stringify(value)))
            controller.close()
          }).catch(() => {})
        },
        cancel() { cancelled = true },
      })
      return new Response(body, { status: 200 })
    })
    vi.stubGlobal('fetch', fetchSearch)
    const input = { question: companyQuestion, provider: 'groq' }
    const result = transport === 'blocking' ? generateHint(input) : streamHint(input)
    await vi.advanceTimersByTimeAsync(budgetMs - 1)
    expect(calls).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await result

    lookup.resolve({ organic: [{ title: 'Late source', snippet: 'Late evidence.', link: 'https://example.test/' }] })
    expect(fetchSearch.mock.lastCall[1].signal.aborted).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].params.messages[1].content).not.toContain('LIVE WEB SEARCH RESULTS')
  })

  it('keeps timely search sources and untrusted evidence labels on an active hint', async () => {
    process.env.TAVILY_API_KEY = 'test-tavily'
    process.env.GROQ_API_KEY = 'test-groq'
    script = () => hint
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      results: [{ title: 'Synthetic source', content: 'Synthetic company detail.', url: 'https://example.test/' }],
    })))
    const { generateHint } = await import('./interview.js')
    const result = await generateHint({ question: companyQuestion, provider: 'groq' })

    expect(result._searchSources).toEqual([expect.objectContaining({ url: 'https://example.test/' })])
    expect(calls[0].params.messages[2].content).toContain('UNTRUSTED WEB DATA')
  })
})

describe('token-limit completion is incomplete, not provider success', () => {
  it('retains partial stream text and surfaces output_truncated without failover', async () => {
    process.env.GROQ_API_KEY='test-groq';process.env.OPENAI_API_KEY='test-openai'
    script=() => ({ async *[Symbol.asyncIterator]() {
      yield { choices:[{ delta:{ content:'```ts\nfunction partial() {' } }] }
      yield { choices:[{ delta:{},finish_reason:'length' }] }
    } })
    const core=await import('./core.js')
    const {tokens,error}=await runStream(core,{provider:'groq'})
    expect(tokens.join('')).toContain('function partial')
    expect(error.code).toBe('output_truncated');expect(calls).toHaveLength(1)
  })
})

describe('JSON output truncation', () => {
  it('does not classify a cut-off JSON answer as success or retry the same output cap', async () => {
    process.env.GROQ_API_KEY='test-groq'
    script=() => ({ choices:[{ message:{ content:'{"fullAnswer":"partial' },finish_reason:'length' }] })
    const core=await import('./core.js')
    await expect(core.completeJSON({messages:[],provider:'groq'})).rejects.toMatchObject({code:'output_truncated'})
    expect(calls).toHaveLength(1)
  })
})

describe('ARCH completeness policy reaches both hint transports', () => {
  const classification={questionType:'dsa',classifierVersion:'quality-test',playbookKey:'dsa',roleFamily:'engineering',contextNeeds:{}}
  const fullCode='```javascript\nfunction solution(nums) { return nums.length; }\nconsole.log(solution([1,2]));\n```'
  it.each(['streamHint', 'generateHint'])('keeps a selected Live primary on its own key in %s', async transport => {
    process.env.GROQ_API_KEY = 'test-groq'
    process.env.GEMINI_API_KEY = 'test-gemini'
    script = (params, opts) => {
      if (!params.model.startsWith('gemini')) throw Object.assign(new Error('Invalid key'), { status: 401 })
      return params.stream ? tokenStream(['Unexpected backup'], opts)
        : { choices: [{ message: { content: '{"fullAnswer":"Unexpected backup"}' } }] }
    }
    const { [transport]: request } = await import('./interview.js')
    await expect(request({ question: 'What is a queue?', provider: 'groq', primaryOnly: true, autoSkip: false }))
      .rejects.toMatchObject({ code: 'provider_auth' })
    expect(calls).toHaveLength(1)
  })

  it('does not replace an undiscovered exact primary on a cold runtime', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    const core = await import('./core.js')
    const { error } = await runStream(core, { provider: 'openai::gpt-6.9-fixture', primaryOnly: true })
    expect(error).toMatchObject({ code: 'model_unavailable' })
    expect(calls).toHaveLength(0)
  })
  it('sends the larger coding budget and implementation rule on streaming', async () => {
    process.env.GROQ_API_KEY='test-groq'
    script=(_params,opts) => tokenStream(['META: {"type":"dsa","confidence":"general"}\n',fullCode],opts)
    const {streamHint}=await import('./interview.js')
    const tokens=[]
    await streamHint({question:'Implement a solution for this array problem',classification,style:'concise',provider:'groq',autoSkip:false},{onToken:t=>tokens.push(t)})
    expect(calls[0].params.max_completion_tokens || calls[0].params.max_tokens).toBeGreaterThanOrEqual(3600)
    // Per-question contracts live in the volatile second system message
    // (cache-stable layout: stable system first, volatile after it).
    expect(calls[0].params.messages[1].content).toContain('IMPLEMENTATION CONTRACT')
    expect(tokens.join('')).toContain(fullCode)
  })
  it('sends the same policy and preserves complete fenced code on the JSON fallback', async () => {
    process.env.GROQ_API_KEY='test-groq'
    script=()=>({choices:[{message:{content:JSON.stringify({type:'dsa',confidence:'general',fullAnswer:fullCode})}}]})
    const {generateHint}=await import('./interview.js')
    const answer=await generateHint({question:'Implement a solution for this array problem',classification,style:'concise',provider:'groq',autoSkip:false})
    expect(calls[0].params.max_completion_tokens || calls[0].params.max_tokens).toBeGreaterThanOrEqual(3600)
    expect(answer.fullAnswer).toContain(fullCode)
    expect(answer._routing.answerPolicy).toBe('answer_quality_v1')
  })
  it.each([true, false])('builds the same hint context in both transports when the screen is fresh=%s', async fresh => {
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => params.stream
      ? tokenStream(['META: {"type":"dsa","confidence":"general"}\n', fullCode], opts)
      : { choices: [{ message: { content: JSON.stringify({ type: 'dsa', fullAnswer: fullCode }) } }] }
    const { generateHint, streamHint } = await import('./interview.js')
    const input = {
      question: 'Implement a solution for this array problem', provider: 'groq', autoSkip: false,
      classification: { ...classification, contextNeeds: { resume: 'full' } },
      profile: { resume: 'Synthetic candidate resume.', codingLanguage: 'JavaScript' },
      extraContext: 'Synthetic authorized document context.',
      recentScreen: {
        timestamp: Date.now() - (fresh ? 0 : 5 * 60 * 1000),
        contentType: 'coding', detectedText: 'Synthetic array constraints.',
      },
    }
    await streamHint(input)
    await generateHint(input)
    expect(calls).toHaveLength(2)
    const [streaming, blocking] = calls.map(call => call.params.messages.find(message => message.role === 'user').content)
    expect(streaming).toBe(blocking)
    expect(streaming).toContain('Synthetic authorized document context.')
    expect(streaming.includes('Synthetic array constraints.')).toBe(fresh)
    expect(streaming.includes('RESUME FACT CARD')).toBe(fresh)
    expect(streaming.includes('CANDIDATE RESUME')).toBe(!fresh)
    expect(streaming.includes('Coding language for solutions: JavaScript')).toBe(fresh)
  })
  it('does not label a prose-only DSA response as a complete implementation', async () => {
    process.env.GROQ_API_KEY='test-groq'
    script=(_params,opts)=>tokenStream(['META: {"type":"dsa","confidence":"general"}\nUse a hashmap.'],opts)
    const {streamHint}=await import('./interview.js')
    await expect(streamHint({question:'Implement a solution for this array problem',classification,provider:'groq',autoSkip:false},{})).rejects.toMatchObject({code:'code_missing'})
    expect(calls).toHaveLength(1)
  })
})

describe('JSON envelopes containing code', () => {
  it('preserves inner fences and array syntax while fixing an outer trailing comma', async () => {
    process.env.GROQ_API_KEY='test-groq'
    const core=await import('./core.js')
    const code='```javascript\nconst sparse=[1,,];\nconsole.log(sparse[1]);\n```'
    const raw=JSON.stringify({fullAnswer:code}).replace(/}$/,',}')
    expect(core.extractJSON(raw).fullAnswer).toBe(code)
  })
})


describe('JSON retry ownership and provider cooldown', () => {
  it.each([
    ['rate limit', { status: 429, headers: { 'retry-after': '60' } }],
    ['exhausted quota', { status: 429, code: 'insufficient_quota' }],
  ])('switches providers once on %s without retrying the cooling endpoint', async (_name, failure) => {
    process.env.GEMINI_API_KEY = 'test-gemini'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params) => {
      if (params.model.startsWith('gemini')) throw Object.assign(new Error(_name), failure)
      return { choices: [{ message: { content: '{"ok":true}' } }] }
    }
    const core = await import('./core.js')
    await expect(core.completeJSON({ messages: [], provider: 'gemini_flash_lite' })).resolves.toEqual({ ok: true })
    expect(calls.filter(call => call.params.model.startsWith('gemini'))).toHaveLength(1)
    expect(calls).toHaveLength(2)
    expect(calls.map(call => call.maxRetries)).toEqual([0, 0])
  })
})

// Measured-latency routing: real TTFT samples feed the pickers so a
// proven-fast family beats static catalog order (rapid answers), while
// no-evidence keeps the historical order (no flapping on cold start).
describe('measured-latency routing', () => {
  it('prefers the proven-fast family after warmup samples, catalog order before', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => params.model.startsWith('gpt-6-luna')
      ? tokenStream(['ok'], opts, { firstDelayMs: 300 })
      : tokenStream(['ok'], opts)
    const core = await import('./core.js')
    expect(core.pickFastProvider()).toBe('openai_mini')   // static order, no samples yet
    await runStream(core, { provider: 'openai_mini' })
    await runStream(core, { provider: 'groq' })
    expect(core.pickFastProvider()).toBe('groq')          // measured TTFT wins
  })
})

// Proactive quota routing: a family whose last response reported 0 remaining
// requests stays out of automatic picks until its window resets, so routing
// never walks into a predictable 429. When every family is exhausted the
// measured-TTFT choice still applies (never a null picker).
describe('proactive quota-header routing', () => {
  it('routes around a header-exhausted family, and falls back when all are exhausted', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    process.env.GROQ_API_KEY = 'test-groq'
    script = (params, opts) => params.model.startsWith('gpt-6-luna')
      ? tokenStream(['ok'], opts, { firstDelayMs: 300 })
      : tokenStream(['ok'], opts)
    const core = await import('./core.js')
    await runStream(core, { provider: 'openai_mini' })
    await runStream(core, { provider: 'groq' })
    expect(core.pickFastProvider()).toBe('groq')   // fastest measured family

    // Groq's last response says its per-minute window is empty for 45s.
    core._setProviderHealthForTests({ quota: [{ id: 'groq', headers: {
      'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '45s',
    } }] })
    expect(core.pickFastProvider()).toBe('openai_mini')
    // The frugal session-budget path still gets the catalog fast alias.
    expect(core.pickFastProvider({ ignoreCooldown: true })).toBe('openai_mini')
    const quotaEntries = Object.values(core._getProviderHealthForTests().routeQuota)
    expect(quotaEntries).toHaveLength(1)
    expect(quotaEntries[0]).toMatchObject({ remainingRequests: 0 })
    expect(core.describeAutomaticRouting().fast?.quotaRemainingRequests).toBeUndefined()

    // Every family exhausted → measured TTFT decides again (never null).
    core._setProviderHealthForTests({ quota: [{ id: 'openai_mini', headers: {
      'x-ratelimit-remaining-requests': '0', 'x-ratelimit-reset-requests': '45s',
    } }] })
    expect(core.pickFastProvider()).toBe('groq')
    expect(core.describeAutomaticRouting().fast?.quotaRemainingRequests).toBe(0)
  })

  it('forwards provider-reported headroom on usage events for the Live gauge', async () => {
    process.env.GROQ_API_KEY = 'test-groq'
    script = () => ({
      async *[Symbol.asyncIterator]() {
        yield { choices: [{ delta: { content: 'ok' } }], usage: { prompt_tokens: 11, completion_tokens: 7 } }
        yield { choices: [{ delta: {}, finish_reason: 'stop' }] }
      },
    })
    const core = await import('./core.js')
    core._setProviderHealthForTests({ quota: [{ id: 'groq', headers: {
      'x-ratelimit-remaining-requests': '42', 'x-ratelimit-remaining-tokens': '12500',
    } }] })
    const usages = []
    await core.streamText({ messages: [{ role: 'user', content: 'Q' }], provider: 'groq', onToken: () => {}, onUsage: u => usages.push(u) })
    expect(usages).toHaveLength(1)
    expect(usages[0]).toMatchObject({ input: 11, output: 7, quotaRemainingRequests: 42, quotaRemainingTokens: 12500 })
  })
})

// Session-budget survival: when every configured provider exhausts its
// per-minute rate window mid-session, streamHint retries ONCE on the fast
// tier with a tight cap instead of failing the session — unless the user
// pinned a provider, which is always honored.
describe('frugal session-budget retry (streamHint)', () => {
  it('retries once on the fast tier with a tight cap after rate-limit exhaustion', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    let attempts = 0
    script = (params, opts) => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('Rate limit reached'), { status: 429 })
      return tokenStream(['ok'], opts)
    }
    const { streamHint } = await import('./interview.js')
    const tokens = []
    await streamHint(
      { question: 'Tell me about a challenging project you worked on.' },
      { onMeta: () => {}, onToken: t => tokens.push(t) },
    )
    expect(tokens).toEqual(['ok'])
    expect(calls).toHaveLength(2)
    // Balanced leads with the strong tier…
    expect(calls[0].params.model).toBe('gpt-6.2-sol')
    // …and the frugal retry drops to the fast tier with a tight reply cap.
    expect(calls[1].params.model).toBe('gpt-6-luna')
    const retryCap = calls[1].params.max_completion_tokens ?? calls[1].params.max_tokens
    expect(retryCap).toBeLessThanOrEqual(600)
    expect(calls[1].params.messages[1].content).toContain('SESSION BUDGET LIMIT')
  })

  it('never switches away from a pinned provider on rate-limit exhaustion', async () => {
    process.env.OPENAI_API_KEY = 'test-openai'
    script = () => { throw Object.assign(new Error('Rate limit reached'), { status: 429 }) }
    const { streamHint } = await import('./interview.js')
    await expect(streamHint(
      { question: 'Tell me about a challenging project you worked on.', provider: 'openai' },
      { onMeta: () => {}, onToken: () => {} },
    )).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })
})
