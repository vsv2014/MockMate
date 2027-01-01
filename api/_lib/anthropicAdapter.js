import Anthropic from '@anthropic-ai/sdk'

// Native Anthropic transport behind the narrow OpenAI-client shape that
// api/_lib/core.js consumes (chat.completions.create returning
// choices[{message.content, finish_reason}] + OpenAI-shaped usage, and
// delta chunks for streaming). Claude routes previously rode Anthropic's
// OpenAI-compatible endpoint through the OpenAI SDK; this adapter talks to
// the Messages API directly with the official SDK so prompt caching and
// native parameters are available, while core.js routing, fallback,
// thinking-scrub retry, and metering stay unchanged.
//
// Translation policy (core.js owns provider selection):
//  - system/developer messages become top-level `system` blocks in order;
//    only the FIRST carries the ephemeral cache breakpoint (callers put
//    the stable prompt first and volatile per-request text after it).
//  - The last block of the last message also gets a cache breakpoint, so a
//    multi-turn prefix is read back instead of re-billed each turn.
//  - max_completion_tokens/max_tokens become max_tokens (required).
//  - `thinking` passes through verbatim; core retries without it on a 400.
//  - temperature is dropped while thinking is enabled (Anthropic requires
//    temperature 1 in that mode; omitting it yields the same default).
//  - image_url parts become image blocks: data URLs decode to base64
//    sources, http(s) URLs use url sources.
//  - response_format/stream_options/reasoning_effort are OpenAI-surface
//    options core never sends to Claude routes; they are dropped here.

const CACHE_CONTROL = { type: 'ephemeral' }

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 })
}

const DATA_URL_RE = /^data:([^;,]*)?(;base64)?,([\s\S]*)$/

function imageBlock(url) {
  if (typeof url !== 'string' || !url) throw badRequest('Anthropic adapter received an empty image URL')
  if (url.startsWith('data:')) {
    const match = DATA_URL_RE.exec(url)
    if (!match) throw badRequest('Anthropic adapter could not parse a data URL image')
    const [, mediaType, base64Mark, payload] = match
    const data = base64Mark
      ? payload
      : Buffer.from(decodeURIComponent(payload), 'utf8').toString('base64')
    return {
      type: 'image',
      source: { type: 'base64', media_type: mediaType || 'application/octet-stream', data },
    }
  }
  if (/^https?:\/\//i.test(url)) return { type: 'image', source: { type: 'url', url } }
  throw badRequest('Anthropic adapter does not support this image URL scheme')
}

function chunkText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(part => part && (part.type === 'text' || part.type === 'input_text') && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
}

function translateContent(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const blocks = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    if (part.type === 'text' || part.type === 'input_text') {
      if (typeof part.text === 'string' && part.text) blocks.push({ type: 'text', text: part.text })
    } else if (part.type === 'image_url') {
      blocks.push(imageBlock(part.image_url?.url))
    } else if (part.type === 'image') {
      blocks.push(part) // already Anthropic-shaped (defensive; core never sends this)
    } else if (typeof part.text === 'string' && part.text) {
      blocks.push({ type: 'text', text: part.text })
    }
    // Unknown non-text parts are dropped: core's chat paths send text and
    // image_url parts only, and silently forwarding unknown shapes to the
    // Messages API would fail the whole request anyway.
  }
  return blocks
}

