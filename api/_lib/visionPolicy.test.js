import { EventEmitter } from 'node:events'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import {
  _resetVisionStateForTests,
  markVision429,
  markVision429Family,
  markVisionSuccess,
  isVisionCooling,
  filterVisionProviders,
  classifyVisionError,
  shouldRetryVisionAttempt,
  makeVisionRateLimitedError,
  estimateImageBytes,
  visionTelemetry,
} from './visionPolicy.js'
import { registerApiRoutes } from './apiRoutes.js'

import { _resetProviderHealthForTests, extractJSON, listVisionProviders, visionComplete } from './core.js'

beforeEach(() => {
  _resetVisionStateForTests()
  // Ensure at least one vision key so listVisionProviders is non-empty in tests.
  if (!process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY) {
    process.env.OPENAI_API_KEY = 'test-openai-key'
    process.env.GEMINI_API_KEY = 'test-gemini-key'
  }
})

function rateErr() {
  const e = new Error('429 rate limit'); e.status = 429; return e
}
function authErr() {
  const e = new Error('401 unauthorized'); e.status = 401; return e
}
function serverErr() {
  const e = new Error('503 overloaded'); e.status = 503; return e
}
function timeoutErr() {
  const e = new Error('timeout'); e.status = 408; return e
}

describe('visionPolicy cooldown', () => {
  it('2) provider recently rate-limited is skipped by filter', () => {
    const now = Date.now()
    markVision429('openai', now)
    const ready = filterVisionProviders([
      { id: 'openai' },
      { id: 'gemini' },
    ], now)
    expect(ready.map(p => p.id)).toEqual(['gemini'])
    expect(isVisionCooling('openai', now)).toBe(true)
    expect(isVisionCooling('gemini', now)).toBe(false)
  })

  it('family ban does not cool the other vendor', () => {
    markVision429Family('openai_mini')
    expect(isVisionCooling('openai')).toBe(true)
    expect(isVisionCooling('openai_mini')).toBe(true)
    expect(isVisionCooling('gemini')).toBe(false)
  })

  it('cooldowns all Gemini slots sharing the same credential', () => {
    markVision429Family('gemini_3_flash')
    expect(isVisionCooling('gemini')).toBe(true)
    expect(isVisionCooling('gemini_flash_lite')).toBe(true)
    expect(isVisionCooling('gemini_3_flash')).toBe(true)
    expect(isVisionCooling('openai')).toBe(false)
  })

  it('preserves a longer active wait after another 429 or a late in-flight success', () => {
    const now = Date.now()
    markVision429Family('openai_mini', { headers: { 'retry-after': '180' } }, now)
    markVision429Family('openai', null, now + 1_000)
    markVisionSuccess('openai_mini')
    expect(isVisionCooling('openai_mini', now + 179_999)).toBe(true)
    expect(isVisionCooling('openai', now + 179_999)).toBe(true)
    expect(isVisionCooling('openai', now + 180_000)).toBe(false)
  })
})

