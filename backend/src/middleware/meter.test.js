import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { estimateLlmUnits } from './meter.js'

describe('checkCap fail-closed (hosted)', () => {
  const prev = process.env.MONGO_URI

  beforeEach(() => {
    process.env.MONGO_URI = 'mongodb://test'
    vi.resetModules()
  })
  afterEach(() => {
    if (prev === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = prev
    vi.restoreAllMocks()
  })

  it('returns 503 when store throws (does not allow)', async () => {
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-08',
      store: () => ({ findUserById: async () => { throw new Error('db down') } }),
    }))
    vi.doMock('../plans.js', async (importOriginal) => {
      const actual = await importOriginal()
      return { ...actual, effectivePlan: user => user?.plan || 'free', limitFor: () => ({ llmCalls: 100 }) }
    })
    const { checkCap } = await import('./meter.js')
    const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
    let nextCalled = false
    await checkCap({ userId: 'u1' }, res, () => { nextCalled = true })
    expect(nextCalled).toBe(false)
    expect(res.statusCode).toBe(503)
    expect(res.body?.code).toBe('metering_unavailable')
  })

  it('skips caps when MONGO_URI unset (local fork)', async () => {
    delete process.env.MONGO_URI
    vi.resetModules()
    const { checkCap } = await import('./meter.js')
    let nextCalled = false
    const req = { userId: 'u1' }
    await checkCap(req, {}, () => { nextCalled = true })
    expect(nextCalled).toBe(true)
    expect(req._plan).toBe('local')
  })

  it('reserves usage atomically and pins the reservation period', async () => {
    const reserve = vi.fn(async () => true)
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-08',
      store: () => ({ findUserById: async () => ({ plan: 'pro' }), reserveLlmUsage: reserve }),
    }))
    vi.doMock('../plans.js', async (importOriginal) => {
      const actual = await importOriginal()
      return { ...actual, effectivePlan: user => user?.plan || 'free', limitFor: () => ({ llmCalls: 100 }) }
    })
    const { checkCap } = await import('./meter.js')
    const req = { userId: 'u1' }
    let nextCalled = false
    await checkCap(req, {}, () => { nextCalled = true })
    expect(nextCalled).toBe(true)
    expect(req._llmReserved).toBe(true)
    expect(req._llmPeriod).toBe('2026-08')
    expect(reserve).toHaveBeenCalledWith('u1', '2026-08', 100)
  })

  it('enforces server-owned strategy and removes explicit provider selection', async () => {
    const { enforceManagedModelPolicy } = await import('./meter.js')
    const req = { _plan: 'free', body: { provider: 'gpt_56_sol', profile: { modelStrategy: 'quality', targetRole: 'QA' } } }
    const { currentRequestTrace } = await import('../../../api/_lib/traceContext.js')
    enforceManagedModelPolicy(req, {}, () => {
      expect(currentRequestTrace()?.managedText?.remaining).toBe(2)
    })
    expect(req.body.provider).toBe('')
    expect(req.body.profile.modelStrategy).toBe('fast')
    expect(req.body.profile.targetRole).toBe('QA')
  })

  it('describes only explicit Managed operations using their inference allowlists', async () => {
    vi.stubEnv('MOCKMATE_MANAGED_LIVE_PROVIDERS', 'groq, groq')
    vi.stubEnv('MOCKMATE_MANAGED_SOLO_PROVIDERS', 'openai_mini')
    vi.stubEnv('GROQ_API_KEY', '')
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-status-fixture')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    try {
      const { describeManagedTextRouting, enforceManagedModelPolicy } = await import('./meter.js')
      const { currentRequestTrace } = await import('../../../api/_lib/traceContext.js')
      const aliasesFor = path => enforceManagedModelPolicy({ path }, {}, () => currentRequestTrace().managedText.aliases)
      expect(describeManagedTextRouting()).toEqual({ live: 'unavailable', solo: 'configured' })
      expect(aliasesFor('/api/hint-stream')).toEqual(['groq'])
      expect(aliasesFor('/api/hint')).toEqual(['groq'])
      expect(aliasesFor('/api/interview')).toEqual(['openai_mini'])
      expect(aliasesFor('/api/evaluate')).toEqual(['openai_mini'])
      expect(aliasesFor('/api/evaluate/')).toEqual(['openai_mini'])
      expect(aliasesFor('/API/EVALUATE')).toEqual(['openai_mini'])
      expect(aliasesFor('/api/report')).toBeNull()
      vi.stubEnv('MOCKMATE_MANAGED_SOLO_PROVIDERS', '  ')
      vi.stubEnv('MOCKMATE_MANAGED_LIVE_PROVIDERS', ', ,')
      expect(aliasesFor('/api/hint-stream')).toEqual([])
      expect(describeManagedTextRouting()).toEqual({ live: 'unavailable' })
      vi.stubEnv('MOCKMATE_MANAGED_LIVE_PROVIDERS', '')
      expect(describeManagedTextRouting()).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  })

  it('rejects oversized inputs exceeding plan maxInputChars with 413', async () => {
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-08',
      store: () => ({ findUserById: async () => ({ plan: 'free' }), reserveLlmUsage: async () => true }),
    }))
    const { checkCap } = await import('./meter.js')
    const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
    let nextCalled = false
    await checkCap({ userId: 'u1', body: { text: 'x'.repeat(90_000) } }, res, () => { nextCalled = true })
    expect(nextCalled).toBe(false)
    expect(res.statusCode).toBe(413)
    expect(res.body?.code).toBe('input_too_large')
  })
})

