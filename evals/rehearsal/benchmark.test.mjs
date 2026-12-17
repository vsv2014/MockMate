import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
let script
vi.mock('openai', () => ({
  default: class FakeOpenAI {
    constructor() {
      this.chat = { completions: { create: async (params, options) => {
        calls.push({ params, options })
        return script(params, options)
      } } }
    }
  },
}))

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('OPENAI_API_KEY', 'fake')
  calls.length = 0
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

const completion = (content, usage = {}, model = 'gpt-6.1-sol') => ({ model, usage, choices: [{ message: { content } }] })
const args = { messages: [{ role: 'user', content: 'Synthetic' }], provider: 'openai', primaryOnly: true }

describe('rehearsal provider attempt observations', () => {
  it('observes optional-param retries, invalid JSON and repair usage instead of one logical call', async () => {
    const responses = [
      () => { throw Object.assign(new Error('optional parameter rejected'), { status: 400 }) },
      () => completion('not json', { prompt_tokens: 100, completion_tokens: 10 }),
      () => completion('{"ok":true}', { prompt_tokens: 50, completion_tokens: 5 }, 'actual-model'),
    ]
    script = () => responses.shift()()
    const { completeJSON } = await import('../../api/_lib/core.js')
    const events = []
    await expect(completeJSON({ ...args, onProviderAttempt: row => events.push(row) })).resolves.toEqual({ ok: true })
    expect(calls).toHaveLength(3)
    expect(events.filter(e => e.state === 'started')).toHaveLength(3)
    const settled = events.filter(e => e.state === 'settled')
    expect(settled).toMatchObject([
      { status: 400, inputTokens: null, outputTokens: null },
      { status: 200, inputTokens: 100, outputTokens: 10, returnedModel: 'gpt-6.1-sol' },
      { status: 200, inputTokens: 50, outputTokens: 5, returnedModel: 'actual-model' },
    ])
    expect(new Set(settled.map(e => e.id)).size).toBe(3)
  })

  it('counts transient retries and excludes budget-denied or already-cancelled requests', async () => {
    vi.useFakeTimers()
    script = () => {
      if(calls.length===1) throw Object.assign(new Error('temporary unavailable'), { status: 503 })
      return completion('{"ok":true}', { prompt_tokens: 15, completion_tokens: 2 })
    }
    const { completeJSON } = await import('../../api/_lib/core.js')
    const events = []
    const pending = completeJSON({ ...args, onProviderAttempt: e => events.push(e) })
    await vi.advanceTimersByTimeAsync(800)
    await expect(pending).resolves.toEqual({ ok: true })
    expect(events.filter(e=>e.state==='settled')).toMatchObject([{ status: 503 }, { status: 200, inputTokens: 15 }])
    expect(calls).toHaveLength(2)
    const { withManagedTextRouting } = await import('../../api/_lib/traceContext.js')
    const managedEvents = []
    script = () => completion('invalid JSON', { prompt_tokens: 10, completion_tokens: 5 })
    await expect(withManagedTextRouting(['openai'], () => completeJSON({ ...args, onProviderAttempt: e => managedEvents.push(e) }), 1))
      .rejects.toMatchObject({ code: 'managed_attempt_limit' })
    expect(managedEvents.filter(e=>e.state==='started')).toHaveLength(1)
    expect(calls).toHaveLength(3)
    await expect(completeJSON({ ...args, signal: AbortSignal.abort(), onProviderAttempt: e => managedEvents.push(e) })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(3)
    expect(managedEvents.filter(e=>e.state==='started')).toHaveLength(1)
  })

  it('records dispatch before a provider settles and preserves reported usage even after cancellation', async () => {
    const pending = Promise.withResolvers()
    script = () => pending.promise
    const { completeJSON } = await import('../../api/_lib/core.js')
    const controller = new AbortController()
    const events = []
    const result = completeJSON({ ...args, signal: controller.signal, onProviderAttempt: e => events.push(e) })
    // Dispatch is synchronous through the first await. No callback should be required to finish this test.
    expect(calls).toHaveLength(1)
    expect(events).toMatchObject([{ state: 'started' }])
    controller.abort()
    pending.resolve(completion('{"ok":true}', { prompt_tokens: 12, completion_tokens: 4 }))
    await expect(result).rejects.toBe(controller.signal.reason)
    expect(events).toMatchObject([{ state: 'started' }, { state: 'settled', inputTokens: 12, outputTokens: 4 }])
  })
})

function zeroRows(rubric) {
  return rubric.map(({ id }) => ({ id, score: 0, quote: '', comment: 'No support.', action: 'Add evidence.', criticalViolation: false }))
}

describe('rehearsal benchmark accounting', () => {
  it('reports logical calls separately and prices every successful request using actual returned model', async () => {
    const ordinary = []
    script = params => {
      if(params.messages[0].content.startsWith('You repair malformed JSON'))
        return completion(JSON.stringify(ordinary.shift()), { prompt_tokens: 50, completion_tokens: 20 }, 'actual-model')
      const payload = JSON.parse(params.messages[1].content)
      if (payload.before) {
        ordinary.push({ before: zeroRows(payload.scenario.rubric), after: zeroRows(payload.scenario.rubric), changed: zeroRows(payload.changedScenario.rubric) })
        return completion('malformed', { prompt_tokens: 100, completion_tokens: 20 }, 'actual-model')
      }
      return completion(JSON.stringify({ rows: zeroRows(payload.scenario.rubric) }), { prompt_tokens: 100, completion_tokens: 20 }, 'actual-model')
    }
    const { runBenchmark } = await import('./benchmark.mjs')
    const report = await runBenchmark({ provider: 'openai', maxFixtures: 1, pricing: {
      openai: {
        'actual-model': { inputUsdPerMillion: 2, outputUsdPerMillion: 4 },
        'gpt-6.1-sol': { inputUsdPerMillion: 99, outputUsdPerMillion: 99 },
      },
    } })
    expect(report.results.map(({ valid }) => valid)).toEqual([true, true])
    expect(report.results[0]).toMatchObject({ gradingCalls: 1, providerAttempts: 2, inputTokens: 150, outputTokens: 40, pricedAttempts: 2 })
    expect(report.results[1]).toMatchObject({ gradingCalls: 3, providerAttempts: 3, inputTokens: 300, outputTokens: 60, pricedAttempts: 3 })
    expect(report.summary).toMatchObject({ gradingCalls: 4, internalRetryAttempts: 1, providerAttempts: 5, inputTokens: 450, outputTokens: 100, estimatedCostAttempts: 5 })
    expect(report.summary.costUsd).toBeCloseTo(.0013, 10)
    expect(report.summary.providerAttempts).toBe(calls.length)
  })

  it('structured benchmark stops on the first invalid intermediate grade just like the application', async () => {
    script = params => {
      const payload=JSON.parse(params.messages[1].content)
      const data=payload.before
        ? {before:zeroRows(payload.scenario.rubric),after:zeroRows(payload.scenario.rubric),changed:zeroRows(payload.changedScenario.rubric)}
        : {rows:calls.length===2?[]:zeroRows(payload.scenario.rubric)}
      return completion(JSON.stringify(data),{prompt_tokens:100,completion_tokens:20})
    }
    const {runBenchmark}=await import('./benchmark.mjs')
    const report=await runBenchmark({provider:'openai',maxFixtures:1})
    expect(report.results[0]).toMatchObject({valid:true,providerAttempts:1})
    expect(report.results[1]).toMatchObject({valid:false,error:'invalid_evidence_or_scorecard',gradingCalls:1,providerAttempts:1,inputTokens:100})
    expect(calls).toHaveLength(2)
  })

  it('reports failed/unknown usage and costs as incomplete rather than zero or an underestimated total', async () => {
    const { summarizeAttempts } = await import('./benchmark.mjs')
    expect(summarizeAttempts([
      { state: 'settled', status: 429, inputTokens: null, outputTokens: null, costUsd: null },
      { state: 'settled', status: 200, inputTokens: 123, outputTokens: 12, costUsd: .002, costSource: 'provider_reported' },
      { state: 'settled', status: 200, inputTokens: 100, outputTokens: 10, costUsd: null },
      { state: 'started', inputTokens: null, outputTokens: null, costUsd: null },
    ])).toMatchObject({
      providerAttempts: 4, inputTokens: null, outputTokens: null, costUsd: null,
      knownInputTokens: 223, knownOutputTokens: 22, knownCostUsd: .002,
      inputUsageReportedAttempts: 2, outputUsageReportedAttempts: 2, pricedAttempts: 1, unsettledAttempts: 1,
    })
  })

  it('retains already-dispatched attempts at the sample deadline even if provider ignores abort', async () => {
    vi.useFakeTimers()
    const deferred = Promise.withResolvers()
    let settle
    let signal
    let invocations = 0
    const { runBenchmark } = await import('./benchmark.mjs')
    const complete = ({ onProviderAttempt, signal: trialSignal }) => {
      if (++invocations !== 1) throw new Error('stop test')
      signal = trialSignal
      onProviderAttempt({ id: 'one', provider: 'openai', model: 'requested', state: 'started' })
      settle = () => onProviderAttempt({ id: 'one', provider: 'openai', model: 'requested', state: 'settled',
        status: 200, returnedModel: 'actual', inputTokens: 100, outputTokens: 10 })
      return deferred.promise
    }
    const pending = runBenchmark({ provider: 'openai', maxFixtures: 1, timeoutMs: 10 }, { complete })
    await vi.advanceTimersByTimeAsync(10)
    const result = await pending
    expect(signal.aborted).toBe(true)
    expect(result.results[0]).toMatchObject({
      error: 'evaluation_timeout', gradingCalls: 1, providerAttempts: 1, unsettledAttempts: 1, costUsd: null, inputTokens: null,
    })
    expect(result.results[0].attempts).toMatchObject([{ state: 'started' }])
    settle()
    deferred.resolve({})
    await Promise.resolve()
    expect(result.results[0].attempts).toMatchObject([{ state: 'started', inputTokens: null }])
  })

  it('prices cached input and reasoning-inclusive completion counts without double-counting', async () => {
    const { runBenchmark }=await import('./benchmark.mjs')
    script=params=>{
      const payload=JSON.parse(params.messages[1].content)
      const data=payload.before?{before:zeroRows(payload.scenario.rubric),after:zeroRows(payload.scenario.rubric),changed:zeroRows(payload.changedScenario.rubric)}:{rows:zeroRows(payload.scenario.rubric)}
      return completion(JSON.stringify(data), { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 },
        completion_tokens_details: { reasoning_tokens: 10 } }, 'actual-model')
    }
    const report=await runBenchmark({provider:'openai',maxFixtures:1,pricing:{openai:{'actual-model':{inputUsdPerMillion:2,cachedInputUsdPerMillion:1,outputUsdPerMillion:4}}}})
    expect(report.summary).toMatchObject({providerAttempts:4,inputTokens:400,outputTokens:80,pricedAttempts:4})
    expect(report.summary.costUsd).toBeCloseTo(.00096,10)
    expect(report.results[0].attempts[0]).toMatchObject({cachedInputTokens:40,costSource:'rate_card_estimate'})
  })

  it('returns partial accounting on caller cancellation without starting another trial', async () => {
    const { runBenchmark }=await import('./benchmark.mjs')
    const controller=new AbortController()
    const complete=vi.fn(({onProviderAttempt})=>{
      onProviderAttempt({id:'one',state:'started',provider:'openai',model:'requested'})
      controller.abort()
      return new Promise(()=>{})
    })
    const report=await runBenchmark({provider:'openai',maxFixtures:2,signal:controller.signal},{complete})
    expect(complete).toHaveBeenCalledOnce()
    expect(report).toMatchObject({cancelled:true,attemptedFixtureCount:1,summary:{providerAttempts:1,unsettledAttempts:1}})
    expect(report.results[0]).toMatchObject({error:'cancelled',valid:false})
  })

  it('rejects invalid pricing before sending any provider calls', async () => {
    const { runBenchmark } = await import('./benchmark.mjs')
    await expect(runBenchmark({ provider: 'openai', maxFixtures: 1, pricing: {
      openai: { model: { inputUsdPerMillion: -1, outputUsdPerMillion: 4 } },
    } })).rejects.toThrow('Pricing rates')
    expect(calls).toHaveLength(0)
  })
})