export function toAnthropicParams(params = {}) {
  const systemTexts = []
  const messages = []
  for (const message of params.messages || []) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'system' || message.role === 'developer') {
      const text = chunkText(message.content)
      if (text) systemTexts.push(text)
      continue
    }
    const blocks = translateContent(message.content)
    // An empty assistant turn (e.g. a content-less placeholder) has no
    // Messages API representation; skipping it preserves the conversation
    // instead of failing validation on an empty text block.
    if (!blocks.length) continue
    messages.push({ role: message.role === 'assistant' ? 'assistant' : 'user', content: blocks })
  }
  if (!messages.length) throw badRequest('Anthropic request requires at least one user or assistant message')

  const body = {
    model: params.model,
    max_tokens: params.max_tokens ?? params.max_completion_tokens ?? 1024,
    messages,
  }
  // Callers send the stable system prompt first and per-request volatile
  // system text after it (see interview.js cache-stable layout). Cache the
  // stable block only: volatile text inside a cached block would rewrite
  // the cache every turn and forfeit reuse of the stable prefix.
  if (systemTexts.length) {
    body.system = systemTexts.map((text, index) => (index === 0
      ? { type: 'text', text, cache_control: { ...CACHE_CONTROL } }
      : { type: 'text', text }))
  }
  const lastMessage = messages[messages.length - 1]
  const lastBlock = lastMessage.content[lastMessage.content.length - 1]
  if (lastBlock && (lastBlock.type === 'text' || lastBlock.type === 'image') && !lastBlock.cache_control)
    lastBlock.cache_control = { ...CACHE_CONTROL }

  if (params.thinking && typeof params.thinking === 'object') body.thinking = params.thinking
  const thinkingEnabled = body.thinking && body.thinking.type !== 'disabled'
  if (!thinkingEnabled && Number.isFinite(params.temperature)) body.temperature = params.temperature
  if (Number.isFinite(params.top_p)) body.top_p = params.top_p
  if (params.stop !== undefined) body.stop_sequences = Array.isArray(params.stop) ? params.stop : [params.stop]
  return body
}

function intToken(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

// OpenAI-shaped usage: prompt_tokens includes cached + cache-write tokens,
// mirroring how core.js meters (and observers record) every other provider.
export function mapAnthropicUsage(usage = {}) {
  const input = intToken(usage?.input_tokens)
  const cacheRead = intToken(usage?.cache_read_input_tokens)
  const cacheWrite = intToken(usage?.cache_creation_input_tokens)
  const output = intToken(usage?.output_tokens)
  const prompt = input + cacheRead + cacheWrite
  return {
    prompt_tokens: prompt,
    completion_tokens: output,
    total_tokens: prompt + output,
    prompt_tokens_details: {
      cached_tokens: cacheRead,
      cache_write_tokens: cacheWrite,
    },
  }
}

export function mapAnthropicStopReason(stopReason) {
  switch (stopReason) {
    case 'max_tokens': return 'length'
    case 'refusal': return 'content_filter'
    default: return 'stop' // end_turn, stop_sequence, pause_turn, null
  }
}

function mapCompletion(response = {}) {
  const text = (Array.isArray(response.content) ? response.content : [])
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('')
  return {
    model: response.model,
    choices: [{
      message: { role: 'assistant', content: text },
      finish_reason: mapAnthropicStopReason(response.stop_reason),
    }],
    usage: mapAnthropicUsage(response.usage),
  }
}

async function* streamChunks(stream) {
  let startUsage = null
  let model = null
  for await (const event of stream) {
    if (!event || typeof event !== 'object') continue
    if (event.type === 'message_start') {
      startUsage = event.message?.usage || null
      model = event.message?.model || null
    } else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
      yield { model, choices: [{ delta: { content: event.delta.text }, finish_reason: null }] }
    } else if (event.type === 'message_delta') {
      // Anthropic reports cumulative output_tokens at message_delta and
      // input/cache counts at message_start; merging reproduces the final
      // usage core.js meters for OpenAI-shaped streams.
      const merged = { ...(startUsage || {}), ...(event.usage || {}) }
      yield {
        model,
        choices: [{ delta: {}, finish_reason: mapAnthropicStopReason(event.delta?.stop_reason) }],
        usage: mapAnthropicUsage(merged),
      }
    }
    // thinking/signature deltas and block lifecycle events never become
    // answer text (parity with the compat path, which also hid them here).
  }
}

export function createAnthropicCompatClient({ apiKey, fetch: fetchImpl, clientFactory } = {}) {
  const client = clientFactory
    ? clientFactory()
    : new Anthropic({
      apiKey,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
      maxRetries: 0, // core.js owns retry/failover policy; never double-retry
    })

  async function create(params, options = {}) {
    const body = toAnthropicParams(params)
    const requestOptions = {}
    if (options?.signal) requestOptions.signal = options.signal
    if (Number.isFinite(options?.timeout)) requestOptions.timeout = options.timeout
    if (Number.isInteger(options?.maxRetries)) requestOptions.maxRetries = options.maxRetries
    if (params?.stream) {
      const stream = await client.messages.create({ ...body, stream: true }, requestOptions)
      return streamChunks(stream)
    }
    return mapCompletion(await client.messages.create(body, requestOptions))
  }

  return { chat: { completions: { create } } }
}
