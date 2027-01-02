import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({ fetch: vi.fn(), scope: 'fixture-a', managed: true }))
vi.mock('./accountScope.js', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./aiMode.js', () => ({ isManaged: () => fixture.managed }))
vi.mock('./apiClient.js', () => ({ apiFetch: fixture.fetch }))
import { institutionalTenants, recordCompletion, submitPractice } from './institutionalClient.js'

const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
beforeEach(() => { fixture.fetch.mockReset(); fixture.scope = 'fixture-a'; fixture.managed = true })

describe('account-scoped institutional client', () => {
  it('never calls the endpoint in guest or BYOK mode', async () => {
    fixture.managed = false
    expect(await institutionalTenants('fixture-a')).toEqual({ available: false, tenants: [] })
    await expect(submitPractice('fixture-a', { id: 'rehearsal_x' })).rejects.toThrow(/unavailable/)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('lists tenants for the JWT account and submits practice records verbatim', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ available: true, tenants: ['school-a'] }))
    expect(await institutionalTenants('fixture-a')).toEqual({ available: true, tenants: ['school-a'] })
    fixture.fetch.mockResolvedValueOnce(json({ rehearsalId: 'rehearsal_x', phase: 'complete' }, 201))
    await submitPractice('fixture-a', { id: 'rehearsal_x', phase: 'complete' })
    expect(fixture.fetch.mock.calls[1][0]).toBe('/api/partners/institutional/practice')
    expect(JSON.parse(fixture.fetch.mock.calls[1][1].body)).toEqual({ record: { id: 'rehearsal_x', phase: 'complete' } })
  })

  it('records completion by rehearsal id only (no client scores)', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ rehearsalId: 'rehearsal_x', afterScore: 60 }, 201))
    await recordCompletion('fixture-a', 'school-a', 'cohort-1', 'rehearsal_x')
    const [url, options] = fixture.fetch.mock.calls[0]
    expect(url).toBe('/api/partners/institutional/tenants/school-a/cohorts/cohort-1/completion')
    expect(JSON.parse(options.body)).toEqual({ rehearsalId: 'rehearsal_x' })
  })
})
