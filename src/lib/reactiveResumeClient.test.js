import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({ fetch: vi.fn(), scope: 'fixture-a', managed: true }))
vi.mock('./accountScope.js', () => ({ activeAccountScope: () => fixture.scope }))
vi.mock('./aiMode.js', () => ({ isManaged: () => fixture.managed }))
vi.mock('./apiClient.js', () => ({ apiFetch: fixture.fetch }))
import { importReactiveResume, linkReactiveResume, reactiveResumeStatus } from './reactiveResumeClient.js'

const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
beforeEach(() => { fixture.fetch.mockReset(); fixture.scope = 'fixture-a'; fixture.managed = true })

describe('account-scoped Reactive Resume client', () => {
  it('never calls the endpoint in guest or BYOK mode', async () => {
    fixture.managed = false
    expect(await reactiveResumeStatus('fixture-a')).toEqual({ linked: false, available: false })
    await expect(linkReactiveResume('fixture-a', { apiKey: 'rr_x' })).rejects.toThrow(/unavailable/)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('links with origin + key and imports only with the previewed updatedAt', async () => {
    fixture.fetch.mockResolvedValueOnce(json({ linked: true, origin: 'https://rxresu.me' }, 201))
    await linkReactiveResume('fixture-a', { origin: 'https://rxresu.me', apiKey: 'rr_syntheticvalue' })
    expect(fixture.fetch.mock.calls[0][0]).toBe('/api/partners/reactive-resume/link')
    fixture.fetch.mockResolvedValueOnce(json({ saved: true, resumeId: 'res-1', chars: 120 }))
    await importReactiveResume('fixture-a', 'res-1', 'v1')
    const [url, options] = fixture.fetch.mock.calls[1]
    expect(url).toBe('/api/partners/reactive-resume/resumes/res-1/import')
    expect(JSON.parse(options.body)).toEqual({ expectedUpdatedAt: 'v1' })
  })

  it('fences late results after an account change', async () => {
    fixture.fetch.mockImplementationOnce(async () => {
      fixture.scope = 'fixture-b'
      return json({ linked: true, available: true })
    })
    expect(await reactiveResumeStatus('fixture-a')).toEqual({ linked: false, available: false })
  })
})
