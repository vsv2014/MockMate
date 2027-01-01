import { describe, expect, it, vi } from 'vitest'
import {
  createAnthropicCompatClient, toAnthropicParams, mapAnthropicUsage, mapAnthropicStopReason,
} from './anthropicAdapter.js'

function fakeSdk({ completion, stream } = {}) {
  const calls = []
  const client = {
    messages: {
      create: vi.fn(async (body, options) => {
        calls.push({ body, options })
        if (body.stream) {
          return (async function* () { for (const event of stream || []) yield event })()
        }
        if (completion instanceof Error) throw completion
        return completion
      }),
    },
  }
  return { client, calls }
}

function compatWith(sdk) {
  return createAnthropicCompatClient({ clientFactory: () => sdk.client })
}

const textCompletion = (overrides = {}) => ({
  model: 'claude-sonnet-5-5',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: 'Hello' }],
  usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 },
  ...overrides,
})

describe('Anthropic adapter request translation', () => {
  it('extracts system messages and sets cache breakpoints on system and the last block', () => {
    const body = toAnthropicParams({
      model: 'claude-sonnet-5-5',
      max_completion_tokens: 2400,
      messages: [
        { role: 'system', content: 'You are a coach.' },
        { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'First answer' },
        { role: 'user', content: 'Second question' },
      ],
    })
    expect(body.model).toBe('claude-sonnet-5-5')
    expect(body.max_tokens).toBe(2400)
    expect(body.system).toEqual([
      { type: 'text', text: 'You are a coach.', cache_control: { type: 'ephemeral' } },
    ])
    expect(body.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
    const lastBlock = body.messages.at(-1).content.at(-1)
    expect(lastBlock).toMatchObject({ type: 'text', text: 'Second question', cache_control: { type: 'ephemeral' } })
    // Only the final block is a breakpoint; earlier blocks stay untouched.
    expect(body.messages[0].content[0].cache_control).toBeUndefined()
  })

  it('caches only the first (stable) system block; volatile system blocks stay uncached', () => {
    const body = toAnthropicParams({
      model: 'claude-sonnet-5-5', max_tokens: 800,
      messages: [
        { role: 'system', content: 'Stable playbook + style instructions.' },
        { role: 'system', content: 'Per-question classification: technical.' },
        { role: 'user', content: 'Q' },
      ],
    })
    expect(body.system).toEqual([
      { type: 'text', text: 'Stable playbook + style instructions.', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'Per-question classification: technical.' },
    ])
    // Total breakpoints: stable system + last message block = 2 (limit 4).
    const breakpoints = [...body.system, ...body.messages.flatMap(m => m.content)]
      .filter(block => block.cache_control).length
    expect(breakpoints).toBe(2)
  })

  it('passes thinking through verbatim and drops temperature while thinking is enabled', () => {
    const withThinking = toAnthropicParams({
      model: 'claude-sonnet-5-5', max_tokens: 1600, temperature: 0.4,
      thinking: { type: 'between_tools' },
      messages: [{ role: 'user', content: 'Q' }],
    })
    expect(withThinking.thinking).toEqual({ type: 'between_tools' })
    expect(withThinking.temperature).toBeUndefined()

    const thinkingOff = toAnthropicParams({
      model: 'claude-haiku-5-5', max_tokens: 1600, temperature: 0.4,
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: 'Q' }],
    })
    expect(thinkingOff.thinking).toEqual({ type: 'disabled' })
    expect(thinkingOff.temperature).toBe(0.4)
  })

  it('translates image_url data URLs to base64 blocks and http(s) URLs to url sources', () => {
    const body = toAnthropicParams({
      model: 'claude-sonnet-5-5', max_tokens: 800,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'high' } },
        { type: 'text', text: 'What is on screen?' },
      ] }],
    })
    expect(body.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
    })
    expect(body.messages[0].content[1]).toMatchObject({ type: 'text', text: 'What is on screen?' })

    const remote = toAnthropicParams({
      model: 'claude-sonnet-5-5', max_tokens: 800,
      messages: [{ role: 'user', content: [
        { type: 'image_url', image_url: { url: 'https://cdn.example.com/shot.png' } },
      ] }],
    })
    expect(remote.messages[0].content[0]).toMatchObject({
      type: 'image',
      source: { type: 'url', url: 'https://cdn.example.com/shot.png' },
    })
  })

  it('drops OpenAI-only surface options and maps stop sequences', () => {
    const body = toAnthropicParams({
      model: 'm', max_tokens: 10, response_format: { type: 'json_object' },
      stream_options: { include_usage: true }, reasoning_effort: 'low', stop: 'END',
      messages: [{ role: 'user', content: 'Q' }],
    })
    expect(body.response_format).toBeUndefined()
    expect(body.stream_options).toBeUndefined()
    expect(body.reasoning_effort).toBeUndefined()
    expect(body.stop_sequences).toEqual(['END'])
  })

  it('skips content-less assistant placeholders and rejects an all-system conversation', () => {
    const body = toAnthropicParams({
      model: 'm', max_tokens: 10,
      messages: [
        { role: 'user', content: 'Q' },
        { role: 'assistant', content: null },
        { role: 'user', content: 'Q2' },
      ],
    })
    expect(body.messages.map(m => m.role)).toEqual(['user', 'user'])
    expect(() => toAnthropicParams({
      model: 'm', messages: [{ role: 'system', content: 'only system' }],
    })).toThrow(/at least one/)
  })
})