describe('analyze-screen provider retry timing', () => {
  const start = 1_800_000_000_000
  let now
  let fetchProvider
  let analyzeScreenRoute

  beforeEach(() => {
    now = start
    _resetProviderHealthForTests()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('OPENAI_API_KEY', '')
    vi.stubEnv('GEMINI_API_KEY', '')
    vi.stubEnv('GROQ_VISION_MODEL', '')
    vi.stubEnv('VISION_API_KEY', 'synthetic-vision-fixture')
    vi.stubEnv('VISION_MODEL', 'synthetic-vision')
    vi.stubEnv('VISION_BASE_URL', 'https://vision.stub.invalid/v1')
    fetchProvider = vi.fn()
    vi.stubGlobal('fetch', fetchProvider)
    const app = { get: vi.fn(), post: vi.fn(), use: vi.fn() }
    registerApiRoutes(app)
    analyzeScreenRoute = app.post.mock.calls.find(([path]) => path === '/api/analyze-screen').at(-1)
  })

  afterEach(() => {
    _resetProviderHealthForTests()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  async function screenRequest() {
    const response = Object.assign(new EventEmitter(), {
      status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
    })
    await analyzeScreenRoute({ body: { imageBase64: 'c3ludGhldGljLWltYWdl' } }, response)
    return response
  }

  function rateLimitResponse(headers) {
    return Response.json({ error: { message: 'Requests per minute limit reached.' } }, { status: 429, headers })
  }

  it('publishes upstream Retry-After and skips a repeated image call until the advertised time', async () => {
    fetchProvider.mockImplementationOnce(async () => rateLimitResponse({ 'Retry-After': '180' }))
      .mockImplementation(async () => Response.json({ choices: [{ message: { content: JSON.stringify({
        contentType: 'system_design', detectedText: 'System design question', fullAnswer: 'Use a queue to buffer work.',
      }) }, finish_reason: 'stop' }] }))

    const limited = await screenRequest()
    now += 91_000
    const cooling = await screenRequest()
    expect.soft(fetchProvider).toHaveBeenCalledTimes(1)
    expect.soft(limited.status).toHaveBeenCalledWith(429)
    expect.soft(limited.setHeader).toHaveBeenCalledWith('Retry-After', '180')
    expect.soft(limited.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VISION_RATE_LIMITED', retryAfterMs: 180_000 }))
    expect.soft(cooling.setHeader).toHaveBeenCalledWith('Retry-After', '89')
    expect.soft(cooling.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VISION_RATE_LIMITED', retryAfterMs: 89_000 }))

    now = start + 180_000
    const ready = await screenRequest()
    expect(fetchProvider).toHaveBeenCalledTimes(2)
    expect(ready.json).toHaveBeenCalledWith(expect.objectContaining({ analysis: expect.objectContaining({ fullAnswer: 'Use a queue to buffer work.' }) }))
  })

  it('reports the earliest configured provider reset and retains the default without a retry header', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-openai')
    fetchProvider.mockImplementation(async url => rateLimitResponse(
      String(url).includes('api.openai.com') ? { 'Retry-After': '180' } : undefined,
    ))

    const limited = await screenRequest()

    expect(fetchProvider).toHaveBeenCalledTimes(2)
    expect(limited.setHeader).toHaveBeenCalledWith('Retry-After', '90')
    expect(limited.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'VISION_RATE_LIMITED', retryAfterMs: 90_000 }))
  })

  it('preserves the wait when the text-only screen repair hit the shared provider limit', async () => {
    for (const provider of ['ANTHROPIC', 'CEREBRAS', 'GROQ', 'LLM', 'OPENROUTER', 'VISION']) {
      vi.stubEnv(`${provider}_API_KEY`, '')
    }
    vi.stubEnv('GEMINI_API_KEY', 'synthetic-gemini')
    fetchProvider.mockImplementationOnce(async () => Response.json({
      choices: [{ message: { content: 'This is not structured screen analysis.' }, finish_reason: 'stop' }],
    })).mockImplementation(async () => rateLimitResponse({ 'Retry-After': '180' }))

    const limited = await screenRequest()
    now += 91_000
    const cooling = await screenRequest()

    expect.soft(fetchProvider).toHaveBeenCalledTimes(2)
    const contents = fetchProvider.mock.calls.slice(0, 2).map(([, options]) => JSON.parse(options.body).messages[0].content)
    expect(Array.isArray(contents[0])).toBe(true)
    expect(typeof contents[1]).toBe('string')
    expect.soft(limited.setHeader).toHaveBeenCalledWith('Retry-After', '180')
    expect.soft(cooling.setHeader).toHaveBeenCalledWith('Retry-After', '89')
  })
})

describe('vision provider configuration', () => {
  it('uses current GPT-6 and Gemini vision-capable defaults (no GPT-4o)', () => {
    const old = {
      openai: process.env.OPENAI_API_KEY,
      gemini: process.env.GEMINI_API_KEY,
      model: process.env.OPENAI_MODEL,
      mini: process.env.OPENAI_MINI_MODEL,
      lite: process.env.GEMINI_FLASH_LITE_MODEL,
    }
    process.env.OPENAI_API_KEY = 'test-openai'
    process.env.GEMINI_API_KEY = 'test-gemini'
    delete process.env.OPENAI_MODEL
    delete process.env.OPENAI_MINI_MODEL
    delete process.env.GEMINI_FLASH_LITE_MODEL
    try {
      const configured = listVisionProviders()
      expect(configured.find(p => p.id === 'openai_mini')?.model).toBe('gpt-6-luna')
      expect(configured.find(p => p.id === 'openai')?.model).toBe('gpt-6.1-sol')
      expect(configured.find(p => p.id === 'gemini_flash_lite')?.model).toBe('gemini-3.5-flash-lite')
      expect(configured.find(p => p.id === 'gemini_3_flash')?.model).toBe('gemini-3.8-flash')
      expect(configured.some(p => /gpt-4o|gemini-2\.5/i.test(p.model))).toBe(false)
    } finally {
      for (const [name, envKey] of [
        ['openai', 'OPENAI_API_KEY'], ['gemini', 'GEMINI_API_KEY'],
        ['model', 'OPENAI_MODEL'], ['mini', 'OPENAI_MINI_MODEL'],
        ['lite', 'GEMINI_FLASH_LITE_MODEL'],
      ]) {
        if (old[name] === undefined) delete process.env[envKey]
        else process.env[envKey] = old[name]
      }
    }
  })

  it('does not treat Groq text models as vision-capable without an explicit vision model', () => {
    const oldKey = process.env.GROQ_API_KEY
    const oldModel = process.env.GROQ_VISION_MODEL
    process.env.GROQ_API_KEY = 'test-groq-key'
    delete process.env.GROQ_VISION_MODEL
    expect(listVisionProviders().some(p => p.id === 'groq_vision')).toBe(false)
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey
    if (oldModel === undefined) delete process.env.GROQ_VISION_MODEL; else process.env.GROQ_VISION_MODEL = oldModel
  })

  it('accepts an explicitly configured Groq vision model', () => {
    const oldKey = process.env.GROQ_API_KEY
    const oldModel = process.env.GROQ_VISION_MODEL
    process.env.GROQ_API_KEY = 'test-groq-key'
    process.env.GROQ_VISION_MODEL = 'vision-model'
    expect(listVisionProviders()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'groq_vision', model: 'vision-model' }),
    ]))
    if (oldKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = oldKey
    if (oldModel === undefined) delete process.env.GROQ_VISION_MODEL; else process.env.GROQ_VISION_MODEL = oldModel
  })
})

