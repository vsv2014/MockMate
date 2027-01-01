import { describe, expect, it, vi } from 'vitest'
import { createSproutsJobsService } from './sproutsJobsService.js'
import { probeSproutsSearch } from './sproutsData.js'
import { parseSproutsUsd, normalizeSproutsJobPilotInput, normalizeSproutsPilotSummary } from '../../../shared/sproutsDataContract.js'

const body = { publicRole: 'Backend Engineer', consent: true }
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const quote = (usd = '0.00500') => json({ operation: 'search', basis: 'page', usd, covered: true })
const page = (usd = '0.00500') => json({
  has_more: false,
  results: [
    { category: 'job_opening', id: 'fixture', untrusted_field: 'must not leave server' },
    { category: 'job_opening', id: 'fixture', another_field: 'duplicate' },
  ],
  meta: { charged_usd: usd, balance_usd: '50.00' },
})

function fixture() {
  const ledger = {
    entitlement: vi.fn(async () => ({ authorized: true, rightsApproved: true, maxUnits: 1000 })),
    reserve: vi.fn(async () => 'synthetic-reservation'),
    dispatch: vi.fn(async () => true),
    settle: vi.fn(async () => true),
    uncertain: vi.fn(async () => true),
  }
  const fetchImpl = vi.fn().mockResolvedValueOnce(quote()).mockResolvedValueOnce(page())
  return { ledger, fetchImpl, service: createSproutsJobsService({ enabled: true, ledger, apiKey: 'synthetic-key', fetchImpl }) }
}