describe('reserveSttLease (round-6: atomic lease before grant minting)', () => {
  const prev = process.env.MONGO_URI
  beforeEach(() => {
    vi.resetModules()
    vi.doMock('../plans.js', async importOriginal => importOriginal())
  })
  afterEach(() => {
    if (prev === undefined) delete process.env.MONGO_URI
    else process.env.MONGO_URI = prev
    vi.restoreAllMocks()
  })

  it('skips reservation for local device-local accounts (no MONGO_URI)', async () => {
    delete process.env.MONGO_URI
    const { reserveSttLease } = await import('./meter.js')
    const req = { userId: 'u1' }
    let nextCalled = false
    await reserveSttLease(req, {}, () => { nextCalled = true })
    expect(nextCalled).toBe(true)
    expect(req._sttLeaseSeconds).toBe(0)
  })

  it('returns 402 when the atomic reservation is rejected (allowance exhausted)', async () => {
    process.env.MONGO_URI = 'mongodb://test'
    const reserveCalls = []
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-10',
      store: () => ({
        findUserById: async () => ({ plan: 'free' }),
        reserveSttUsage: async (userId, period, limit, seconds) => {
          reserveCalls.push({ userId, period, limit, seconds })
          return false // atomic conditional update found no room
        },
      }),
    }))
    const { reserveSttLease, STT_GRANT_LEASE_SECONDS } = await import('./meter.js')
    const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
    let nextCalled = false
    await reserveSttLease({ userId: 'u1' }, res, () => { nextCalled = true })
    expect(nextCalled).toBe(false)
    expect(res.statusCode).toBe(402)
    expect(res.body?.code).toBe('stt_quota_exhausted')
    expect(reserveCalls).toEqual([{ userId: 'u1', period: '2026-10', limit: 30 * 60, seconds: STT_GRANT_LEASE_SECONDS }])
  })

  it('records the reserved lease on the request when the reservation succeeds', async () => {
    process.env.MONGO_URI = 'mongodb://test'
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-10',
      store: () => ({
        findUserById: async () => ({ plan: 'free' }),
        reserveSttUsage: async () => true,
      }),
    }))
    const { reserveSttLease, STT_GRANT_LEASE_SECONDS } = await import('./meter.js')
    const req = { userId: 'u1' }
    let nextCalled = false
    await reserveSttLease(req, {}, () => { nextCalled = true })
    expect(nextCalled).toBe(true)
    expect(req._sttLeaseSeconds).toBe(STT_GRANT_LEASE_SECONDS)
    expect(req._sttLeasePeriod).toBe('2026-10')
  })

  it('fails closed with 503 when the store throws (does not allow)', async () => {
    process.env.MONGO_URI = 'mongodb://test'
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-10',
      store: () => ({ findUserById: async () => { throw new Error('db down') } }),
    }))
    const { reserveSttLease } = await import('./meter.js')
    const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
    let nextCalled = false
    await reserveSttLease({ userId: 'u1' }, res, () => { nextCalled = true })
    expect(nextCalled).toBe(false)
    expect(res.statusCode).toBe(503)
    expect(res.body?.code).toBe('metering_unavailable')
  })
})

