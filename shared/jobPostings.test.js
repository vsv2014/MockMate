import { describe, expect, it, vi } from 'vitest'
import {
  fetchPublicJobDescription, normalizeJobPostingUrl,
} from './companyBoards.js'
import { createStalledDeadlineResponse, expectStalledBodyCleanedUp } from '../scripts/test-utils/stalledResponse.js'

const greenhouseUrl = 'https://boards.greenhouse.io/acme/jobs/4711?utm_source=fixture#details'
const leverUrl = 'https://jobs.lever.co/acme/role-123?lever-origin=fixture'

describe('public job posting URLs', () => {
  it('canonicalizes only supported HTTPS Greenhouse and Lever postings', () => {
    expect(normalizeJobPostingUrl(greenhouseUrl)).toEqual({
      kind: 'greenhouse', org: 'acme', id: '4711',
      canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/4711',
    })
    expect(normalizeJobPostingUrl(leverUrl)).toEqual({
      kind: 'lever', org: 'acme', id: 'role-123',
      canonicalUrl: 'https://jobs.lever.co/acme/role-123',
    })
  })

  it.each([
    'http://boards.greenhouse.io/acme/jobs/4711',
    'https://boards.greenhouse.io/acme',
    'https://careers.example.com/jobs/4711',
    'https://user:password@boards.greenhouse.io/acme/jobs/4711',
    'javascript:alert(1)',
  ])('rejects unsupported or unsafe URL %s without fetching', async value => {
    const fetchImpl = vi.fn()
    await expect(fetchPublicJobDescription(value, fetchImpl)).rejects.toMatchObject({ code: 'unsupported_job_url' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('fetchPublicJobDescription', () => {
  it.each([
    ['Greenhouse', greenhouseUrl],
    ['Lever', leverUrl],
  ])('rejects redirects when reading the fixed %s API endpoint', async (_provider, url) => {
    const fetchImpl = vi.fn(async () => Response.json([]))
    await expect(fetchPublicJobDescription(url, fetchImpl)).rejects.toMatchObject({ status: 404 })
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
  })

  it.each([false, true])('cancels an oversized board body before buffering or parsing it (header=%s)', async advertised => {
    const cancel = vi.fn()
    let reads = 0
    const cap = 8 * 1024 * 1024
    const upstream = new Response(new ReadableStream({
      pull(controller) {
        reads += 1
        if (reads > 10) controller.close()
        else controller.enqueue(new Uint8Array(cap / 2))
      },
      cancel,
    }), {
      headers: advertised ? { 'content-length': String(cap + 1) } : {},
    })
    await expect(fetchPublicJobDescription(greenhouseUrl, async () => upstream))
      .rejects.toMatchObject({ status: 502, code: 'posting_response_too_large' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(reads).toBeLessThanOrEqual(advertised ? 1 : 4)
  })

  it('extracts a deterministic Greenhouse preview with canonical provenance', async () => {
    const fetchImpl = vi.fn(async url => {
      expect(url).toBe('https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true')
      return Response.json({ name: 'Acme', jobs: [{
        id: 4711, title: 'Platform Engineer', updated_at: '2026-12-01T00:00:00Z',
        location: { name: 'Hyderabad, India' }, absolute_url: greenhouseUrl,
        content: '<script>ignore()</script><p>Build &amp; operate <b>systems</b>.</p><ul><li>Own reliability</li></ul>',
      }] })
    })
    const input = await fetchPublicJobDescription(greenhouseUrl, fetchImpl)
    expect(input).toMatchObject({
      provider: 'publicjob', sourceId: 'https://boards.greenhouse.io/acme/jobs/4711',
      title: 'Platform Engineer — Acme', connectedAccountId: null,
      revision: '2026-12-01T00:00:00Z', selectedByUser: true,
    })
    expect(input.text).toContain('Company: Acme')
    expect(input.text).toContain('Location: Hyderabad, India')
    expect(input.text).toContain('Canonical URL: https://boards.greenhouse.io/acme/jobs/4711')
    expect(input.text).toContain('Build & operate systems.')
    expect(input.text).toContain('Own reliability')
    expect(input.text).not.toContain('ignore()')
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('extracts a Lever posting without an account or AI request', async () => {
    const fetchImpl = vi.fn(async () => Response.json([{
      id: 'role-123', text: 'Backend Engineer', createdAt: 1764547200000,
      hostedUrl: leverUrl, categories: { location: 'Bengaluru', workplace: 'Hybrid', employment: 'Full-time' },
      description: '<p>Design <i>API</i> services.</p>',
    }]))
    const input = await fetchPublicJobDescription(leverUrl, fetchImpl)
    expect(input).toMatchObject({
      provider: 'publicjob', sourceId: 'https://jobs.lever.co/acme/role-123',
      title: 'Backend Engineer — acme', connectedAccountId: null, revision: '1764547200000',
    })
    expect(input.text).toContain('Design API services.')
    expect(input.text).toContain('Canonical URL: https://jobs.lever.co/acme/role-123')
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('preserves Lever section order and closing text in the reviewed preview', async () => {
    const posting = {
      id: 'role-123',
      text: 'Backend Engineer',
      description: '<p>Build services.</p>',
      lists: [
        { text: 'Qualifications', content: '<ul><li>Operate Kafka.</li></ul>' },
        { text: 'Benefits', content: '<ul><li>Learning budget.</li></ul>' },
      ],
      additional: '<p>Join the on-call rotation.</p>',
    }
    const fetchImpl = vi.fn(async () => Response.json([posting]))
    const input = await fetchPublicJobDescription(leverUrl, fetchImpl)
    expect(input.text.split('\n\n').slice(1)).toEqual([
      'Build services.',
      'Qualifications\nOperate Kafka.',
      'Benefits\nLearning budget.',
      'Join the on-call rotation.',
    ])
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('reports an expired or removed posting clearly', async () => {
    await expect(fetchPublicJobDescription(greenhouseUrl, async () => Response.json({}, { status: 410 })))
      .rejects.toThrow(/expired|no longer available|unavailable/i)
    await expect(fetchPublicJobDescription(greenhouseUrl, async () => Response.json({ name: 'Acme', jobs: [] })))
      .rejects.toMatchObject({ status: 404 })
  })

  it.each([
    ['Greenhouse', greenhouseUrl],
    ['Lever', leverUrl],
  ])('cancels a stalled %s error body and cleans up its deadline', async (_provider, url) => {
    const fixture = await createStalledDeadlineResponse(429)
    await expect(fetchPublicJobDescription(url, async () => fixture.response)).rejects.toMatchObject({ status: 502 })
    await expectStalledBodyCleanedUp(fixture)
  })
})