describe('Anthropic adapter responses', () => {
  it('maps a blocking completion to choices + OpenAI-shaped usage with cache tokens', async () => {
    const sdk = fakeSdk({ completion: textCompletion() })
    const llm = compatWith(sdk)
    const response = await llm.chat.completions.create({
      model: 'claude-sonnet-5-5', max_tokens: 100,
      messages: [{ role: 'user', content: 'Q' }],
    }, {})
    expect(response.choices[0].message.content).toBe('Hello')
    expect(response.choices[0].finish_reason).toBe('stop')
    expect(response.model).toBe('claude-sonnet-5-5')
    expect(response.usage).toEqual({
      prompt_tokens: 18, completion_tokens: 3, total_tokens: 21,
      prompt_tokens_details: { cached_tokens: 4, cache_write_tokens: 2 },
    })
  })

  it('joins text blocks, ignores thinking blocks, and maps stop reasons', async () => {
    expect(mapAnthropicStopReason('end_turn')).toBe('stop')
    expect(mapAnthropicStopReason('max_tokens')).toBe('length')
    expect(mapAnthropicStopReason('refusal')).toBe('content_filter')
    expect(mapAnthropicStopReason(null)).toBe('stop')

    const sdk = fakeSdk({
      completion: textCompletion({
        content: [
          { type: 'thinking', thinking: 'secret reasoning' },
          { type: 'text', text: 'Part one ' },
          { type: 'text', text: 'part two' },
        ],
      }),
    })
    const llm = compatWith(sdk)
    const response = await llm.chat.completions.create({
      model: 'm', max_tokens: 10, messages: [{ role: 'user', content: 'Q' }],
    }, {})
    expect(response.choices[0].message.content).toBe('Part one part two')
  })

  it('maps streaming events to delta chunks with a final usage + finish chunk', async () => {
    const sdk = fakeSdk({
      stream: [
        { type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 20, cache_read_input_tokens: 6, cache_creation_input_tokens: 0, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hidden' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hel' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'lo' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
        { type: 'message_stop' },
      ],
    })
    const llm = compatWith(sdk)
    const stream = await llm.chat.completions.create({
      model: 'claude-sonnet-5-5', max_tokens: 100, stream: true,
      messages: [{ role: 'user', content: 'Q' }],
    }, {})
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    expect(chunks.map(c => c.choices[0]?.delta?.content || '')).toEqual(['Hel', 'lo', ''])
    expect(chunks.at(-1).choices[0].finish_reason).toBe('stop')
    expect(chunks.at(-1).usage).toEqual({
      prompt_tokens: 26, completion_tokens: 7, total_tokens: 33,
      prompt_tokens_details: { cached_tokens: 6, cache_write_tokens: 0 },
    })
    expect(chunks[0].model).toBe('claude-sonnet-5-5')
  })

  it('passes signal, timeout and maxRetries through to the SDK request options', async () => {
    const sdk = fakeSdk({ completion: textCompletion() })
    const llm = compatWith(sdk)
    const signal = new AbortController().signal
    await llm.chat.completions.create({
      model: 'm', max_tokens: 10, messages: [{ role: 'user', content: 'Q' }],
    }, { signal, timeout: 15000, maxRetries: 0 })
    expect(sdk.calls[0].options.signal).toBe(signal)
    expect(sdk.calls[0].options.timeout).toBe(15000)
    expect(sdk.calls[0].options.maxRetries).toBe(0)
    expect(sdk.calls[0].body.stream).toBeUndefined()
  })

  it('propagates SDK errors untouched so core.js classification still applies', async () => {
    const failure = Object.assign(new Error('thinking type is not supported'), { status: 400 })
    const sdk = fakeSdk({ completion: failure })
    const llm = compatWith(sdk)
    await expect(llm.chat.completions.create({
      model: 'm', max_tokens: 10, messages: [{ role: 'user', content: 'Q' }],
    }, {})).rejects.toBe(failure)
  })

  it('normalizes missing usage fields to zero instead of NaN', () => {
    expect(mapAnthropicUsage({ input_tokens: 5, output_tokens: 2 })).toEqual({
      prompt_tokens: 5, completion_tokens: 2, total_tokens: 7,
      prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    })
    expect(mapAnthropicUsage(undefined).total_tokens).toBe(0)
  })
})