describe('aggregate-only SproutsData job pilot', () => {
  it('does not authorize by key or feature flag alone, or without rights and account', async () => {
    const { ledger, fetchImpl, service } = fixture()
    for (const options of [{}, { apiKey: 'synthetic-key' }, { apiKey: 'synthetic-key', enabled: true }, { apiKey: 'synthetic-key', ledger }]) {
      const disabled = createSproutsJobsService({ ...options, fetchImpl })
      expect(await disabled.availability('fixture-a')).toEqual({ available: false })
      await expect(disabled.search('fixture-a', body)).rejects.toMatchObject({ status: 503 })
    }
    ledger.entitlement.mockResolvedValueOnce({ authorized: true, maxUnits: 1000 })
    await expect(service.search('fixture-a', body)).rejects.toMatchObject({ status: 403 })
    await expect(service.search('', body)).rejects.toMatchObject({ status: 403 })
    await expect(service.search('fixture-a', { ...body, resume: 'private fixture' })).rejects.toMatchObject({ status: 400 })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(ledger.reserve).not.toHaveBeenCalled()
  })

  it('quotes, reserves and fences dispatch, searches only title, settles actual exact USD, deduplicates and emits no record', async () => {
    const { ledger, fetchImpl, service } = fixture()
    expect(await service.search('fixture-a', body)).toEqual({ provider: 'sproutsdata', resultCount: 1, hasMore: false })
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['https://api.sproutsdata.ai/v1/credits/quote', 'https://api.sproutsdata.ai/v1/search'])
    expect(fetchImpl.mock.invocationCallOrder[0]).toBeLessThan(ledger.reserve.mock.invocationCallOrder[0])
    expect(ledger.dispatch.mock.invocationCallOrder[0]).toBeLessThan(fetchImpl.mock.invocationCallOrder[1])
    expect(ledger.reserve).toHaveBeenCalledWith({ userId: 'fixture-a', provider: 'sproutsdata', operation: 'job_opening', units: 500 })
    expect(ledger.settle).toHaveBeenCalledWith({ userId: 'fixture-a', provider: 'sproutsdata', operation: 'job_opening', reservationId: 'synthetic-reservation', units: 500 })
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ operation: 'search', rows: 5, start: 0 })
    const options = fetchImpl.mock.calls[1][1]
    expect(options.redirect).toBe('error')
    expect(options.headers['X-API-Key']).toBe('synthetic-key')
    expect(JSON.parse(options.body)).toEqual({ category: 'job_opening', mode: 'fast', lock_filters: true, filters: { title: { include: ['Backend Engineer'] } }, limit: 5, fields: ['id'] })
    expect(ledger.uncertain).not.toHaveBeenCalled()
  })

  it('never performs a paid search when quote is missing, budget is insufficient or dispatch fence refused', async () => {
    for (const mode of ['malformed', 'exceeds', 'denied reservation', 'denied dispatch']) {
      const { service, ledger, fetchImpl } = fixture()
      if (mode === 'malformed') fetchImpl.mockReset().mockResolvedValueOnce(quote('broken'))
      if (mode === 'exceeds') fetchImpl.mockReset().mockResolvedValueOnce(quote('0.02'))
      if (mode === 'denied reservation') ledger.reserve.mockResolvedValueOnce(null)
      if (mode === 'denied dispatch') ledger.dispatch.mockResolvedValueOnce(false)
      await expect(service.search('fixture-a', body)).rejects.toThrow()
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(ledger.settle).not.toHaveBeenCalled()
    }
  })

  it('does not retry or blindly refund when a paid attempt loses its response', async () => {
    const { service, ledger, fetchImpl } = fixture()
    fetchImpl.mockReset().mockResolvedValueOnce(quote()).mockRejectedValueOnce(new Error('private diagnostic'))
    await expect(service.search('fixture-a', body)).rejects.toThrow(/reconciliation/)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(ledger.uncertain).toHaveBeenCalledWith(expect.objectContaining({ userId: 'fixture-a', reservationId: 'synthetic-reservation' }))
    expect(ledger.settle).not.toHaveBeenCalled()
  })

  it('holds an above-quote actual charge for reconciliation, and rejects invalid payload after a known cost settles', async () => {
    let f = fixture()
    f.fetchImpl.mockReset().mockResolvedValueOnce(quote()).mockResolvedValueOnce(page('0.00501'))
    await expect(f.service.search('fixture-a', body)).rejects.toThrow(/reconciliation/)
    expect(f.ledger.uncertain).toHaveBeenCalledWith(expect.objectContaining({ observedUnits: 501 }))
    expect(f.ledger.settle).not.toHaveBeenCalled()
    f = fixture()
    f.fetchImpl.mockReset().mockResolvedValueOnce(quote()).mockResolvedValueOnce(json({
      has_more: false, meta: { charged_usd: '0.00001' }, results: [{ category: 'person', id: 'fixture' }],
    }))
    await expect(f.service.search('fixture-a', body)).rejects.toMatchObject({ status: 502 })
    expect(f.ledger.settle).toHaveBeenCalledWith(expect.objectContaining({ units: 1 }))
  })

  it('cancels before dispatch and settles a known unspent reservation', async () => {
    const { service, ledger, fetchImpl } = fixture()
    const controller = new AbortController()
    ledger.reserve.mockImplementationOnce(async () => { controller.abort(); return 'synthetic-reservation' })
    await expect(service.search('fixture-a', body, { signal: controller.signal })).rejects.toMatchObject({ status: 499 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(ledger.dispatch).not.toHaveBeenCalled()
    expect(ledger.settle).toHaveBeenCalledWith(expect.objectContaining({ units: 0 }))
  })

  it('supports documented USD-only probe results after legacy credit fields disappear', async () => {
    const fetchImpl = vi.fn(async () => page('0.00001'))
    expect(await probeSproutsSearch({ category: 'job_opening', publicQuery: 'Backend Engineer' }, { authorized: true, apiKey: 'synthetic-key', fetchImpl }))
      .toEqual({ category: 'job_opening', resultCount: 1, hasMore: false, creditsCharged: null, chargedUsd: '0.00001' })
  })

  it('never treats ambiguous extra precision, signs, scientific notation or profile payloads as valid input', () => {
    expect(parseSproutsUsd('0.00001')).toBe(1)
    expect(parseSproutsUsd('10.5')).toBe(1_050_000)
    for (const value of ['0.000001', '-1', '1e3', 'NaN', 0.5, null]) expect(parseSproutsUsd(value)).toBeNull()
    for (const input of [{ publicRole: 'x', consent: false }, { publicRole: 'a@example.test', consent: true }, { publicRole: 'x\n123', consent: true }])
      expect(() => normalizeSproutsJobPilotInput(input)).toThrow()
    expect(normalizeSproutsPilotSummary({ provider: 'sproutsdata', resultCount: 5, hasMore: true, records: ['fixture'] }))
      .toEqual({ provider: 'sproutsdata', resultCount: 5, hasMore: true })
    expect(() => normalizeSproutsPilotSummary({ provider: 'sproutsdata', resultCount: 6, hasMore: false })).toThrow()
  })
})