describe('rehearsal metering', () => {
  it('reserves three attempts per grade or clarification; only single-step dispatch gets a smaller cap', () => {
    expect(estimateLlmUnits({config:{rehearsal:{}}}, '/api/evaluate')).toBe(9)
    expect(estimateLlmUnits({config:{rehearsalClarification:{},rehearsal:{}}}, '/api/evaluate')).toBe(3)
    expect(estimateLlmUnits({config:{rehearsal:{},text:'x'.repeat(13000)}}, '/api/evaluate')).toBe(9)
    expect(estimateLlmUnits({config:{rehearsal:{},rehearsalStep:true}}, '/api/evaluate')).toBe(3)
    expect(estimateLlmUnits({config:{rehearsal:{},rehearsalStep:'true',attemptLimit:1}}, '/api/evaluate')).toBe(9)
    expect(estimateLlmUnits({config:{rehearsal:{},attemptLimit:99}}, '/api/evaluate')).toBe(9)
    expect(estimateLlmUnits({config:{rehearsal:{}}}, '/api/hint')).toBe(1)
    expect(estimateLlmUnits({}, '/api/evaluate')).toBe(2)
  })
  it.each(['/api/evaluate', '/api/evaluate/', '/API/EVALUATE'])('atomically reserves staged work for %s before allowing it and fails closed at the cap', async path => {
    expect(estimateLlmUnits({config:{rehearsal:{}}}, path)).toBe(9)
    expect(estimateLlmUnits({config:{rehearsalClarification:{},rehearsal:{}}}, path)).toBe(3)
    expect(estimateLlmUnits({}, path)).toBe(2)
    vi.stubEnv('MONGO_URI','mongodb://test')
    vi.resetModules()
    const reserve = vi.fn(async () => true), release = vi.fn(async () => true)
    vi.doMock('../store.js', () => ({
      currentPeriod: () => '2026-12',
      store: () => ({ findUserById: async () => ({ plan: 'free' }), reserveLlmUsage: reserve, releaseLlmUsage: release }),
    }))
    vi.doMock('../plans.js', async importOriginal => importOriginal())
    try {
      const { checkCap, enforceManagedModelPolicy, recordLlm } = await import('./meter.js')
      const { currentRequestTrace } = await import('../../../api/_lib/traceContext.js')
      const req = { userId: 'u1', path, body: {
        config: { rehearsal: {}, rehearsalStep: true, attemptLimit: 99 },
        provider: 'openai_mini',
      } }
      const next = vi.fn()
      await checkCap(req, {}, next)
      expect(next).toHaveBeenCalledOnce()
      expect(reserve).toHaveBeenCalledWith('u1','2026-12',40,3)
      await enforceManagedModelPolicy(req, {}, async () => {
        expect(req.body.provider).toBe('')
        const policy = currentRequestTrace().managedText
        expect(policy).toMatchObject({ limit: 3, remaining: 3, jsonStageLimit: 3 })
        policy.remaining -= 1
        await recordLlm(req)
      })
      expect(release).toHaveBeenCalledWith('u1','2026-12',2)
      reserve.mockResolvedValue(false)
      const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(b) { this.body = b; return this } }
      const rejected = vi.fn()
      await checkCap({ userId: 'u1', path, body: req.body }, res, rejected)
      expect(rejected).not.toHaveBeenCalled()
      expect(res.statusCode).toBe(402)
      expect(res.body.code).toBe('limit_reached')
    } finally { vi.unstubAllEnvs(); vi.doUnmock('../store.js'); vi.doUnmock('../plans.js') }
  })
  it('uses reserved attempts and refunds unused units once in the pinned period', async () => {
    vi.stubEnv('MONGO_URI','mongodb://test')
    vi.resetModules()
    const reserve = vi.fn(async()=>true), release = vi.fn(async()=>true), addUsage = vi.fn(async()=>true)
    vi.doMock('../store.js',()=>({currentPeriod:()=> '2026-12',store:()=>({findUserById:async()=>({plan:'free'}),reserveLlmUsage:reserve,releaseLlmUsage:release,addUsage})}))
    vi.doMock('../plans.js', async importOriginal => importOriginal())
    try {
      const {checkCap,enforceManagedModelPolicy,recordLlm,releaseLlm}=await import('./meter.js')
      const {currentRequestTrace,attemptedManagedTextCompletion}=await import('../../../api/_lib/traceContext.js')
      const req={userId:'u1',path:'/api/evaluate',body:{config:{rehearsal:{}}}}
      let next=false
      await checkCap(req,{},()=>{next=true})
      expect(next).toBe(true)
      expect(reserve).toHaveBeenCalledWith('u1','2026-12',40,9)
      await enforceManagedModelPolicy(req,{},async()=>{
        const policy=currentRequestTrace().managedText
        expect(policy.remaining).toBe(9)
        expect(policy.jsonStageLimit).toBe(3)
        expect(attemptedManagedTextCompletion()).toBe(false)
        policy.remaining-=2
        expect(attemptedManagedTextCompletion()).toBe(true)
        await Promise.all([recordLlm(req),recordLlm(req),releaseLlm(req)])
      })
      expect(release).toHaveBeenCalledTimes(1)
      expect(release).toHaveBeenCalledWith('u1','2026-12',7)
      expect(addUsage).not.toHaveBeenCalled()

      // A cancellation before any provider attempt refunds the whole reservation.
      // A late success callback cannot charge it again.
      const cancelled={userId:'u1',path:'/api/evaluate',body:{config:{rehearsal:{}}}}
      await checkCap(cancelled,{},()=>{})
      await Promise.all([releaseLlm(cancelled),recordLlm(cancelled),releaseLlm(cancelled)])
      expect(release).toHaveBeenCalledTimes(2)
      expect(release).toHaveBeenLastCalledWith('u1','2026-12',9)
      expect(addUsage).not.toHaveBeenCalled()

      // A three-stage evaluation consuming every reserved attempt needs no refund.
      const completed={userId:'u1',path:'/api/evaluate',body:{config:{rehearsal:{}}}}
      await checkCap(completed,{},()=>{})
      await enforceManagedModelPolicy(completed,{},async()=>{
        currentRequestTrace().managedText.remaining=0
        await Promise.all([recordLlm(completed),recordLlm(completed)])
      })
      expect(release).toHaveBeenCalledTimes(2)
      expect(addUsage).not.toHaveBeenCalled()
    } finally {vi.unstubAllEnvs();vi.doUnmock('../store.js');vi.doUnmock('../plans.js')}
  })
})

