import { afterEach, describe, it, expect, vi } from 'vitest'
import { runBenchmark, measure, summarize, validateRun } from './benchmark.mjs'
const options = { provider: 'groq', model: 'openai/gpt-oss-120b', task: 'text', repeats: 1 }
const env = { MOCKMATE_RUN_MODEL_BENCHMARK: '1', GROQ_API_KEY: 'fixture-key' }
const chunks = async function* (values) { for (const value of values) yield value }
const text = (content, finish_reason = null) => ({ choices: [{ delta: { content }, finish_reason }] })
afterEach(() => vi.unstubAllGlobals())

describe('provider benchmark safety and measurement', () => {
  it('defaults to zero requests even with credentials and opt-in env', async () => {
    const request = vi.fn()
    const result = await runBenchmark(options, { env, request })
    expect(result.mode).toBe('dry-run')
    expect(result.requestsPlanned).toBe(4)
    expect(request).not.toHaveBeenCalled()
    expect(result.summary).toBeUndefined()
  })
  it('requires both live gates and caps repeats', () => {
    expect(() => validateRun({ ...options, live: true }, {})).toThrow('Live calls require')
    expect(() => validateRun({ ...options, repeats: 6 })).toThrow('1..5')
    expect(() => validateRun({ ...options, provider: 'cerebras', model: 'zai-glm-4.7' })).toThrow('non-deprecated')
    expect(() => validateRun({ ...options, model: '--repeats' })).toThrow('explicit')
  })
  it('changes only the requested supported reasoning setting in an effort experiment', async () => {
    const request = vi.fn(async () => chunks([text('Complete answer.', 'stop')]))
    const baseline = await runBenchmark({ ...options, live: true }, { env, request })
    const candidate = await runBenchmark({ ...options, live: true, reasoningEffort: 'low' }, { env, request })
    expect(request.mock.calls[4][0]).toEqual({ ...request.mock.calls[0][0], reasoning_effort: 'low' })
    expect(baseline.requestSettings.reasoningEffort).toBe('default')
    expect(candidate.requestSettings.reasoningEffort).toBe('low')
    expect(() => validateRun({ ...options, reasoningEffort: 'none' })).toThrow(/reasoning effort/i)
    expect(() => validateRun({
      ...options, provider: 'gpt_6_astra', model: 'gpt-6.2-astra', reasoningEffort: 'low',
    })).toThrow(/reasoning effort/i)
    expect(() => validateRun({
      ...options, provider: 'openai_mini', model: 'gpt-6-luna', reasoningEffort: 'none',
    })).not.toThrow()
  })
  it('ignores reasoning fields and whitespace for first content timing', async () => {
    let time = 0
    const result = await measure(chunks([
      { choices: [{ delta: { reasoning_content: 'private reasoning' } }] },
      text(' '), text('answer'), text('', 'stop'),
    ]), () => (time += 10))
    expect(result.firstContentMs).toBe(10)
    expect(result.answer).toBe(' answer')
    expect(result.status).toBe('ok')
  })
  it('marks empty, incomplete, truncated and failed streams separately', async () => {
    expect((await measure(chunks([text('', 'stop')]))).status).toBe('empty')
    expect((await measure(chunks([text('partial')]))).status).toBe('incomplete')
    expect((await measure(chunks([text('partial', 'length')]))).status).toBe('truncated_or_nontext_finish')
    const bad = async function* () { yield text('partial'); throw Object.assign(new Error('secret-key'), { status: 429 }) }
    const result = await measure(bad())
    expect(result.status).toBe('error')
    expect(result.httpStatus).toBe(429)
    expect(JSON.stringify(result)).not.toContain('secret-key')
  })
  it('treats a silently terminated SDK iterator after abort as cancelled', async () => {
    const controller = new AbortController()
    const stream = (async function* () {
      yield text('Answer before the connection stalled', 'stop')
      controller.abort()
    })()

    const measured = await measure(stream, undefined, { signal: controller.signal })

    expect(measured.status).toBe('timeout_or_cancelled')
    expect(measured.answer).toBe('Answer before the connection stalled')
  })
  it('makes exactly one request per fixture with no fallback and no automatic retry', async () => {
    const request = vi.fn(async () => { throw Object.assign(new Error('secret-key'), { status: 503 }) })
    const result = await runBenchmark({ ...options, live: true }, { env, request })
    expect(request).toHaveBeenCalledTimes(4)
    expect(result.summary.failed).toBe(4)
    expect(result.summary.firstContentP95Ms).toBeNull()
    expect(JSON.stringify(result)).not.toContain('secret-key')
  })
  it('includes a real synthetic image for the vision case and records returned model', async () => {
    const request = vi.fn(async body => {
      expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,iVBOR/)
      return chunks([{ ...text('Use i < nums.length; result is 6.', 'stop'), model: 'actual-model' }])
    })
    const result = await runBenchmark({ ...options, task: 'vision', live: true }, { env, request })
    expect(request).toHaveBeenCalledTimes(1)
    expect(result.rows[0].returnedModel).toBe('actual-model')
    expect(result.rows[0].firstUsefulAnswerMs).toBeNull()
    expect(result.summary.successful).toBe(1)
  })
  it('recognizes the SDK-hidden DONE frame and excludes fast partial and truncated streams', async () => {
    const payloads = [
      [text('Partial with no terminal signal')],
      [text('Complete with DONE'), '[DONE]'],
      [text('Complete with stop', 'stop')],
      [text('Truncated even with DONE', 'length'), '[DONE]'],
    ]
    const fetch = vi.fn(async () => new Response(payloads.shift().map(chunk =>
      `data: ${typeof chunk === 'string' ? chunk : JSON.stringify({ ...chunk, model: options.model })}\n\n`,
    ).join(''), { headers: { 'Content-Type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetch)

    const { rows, summary } = await runBenchmark({ ...options, live: true }, { env })

    expect(fetch).toHaveBeenCalledTimes(4)
    expect(rows.map(row => row.status)).toEqual(['incomplete', 'ok', 'ok', 'truncated_or_nontext_finish'])
    expect(rows.map(row => row.wireDone)).toEqual([false, true, false, true])
    expect(rows[0].answer).toBe('Partial with no terminal signal')
    expect(summary.successful).toBe(2)
  })
  it('keeps mixed, different and unreported identities out of the exact-model timing cohort', async () => {
    const responses = [
      [{ ...text('Exact model', 'stop'), model: options.model }],
      [{ ...text('Different model', 'stop'), model: 'different-version' }],
      [{ ...text('Mixed model'), model: options.model }, { ...text('', 'stop'), model: 'different-version' }],
      [text('No returned identity', 'stop')],
    ]
    const request = vi.fn(async () => chunks(responses.shift()))
    const times = [0, 10, 30, 40, 42, 50, 60, 90, 110, 120, 125, 140]
    const { rows, summary } = await runBenchmark({ ...options, live: true }, { env, request, now: () => times.shift() })

    expect(summary.successful).toBe(4)
    expect(rows.map(row => row.modelAttribution)).toEqual(['exact', 'different', 'mixed', 'unreported'])
    expect(rows[2].returnedModels).toEqual([options.model, 'different-version'])
    expect(summary.firstContentP95Ms).toBe(30)
    expect(summary.exactModel).toMatchObject({
      successful: 1, excludedSuccessful: 3, firstContentP95Ms: 10,
    })
  })
  it('reports percentiles alongside failure counts without inventing cost or quality', () => {
    const result = summarize([{ status: 'ok', firstContentMs: 10, totalMs: 100 },
      { status: 'ok', firstContentMs: 20, totalMs: 200 }, { status: 'error' }])
    expect(result.firstContentP50Ms).toBe(10)
    expect(result.firstContentP95Ms).toBe(20)
    expect(result.failed).toBe(1)
    expect(result.costUsd).toBeNull()
  })
})
