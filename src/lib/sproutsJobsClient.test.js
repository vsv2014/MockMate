import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({ fetch: vi.fn(), scope: 'fixture-a', managed: true }))
vi.mock('./accountScope.js', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./aiMode.js', () => ({ isManaged: () => fixture.managed }))
vi.mock('./apiClient.js', () => ({ apiFetch: fixture.fetch }))
import { requestSproutsPilot, sproutsPilotAvailability } from './sproutsJobsClient.js'

const data = { publicRole: 'Engineer', consent: true }
const json = value => new Response(JSON.stringify(value))

beforeEach(() => { fixture.fetch.mockReset(); fixture.scope = 'fixture-a'; fixture.managed = true })

describe('account-scoped explicit job intelligence client', () => {
  it('never calls the endpoint in guest or BYOK mode', async () => {
    fixture.managed = false
    expect(await sproutsPilotAvailability('fixture-a')).toBe(false)
    await expect(requestSproutsPilot(data, 'fixture-a')).rejects.toThrow()
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('uses only the explicit public role and consent and projects aggregate results', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ available: true }))
      .mockResolvedValueOnce(json({ provider: 'sproutsdata', resultCount: 2, hasMore: true, extra: 'do not leak' }))
    expect(await sproutsPilotAvailability('fixture-a')).toBe(true)
    expect(await requestSproutsPilot(data, 'fixture-a')).toEqual({ provider: 'sproutsdata', resultCount: 2, hasMore: true })
    expect(JSON.parse(fixture.fetch.mock.calls[1][1].body)).toEqual(data)
    expect(fixture.fetch.mock.calls[1][0]).toBe('/api/partners/sproutsdata/jobs')
  })

  it('rejects malformed input and late results after an account change', async () => {
    await expect(requestSproutsPilot({ ...data, resume: 'synthetic private data' }, 'fixture-a')).rejects.toThrow()
    expect(fixture.fetch).not.toHaveBeenCalled()
    fixture.fetch.mockImplementationOnce(async () => {
      fixture.scope = 'fixture-b'
      return json({ provider: 'sproutsdata', resultCount: 2, hasMore: false })
    })
    await expect(requestSproutsPilot(data, 'fixture-a')).rejects.toThrow(/cancelled/)
  })
})