describe('estimateLlmUnits multi-call paths (blast-radius BR-1)', () => {
  it('grants the +1 unit bonus on real registered routes, including /api/jobs', () => {
    const big = { q: 'x'.repeat(13_000) } // 2 size units
    expect(estimateLlmUnits(big, '/api/jobs')).toBe(3)
    expect(estimateLlmUnits(big, '/api/report')).toBe(3)
    // Non-multi-call routes get size units only
    expect(estimateLlmUnits(big, '/api/hint')).toBe(2)
  })

  it('every MULTI_CALL path exists in the real API routing contract (structural ghost-route guard)', async () => {
    // Derives both sides from PRODUCTION modules — no hardcoded parallel list.
    // If someone re-points metering at a route that is not in the routing
    // contract (the original BR-1 bug: '/api/match-jobs'), this fails.
    vi.resetModules() // ensure we see the real plans.js, not any leaked test mock
    const { MULTI_CALL_PATHS } = await import('../plans.js')
    const { OPERATION_BY_PATH } = await import('../../../api/_lib/apiRoutes.js')
    expect(MULTI_CALL_PATHS.size).toBeGreaterThan(0)
    for (const p of MULTI_CALL_PATHS) {
      expect(OPERATION_BY_PATH[p], `${p} is metered as multi-call but is not a registered route`).toBeDefined()
    }
  })
})