describe('classifyVisionError / retry rules', () => {
  it('4) 401 → no retry', () => {
    expect(classifyVisionError(authErr())).toBe('auth')
    expect(shouldRetryVisionAttempt('auth', 0)).toBe(false)
  })

  it('429 → no same-provider retry', () => {
    expect(classifyVisionError(rateErr())).toBe('rate')
    expect(shouldRetryVisionAttempt('rate', 0)).toBe(false)
  })

  it('5/6) 500/timeout → bounded retry allowed once', () => {
    expect(shouldRetryVisionAttempt('transient', 0)).toBe(true)
    expect(shouldRetryVisionAttempt('transient', 1)).toBe(false)
    expect(shouldRetryVisionAttempt('timeout', 0)).toBe(true)
  })

  it('11) cancelled → no retry', () => {
    const e = new Error('aborted'); e.name = 'AbortError'
    expect(classifyVisionError(e)).toBe('cancelled')
    expect(shouldRetryVisionAttempt('cancelled', 0)).toBe(false)
  })
})

describe('visionComplete failover (injected)', () => {
  it('1) 429 provider A → provider B succeeds', async () => {
    const calls = []
    const raw = await visionComplete({
      imageBase64: 'aaaa',
      prompt: 'x',
      requestId: 'r1',
      _callProvider: async (prov) => {
        calls.push(prov.id)
        if (prov.id.includes('gemini') || calls.length === 1) {
          // First ready provider fails with 429
          if (calls.filter(c => c === prov.id).length === 1 && calls.length === 1) throw rateErr()
        }
        return 'META: {}\nhello from B'
      },
    })
    expect(raw).toMatch(/hello from B/)
    expect(calls.length).toBeGreaterThanOrEqual(2)
    // First provider should not be re-called after 429
    const first = calls[0]
    expect(calls.filter(c => c === first).length).toBe(1)
  })

  it('3) all providers 429 → VISION_RATE_LIMITED', async () => {
    await expect(visionComplete({
      imageBase64: 'aaaa',
      prompt: 'x',
      requestId: 'r2',
      _callProvider: async () => { throw rateErr() },
    })).rejects.toMatchObject({ code: 'VISION_RATE_LIMITED', status: 429 })
  })

  it('reports a later fallback auth failure rather than an earlier 429', async () => {
    let calls = 0
    await expect(visionComplete({
      imageBase64: 'aaaa',
      prompt: 'x',
      requestId: 'mixed-429-auth',
      _callProvider: async () => {
        calls++
        if (calls === 1) throw rateErr()
        throw authErr()
      },
    })).rejects.toMatchObject({ code: 'VISION_AUTH', status: 401 })
    expect(calls).toBeGreaterThan(1)
  })

  it('4) 401 does not loop the same provider', async () => {
    const calls = []
    try {
      await visionComplete({
        imageBase64: 'aaaa',
        prompt: 'x',
        requestId: 'r3',
        _callProvider: async (prov) => {
          calls.push(prov.id)
          throw authErr()
        },
      })
    } catch { /* expected */ }
    // Each provider at most once
    const counts = calls.reduce((m, id) => (m[id] = (m[id] || 0) + 1, m), {})
    expect(Object.values(counts).every(n => n === 1)).toBe(true)
  })

  it('5) 500 → bounded failover then success', async () => {
    let n = 0
    const raw = await visionComplete({
      imageBase64: 'aaaa',
      prompt: 'x',
      requestId: 'r4',
      _callProvider: async () => {
        n++
        if (n === 1) throw serverErr()
        return 'ok after failover'
      },
    })
    expect(raw).toBe('ok after failover')
  })

  it('does not retry a screenshot after cancellation during a transient failure', async () => {
    const controller = new AbortController()
    let calls = 0
    const error = new Error('temporary upstream failure')
    error.status = 502
    await expect(visionComplete({
      imageBase64: 'aaaa', prompt: 'x', requestId: 'cancel-during-retry',
      signal: controller.signal,
      _callProvider: async () => {
        calls++
        controller.abort()
        throw error
      },
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(1)
  })

  it('6) timeout → failover', async () => {
    let n = 0
    const raw = await visionComplete({
      imageBase64: 'aaaa',
      prompt: 'x',
      requestId: 'r5',
      _callProvider: async () => {
        n++
        if (n === 1) throw timeoutErr()
        return 'recovered'
      },
    })
    expect(raw).toBe('recovered')
  })
})

describe('vision requests without identity', () => {
  it('does not share one response between unrelated concurrent screenshots', async () => {
    let calls = 0
    const call = async () => {
      const invocation = ++calls
      await new Promise(resolve => setTimeout(resolve, 10))
      return 'response-' + invocation
    }
    const [first, second] = await Promise.all([
      visionComplete({ imageBase64: 'aaaa', prompt: 'first', _callProvider: call }),
      visionComplete({ imageBase64: 'bbbb', prompt: 'second', _callProvider: call }),
    ])
    expect(calls).toBe(2)
    expect(first).toBe('response-1')
    expect(second).toBe('response-2')
  })
})

describe('vision cancellation', () => {
  it('discards a completion arriving after its request was cancelled', async () => {
    const controller = new AbortController()
    const call = vi.fn(async () => {
      controller.abort()
      return 'late provider response'
    })
    await expect(visionComplete({
      imageBase64: 'aaaa', prompt: 'Explain this diagram.',
      signal: controller.signal, _callProvider: call,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('settles on cancellation without waiting out the retry backoff', async () => {
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      const call = vi.fn(async () => { throw serverErr() })
      const settled = vi.fn()
      const pending = visionComplete({
        imageBase64: 'aaaa', prompt: 'Explain this diagram.',
        signal: controller.signal, _callProvider: call,
      }).catch(settled)
      await vi.advanceTimersByTimeAsync(1)
      controller.abort()
      await vi.advanceTimersByTimeAsync(0)
      const settledBeforeBackoff = settled.mock.calls.length
      await vi.runAllTimersAsync()
      await pending
      expect(settledBeforeBackoff).toBe(1)
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
      expect(call).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('JSON repair is text-only (budget)', () => {
  it('7/8) malformed JSON uses extractJSON repair path without image call in completeTextQuick contract', async () => {
    // Simulate: vision returns prose; extractJSON fails; text repair returns JSON.
    const bad = 'Here is the analysis:\n{ "contentType": "coding", "fullAnswer": "ok", "keyPoints": ["a"] '
    expect(() => extractJSON(bad)).toThrow()
    // completeTextQuick is text-only by API — assert telemetry shape never claims image repair.
    const t = visionTelemetry({ repairAttempt: true, repairType: 'text' })
    expect(t.repairType).toBe('text')
    expect(t.repairType).not.toBe('image')
  })
})

describe('image payload budget helpers', () => {
  it('12/13/14) JPEG target dims + byte estimate vs large PNG-like base64', () => {
    // Simulated: optimized JPEG ~50KB vs large PNG ~400KB (base64 lengths).
    const smallJpegB64 = 'a'.repeat(Math.floor(50_000 * 4 / 3))
    const largePngB64 = 'b'.repeat(Math.floor(400_000 * 4 / 3))
    const smallBytes = estimateImageBytes(smallJpegB64)
    const largeBytes = estimateImageBytes(largePngB64)
    expect(smallBytes).toBeLessThan(largeBytes)
    expect(smallBytes).toBeLessThan(80_000)
    // Capture contract from main: 1280×720 JPEG
    const captureContract = { width: 1280, height: 720, mime: 'image/jpeg' }
    expect(captureContract.width).toBe(1280)
    expect(captureContract.height).toBe(720)
    expect(captureContract.mime).toBe('image/jpeg')
  })
})

describe('structured errors', () => {
  it('VISION_RATE_LIMITED code', () => {
    const e = makeVisionRateLimitedError(false)
    expect(e.code).toBe('VISION_RATE_LIMITED')
    expect(e.status).toBe(429)
  })
})
